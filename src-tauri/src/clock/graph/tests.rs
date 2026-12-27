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
        ("STM32N657X0HxQ", 600.0, false),
        ("STM32MP157CAAx", 600., false),
        ("STM32MP257FAIx", 1000., false),
        ("CH32H417MEU6", 399., true),
        ("STM32H743VIT6", 400.0, true),
        ("CH32V307VCT6", 96.0, true),
        ("CH32V003F4P6", 8.0, false),
        ("CH32X035G8U6", 12.0, false),
    ] {
        let g = lookup(part, None).unwrap();
        let mut cfg = g.reset();
        cfg.target_tolerance_pct = 0.0;
        cfg.target_sysclk_mhz = mhz;
        let start = std::time::Instant::now();
        let result = g.solve(&cfg, usb, None);
        if part == "STM32N657X0HxQ" {
            assert!(
                start.elapsed() < std::time::Duration::from_secs(5),
                "N6 search took {:?}",
                start.elapsed()
            );
        }
        assert!(result.found, "{part} {}", result.message);
        let device = crate::database::all_summaries()
            .iter()
            .find(|s| s.part_number == part)
            .unwrap();
        let d = resolve_device_with_variant(&device.id, None).unwrap();
        let mut p = create_unsaved_project(d.id.clone(), None, vec![]).unwrap();
        p.clock_config = serde_json::from_value(json!(result.config)).unwrap();
        let ev = g.evaluate(&d, &p);
        assert!(ev.issues.is_empty(), "{part} {:?}", ev.issues);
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

#[test]
fn invalid_locks_never_get_replaced_by_defaults() {
    for (part, lock) in [("STM32F103C8T6", "PLLN"), ("CH569W", "PLLP")] {
        let g = lookup(part, None).unwrap();
        let mut c = g.reset();
        if lock == "PLLN" {
            c.plln = 18;
            c.target_sysclk_mhz = 16.;
        } else {
            c.pllp = 17;
        }
        c.locked_nodes.push(lock.into());
        let r = g.solve(&c, false, None);
        assert!(!r.found, "{part}");
        assert_eq!(json!(r.config), json!(c));
        c.locked_nodes.clear();
        assert!(g.solve(&c, false, None).found, "{part}");
    }
    let device = crate::database::all_summaries()
        .iter()
        .find(|s| s.part_number == "CH645F")
        .unwrap();
    let d = resolve_device_with_variant(&device.id, None).unwrap();
    assert!(d.clock_spec.is_some());
    assert!(for_device(&d).is_none());
    let mut c = create_unsaved_project(d.id.clone(), None, vec![])
        .unwrap()
        .clock_config;
    c.pllp = 0;
    c.locked_nodes.push("PLLP".into());
    assert!(!crate::clock::solve_clock(&d, &c, false).found);
}

#[test]
fn repair_overclocked_dividers_without_changing_locked_inputs() {
    for (part, field, bad, good) in [
        ("CH569W", "pllp", 3, 4),
        ("STM32N657X0HxQ", "ic1_div", 1, 2),
    ] {
        let g = lookup(part, None).unwrap();
        let mut data = g.data(&g.reset());
        data[field] = json!(bad);
        let mut c: ClockConfig = serde_json::from_value(data).unwrap();
        c.locked_nodes = g
            .nodes
            .iter()
            .filter(|n| n.field != field && !n.field.is_empty())
            .map(|n| n.lock.clone())
            .collect();
        let r = g.solve(&c, false, None);
        assert!(r.found, "{part} {}", r.message);
        assert_eq!(g.data(&r.config)[field], good);
        c.locked_nodes.push(
            g.nodes
                .iter()
                .find(|n| n.field == field)
                .unwrap()
                .lock
                .clone(),
        );
        assert!(!g.solve(&c, false, None).found);
    }
}

#[test]
fn application_clock_sources_and_flexgen_dividers() {
    for part in ["STM32MP131AAEx", "STM32MP157CAAx"] {
        let g = lookup(part, None).unwrap();
        let c = g.reset();
        assert_eq!(g.nodes[g.index("CSI").unwrap()].hz, 4e6);
        for id in ["PLL1_M", "PLL2_MUX"] {
            assert_eq!(
                g.nodes[g.index(id).unwrap()].parents,
                [g.index("PLL1_MUX").unwrap()]
            );
        }
        assert!(g.edit(&c, "pll1_source", json!("CSI")).is_err());
        let mut old = c.clone();
        old.extra.insert("pll2_source".into(), json!("HSI_DIV"));
        old.locked_nodes.push("PLL2_MUX".into());
        assert!(g.edit(&old, "pll1_source", json!("HSE")).is_err());
        assert_eq!(g.data(&old)["pll1_source"], "HSI_DIV");
        let device = crate::database::all_summaries()
            .iter()
            .find(|s| s.part_number == part)
            .unwrap();
        let d = resolve_device_with_variant(&device.id, None).unwrap();
        let mut p = create_unsaved_project(d.id.clone(), None, vec![]).unwrap();
        p.clock_config = serde_json::from_value(json!(old)).unwrap();
        let graph = g.evaluate(&d, &p).graph.unwrap();
        assert_eq!(
            graph["controls"][g.index("PLL1_MUX").unwrap()]["lock"],
            "PLL2_MUX"
        );
        old.locked_nodes.push("PLL1_MUX".into());
        assert!(!g.solve(&old, false, None).found);
        old.locked_nodes.clear();
        let result = g.solve(&old, false, None);
        assert!(result.found);
        assert_eq!(
            result.config.extra["pll1_source"],
            result.config.extra["pll2_source"]
        );
        for field in ["pll3_source", "pll4_source"] {
            assert!(g.edit(&c, field, json!("CSI")).is_ok());
        }
    }
    for part in ["STM32MP211AALx", "STM32MP231AAJx", "STM32MP257FAIx"] {
        let g = lookup(part, None).unwrap();
        let c = g.reset();
        assert_eq!(
            g.nodes[g.index("XBAR_FINDIV").unwrap()].parents,
            [g.index("XBAR_PREDIV").unwrap()]
        );
        let mut old = g.edit(&c, "xbar_source", json!("HSE")).unwrap();
        old.targets_hz.insert("XBAR_FINDIV".into(), 40e6);
        old.targets_hz.insert("XBAR0".into(), 40e6);
        old.locked_nodes.push("XBAR0".into());
        assert!(g.edit(&old, "xbar_prediv", json!(2)).is_err());
        let r = g.solve(&old, false, None);
        assert!(r.found, "{part} {}", r.message);
        assert_eq!(r.config.extra["xbar_findiv"], 1);
        for div in [1, 2, 4, 1024, 3, 8, 1023] {
            assert_eq!(
                g.edit(&c, "xbar_prediv", json!(div)).is_ok(),
                matches!(div, 1 | 2 | 4 | 1024),
                "{part} /{div}"
            );
        }
        assert!(g.edit(&c, "xbar_source", json!("PLL1")).is_err());
        assert!(g.edit(&c, "xbar_findiv", json!(64)).is_ok());
        assert!(g.edit(&c, "xbar_findiv", json!(65)).is_err());
    }
}

#[test]
fn sysplldiv_applies_to_alternate_wch_sources() {
    for part in ["CH32V407RET6", "CH32V467RET6"] {
        let g = lookup(part, None).unwrap();
        let c = g
            .edit(&g.reset(), "sysclk_source", json!("USBHS480"))
            .unwrap();
        let c = g.edit(&c, "syspll_div", json!(2)).unwrap();
        assert_eq!(c.target_sysclk_mhz, 120.);
        assert!(g.edit(&c, "syspll_div", json!(8)).is_ok());
        assert!(g.edit(&c, "syspll_div", json!(9)).is_err());
    }
}

#[test]
fn rising_core_frequency_repairs_unconstrained_buses() {
    for (part, mhz, div) in [("CH32H417MEU6", 400., 4), ("STM32N657X0HxQ", 800., 2)] {
        let g = lookup(part, None).unwrap();
        let mut c = g.reset();
        if part.starts_with("CH") {
            c.extra.insert("pll_src_div".into(), json!(4));
        } else {
            c.extra.insert("ic2_div".into(), json!(8));
        }
        c.ahb_div = 1;
        c.target_sysclk_mhz = mhz;
        c.target_tolerance_pct = 0.;
        let r = g.solve(&c, false, None);
        assert!(r.found, "{part} {}", r.message);
        assert_eq!(r.config.ahb_div, div);
        c.locked_nodes.push(
            g.nodes
                .iter()
                .find(|n| n.field == "ahb_div")
                .unwrap()
                .lock
                .clone(),
        );
        assert!(!g.solve(&c, false, None).found, "{part}");
    }
}
