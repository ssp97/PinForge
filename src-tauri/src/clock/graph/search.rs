use super::*;

#[derive(Clone, Copy)]
struct FitVar {
    index: usize,
    min: f64,
    max: f64,
    step: f64,
}

#[derive(Clone, Copy)]
struct Score {
    violation: f64,
    target: f64,
    sys: f64,
}

fn score_better(a: Score, b: Score) -> bool {
    const EPS: f64 = 1e-12;
    if a.violation != b.violation {
        return a.violation < b.violation;
    }
    if (a.target - b.target).abs() > EPS {
        a.target < b.target
    } else {
        a.sys < b.sys - EPS
    }
}

fn score_zero(score: Score) -> bool {
    score.violation == 0.0 && score.target.abs() <= 1e-12 && score.sys.abs() <= 1e-12
}

// Search in dependency order, pruning at the first invalid node. No register
// combinations are materialized. Ties favor fewer changes, then lower divisors.
struct Search<'a> {
    graph: &'a ClockGraph,
    order: Vec<usize>,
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
    raws: Vec<Option<f64>>,
    demand: Vec<usize>,
    fit_vars: Vec<FitVar>,
    best: Option<(f64, usize, Vec<usize>, Vec<Sample>, Vec<Option<f64>>)>,
}

impl Search<'_> {
    fn node_sample(&self, i: usize, j: usize, raw: Option<f64>) -> Sample {
        let n = &self.graph.nodes[i];
        if let Some(raw) = raw {
            n.sample_with(j, Some(raw), self.hz[i], &self.samples, &self.graph.nodes)
        } else {
            n.sample(j, self.hz[i], &self.samples, &self.graph.nodes)
        }
    }

    fn eval_state(&self, raws: &[Option<f64>], selected: &[usize]) -> Option<(Vec<Sample>, Score)> {
        let count = self.graph.nodes.len();
        let mut samples = vec![Sample::default(); count];
        let mut violation = 0.0;
        for (i, n) in self.graph.nodes.iter().enumerate() {
            let raw = if n.numeric_control() {
                Some(raws[i].unwrap_or(n.value_min))
            } else {
                None
            };
            let mut s = n.sample_with(selected[i], raw, self.hz[i], &samples, &self.graph.nodes);
            // Raising the PLL can overclock a bus which has no explicit target.
            // Pick a legal divider locally instead of enumerating all APB combinations.
            if self.demand[i] == 0 && n.kind == Kind::Div && raw.is_none() && !n.valid(s) {
                if let Some(valid) = self.choices[i]
                    .iter()
                    .map(|&j| n.sample(j, self.hz[i], &samples, &self.graph.nodes))
                    .find(|candidate| n.valid(*candidate))
                {
                    s = valid;
                }
            }
            if !s.hz.is_finite() || s.hz < 0.0 {
                return None;
            }
            let required =
                i == self.system || self.targets[i].is_some() || Some(i) == self.usb || n.required;
            if required && s.hz == 0.0 {
                return None;
            }
            // A nonzero but out-of-range starting frequency can be repaired.
            // Keep the distance to the legal band until the final hard check.
            if s.hz != 0.0 && !n.valid(s) {
                if n.max > 0.0 {
                    violation += (s.hz / n.max - 1.0).max(0.0);
                }
                if !s.bypass && !n.ranges.is_empty() {
                    violation += n
                        .ranges
                        .iter()
                        .map(|[lo, hi]| (s.hz - s.hz.clamp(*lo, *hi)).abs() / hi.max(1.0))
                        .fold(f64::INFINITY, f64::min);
                }
            }
            samples[i] = s;
        }
        let mut target_error = 0.0;
        for (i, target) in self.targets.iter().enumerate() {
            let Some(target) = target else { continue };
            target_error += (samples[i].hz - *target).abs() / target.max(1.0);
        }
        if let Some(usb) = self.usb {
            target_error += (samples[usb].hz - 48e6).abs() / 48e6;
        }
        let system_error = (samples[self.system].hz - self.target).abs() / self.target.max(1.0);
        Some((
            samples,
            Score {
                violation,
                target: target_error,
                sys: system_error,
            },
        ))
    }

    fn active_mask(&self) -> Vec<bool> {
        let count = self.graph.nodes.len();
        let mut active = vec![false; count];
        fn mark(graph: &ClockGraph, samples: &[Sample], i: usize, active: &mut [bool]) {
            if active[i] {
                return;
            }
            active[i] = true;
            let node = &graph.nodes[i];
            if node.kind == Kind::Add {
                for &p in &node.parents {
                    mark(graph, samples, p, active);
                }
            } else if let Some(p) = samples[i].parent {
                mark(graph, samples, p, active);
            }
        }
        for (i, node) in self.graph.nodes.iter().enumerate() {
            if i == self.system
                || Some(i) == self.usb
                || self.targets[i].is_some()
                || node.required
                || self.samples[i].hz > 0.0 && !node.valid(self.samples[i])
            {
                mark(self.graph, &self.samples, i, &mut active);
            }
        }
        active
    }

    fn snap(&self, var: FitVar, value: f64, mode: i8) -> f64 {
        let span = (var.max - var.min).max(0.0);
        let max_q = (span / var.step + 1e-9).floor().max(0.0);
        let q = (value - var.min) / var.step;
        let q = match mode {
            -1 => q.floor(),
            1 => q.ceil(),
            _ => q.round(),
        }
        .clamp(0.0, max_q);
        var.min + q * var.step
    }

    fn eval_var(&self, base: &[Option<f64>], var: FitVar, value: f64) -> Option<Score> {
        let mut state = base.to_vec();
        state[var.index] = Some(value);
        self.eval_state(&state, &self.selected)
            .map(|(_, score)| score)
    }

    fn refine_var(&self, base: &[Option<f64>], var: FitVar, current: f64) -> Option<(f64, Score)> {
        if var.max <= var.min {
            return self.eval_var(base, var, current).map(|s| (current, s));
        }
        let span = var.max - var.min;
        let mut grid = Vec::with_capacity(57);
        for k in 0..=48 {
            grid.push(var.min + span * (k as f64) / 48.0);
        }
        grid.push(current.clamp(var.min, var.max));
        grid.push(var.min);
        grid.push(var.max);
        grid.sort_by(|a, b| a.partial_cmp(b).unwrap());
        grid.dedup_by(|a, b| (*a - *b).abs() <= 1e-9);
        let mut points = Vec::with_capacity(grid.len());
        let mut best: Option<(f64, Score)> = None;
        for x in grid {
            let score = self.eval_var(base, var, x);
            points.push((x, score));
            if let Some(score) = score {
                if best.is_none_or(|(_, b)| score_better(score, b)) {
                    best = Some((x, score));
                }
            }
        }
        let (mut best_x, mut best_score) = best?;
        let best_pos = points
            .iter()
            .position(|(x, _)| (*x - best_x).abs() <= 1e-12)
            .unwrap_or(0);
        let left = points[..best_pos]
            .iter()
            .rev()
            .find_map(|(x, score)| score.map(|_| *x))
            .unwrap_or(best_x);
        let right = points[best_pos + 1..]
            .iter()
            .find_map(|(x, score)| score.map(|_| *x))
            .unwrap_or(best_x);
        if right - left > 1e-7 {
            let mut lo = left;
            let mut hi = right;
            for _ in 0..34 {
                let m1 = lo + (hi - lo) / 3.0;
                let m2 = hi - (hi - lo) / 3.0;
                let s1 = self.eval_var(base, var, m1);
                let s2 = self.eval_var(base, var, m2);
                match (s1, s2) {
                    (Some(a), Some(b)) => {
                        if score_better(b, a) {
                            lo = m1;
                        } else {
                            hi = m2;
                        }
                    }
                    (Some(_), None) => hi = m2,
                    (None, Some(_)) => lo = m1,
                    (None, None) => break,
                }
            }
            for x in [lo, hi, (lo + hi) * 0.5] {
                if let Some(score) = self.eval_var(base, var, x) {
                    if score_better(score, best_score) {
                        best_x = x;
                        best_score = score;
                    }
                }
            }
        }
        Some((best_x, best_score))
    }

    fn project_grid(
        &self,
        continuous: &[Option<f64>],
        vars: &[FitVar],
        mode: i8,
    ) -> Option<Vec<Option<f64>>> {
        let mut state = continuous.to_vec();
        for var in vars {
            let current = state[var.index].unwrap_or(var.min);
            let options = [
                self.snap(*var, current, mode),
                self.snap(*var, current, -1),
                self.snap(*var, current, 1),
            ];
            let mut chosen: Option<(Vec<Option<f64>>, Score)> = None;
            for value in options {
                let mut trial = state.clone();
                trial[var.index] = Some(value);
                if let Some((_, score)) = self.eval_state(&trial, &self.selected) {
                    if chosen.as_ref().is_none_or(|(_, b)| score_better(score, *b)) {
                        chosen = Some((trial, score));
                    }
                }
            }
            state = chosen?.0;
        }
        Some(state)
    }

    fn grid_optimize(
        &self,
        continuous: &[Option<f64>],
        vars: &[FitVar],
    ) -> Option<(Vec<Option<f64>>, Vec<Sample>, Score)> {
        let mut best: Option<(Vec<Option<f64>>, Vec<Sample>, Score)> = None;
        for mode in [0, -1, 1] {
            let Some(mut state) = self.project_grid(continuous, vars, mode) else {
                continue;
            };
            for _ in 0..4 {
                let mut changed = false;
                for var in vars {
                    let center =
                        continuous[var.index].unwrap_or(state[var.index].unwrap_or(var.min));
                    let current = state[var.index].unwrap_or(center);
                    let max_q = ((var.max - var.min) / var.step + 1e-9).floor().max(0.0);
                    let center_q = ((center - var.min) / var.step).round().clamp(0.0, max_q);
                    let current_q = ((current - var.min) / var.step).round().clamp(0.0, max_q);
                    let mut choices = Vec::new();
                    for k in -4..=4 {
                        for q in [center_q + k as f64, current_q + k as f64] {
                            let q = q.clamp(0.0, max_q);
                            let value = var.min + q * var.step;
                            if !choices.iter().any(|v: &f64| (*v - value).abs() <= 1e-9) {
                                choices.push(value);
                            }
                        }
                    }
                    let mut best_value = current;
                    let mut best_score = self.eval_state(&state, &self.selected).map(|(_, s)| s);
                    for value in choices {
                        let mut trial = state.clone();
                        trial[var.index] = Some(value);
                        if let Some((_, score)) = self.eval_state(&trial, &self.selected) {
                            if best_score.is_none_or(|b| score_better(score, b)) {
                                best_score = Some(score);
                                best_value = value;
                            }
                        }
                    }
                    if (best_value - current).abs() > 1e-12 {
                        state[var.index] = Some(best_value);
                        changed = true;
                    }
                }
                if !changed {
                    break;
                }
            }
            if let Some((samples, score)) = self.eval_state(&state, &self.selected) {
                if best
                    .as_ref()
                    .is_none_or(|(_, _, b)| score_better(score, *b))
                {
                    best = Some((state, samples, score));
                }
            }
        }
        best
    }

    // Numeric factors along a selected path scale its output directly or
    // inversely. Derive register candidates before doing continuous refinement.
    fn seed(
        &self,
        vars: &[FitVar],
        baseline: Score,
    ) -> Option<(Vec<Option<f64>>, Vec<Sample>, Score)> {
        let mut best = None;
        let mut score = baseline;
        let mut consider = |trial: Vec<Option<f64>>| {
            if let Some((samples, s)) = self.eval_state(&trial, &self.selected) {
                if score_better(s, score) {
                    best = Some((trial, samples, s));
                    score = s;
                }
            }
        };
        for (i, n) in self.graph.nodes.iter().enumerate() {
            let hz = self.samples[i].hz;
            let goal = if i == self.system {
                self.target
            } else if Some(i) == self.usb {
                48e6
            } else if let Some(target) = self.targets[i] {
                target
            } else if n.max > 0.0 && hz > n.max {
                n.max
            } else {
                continue;
            };
            if hz <= 0.0 || hz == goal {
                continue;
            }
            let ratio = goal / hz;
            let mut next = Some(i);
            while let Some(j) = next {
                let node = &self.graph.nodes[j];
                let sample = self.samples[j];
                if node.kind == Kind::Add {
                    // N and FRAC use the same reference frequency. Rounding
                    // N first in isolation loses solutions such as 18 + 3/4.
                    if let &[a, b] = node.parents.as_slice() {
                        let left = &self.graph.nodes[a];
                        let right = &self.graph.nodes[b];
                        if left.kind == Kind::Mul
                            && right.kind == Kind::Mul
                            && left.parents == right.parents
                            && right.fit_fine
                        {
                            let combined =
                                (self.samples[a].factor + self.samples[b].factor) * ratio;
                            let mut trial = self.raws.clone();
                            let mut integer = self.samples[a].factor;
                            if let Some(v) = vars.iter().find(|v| v.index == a) {
                                let fine = if vars.iter().any(|v| v.index == b) {
                                    0.0
                                } else {
                                    self.samples[b].factor
                                };
                                let raw = self.snap(
                                    *v,
                                    (combined - fine - left.offset) / left.scale,
                                    if fine == 0.0 { -1 } else { 0 },
                                );
                                trial[a] = Some(raw);
                                integer = left.effective_factor(raw);
                            }
                            if let Some(v) = vars.iter().find(|v| v.index == b) {
                                trial[b] = Some(self.snap(
                                    *v,
                                    (combined - integer - right.offset) / right.scale,
                                    0,
                                ));
                            }
                            consider(trial);
                            next = self.samples[a].parent;
                            continue;
                        }
                    }
                    break;
                }
                if let Some(v) = vars.iter().find(|v| v.index == j) {
                    let factor = if node.kind == Kind::Div {
                        sample.factor / ratio
                    } else {
                        sample.factor * ratio
                    };
                    let raw = (factor - node.offset) / node.scale;
                    for mode in [-1, 1] {
                        let value = self.snap(*v, raw, mode);
                        if Some(value) != self.raws[j] {
                            let mut trial = self.raws.clone();
                            trial[j] = Some(value);
                            consider(trial);
                        }
                    }
                }
                next = sample.parent;
            }
        }
        best
    }

    fn fit_state(&self, vars: &[FitVar]) -> Option<(Vec<Option<f64>>, Vec<Sample>, Score)> {
        let mut state = self.raws.clone();
        let (_, mut best_score) = self.eval_state(&state, &self.selected)?;
        if score_zero(best_score) || vars.is_empty() {
            let (samples, score) = self.eval_state(&state, &self.selected)?;
            return Some((state, samples, score));
        }
        if let Some((trial, samples, score)) = self.seed(vars, best_score) {
            if score_zero(score) {
                return Some((trial, samples, score));
            }
            state = trial;
            best_score = score;
        }
        // Short single-register domains are cheaper and more reliable to
        // exhaust than fitting and projecting a continuous approximation.
        if let [var] = vars {
            if (var.max - var.min) / var.step <= 64.0 {
                let mut trial = state.clone();
                for k in 0..=(((var.max - var.min) / var.step).round() as usize) {
                    let raw = var.min + k as f64 * var.step;
                    trial[var.index] = Some(raw);
                    if let Some((_, score)) = self.eval_state(&trial, &self.selected) {
                        if score_better(score, best_score) {
                            best_score = score;
                            state[var.index] = Some(raw);
                        }
                    }
                }
                let (samples, score) = self.eval_state(&state, &self.selected)?;
                return Some((state, samples, score));
            }
        }
        for _ in 0..12 {
            let before = best_score;
            for var in vars {
                let current = state[var.index].unwrap_or(var.min);
                if let Some((value, score)) = self.refine_var(&state, *var, current) {
                    if score_better(score, best_score) {
                        state[var.index] = Some(value);
                        best_score = score;
                    }
                }
            }
            if !score_better(best_score, before) || score_zero(best_score) {
                break;
            }
        }
        self.grid_optimize(&state, vars)
    }

    fn count_changes(&self, raws: &[Option<f64>], selected: &[usize]) -> usize {
        self.graph
            .nodes
            .iter()
            .enumerate()
            .filter(|(i, n)| {
                if n.field.is_empty() {
                    return false;
                }
                if n.numeric_control() {
                    let current = self.raws[*i].unwrap_or(n.value_min);
                    let next = raws[*i].unwrap_or(n.value_min);
                    (next - current).abs() > 1e-9
                } else {
                    self.current[*i] != Some(selected[*i])
                }
            })
            .count()
    }

    // On a single-factor path the nearest legal frequency is at one of
    // the two adjacent register values. Don't scan an unreachable route.
    fn can_hit(&self, i: usize, goal: f64, tolerance: f64) -> bool {
        let hz = self.samples[i].hz;
        if (hz - goal).abs() <= tolerance {
            return true;
        }
        let mut next = Some(i);
        while let Some(j) = next {
            let node = &self.graph.nodes[j];
            if node.kind == Kind::Add {
                return true;
            }
            let sample = self.samples[j];
            if let Some(var) = self.fit_vars.iter().find(|v| v.index == j) {
                if self.fit_vars.len() > 1 || sample.bypass || hz == 0.0 {
                    return true;
                }
                let ratio = goal / hz;
                let factor = if node.kind == Kind::Div {
                    sample.factor / ratio
                } else {
                    sample.factor * ratio
                };
                let raw = (factor - node.offset) / node.scale;
                return [-1, 1].into_iter().any(|mode| {
                    let snapped = node.effective_factor(self.snap(*var, raw, mode));
                    let scale = if node.kind == Kind::Div {
                        sample.factor / snapped
                    } else {
                        snapped / sample.factor
                    };
                    (hz * scale - goal).abs() <= tolerance + 1e-5
                });
            }
            next = sample.parent;
        }
        false
    }

    fn finish_fit(&mut self) {
        if !self.can_hit(self.system, self.target, self.tolerance)
            || self.usb.is_some_and(|i| !self.can_hit(i, 48e6, 0.01))
            || self
                .targets
                .iter()
                .enumerate()
                .any(|(i, t)| t.is_some_and(|v| !self.can_hit(i, v, 0.01)))
        {
            return;
        }
        let active = self.active_mask();
        let vars: Vec<FitVar> = self
            .fit_vars
            .iter()
            .copied()
            .filter(|v| active[v.index])
            .collect();
        let Some((raws, samples, _)) = self.fit_state(&vars) else {
            return;
        };
        if self.graph.nodes.iter().enumerate().any(|(i, n)| {
            (samples[i].hz > 0.0 && !n.valid(samples[i]))
                || n.numeric_control() && !raws[i].is_some_and(|v| n.numeric_value_ok(v))
        }) {
            return;
        }
        let sys_error = (samples[self.system].hz - self.target).abs();
        if sys_error > self.tolerance {
            return;
        }
        for (i, target) in self.targets.iter().enumerate() {
            if target.is_some_and(|t| (samples[i].hz - t).abs() > 0.01) {
                return;
            }
        }
        if let Some(usb) = self.usb {
            if !self.graph.usb_ok(&samples, usb) {
                return;
            }
        }
        let selected: Vec<_> = samples.iter().map(|s| s.choice).collect();
        let cost = self.count_changes(&raws, &selected);
        let take = self.best.as_ref().is_none_or(|(error, old_cost, _, _, _)| {
            sys_error < *error || ((sys_error - *error).abs() <= 1e-12 && cost < *old_cost)
        });
        if take {
            self.best = Some((sys_error, cost, selected, samples, raws));
        }
    }

    // For fitted profiles, choose the sink's mux first and only open the
    // selected branch. Reference counts handle fan-out and shared PLLs.
    fn routes(&mut self, depth: usize, changed: usize) {
        if self
            .best
            .as_ref()
            .is_some_and(|(error, cost, ..)| *error == 0.0 && changed >= *cost)
        {
            return;
        }
        if depth == 0 {
            for i in 0..self.samples.len() {
                self.samples[i] = self.node_sample(i, self.selected[i], self.raws[i]);
            }
            self.finish_fit();
            return;
        }
        let i = self.order[depth - 1];
        let n = &self.graph.nodes[i];
        let active = self.demand[i] > 0;
        let count = if active { self.choices[i].len() } else { 1 };
        for k in 0..count {
            let j = self.choices[i][k];
            self.selected[i] = j;
            let parents = if !active {
                &[][..]
            } else if n.kind == Kind::Mux {
                &n.parents[j..=j]
            } else {
                &n.parents[..]
            };
            for &p in parents {
                self.demand[p] += 1;
            }
            let edit = !n.field.is_empty() && !n.numeric_control() && self.current[i] != Some(j);
            self.routes(depth - 1, changed + usize::from(edit));
            for &p in parents {
                self.demand[p] -= 1;
            }
        }
    }

    fn visit(&mut self, depth: usize, changed: usize, delta: f64) {
        if let Some((error, cost, ..)) = &self.best {
            if delta > *error || (delta == *error && changed >= *cost) {
                return;
            }
        }
        if depth == self.order.len() {
            self.best = Some((
                delta,
                changed,
                self.selected.clone(),
                self.samples.clone(),
                self.raws.clone(),
            ));
            return;
        }
        let i = self.order[depth];
        let n = &self.graph.nodes[i];
        let numeric = n.numeric_control();
        for k in 0..self.choices[i].len() {
            let j = self.choices[i][k];
            let raw = if numeric {
                self.raws[i].or(Some(n.value_min))
            } else {
                None
            };
            let s = self.node_sample(i, j, raw);
            if k > 0
                && !numeric
                && (s.bypass || (s.hz == 0.0 && matches!(n.kind, Kind::Div | Kind::Mul)))
            {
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
            {
                if s.hz == 0.0 && (i == self.system || n.required || self.targets[i].is_some()) {
                    continue;
                }
                if s.hz != 0.0 && !n.valid(s) {
                    continue;
                }
                if self.targets[i].is_some_and(|t| (s.hz - t).abs() > 0.01) {
                    continue;
                }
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
            let edit = !n.field.is_empty() && !numeric && self.current[i] != Some(j);
            self.visit(depth + 1, changed + usize::from(edit), error);
        }
    }
}

impl ClockGraph {
    // Place each constrained branch immediately after its own ancestors.
    // Large PLL domains must not be multiplied by unrelated RTC/APB choices.
    fn schedule(&self, i: usize, order: &mut Vec<usize>, seen: &mut [bool]) {
        if seen[i] {
            return;
        }
        seen[i] = true;
        for &p in &self.nodes[i].parents {
            self.schedule(p, order, seen);
        }
        order.push(i);
    }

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
        if self.profile.scope == Scope::Reference {
            return failed("开发板参考路径不支持参数求解。".into());
        }
        let data = self.data(c);
        let system = self.index(&self.profile.system).unwrap();
        let usb = self.profile.usb.as_ref().and_then(|s| self.index(s));
        let need_usb = require_usb || context.is_some_and(|(_, p)| usb_used(p));
        if need_usb && usb.is_none() {
            return failed("当前模型没有可求解的 USB 时钟路径。".into());
        }
        let target = c.target_sysclk_mhz * 1e6;
        if target <= 0.0 || !target.is_finite() {
            return failed("主频目标必须大于零。".into());
        }
        let tolerance = target * c.target_tolerance_pct.max(0.0) / 100.0;
        let limit = self.nodes[system].max;
        if limit > 0.0 && target - tolerance > limit {
            return failed(format!("目标主频超过 {} MHz 上限。", limit / 1e6));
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
        let mut order = Vec::with_capacity(count);
        let mut seen = vec![false; count];
        self.schedule(system, &mut order, &mut seen);
        if let Some(i) = usb.filter(|_| need_usb) {
            self.schedule(i, &mut order, &mut seen);
        }
        for (i, t) in targets.iter().enumerate() {
            if t.is_some() {
                self.schedule(i, &mut order, &mut seen);
            }
        }
        for i in 0..count {
            self.schedule(i, &mut order, &mut seen);
        }
        let mut raws = vec![None; count];
        let mut fit_vars = vec![];

        for (i, n) in self.nodes.iter().enumerate() {
            if n.numeric_control() {
                let raw = data[&n.field].as_f64().filter(|v| n.numeric_value_ok(*v));
                if raw.is_none() && (c.locked_nodes.contains(&n.lock) || !n.solve) {
                    return failed(format!(
                        "{} 参数 {} 无效，请解除锁定或修正参数。",
                        n.label, data[&n.field]
                    ));
                }
                raws[i] = raw
                    .or_else(|| self.profile.defaults[&n.field].as_f64())
                    .or(Some(n.value_min));
                if n.solve && (n.fit || n.fit_fine) && !c.locked_nodes.contains(&n.lock) {
                    fit_vars.push(FitVar {
                        index: i,
                        min: n.value_min,
                        max: n.value_max,
                        step: n.value_step,
                    });
                }
            }
        }
        let has_fit = self.nodes.iter().any(Node::numeric_control);
        let mut demand = vec![0; count];
        for (i, n) in self.nodes.iter().enumerate() {
            if i == system
                || Some(i) == usb.filter(|_| need_usb)
                || n.required
                || targets[i].is_some()
            {
                demand[i] = 1;
            }
        }
        let mut search = Search {
            graph: self,
            order,
            choices: vec![],
            current: vec![],
            hz: vec![],
            system,
            usb: usb.filter(|_| need_usb),
            target,
            tolerance,
            targets,
            samples: vec![Sample::default(); count],
            selected: vec![0; count],
            raws,
            demand,
            fit_vars,
            best: None,
        };
        let mut blocked = vec![];
        for n in &self.nodes {
            let current = if n.numeric_control() {
                None
            } else {
                n.values.iter().position(|v| *v == data[&n.field])
            };
            if n.conflicting_locks(c) {
                return failed(format!("{} 的锁定值冲突，请先解锁。", n.label));
            }
            let locked = c.locked_nodes.contains(n.lock_key(c));
            let mut choices = if n.field.is_empty() || n.numeric_control() {
                vec![0]
            } else if locked || !n.solve {
                current.into_iter().collect()
            } else {
                (0..n.values.len()).collect::<Vec<_>>()
            };
            choices.sort_by_key(|i| Some(*i) != current);
            if choices.is_empty() {
                return failed(format!(
                    "{} 参数 {} 无效，请解除锁定或修正参数。",
                    n.label, data[&n.field]
                ));
            }
            if let Some((d, p)) = context {
                if !n.pins.is_empty() {
                    let pins = d
                        .clock_spec
                        .as_ref()
                        .map(|s| n.conflicts(s, p))
                        .unwrap_or_default();
                    if !pins.is_empty() {
                        choices
                            .retain(|i| n.values.get(*i).and_then(Value::as_bool) == Some(false));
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
        if has_fit {
            // Invalid downstream clocks may need repair even without explicit targets.
            for (i, n) in self.nodes.iter().enumerate() {
                let s = search.node_sample(i, search.choices[i][0], search.raws[i]);
                search.samples[i] = s;
                if s.hz > 0.0
                    && !n.valid(s)
                    && !(n.kind == Kind::Div && search.choices[i].len() > 1)
                {
                    search.demand[i] = 1;
                }
            }
            search.routes(count, 0);
        } else {
            search.visit(0, 0, 0.0);
        }
        let Some((_, _, values, samples, raws)) = search.best else {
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
            let value = if n.numeric_control() {
                n.numeric_value_json(raws[i].unwrap_or(n.value_min))
            } else {
                n.values[values[i]].clone()
            };
            if next[&n.field] != value {
                changes.push(format!("{}：{} → {}", n.label, next[&n.field], value));
                next[&n.field] = value;
            }
            n.sync_alias(&mut next);
        }
        next["profile"] = json!(self.id);
        // Retire old generic PLL fields that are fixed in this profile.
        for (key, v) in self.profile.defaults.as_object().unwrap() {
            if !self.nodes.iter().any(|n| n.field == *key || n.tune == *key)
                && key != "target_sysclk_mhz"
            {
                if c.locked_nodes.contains(&key.to_ascii_uppercase()) && next[key] != *v {
                    return failed(format!(
                        "旧工程的 {} 已锁定，无法替换为该型号的固定参数。",
                        key
                    ));
                }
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
