//! Data-driven clock profiles. Compile once, then share the ordered graph between
//! project validation, target search and the schematic.
use crate::models::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use std::sync::OnceLock;

mod search;
#[cfg(test)]
mod tests;

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Kind {
    Osc,
    Mux,
    Div,
    Mul,
    Add,
    Timer,
    Output,
    Gate,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Node {
    #[serde(skip)]
    id: String,
    kind: Kind,
    #[serde(default)]
    label: String,
    #[serde(default)]
    inputs: Vec<String>,
    #[serde(default)]
    keys: Vec<String>,
    #[serde(default)]
    field: String,
    #[serde(default)]
    lock: String,
    #[serde(default, skip_serializing)]
    legacy_mux: Option<[String; 2]>,
    #[serde(default)]
    values: Vec<Value>,
    #[serde(default)]
    hz: f64,
    #[serde(default)]
    unit: f64,
    #[serde(default)]
    max: f64,
    #[serde(default)]
    ranges: Vec<[f64; 2]>,
    #[serde(default)]
    value_min: f64,
    #[serde(default)]
    value_max: f64,
    #[serde(default)]
    value_step: f64,
    #[serde(default)]
    scale: f64,
    #[serde(default)]
    offset: f64,
    #[serde(default)]
    fit: bool,
    #[serde(default)]
    fit_fine: bool,
    #[serde(default)]
    tune: String,
    #[serde(default)]
    pins: String,
    #[serde(default)]
    bypass: String,
    #[serde(default)]
    solve: bool,
    #[serde(default)]
    follow_oscillator: bool,
    #[serde(default)]
    fallback: Option<String>,
    #[serde(default)]
    required: bool,
    #[serde(skip)]
    parents: Vec<usize>,
}

#[derive(Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Scope {
    #[default]
    Main,
    Partial,
    Reference,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Profile {
    #[serde(default)]
    scope: Scope,
    reference: String,
    #[serde(default)]
    layout: String,
    prefixes: Vec<String>,
    system: String,
    #[serde(default)]
    usb: Option<String>,
    #[serde(default)]
    usb_source: Option<String>,
    defaults: Value,
    #[serde(default)]
    legacy_fixed: BTreeMap<String, Value>,
    nodes: BTreeMap<String, Node>,
}

pub struct ClockGraph {
    id: String,
    profile: Profile,
    layout: Value,
    nodes: Vec<Node>,
    reset: ClockConfig,
}

fn overlay(base: &mut Value, patch: &Value) {
    if let (Some(obj), Some(fields)) = (base.as_object_mut(), patch.as_object()) {
        for (key, value) in fields {
            if value.is_null() {
                obj.remove(key);
            } else {
                overlay(obj.entry(key).or_insert(Value::Null), value);
            }
        }
    } else {
        *base = patch.clone();
    }
}

fn inherit(all: &Value, id: &str, chain: &mut Vec<String>) -> Result<Value, String> {
    if chain.iter().any(|s| s == id) {
        return Err(format!("inheritance cycle at {id}"));
    }
    chain.push(id.into());
    let mut patch = all
        .get(id)
        .cloned()
        .ok_or_else(|| format!("missing profile {id}"))?;
    let parent = patch
        .as_object_mut()
        .ok_or("invalid profile")?
        .remove("extends");
    let mut base = match parent {
        Some(p) => inherit(all, p.as_str().ok_or("invalid extends")?, chain)?,
        None => json!({}),
    };
    overlay(&mut base, &patch);
    Ok(base)
}

fn compile(all: Value, layouts: Value) -> Result<Vec<ClockGraph>, String> {
    let mut graphs = Vec::new();
    let mut prefixes = HashSet::new();
    for (id, raw) in all.as_object().ok_or("missing model library")? {
        let merged = inherit(&all, id, &mut vec![])?;
        if raw.get("prefixes").is_none() {
            continue;
        }
        let mut profile: Profile =
            serde_json::from_value(merged).map_err(|e| format!("{id}: {e}"))?;
        let mut layout = if profile.layout.is_empty() {
            json!({"size":[0,0],"positions":{}})
        } else {
            layouts
                .get(&profile.layout)
                .cloned()
                .ok_or("unknown layout")?
        };
        let mut defaults = serde_json::to_value(ClockConfig::default()).unwrap();
        overlay(&mut defaults, &profile.defaults);
        defaults["profile"] = json!(id);
        let reset = serde_json::from_value(defaults.clone()).map_err(|e| e.to_string())?;
        let mut nodes: Vec<Node> = Vec::new();
        let mut pending = std::mem::take(&mut profile.nodes);
        for name in [&profile.system]
            .into_iter()
            .chain(profile.usb.iter())
            .chain(profile.usb_source.iter())
        {
            if !pending.contains_key(name) {
                return Err(format!("{id}: missing target {name}"));
            }
        }
        let mut fields = HashSet::new();
        while !pending.is_empty() {
            let Some(name) = pending
                .iter()
                .find(|(_, n)| n.inputs.iter().all(|s| nodes.iter().any(|p| &p.id == s)))
                .map(|(k, _)| k.clone())
            else {
                return Err(format!(
                    "{id}: unknown inputs or cycle: {:?}",
                    pending.keys()
                ));
            };
            let mut n = pending.remove(&name).unwrap();
            n.id = name.clone();
            if n.label.is_empty() {
                n.label = name.clone();
            }
            if n.lock.is_empty() {
                n.lock = name.clone();
            }
            if n.unit == 0.0 {
                n.unit = if n.hz > 0.0 && n.hz < 1e6 {
                    1000.0
                } else {
                    1e6
                };
            }
            if n.scale == 0.0 {
                n.scale = 1.0;
            }
            if n.value_step == 0.0 {
                n.value_step = 1.0;
            }
            n.parents = n
                .inputs
                .iter()
                .map(|s| nodes.iter().position(|p| &p.id == s).unwrap())
                .collect();
            let numeric = n.numeric_control();
            let valid = match n.kind {
                Kind::Osc => n.inputs.is_empty() && n.hz > 0.0,
                Kind::Mux => {
                    if n.keys.is_empty() {
                        n.keys = n.inputs.clone();
                    }
                    n.values = n.keys.iter().map(|s| json!(s)).collect();
                    !n.inputs.is_empty() && n.inputs.len() == n.keys.len()
                }
                Kind::Mul | Kind::Div if numeric => {
                    n.parents.len() == 1
                        && n.value_min.is_finite()
                        && n.value_max.is_finite()
                        && n.value_min >= 0.0
                        && n.value_max >= n.value_min
                        && n.value_step.is_finite()
                        && n.value_step > 0.0
                        && n.scale.is_finite()
                        && n.scale > 0.0
                        && n.offset.is_finite()
                        && n.numeric_factor_valid()
                }
                Kind::Mul | Kind::Div => {
                    n.parents.len() == 1
                        && !n.values.is_empty()
                        && n.values.iter().all(|v| v.as_f64().is_some_and(|f| f > 0.0))
                }
                Kind::Add => {
                    n.parents.len() >= 2 && n.field.is_empty() && n.values.is_empty()
                }
                _ => n.parents.len() == 1,
            };
            if matches!(n.kind, Kind::Osc | Kind::Gate) && !n.field.is_empty() {
                n.values = vec![json!(false), json!(true)];
            }
            let unique_field = n.field.is_empty() || fields.insert(n.field.clone());
            let default_ok = if n.field.is_empty() {
                true
            } else if numeric {
                defaults
                    .get(&n.field)
                    .and_then(Value::as_f64)
                    .is_some_and(|v| n.numeric_value_ok(v))
            } else {
                n.values.contains(&defaults[&n.field])
            };
            if !valid
                || n.fallback.as_ref().is_some_and(|k| !n.keys.contains(k))
                || n.values.len() > 1 && n.field.is_empty()
                || !unique_field
                || !default_ok
                || !n.tune.is_empty() && !defaults[&n.tune].is_number()
                || !n.bypass.is_empty()
                    && (n.kind != Kind::Div || !nodes[n.parents[0]].inputs.contains(&n.bypass))
            {
                return Err(format!("{id}: invalid control or default for {name}"));
            }
            nodes.push(n);
        }
        // An explicit layout can be inherited. Unplaced nodes use dependency columns.
        let mut depth = Vec::<usize>::new();
        let mut rows = vec![0; nodes.len() + 1];
        for n in &nodes {
            let col = n.parents.iter().map(|p| depth[*p] + 1).max().unwrap_or(0);
            depth.push(col);
            if layout["positions"][&n.id].is_null() {
                let (x, y) = (90 + col * 196, 86 + rows[col] * 156);
                layout["positions"][&n.id] = json!([x, y]);
                for (axis, needed) in [x + 100, y + 88].into_iter().enumerate() {
                    let old = layout["size"][axis].as_u64().unwrap_or(0);
                    layout["size"][axis] = json!(old.max(needed as u64));
                }
            }
            rows[col] += 1;
        }
        for prefix in &profile.prefixes {
            if prefix.is_empty() || !prefixes.insert(prefix.clone()) {
                return Err(format!("duplicate or empty prefix {prefix}"));
            }
        }
        graphs.push(ClockGraph {
            id: id.clone(),
            profile,
            layout,
            nodes,
            reset,
        });
    }
    Ok(graphs)
}

struct Registry {
    profiles: Vec<ClockGraph>,
    exact: BTreeMap<String, usize>,
    prefixes: Vec<(String, usize)>,
}

fn registry() -> &'static Registry {
    static LIBRARY: OnceLock<Registry> = OnceLock::new();
    LIBRARY.get_or_init(|| {
        let mut all: Value =
            serde_json::from_str(include_str!("../../clock-models/models.json")).unwrap();
        let mut imported: Value =
            serde_json::from_str(include_str!("../../clock-models/generated.json")).unwrap();
        for (id, raw) in imported["profiles"].as_object_mut().unwrap() {
            assert!(all.get(id).is_none(), "duplicate profile {id}");
            raw["prefixes"] = json!([]);
            all[id] = raw.take();
        }
        let profiles = compile(
            all,
            serde_json::from_str(include_str!("../../clock-models/layouts.json")).unwrap(),
        )
        .expect("invalid embedded clock profiles");
        let ids: BTreeMap<_, _> = profiles
            .iter()
            .enumerate()
            .map(|(i, g)| (g.id.as_str(), i))
            .collect();
        let exact = imported["parts"]
            .as_object()
            .unwrap()
            .iter()
            .map(|(part, id)| (part.clone(), ids[id.as_str().unwrap()]))
            .collect();
        let mut prefixes: Vec<_> = profiles
            .iter()
            .enumerate()
            .flat_map(|(i, g)| g.profile.prefixes.iter().map(move |p| (p.clone(), i)))
            .collect();
        prefixes.sort_by_key(|(p, _)| std::cmp::Reverse(p.len()));
        Registry {
            profiles,
            exact,
            prefixes,
        }
    })
}

