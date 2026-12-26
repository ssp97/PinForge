use crate::models::*;

// CH573DS1, CH583DS1 and CH592DS1 §6.1, R16_CLK_SYS_CFG resets to CK32M / 5.
pub(super) fn reset() -> ClockConfig {
    ClockConfig {
        hse_enabled: true,
        hse_mhz: 32.0,
        pll_source: "HSE".into(),
        sysclk_source: "HSE".into(),
        pllm: 1,
        plln: 15,
        pllp: 5,
        pllq: 10,
        apb1_div: 1,
        apb2_div: 1,
        target_sysclk_mhz: 6.4,
        ..ClockConfig::default()
    }
}

fn ck32k(spec: &ClockSpec, cfg: &ClockConfig) -> f64 {
    (if cfg.lse_enabled {
        cfg.lse_khz
    } else {
        spec.lsi_khz
    }) / 1000.0
}

fn hclk(spec: &ClockSpec, src: &str, div: u32, low: f64) -> Option<f64> {
    let input = match src {
        "CK32K" => return Some(low),
        "PLL" => spec.vco_max_mhz,
        "HSE" => spec.hse_default_mhz,
        _ => return None,
    };
    let f = input / div as f64;
    (spec.pllp_options.contains(&div)
        && ((2.0..=10.0).contains(&f) || (15.0..=spec.max_sysclk_mhz).contains(&f)))
    .then_some(f)
}

pub(super) fn solve(spec: &ClockSpec, cfg: &ClockConfig, usb: bool) -> ClockSolveResult {
    let target = cfg.target_sysclk_mhz;
    let mut result = ClockSolveResult {
        found: false,
        config: cfg.clone(),
        actual_sysclk_mhz: 0.0,
        actual_usb_mhz: None,
        changes: vec![],
        message: format!("无法在当前分频锁定和容差范围内得到 {target} MHz。"),
    };
    if usb && !spec.usb_requires_48mhz {
        result.message = "此封装不支持 USB。".into();
        return result;
    }
    let mut next = reset();
    next.target_sysclk_mhz = target;
    next.target_tolerance_pct = cfg.target_tolerance_pct;
    next.lse_enabled = cfg.lse_enabled && !spec.lse_pins.is_empty();
    if next.lse_enabled {
        next.rtc_source = "LSE".into();
        next.lse_khz = cfg.lse_khz;
    }
    let locked = cfg.locked_nodes.iter().any(|n| n == "PLLP");
    if locked {
        next.locked_nodes.push("PLLP".into());
    }
    let low = ck32k(spec, &next);
    let mut best = f64::INFINITY;
    for src in ["HSE", "PLL", "CK32K"] {
        for &div in &spec.pllp_options {
            if locked && div != cfg.pllp {
                continue;
            }
            let Some(freq) = hclk(spec, src, div, low) else {
                continue;
            };
            let error = (freq - target).abs();
            if error >= best || error > target * cfg.target_tolerance_pct / 100.0 {
                continue;
            }
            best = error;
            next.sysclk_source = src.into();
            next.pllp = if src == "CK32K" { cfg.pllp } else { div };
            result.actual_sysclk_mhz = freq;
            result.found = true;
        }
    }
    if result.found {
        let path = if next.sysclk_source == "CK32K" {
            "CK32K".into()
        } else {
            format!("{} ÷ {}", next.sysclk_source, next.pllp)
        };
        result.message = format!("HCLK = {} MHz", result.actual_sysclk_mhz);
        result.changes.push(format!("HCLK 来源：{path}"));
        if spec.usb_requires_48mhz {
            result.actual_usb_mhz = Some(48.0);
            result.changes.push("USB：PLL ÷ 10 = 48 MHz".into());
        }
        result.config = next;
    }
    result
}

pub(super) fn evaluate(
    device: &DeviceDefinition,
    spec: &ClockSpec,
    project: &ProjectFile,
) -> ClockEvaluation {
    let c = &project.clock_config;
    let low = ck32k(spec, c);
    let osc = if c.lse_enabled { "LSE" } else { "LSI" };
    let src = c.sysclk_source.as_str();
    let mut issues = vec![];
    let mut report = |id: &str, title: &str, pin: Option<String>| {
        issues.push(ValidationIssue {
            id: format!("clk-wch-ble-{id}-{}", pin.as_deref().unwrap_or("")),
            severity: "error".into(),
            source: "clock".into(),
            title: title.into(),
            detail: String::new(),
            target_pin_id: pin,
            target_clock_node: Some(id.into()),
            requirement_id: None,
            suggestion: None,
        });
    };
    let valid = c.hse_enabled
        && c.hse_mhz == 32.0
        && c.pll_source == "HSE"
        && (c.pllm, c.plln, c.pllq) == (1, 15, 10);
    let freq = hclk(spec, src, c.pllp, low).filter(|_| valid);
    if freq.is_none() {
        report(
            "HCLK",
            "当前参数不符合该器件的时钟结构，请重置或自动求解。",
            None,
        );
    }
    if c.rtc_source != osc || (c.lse_enabled && spec.lse_pins.is_empty()) {
        report("CK32K", "低频时钟源不可用，请重新选择 CK32K。", None);
    }
    if c.lse_enabled {
        for pin in &spec.lse_pins {
            if let Some(a) = project.pin_assignments.get(pin) {
                if a.peripheral_instance.as_deref() != Some("OSC_LSE")
                    && (a.category != "idle" || a.signal.is_some())
                {
                    report(
                        "LSE",
                        &format!("低频晶振引脚 {pin} 已被占用。"),
                        Some(pin.clone()),
                    );
                }
            }
        }
    }
    let mut nodes = vec![];
    let mut node = |id: &str, f: f64, upstream: Vec<&str>| {
        nodes.push(ClockNodeEval {
            id: id.into(),
            label: id.into(),
            freq_mhz: f,
            min_mhz: None,
            max_mhz: (id == "HCLK").then_some(spec.max_sysclk_mhz),
            target_mhz: None,
            deviation_pct: None,
            status: if issues
                .iter()
                .any(|i| i.target_clock_node.as_deref() == Some(id))
            {
                "error"
            } else if f == 0.0 {
                "disabled"
            } else {
                "ok"
            }
            .into(),
            reason: None,
            upstream: upstream.into_iter().map(String::from).collect(),
        });
    };
    node("LSI", spec.lsi_khz / 1000.0, vec![]);
    if !spec.lse_pins.is_empty() {
        node("LSE", if c.lse_enabled { low } else { 0.0 }, vec![]);
    }
    node("CK32K", low, vec![osc]);
    node("RTC", low, vec!["CK32K", osc]);
    node("HSE", spec.hse_default_mhz, vec![]);
    node("PLL", spec.vco_max_mhz, vec!["HSE"]);
    if spec.usb_requires_48mhz {
        node("PERIPH_USB", spec.vco_max_mhz / 10.0, vec!["PLL", "HSE"]);
    }
    let path = match src {
        "CK32K" => vec!["CK32K", osc],
        "PLL" => vec!["PLL", "HSE"],
        _ => vec!["HSE"],
    };
    node("HCLK", freq.unwrap_or_default(), path);
    ClockEvaluation {
        coverage: device.coverage.clock_tree.clone(),
        nodes,
        issues,
        hse_pin_conflicts: vec![],
        affected_if_hse_disabled: vec![],
    }
}
