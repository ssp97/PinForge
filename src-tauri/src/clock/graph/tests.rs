use super::*;
use crate::catalog::resolve_device_with_variant;
use crate::create_unsaved_project;

#[test]
fn f103_joint_targets_usb_timer_and_locks() {
    let d = resolve_device_with_variant("stm32f103c8t6", None).unwrap();
    let g = for_device(&d).unwrap();
    let mut p = create_unsaved_project(d.id.clone(), None, vec![]).unwrap();
    let cfg = &mut p.clock_config;
    cfg.targets_hz.insert("APB1".into(), 18e6);
    cfg.targets_hz.insert("ADC".into(), 9e6);
    cfg.targets_hz.insert("RTC".into(), 32768.0);
    let solved = g.solve(cfg, true, None);
    assert!(solved.found, "{}", solved.message);
    assert_eq!(solved.actual_sysclk_mhz, 72.0);
    assert_eq!(solved.actual_usb_mhz, Some(48.0));
    assert_eq!(solved.config.apb1_div, 4);
    assert!(solved.config.lse_enabled);
    p.clock_config = serde_json::from_value(serde_json::to_value(&solved.config).unwrap()).unwrap();
    let evaluation = g.evaluate(&d, &p);
    assert!(evaluation.issues.is_empty(), "{:?}", evaluation.issues);
    for (id, f) in [
        ("APB1_TIM", 36.0),
        ("ADC", 9.0),
        ("RTC", 0.032768),
        ("PERIPH_USB", 48.0),
    ] {
        assert!(evaluation
            .nodes
            .iter()
            .any(|n| n.id == id && n.freq_mhz == f));
    }
    p.clock_config.locked_nodes.push("APB1".into());
    p.clock_config.targets_hz.insert("APB1".into(), 36e6);
    assert!(!g.solve(&p.clock_config, true, None).found);
    let hsi = g.edit(&g.reset(), "pll_source", json!("HSI")).unwrap();
    let mut hsi = g.edit(&hsi, "plln", json!(16)).unwrap();
    hsi.locked_nodes.push("PLL_MUX".into());
    assert_eq!(hsi.target_sysclk_mhz, 64.0);
    assert!(!g.solve(&hsi, true, None).found);
    assert!(g.solve(&hsi, false, None).found);
    let mut locked = g.reset();
    locked.locked_nodes.push("PLL_MUX".into());
    assert!(g.edit(&locked, "hse_enabled", json!(false)).is_err());
    let switched = g.edit(&g.reset(), "hse_enabled", json!(false)).unwrap();
    assert_eq!(switched.pll_source, "HSI");
    assert!(!switched.hse_enabled);
}

#[test]
fn legacy_project_is_not_rewritten_until_solve() {
    let d = resolve_device_with_variant("stm32f103c8t6", None).unwrap();
    let g = for_device(&d).unwrap();
    let mut p = create_unsaved_project(d.id.clone(), None, vec![]).unwrap();
    p.clock_config = ClockConfig {
        pllm: 1,
        plln: 18,
        pllp: 2,
        pllq: 3,
        hse_mhz: 8.0,
        target_sysclk_mhz: 72.0,
        ..Default::default()
    };
    let before = serde_json::to_value(&p).unwrap();
    assert!(!g.evaluate(&d, &p).issues.is_empty());
    let solved = g.solve(&p.clock_config, true, None);
    assert!(solved.found);
    assert_eq!(before, serde_json::to_value(&p).unwrap());
    p.clock_config = solved.config;
    assert!(g.evaluate(&d, &p).issues.is_empty());
}

#[test]
fn shared_divider_and_package_overrides() {
    let g = lookup("CH571D", None).unwrap();
    let pll = g.edit(&g.reset(), "sysclk_source", json!("PLL")).unwrap();
    assert_eq!(pll.pllp, 8);
    assert_eq!(pll.target_sysclk_mhz, 60.0);
    let low = g.edit(&pll, "rtc_source", json!("LSE")).unwrap();
    let bypass = g.edit(&low, "sysclk_source", json!("CK32K")).unwrap();
    assert_eq!(bypass.target_sysclk_mhz, 0.032768);
    let small = lookup("CH571K", None).unwrap();
    assert!(small.index("LSE").is_none() && small.profile.usb.is_none());
    assert_eq!(
        lookup("board", Some("STM32F103CBTx")).unwrap().id,
        "stm32f103"
    );
    assert!(lookup("STM32F107VC", None).is_none());
}

#[test]
fn inheritance_and_signal_cycles_are_rejected() {
    assert!(compile(json!({"a":{"extends":"b"},"b":{"extends":"a"}}), json!({})).is_err());
    let mut library: Value =
        serde_json::from_str(include_str!("../../../clock-models/models.json")).unwrap();
    library["stm32f103"]["nodes"]["AHB"]["inputs"] = json!(["APB1"]);
    let layouts = serde_json::from_str(include_str!("../../../clock-models/layouts.json")).unwrap();
    assert!(matches!(compile(library,layouts),Err(e) if e.contains("cycle")));
}