fn lookup(part: &str, mcu: Option<&str>) -> Option<&'static ClockGraph> {
    let index = registry();
    let chip = mcu.unwrap_or(part);
    let id = index
        .prefixes
        .iter()
        .find(|(p, _)| chip.starts_with(p))
        .map(|(_, i)| i)
        .or_else(|| index.exact.get(chip))?;
    Some(&index.profiles[*id])
}

pub fn for_device(d: &DeviceDefinition) -> Option<&'static ClockGraph> {
    lookup(&d.part_number, d.internal_mcu.as_deref())
}

pub fn model(part: &str, mcu: Option<&str>) -> ClockModel {
    match lookup(part, mcu).map(|g| &g.profile.scope) {
        Some(Scope::Main) => ClockModel::Graph,
        Some(Scope::Partial) => ClockModel::PartialGraph,
        Some(Scope::Reference) => ClockModel::Reference,
        None => ClockModel::Generic,
    }
}

#[derive(Clone, Copy, Default)]
struct Sample {
    choice: usize,
    hz: f64,
    parent: Option<usize>,
    factor: f64,
    bypass: bool,
}

impl Node {
    fn lock_key(&self, c: &ClockConfig) -> &String {
        if let Some([_, key]) = &self.legacy_mux {
            if c.locked_nodes.contains(key) {
                return key;
            }
        }
        &self.lock
    }

