use super::*;
use crate::catalog::resolve_device_with_variant;
use crate::create_unsaved_project;

#[test]
fn imported_pll_and_shared_bus_targets() {
    for (part, mhz, usb) in [
        ("STM32F407VGT6", 120.0, true),
        ("STM32G431CBTx", 160.0, true),
        ("STM32L476RGTx", 80.0, true),
        ("STM32N657X0HxQ", 800.0, false),
        ("STM32H743VIT6", 400.0, true),
        ("CH32V307VCT6", 96.0, true),
        ("CH32V003F4P6", 8.0, false),
        ("CH32X035G8U6", 12.0, false),
    ] {
        let g = lookup(part, None).unwrap();
        let mut cfg = g.reset();
        cfg.target_tolerance_pct = 0.0;
        cfg.target_sysclk_mhz = mhz;
        let result = g.solve(&cfg, usb, None);
        assert_eq!(result.actual_sysclk_mhz, mhz, "{part}: {}", result.message);
        if usb {
            assert_eq!(result.actual_usb_mhz, Some(48.0));
        }
    }
}

#[test]
fn imported_profiles_agree_on_default_frequency_and_limits() {
    let mut checked = HashSet::new();
    for (part, &index) in &registry().exact {
        let g = &registry().profiles[index];
        if !checked.insert(&g.id) {
            continue;
        }
        let d = crate::database::all_summaries()
            .iter()
            .find(|s| s.part_number == *part)
            .unwrap();
        let d = resolve_device_with_variant(&d.id, None).unwrap();
        let p = create_unsaved_project(d.id.clone(), None, vec![]).unwrap();
        let ev = g.evaluate(&d, &p);
        let actual = ev.nodes.iter().find(|n| n.id == g.profile.system).unwrap();
        assert!(ev.issues.is_empty(), "{} {:?}", g.id, ev.issues);
        assert!(
            (actual.freq_mhz - p.clock_config.target_sysclk_mhz).abs() < 1e-6,
            "{} {}",
            g.id,
            actual.freq_mhz
        );
        if g.profile.scope != Scope::Reference {
            assert!(g.solve(&p.clock_config, false, None).found, "{}", g.id);
        }
    }
    assert!(!checked.is_empty());
}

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
