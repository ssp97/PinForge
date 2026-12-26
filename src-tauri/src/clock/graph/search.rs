use super::*;

// Search in dependency order, pruning at the first invalid node. No register
// combinations are materialized. Ties favor fewer changes, then lower divisors.
struct Search<'a> {
    graph: &'a ClockGraph,
    choices: Vec<Vec<usize>>,
    current: Vec<Option<usize>>,
    hz: Vec<f64>,
    system: usize,
    usb: Option<usize>,
    target: f64,
    tolerance: f64,
    targets: Vec<Option<f64>>,
    samples: Vec<Sample>,
    selected: Vec<usize>,
    best: Option<(f64, usize, Vec<usize>, Vec<Sample>)>,
}

impl Search<'_> {
    fn visit(&mut self, i: usize, changed: usize, delta: f64) {
        if let Some((error, cost, _, _)) = &self.best {
            if delta > *error || (delta == *error && changed >= *cost) {
                return;
            }
        }
        if i == self.graph.nodes.len() {
            self.best = Some((delta, changed, self.selected.clone(), self.samples.clone()));
            return;
        }
        let n = &self.graph.nodes[i];
        for k in 0..self.choices[i].len() {
            let j = self.choices[i][k];
            let s = n.sample(j, self.hz[i], &self.samples, &self.graph.nodes);
            if s.bypass && k > 0 {
                break;
            }
            if n.follow_oscillator
                && n.parents.iter().any(|&p| {
                    !self.graph.nodes[p].field.is_empty()
                        && (self.samples[p].hz > 0.0) != (s.parent == Some(p))
                })
            {
                continue;
            }
            if s.hz == 0.0 && (i == self.system || n.required || self.targets[i].is_some()) {
                continue;
            }
            if s.hz != 0.0 && !n.valid(s) {
                continue;
            }
            if self.targets[i].is_some_and(|t| (s.hz - t).abs() > 0.01) {
                continue;
            }
            let error = if i == self.system {
                (s.hz - self.target).abs()
            } else {
                delta
            };
            if error > self.tolerance {
                continue;
            }
            self.samples[i] = s;
            if Some(i) == self.usb && !self.graph.usb_ok(&self.samples, i) {
                continue;
            }
            self.selected[i] = j;
            let edit = !n.field.is_empty() && self.current[i] != Some(j);
            self.visit(i + 1, changed + usize::from(edit), error);
        }
    }
}

impl ClockGraph {
    pub fn solve(
        &self,
        c: &ClockConfig,
        require_usb: bool,
        context: Option<(&DeviceDefinition, &ProjectFile)>,
    ) -> ClockSolveResult {
        let failed = |message: String| ClockSolveResult {
            found: false,
            config: c.clone(),
            actual_sysclk_mhz: 0.0,
            actual_usb_mhz: None,
            changes: vec![],
            message,
        };
        let data = self.data(c);
        let system = self.index(&self.profile.system).unwrap();
        let usb = self.profile.usb.as_ref().and_then(|s| self.index(s));
        let need_usb = require_usb || context.is_some_and(|(_, p)| usb_used(p));
        if need_usb && usb.is_none() {
            return failed("该封装没有 USB 时钟。".into());
        }
        let target = c.target_sysclk_mhz * 1e6;
        if target <= 0.0 || !target.is_finite() {
            return failed("主频目标必须大于零。".into());
        }
        let count = self.nodes.len();
        let mut targets = vec![None; count];
        for (id, &hz) in &c.targets_hz {
            let Some(i) = self.index(id) else {
                return failed(format!("该型号没有 {id} 时钟。"));
            };
            if hz <= 0.0 || !hz.is_finite() {
                return failed(format!("{id} 目标频率必须大于零。"));
            }
            targets[i] = Some(hz);
        }
        let mut search = Search {
            graph: self,
            choices: vec![],
            current: vec![],
            hz: vec![],
            system,
            usb: usb.filter(|_| need_usb),
            target,
            tolerance: target * c.target_tolerance_pct.max(0.0) / 100.0,
            targets,
            samples: vec![Sample::default(); count],
            selected: vec![0; count],
            best: None,
        };
        let mut blocked = vec![];
        for n in &self.nodes {
            let current = n.values.iter().position(|v| *v == data[&n.field]);
            let locked = c.locked_nodes.contains(&n.lock);
            let mut choices = if n.field.is_empty() {
                vec![0]
            } else if locked || !n.solve {
                current.into_iter().collect()
            } else {
                (0..n.values.len()).collect::<Vec<_>>()
            };
            choices.sort_by_key(|i| Some(*i) != current);
            if let Some((d, p)) = context {
                if !n.pins.is_empty() {
                    let pins = n.conflicts(d.clock_spec.as_ref().unwrap(), p);
                    if !pins.is_empty() {
                        choices.retain(|i| n.values[*i] == false);
                        blocked.extend(pins);
                    }
                }
            }
            if choices.is_empty() {
                return failed(format!(
                    "{} 没有可用配置，请检查锁定参数和晶振引脚 {}",
                    n.label,
                    blocked.join(" / ")
                ));
            }
            search.choices.push(choices);
            search.current.push(current);
            search.hz.push(n.oscillator_hz(&data));
        }
        search.visit(0, 0, 0.0);
        let Some((_, _, values, samples)) = search.best else {
            let mut reasons = vec![format!("主频 {} MHz", c.target_sysclk_mhz)];
            if need_usb {
                reasons.push("USB 48 MHz".into());
            }
            for (name, hz) in &c.targets_hz {
                reasons.push(format!("{name} {hz} Hz"));
            }
            if !blocked.is_empty() {
                reasons.push(format!("引脚已占用 {}", blocked.join(" / ")));
            }
            if !c.locked_nodes.is_empty() {
                reasons.push(format!("已锁定 {}", c.locked_nodes.join(" / ")));
            }
            return failed(format!(
                "没有符合以下条件的时钟组合：{}。",
                reasons.join("，")
            ));
        };
        let mut next = data;
        let mut changes = vec![];
        for (i, n) in self.nodes.iter().enumerate() {
            if n.field.is_empty() {
                continue;
            }
            let value = &n.values[values[i]];
            if next[&n.field] != *value {
                changes.push(format!("{}：{} → {}", n.label, next[&n.field], value));
                next[&n.field] = value.clone();
            }
        }
        next["profile"] = json!(self.id);
        // Retire old generic PLL fields that are fixed in this profile.
        for (key, v) in self.profile.defaults.as_object().unwrap() {
            if !self.nodes.iter().any(|n| n.field == *key || n.tune == *key)
                && key != "target_sysclk_mhz"
            {
                next[key] = v.clone();
            }
        }
        let config = match serde_json::from_value(next) {
            Ok(c) => c,
            Err(e) => return failed(e.to_string()),
        };
        let actual_sysclk_mhz = samples[system].hz / 1e6;
        let actual_usb_mhz = usb.map(|i| samples[i].hz / 1e6);
        if changes.is_empty() {
            changes.push("保留当前时钟源与分频设置".into());
        }
        let mut message = format!("{} = {:.6} MHz", self.profile.system, actual_sysclk_mhz);
        if let Some(freq) = actual_usb_mhz {
            message.push_str(&format!("，USB = {freq} MHz"));
        }
        ClockSolveResult {
            found: true,
            config,
            actual_sysclk_mhz,
            actual_usb_mhz,
            changes,
            message,
        }
    }
}