    fn conflicting_locks(&self, c: &ClockConfig) -> bool {
        self.legacy_mux.as_ref().is_some_and(|[field, key]| {
            c.locked_nodes.contains(key) && c.locked_nodes.contains(&self.lock)
                && c.extra.get(field) != c.extra.get(&self.field)
        })
    }

    fn sync_alias(&self, data: &mut Value) {
        if let Some([field, _]) = &self.legacy_mux {
            if data.get(field).is_some() {
                data[field] = data[&self.field].clone();
            }
        }
    }

    fn numeric_control(&self) -> bool {
        !self.field.is_empty()
            && self.values.is_empty()
            && matches!(self.kind, Kind::Mul | Kind::Div)
            && self.value_max > 0.0
    }

    fn effective_factor(&self, raw: f64) -> f64 {
        raw * (if self.scale == 0.0 { 1.0 } else { self.scale }) + self.offset
    }

    fn numeric_value_ok(&self, raw: f64) -> bool {
        if !raw.is_finite()
            || raw < self.value_min - 1e-9
            || raw > self.value_max + 1e-9
        {
            return false;
        }
        let steps = (raw - self.value_min) / self.value_step;
        (steps - steps.round()).abs() <= 1e-6
    }

    fn numeric_factor_valid(&self) -> bool {
        let low = self.effective_factor(self.value_min);
        let high = self.effective_factor(self.value_max);
        if low > high {
            return false;
        }
        match self.kind {
            Kind::Div => low > 0.0,
            Kind::Mul => low >= 0.0,
            _ => true,
        }
    }

    fn numeric_value_json(&self, raw: f64) -> Value {
        if raw.fract().abs() < 1e-9 && raw >= 0.0 && raw <= u64::MAX as f64 {
            json!(raw.round() as u64)
        } else {
            json!(raw)
        }
    }

    fn sample_with(
        &self,
        index: usize,
        raw: Option<f64>,
        hz: f64,
        prev: &[Sample],
        nodes: &[Node],
    ) -> Sample {
        let parent = self
            .parents
            .get(if self.kind == Kind::Mux { index } else { 0 })
            .copied();
        let input = parent.map(|i| prev[i]).unwrap_or_default();
        let bypass =
            !self.bypass.is_empty() && input.parent.is_some_and(|i| nodes[i].id == self.bypass);
        let value = self.values.get(index);
        let factor = raw
            .map(|r| self.effective_factor(r))
            .or_else(|| value.and_then(Value::as_f64))
            .unwrap_or(1.0);
        let out = match self.kind {
            Kind::Osc if value.and_then(Value::as_bool) == Some(false) => 0.0,
            Kind::Osc => hz,
            Kind::Gate if value.and_then(Value::as_bool) == Some(false) => 0.0,
            Kind::Mul => input.hz * factor,
            Kind::Div if !bypass => input.hz / factor,
            Kind::Add => self.parents.iter().map(|&p| prev[p].hz).sum(),
            Kind::Timer if input.factor > 1.0 => input.hz * 2.0,
            _ => input.hz,
        };
        Sample {
            choice: index,
            hz: out,
            parent,
            factor,
            bypass,
        }
    }

    fn sample(&self, index: usize, hz: f64, prev: &[Sample], nodes: &[Node]) -> Sample {
        self.sample_with(index, None, hz, prev, nodes)
    }

    fn valid(&self, s: Sample) -> bool {
        s.hz.is_finite()
            && s.hz >= 0.0
            && (self.max == 0.0 || s.hz <= self.max)
            && (s.bypass
                || self.ranges.is_empty()
                || self
                    .ranges
                    .iter()
                    .any(|[lo, hi]| (*lo..=*hi).contains(&s.hz)))
    }

    fn oscillator_hz(&self, data: &Value) -> f64 {
        if self.tune.is_empty() {
            self.hz
        } else {
            data[&self.tune].as_f64().unwrap_or(0.0) * self.unit
        }
    }

    fn pins<'a>(&self, spec: &'a ClockSpec) -> &'a [String] {
        match self.pins.as_str() {
            "OSC_HSE" => &spec.hse_pins,
            "OSC_LSE" => &spec.lse_pins,
            _ => &[],
        }
    }

    fn conflicts(&self, spec: &ClockSpec, p: &ProjectFile) -> Vec<String> {
        self.pins(spec)
            .iter()
            .filter(|pin| {
                p.pin_assignments.get(*pin).is_some_and(|a| {
                    (a.category != "idle" || a.signal.is_some())
                        && !(a.category == "crystal"
                            && a.peripheral_instance.as_deref() == Some(self.pins.as_str()))
                })
            })
            .cloned()
            .collect()
    }
}

fn usb_used(p: &ProjectFile) -> bool {
    p.requirements
        .iter()
        .any(|r| r.peripheral_type.starts_with("USB"))
        || p.pin_assignments.values().any(|a| {
            a.peripheral_type
                .as_deref()
                .is_some_and(|s| s.starts_with("USB"))
        })
}

fn issue(id: &str, title: &str, pin: Option<String>) -> ValidationIssue {
    ValidationIssue {
        id: format!("clk-{id}-{}", pin.as_deref().unwrap_or(title)),
        severity: "error".into(),
        source: "clock".into(),
        title: title.into(),
        detail: String::new(),
        target_pin_id: pin,
        target_clock_node: Some(id.into()),
        requirement_id: None,
        suggestion: None,
    }
}

impl ClockGraph {
    pub fn reset(&self) -> ClockConfig {
        self.reset.clone()
    }

    fn data(&self, c: &ClockConfig) -> Value {
        let mut data = serde_json::to_value(&self.reset).unwrap();
        overlay(&mut data, &serde_json::to_value(c).unwrap());
        for n in &self.nodes {
            if let Some([field, lock]) = &n.legacy_mux {
                if c.locked_nodes.contains(lock) && !c.locked_nodes.contains(&n.lock) {
                    data[&n.field] = data[field].clone();
                }
            }
        }
        data
    }

    fn index(&self, id: &str) -> Option<usize> {
        self.nodes.iter().position(|n| n.id == id)
    }

    fn path(&self, samples: &[Sample], i: usize) -> Vec<String> {
        let mut path = Vec::new();
        self.push_path(samples, i, &mut path);
        path
    }

    fn push_path(&self, samples: &[Sample], i: usize, path: &mut Vec<String>) {
        let node = &self.nodes[i];
        if node.kind == Kind::Add {
            for &parent in &node.parents {
                path.push(self.nodes[parent].id.clone());
                self.push_path(samples, parent, path);
            }
        } else if let Some(parent) = samples[i].parent {
            path.push(self.nodes[parent].id.clone());
            self.push_path(samples, parent, path);
        }
    }

    fn usb_ok(&self, samples: &[Sample], i: usize) -> bool {
        (samples[i].hz - 48e6).abs() < 0.01
            && self
                .profile
                .usb_source
                .as_ref()
                .is_none_or(|source| self.path(samples, i).contains(source))
    }

    pub fn edit(&self, c: &ClockConfig, field: &str, value: Value) -> Result<ClockConfig, String> {
        let changed = self
            .nodes
            .iter()
            .find(|n| !field.is_empty() && (n.field == field || n.tune == field))
            .ok_or("未知时钟参数")?;
        if c.locked_nodes.contains(changed.lock_key(c)) {
            return Err(format!("{} 已锁定", changed.label));
        }
        let mut value = value;
        if changed.tune == field {
            if !value.as_f64().is_some_and(|v| v.is_finite() && v > 0.0) {
                return Err("晶振频率必须大于零".into());
            }
        } else if changed.numeric_control() {
            let raw = value
                .as_f64()
                .filter(|v| changed.numeric_value_ok(*v))
                .ok_or("不支持该时钟参数")?;
            value = changed.numeric_value_json(raw);
        } else if !changed.values.contains(&value) {
            return Err("不支持该时钟参数".into());
        }
        if self.nodes.iter().any(|n| n.conflicting_locks(c)) {
            return Err("共享时钟源的锁定值冲突，请先解锁。".into());
        }
        let mut data = self.data(c);
        data[field] = value;
        // Synchronize oscillators with muxes that select them on enable.
        for mux in self.nodes.iter().filter(|n| n.follow_oscillator) {
            for (i, &parent) in mux.parents.iter().enumerate() {
                let osc = &self.nodes[parent];
                if osc.kind != Kind::Osc || osc.field.is_empty() {
                    continue;
                }
                if field == mux.field {
                    if c.locked_nodes.contains(&osc.lock)
                        && data[&osc.field] != json!(data[field] == mux.values[i])
                    {
                        return Err(format!("{} 已锁定", osc.label));
                    }
                    data[&osc.field] = json!(data[field] == mux.values[i]);
                } else if field == osc.field {
                    if c.locked_nodes.contains(mux.lock_key(c)) {
                        return Err(format!("{} 已锁定", mux.label));
                    }
                    data[&mux.field] = if data[field] == true {
                        mux.values[i].clone()
                    } else {
                        mux.values.last().unwrap().clone()
                    };
                }
            }
        }
        let mut samples = vec![];
        for n in &self.nodes {
            let raw = if n.numeric_control() {
                data[&n.field].as_f64()
            } else {
                None
            };
            let idx = if raw.is_some() {
                0
            } else {
                n.values
                    .iter()
                    .position(|v| *v == data[&n.field])
                    .unwrap_or(0)
            };
            let hz = n.oscillator_hz(&data);
            let mut sample = n.sample_with(idx, raw, hz, &samples, &self.nodes);
            if changed.kind == Kind::Osc && data[field] == false && sample.hz == 0.0 {
                if let Some(fallback) = &n.fallback {
                    if c.locked_nodes.contains(n.lock_key(c)) {
                        return Err(format!("{} 已锁定，请先解锁。", n.label));
                    }
                    let alternative = n
                        .keys
                        .iter()
                        .position(|key| key == fallback)
                        .ok_or("缺少备用时钟源")?;
                    sample = n.sample(alternative, hz, &samples, &self.nodes);
                    data[&n.field] = json!(fallback);
                }
            }
            // A shared divider may have disjoint legal ranges for different inputs.
            if !n.bypass.is_empty() && !n.valid(sample) && !sample.bypass && n.field != field {
                if c.locked_nodes.contains(n.lock_key(c)) {
                    return Err(format!("{} 分频已锁定，当前时钟源不可用", n.label));
                }
                if let Some((i, s)) = (0..n.values.len())
                    .map(|i| (i, n.sample(i, hz, &samples, &self.nodes)))
                    .find(|(_, s)| n.valid(*s))
                {
                    data[&n.field] = n.values[i].clone();
                    sample = s;
                }
            }
            n.sync_alias(&mut data);
            samples.push(sample);
        }
        let system = self.index(&self.profile.system).unwrap();
        if samples[system].hz > 0.0
            && (changed.id == self.profile.system
                || self.path(&samples, system).contains(&changed.id))
        {
            data["target_sysclk_mhz"] = json!(samples[system].hz / 1e6);
        }
        // Explicit legacy migration only happens on reset or solve.
        if !c.extra.contains_key("profile") {
            data.as_object_mut().unwrap().remove("profile");
        }
        serde_json::from_value(data).map_err(|e| e.to_string())
    }

    pub fn evaluate(&self, d: &DeviceDefinition, p: &ProjectFile) -> ClockEvaluation {
        let spec = d.clock_spec.as_ref();
        let c = &p.clock_config;
        let data = self.data(c);
        let mut samples = Vec::new();
        let mut nodes = Vec::new();
        let mut issues = vec![];
        let mut hse_pin_conflicts = Vec::new();
        let mut affected_if_hse_disabled = vec![];
        let mut controls = vec![];
        let usb = usb_used(p);
        let usb_id = self.profile.usb.as_deref();
        for (i, n) in self.nodes.iter().enumerate() {
            let mut errors = vec![];
            if n.conflicting_locks(c) {
                errors.push("共享时钟源的锁定值冲突，请先解锁。".into());
            }
            let field = &data[&n.field];
            let numeric = n.numeric_control();
            let index = if numeric {
                None
            } else {
                n.values.iter().position(|v| v == field)
            };
            let raw = if numeric {
                let parsed = field.as_f64();
                if !parsed.is_some_and(|v| n.numeric_value_ok(v)) {
                    errors.push(format!(
                        "{} 的参数 {} 无效，请自动求解或重置",
                        n.label, field
                    ));
                }
                Some(parsed.filter(|v| n.numeric_value_ok(*v)).unwrap_or(n.value_min))
            } else {
                None
            };
            if !n.field.is_empty() && !numeric && index.is_none() {
                errors.push(format!(
                    "{} 的参数 {} 无效，请自动求解或重置",
                    n.label, field
                ));
            }
            let hz = n.oscillator_hz(&data);
            let s = n.sample_with(index.unwrap_or(0), raw, hz, &samples, &self.nodes);
            let mut allowed = vec![];
            for (j, v) in n.values.iter().enumerate() {
                let candidate = n.sample(j, hz, &samples, &self.nodes);
                if matches!(n.kind, Kind::Osc | Kind::Gate)
                    || n.follow_oscillator
                    || (candidate.hz > 0.0 && n.valid(candidate))
                    || s.hz == 0.0
                {
                    allowed.push(v);
                }
            }
            samples.push(s);
            let path = self.path(&samples, i);
            let off = s.hz == 0.0;
            let target = c.targets_hz.get(&n.id).copied();
            let is_usb = usb_id == Some(&n.id);
            let required =
                n.id == self.profile.system || target.is_some() || (is_usb && usb) || n.required;
            if (!off || required) && (!n.valid(s) || off) {
                errors.push(format!("{} 时钟源未启用或频率超出允许范围", n.label));
            }
            if target.is_some_and(|t| (t - s.hz).abs() > 0.01) {
                errors.push(format!("{} 未达到指定频率", n.label));
            }
            let usb_wrong = is_usb && !self.usb_ok(&samples, i);
            if usb_wrong && usb {
                errors.push("USB 需要指定的时钟源和 48 MHz 输出".into());
            }
            let conflicts = spec.map(|s| n.conflicts(s, p)).unwrap_or_default();
            for pin in &conflicts {
                let msg = format!("{} 晶振引脚 {pin} 已被占用", n.id);
                if n.pins == "OSC_HSE" {
                    hse_pin_conflicts.push(msg.clone());
                }
                if !off {
                    issues.push(issue(&n.id, &msg, Some(pin.clone())));
                }
            }
            if path.iter().any(|s| s == "HSE") && (required || n.id == self.profile.system) {
                affected_if_hse_disabled.push(n.label.clone());
            }
            for e in &errors {
                issues.push(issue(&n.id, e, None));
            }
            let status = if !errors.is_empty() || !off && !conflicts.is_empty() {
                "error"
            } else if off {
                "disabled"
            } else if usb_wrong {
                "warning"
            } else {
                "ok"
            };
            let desired = target.or_else(|| is_usb.then_some(48e6));
            nodes.push(ClockNodeEval {
                id: n.id.clone(),
                label: n.label.clone(),
                freq_mhz: s.hz / 1e6,
                min_mhz: n.ranges.first().map(|r| r[0] / 1e6),
                max_mhz: (n.max > 0.0).then_some(n.max / 1e6),
                target_mhz: desired.map(|t| t / 1e6),
                deviation_pct: desired.filter(|t| *t > 0.0).map(|t| (s.hz - t) * 100.0 / t),
                status: status.into(),
                reason: errors.first().cloned(),
                upstream: path,
            });
            let mut view = json!(n);
            view["id"] = json!(n.id);
            view["lock"] = json!(n.lock_key(c));
            view["value"] = field.clone();
            view["allowed"] = json!(allowed);
            view["bypassed"] = json!(s.bypass);
            view["pin_ids"] = json!(spec.map(|s| n.pins(s)).unwrap_or_default());
            controls.push(view);
        }
        if usb && usb_id.is_none() && self.profile.scope != Scope::Reference {
            let mut msg = issue(
                &self.profile.system,
                "该路径未验证 USB 时钟，请核对器件手册",
                None,
            );
            msg.severity = "warning".into();
            issues.push(msg);
        }
        for id in c.targets_hz.keys() {
            if self.index(id).is_none() {
                issues.push(issue(id, "该型号没有此目标时钟", None));
            }
        }
        if self.profile.prefixes.is_empty()
            && !c.extra.contains_key("profile")
            && self.profile.scope != Scope::Reference
        {
            let mut migration = issue(
                &self.profile.system,
                "旧工程沿用原有字段，新增参数使用模型默认值，请核对或重新求解",
                None,
            );
            migration.severity = "warning".into();
            issues.push(migration);
        }
        if !c.extra.contains_key("profile")
            && self.profile.legacy_fixed.iter().any(|(k, v)| data[k] != *v)
        {
            issues.push(issue(
                &self.profile.system,
                "旧工程使用通用 PLL 分频参数，请自动求解或重置后核对主频",
                None,
            ));
        }
        let graph = json!({"id":self.id,"scope":self.profile.scope,"reference":self.profile.reference,"system":self.profile.system,
          "usb":self.profile.usb,"layout":self.layout,"controls":controls,"reset":self.reset});
        ClockEvaluation {
            coverage: d.coverage.clock_tree.clone(),
            graph: Some(graph),
            nodes,
            issues,
            hse_pin_conflicts,
            affected_if_hse_disabled,
        }
    }
}
