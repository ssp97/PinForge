use crate::models::*;
pub mod graph;

pub fn default_clock_for_device(device: &DeviceDefinition) -> ClockConfig {
    if let Some(graph) = graph::for_device(device) {
        return graph.reset();
    }
    if let Some(spec) = &device.clock_spec {
        let mut cfg = ClockConfig {
            hse_enabled: false,
            hse_mhz: spec.hse_default_mhz,
            lse_enabled: false,
            lse_khz: 32.768,
            pll_source: "HSI".to_string(),
            sysclk_source: "PLL".to_string(),
            pllm: spec.pllm_range.0.max(1),
            plln: spec.plln_range.0,
            pllp: *spec.pllp_options.first().unwrap_or(&2),
            pllq: *spec.pllq_options.first().unwrap_or(&4),
            ahb_div: 1,
            apb1_div: 2,
            apb2_div: 1,
            systick_div: 1,
            rtc_source: "LSI".to_string(),
            usart1_source: "PCLK2".to_string(),
            i2c1_source: "PCLK1".to_string(),
            locked_nodes: vec![],
            target_sysclk_mhz: spec.max_sysclk_mhz,
            target_tolerance_pct: 1.0,
            ..Default::default()
        };
        // Pick a sensible clean default via solver
        let solved = solve_clock(device, &cfg, false);
        if solved.found {
            cfg = solved.config;
        }
        cfg
    } else {
        ClockConfig::default()
    }
}

pub fn evaluate_clock(device: &DeviceDefinition, project: &ProjectFile) -> ClockEvaluation {
    if let Some(graph) = graph::for_device(device) {
        return graph.evaluate(device, project);
    }
    let mut issues: Vec<ValidationIssue> = Vec::new();
    let mut hse_pin_conflicts: Vec<String> = Vec::new();
    let mut affected_if_hse_disabled: Vec<String> = Vec::new();

    let Some(spec) = &device.clock_spec else {
        issues.push(ValidationIssue {
            id: "clk-unverified".into(),
            severity: "info".into(),
            source: "clock".into(),
            title: "时钟尚未验证".into(),
            detail: format!(
                "当前器件 {} 缺少完整时钟树数据，引脚规划仍可正常进行，请结合数据手册手动确认时钟配置。",
                device.part_number
            ),
            target_pin_id: None,
            target_clock_node: None,
            requirement_id: None,
            suggestion: Some("可在引脚配置页继续完成引脚规划".into()),
        });
        return ClockEvaluation {
            graph: None,
            coverage: device.coverage.clock_tree.clone(),
            nodes: vec![],
            issues,
            hse_pin_conflicts,
            affected_if_hse_disabled,
        };
    };
    let cfg = &project.clock_config;

    // Check which peripherals in project require HSE
    let mut active_peripherals: Vec<String> = Vec::new();
    for a in project.pin_assignments.values() {
        if let Some(inst) = &a.peripheral_instance {
            if !active_peripherals.contains(inst) {
                active_peripherals.push(inst.clone());
            }
        }
    }
    for p in &device.peripherals {
        if p.requires_hse
            && (active_peripherals.contains(&p.instance)
                || project
                    .requirements
                    .iter()
                    .any(|r| r.peripheral_type == p.peripheral_type))
        {
            affected_if_hse_disabled.push(format!("{} ({})", p.instance, p.peripheral_type));
        }
    }
    if cfg.pll_source == "HSE" {
        affected_if_hse_disabled.push("PLL 主时钟源 (需切换为 HSI)".into());
    }
    if cfg.sysclk_source == "HSE" {
        affected_if_hse_disabled.push("SYSCLK 系统时钟源".into());
    }

    // Check HSE pin conflicts with Pin Configurator!
    for pin_id in &spec.hse_pins {
        if let Some(assign) = project.pin_assignments.get(pin_id) {
            let is_crystal_self = assign.category == "crystal"
                && assign.peripheral_instance.as_deref() == Some("OSC_HSE");
            let is_idle = assign.category == "idle" && assign.signal.is_none();
            if !is_crystal_self && !is_idle {
                let lock_tag = if assign.locked { " [已锁定]" } else { "" };
                let usage = assign
                    .signal
                    .as_deref()
                    .unwrap_or("GPIO");
                let inst = assign
                    .peripheral_instance
                    .as_deref()
                    .unwrap_or("GPIO");
                let msg = format!(
                    "引脚 {} 已被 {}.{} (网络: {}){} 占用",
                    pin_id,
                    inst,
                    usage,
                    if assign.net_name.is_empty() {
                        "未命名"
                    } else {
                        &assign.net_name
                    },
                    lock_tag
                );
                hse_pin_conflicts.push(msg.clone());
                if cfg.hse_enabled {
                    issues.push(ValidationIssue {
                        id: format!("clk-hse-conflict-{}", pin_id),
                        severity: "error".into(),
                        source: "clock".into(),
                        title: format!("外部晶振引脚 {} 存在冲突", pin_id),
                        detail: format!("启用外部主晶振 HSE 需要使用 {}，但{}", pin_id, msg),
                        target_pin_id: Some(pin_id.clone()),
                        target_clock_node: Some("HSE".into()),
                        requirement_id: None,
                        suggestion: Some("在引脚配置中释放该引脚，或关闭 HSE 改用内部 HSI".into()),
                    });
                }
            }
        }
    }

    // Compute clock frequencies
    let hsi = spec.hsi_mhz;
    let hse = if cfg.hse_enabled { cfg.hse_mhz } else { 0.0 };
    let hse_ok = !cfg.hse_enabled || (cfg.hse_mhz >= spec.hse_min_mhz && cfg.hse_mhz <= spec.hse_max_mhz);
    if cfg.hse_enabled && !hse_ok {
        issues.push(ValidationIssue {
            id: "clk-hse-range".into(),
            severity: "error".into(),
            source: "clock".into(),
            title: "外部晶振频率超出器件允许范围".into(),
            detail: format!(
                "当前 HSE = {:.2} MHz，器件允许范围为 {:.1} ~ {:.1} MHz。",
                cfg.hse_mhz, spec.hse_min_mhz, spec.hse_max_mhz
            ),
            target_pin_id: None,
            target_clock_node: Some("HSE".into()),
            requirement_id: None,
            suggestion: Some(format!("建议调整为 {:.1} MHz", spec.hse_default_mhz)),
        });
    }

    let pll_in = if cfg.pll_source == "HSE" {
        if cfg.hse_enabled { hse } else { 0.0 }
    } else {
        hsi
    };
    let pllm = cfg.pllm.max(1) as f64;
    let plln = cfg.plln.max(1) as f64;
    let pllp = cfg.pllp.max(1) as f64;
    let pllq = cfg.pllq.max(1) as f64;

    let vco = if pll_in > 0.0 { (pll_in / pllm) * plln } else { 0.0 };
    let pll_sys = vco / pllp;
    let pll_usb = vco / pllq;

    let sysclk = match cfg.sysclk_source.as_str() {
        "HSI" => hsi,
        "HSE" => hse,
        _ => pll_sys,
    };

    let ahb = sysclk / (cfg.ahb_div.max(1) as f64);
    let apb1 = ahb / (cfg.apb1_div.max(1) as f64);
    let apb2 = ahb / (cfg.apb2_div.max(1) as f64);
    let apb1_tim = if cfg.apb1_div > 1 { apb1 * 2.0 } else { apb1 };
    let apb2_tim = if cfg.apb2_div > 1 { apb2 * 2.0 } else { apb2 };
    let systick = ahb / (cfg.systick_div.max(1) as f64);

    let lse_khz = if cfg.lse_enabled { cfg.lse_khz } else { 0.0 };
    let rtc_khz = match cfg.rtc_source.as_str() {
        "HSE_RTC" => if cfg.hse_enabled { (hse * 1000.0) / 32.0 } else { 0.0 },
        "LSE" => lse_khz,
        _ => spec.lsi_khz,
    };

    let usart1_mhz = match cfg.usart1_source.as_str() {
        "SYSCLK" => sysclk,
        "HSI" => hsi,
        "LSE" => lse_khz / 1000.0,
        _ => apb2,
    };
    let i2c1_mhz = match cfg.i2c1_source.as_str() {
        "SYSCLK" => sysclk,
        "HSI" => hsi,
        _ => apb1,
    };

    if cfg.pll_source == "HSE" && !cfg.hse_enabled && cfg.sysclk_source == "PLL" {
        issues.push(ValidationIssue {
            id: "clk-pll-no-hse".into(),
            severity: "error".into(),
            source: "clock".into(),
            title: "PLL 选择了未启用的 HSE 作为时钟源".into(),
            detail: "请启用外部主晶振 HSE，或将 PLL 时钟源切换为内部 HSI。".into(),
            target_pin_id: None,
            target_clock_node: Some("PLL_MUX".into()),
            requirement_id: None,
            suggestion: Some("启用 HSE 或切换 PLL_MUX 至 HSI".into()),
        });
    }

    let vco_status = if cfg.sysclk_source != "PLL" {
        "disabled".to_string()
    } else if vco < spec.vco_min_mhz || vco > spec.vco_max_mhz {
        issues.push(ValidationIssue {
            id: "clk-vco-range".into(),
            severity: "error".into(),
            source: "clock".into(),
            title: "PLL VCO 频率超限".into(),
            detail: format!(
                "当前 VCO = {:.2} MHz，允许范围 {:.1} ~ {:.1} MHz。",
                vco, spec.vco_min_mhz, spec.vco_max_mhz
            ),
            target_pin_id: None,
            target_clock_node: Some("PLL_VCO".into()),
            requirement_id: None,
            suggestion: Some("使用「自动计算」寻找合法的 PLLM/PLLN/PLLP 组合".into()),
        });
        "error".to_string()
    } else {
        "ok".to_string()
    };

    let sys_status = if sysclk <= 0.0 || sysclk > spec.max_sysclk_mhz + 0.001 {
        issues.push(ValidationIssue {
            id: "clk-sys-max".into(),
            severity: "error".into(),
            source: "clock".into(),
            title: "SYSCLK 超出器件最高主频".into(),
            detail: format!(
                "当前 SYSCLK = {:.2} MHz，超过器件上限 {:.1} MHz。",
                sysclk, spec.max_sysclk_mhz
            ),
            target_pin_id: None,
            target_clock_node: Some("SYSCLK".into()),
            requirement_id: None,
            suggestion: Some("提高 PLLP 分频或降低 PLLN 倍频".into()),
        });
        "error".to_string()
    } else {
        "ok".to_string()
    };

    let apb1_status = if apb1 > spec.max_apb1_mhz + 0.001 {
        issues.push(ValidationIssue {
            id: "clk-apb1-max".into(),
            severity: "error".into(),
            source: "clock".into(),
            title: "APB1 总线频率超限".into(),
            detail: format!(
                "当前 APB1 = {:.2} MHz，上限为 {:.1} MHz。",
                apb1, spec.max_apb1_mhz
            ),
            target_pin_id: None,
            target_clock_node: Some("APB1".into()),
            requirement_id: None,
            suggestion: Some("增大 APB1 分频系数".into()),
        });
        "error".to_string()
    } else {
        "ok".to_string()
    };

    let apb2_status = if apb2 > spec.max_apb2_mhz + 0.001 {
        issues.push(ValidationIssue {
            id: "clk-apb2-max".into(),
            severity: "error".into(),
            source: "clock".into(),
            title: "APB2 总线频率超限".into(),
            detail: format!(
                "当前 APB2 = {:.2} MHz，上限为 {:.1} MHz。",
                apb2, spec.max_apb2_mhz
            ),
            target_pin_id: None,
            target_clock_node: Some("APB2".into()),
            requirement_id: None,
            suggestion: Some("增大 APB2 分频系数".into()),
        });
        "error".to_string()
    } else {
        "ok".to_string()
    };

    // USB 48 MHz check when USB is needed/assigned
    let uses_usb = project
        .requirements
        .iter()
        .any(|r| r.peripheral_type == "USB_HS" || r.peripheral_type == "USB_FS")
        || project.pin_assignments.values().any(|a| {
            matches!(
                a.peripheral_type.as_deref(),
                Some("USB_HS") | Some("USB_FS")
            )
        });

    let usb_dev_pct = if pll_usb > 0.0 {
        ((pll_usb - 48.0).abs() / 48.0) * 100.0
    } else {
        100.0
    };
    let mut usb_reason: Option<String> = None;
    let usb_status = if !uses_usb {
        if usb_dev_pct <= spec.usb_tolerance_pct {
            "ok".to_string()
        } else {
            usb_reason = Some("当前未启用 USB 外设，48 MHz 偏差仅作提示".into());
            "warning".to_string()
        }
    } else if usb_dev_pct > spec.usb_tolerance_pct {
        let reason = format!(
            "USB 时钟必须为 48 MHz ±{:.2}%，当前为 {:.2} MHz (偏差 {:.2}%)",
            spec.usb_tolerance_pct, pll_usb, usb_dev_pct
        );
        usb_reason = Some(reason.clone());
        issues.push(ValidationIssue {
            id: "clk-usb-48m".into(),
            severity: "error".into(),
            source: "clock".into(),
            title: "USB 时钟频率不满足 48 MHz 要求".into(),
            detail: reason,
            target_pin_id: None,
            target_clock_node: Some("PERIPH_USB".into()),
            requirement_id: None,
            suggestion: Some("调整 PLLQ 或使用「自动计算」满足 USB 48 MHz 约束".into()),
        });
        "error".to_string()
    } else if !cfg.hse_enabled && !spec.hse_pins.is_empty() {
        let reason = "USB 建议采用外部晶振 HSE 作为时钟源以确保 ±0.25% 频偏精度".to_string();
        usb_reason = Some(reason.clone());
        issues.push(ValidationIssue {
            id: "clk-usb-hse-warn".into(),
            severity: "warning".into(),
            source: "clock".into(),
            title: "USB 未启用外部高精度晶振 HSE".into(),
            detail: reason,
            target_pin_id: None,
            target_clock_node: Some("PERIPH_USB".into()),
            requirement_id: None,
            suggestion: Some("启用外部主晶振 HSE 并将 PLL 时钟源设为 HSE".into()),
        });
        "warning".to_string()
    } else {
        "ok".to_string()
    };

    let sys_upstream = match cfg.sysclk_source.as_str() {
        "HSI" => vec!["HSI".into()],
        "HSE" => vec!["HSE".into()],
        _ => vec!["PLL_P".into(), "PLL_VCO".into(), "PLL_MUX".into(), cfg.pll_source.clone()],
    };

    let nodes = vec![
        ClockNodeEval {
            id: "HSI".into(),
            label: "HSI 内部高速 RC".into(),
            freq_mhz: hsi,
            min_mhz: Some(hsi),
            max_mhz: Some(hsi),
            target_mhz: None,
            deviation_pct: Some(0.0),
            status: "ok".into(),
            reason: None,
            upstream: vec![],
        },
        ClockNodeEval {
            id: "HSE".into(),
            label: "HSE 外部主晶振".into(),
            freq_mhz: hse,
            min_mhz: Some(spec.hse_min_mhz),
            max_mhz: Some(spec.hse_max_mhz),
            target_mhz: Some(cfg.hse_mhz),
            deviation_pct: Some(0.0),
            status: if !cfg.hse_enabled {
                "disabled".into()
            } else if !hse_pin_conflicts.is_empty() || !hse_ok {
                "error".into()
            } else {
                "ok".into()
            },
            reason: if !hse_pin_conflicts.is_empty() && cfg.hse_enabled {
                Some(hse_pin_conflicts.join("；"))
            } else if !hse_ok {
                Some(format!("允许范围 {:.1}~{:.1} MHz", spec.hse_min_mhz, spec.hse_max_mhz))
            } else {
                None
            },
            upstream: vec![],
        },
        ClockNodeEval {
            id: "PLL_MUX".into(),
            label: format!("PLL 源选择 ({})", cfg.pll_source),
            freq_mhz: pll_in,
            min_mhz: None,
            max_mhz: None,
            target_mhz: None,
            deviation_pct: None,
            status: if pll_in > 0.0 { "ok".into() } else { "error".into() },
            reason: if pll_in <= 0.0 { Some("所选时钟源未启用".into()) } else { None },
            upstream: vec![cfg.pll_source.clone()],
        },
        ClockNodeEval {
            id: "PLL_VCO".into(),
            label: format!("PLL VCO (÷{} ×{})", cfg.pllm, cfg.plln),
            freq_mhz: vco,
            min_mhz: Some(spec.vco_min_mhz),
            max_mhz: Some(spec.vco_max_mhz),
            target_mhz: None,
            deviation_pct: None,
            status: vco_status,
            reason: if vco < spec.vco_min_mhz || vco > spec.vco_max_mhz {
                Some(format!("超出 {:.0}~{:.0} MHz", spec.vco_min_mhz, spec.vco_max_mhz))
            } else {
                None
            },
            upstream: vec!["PLL_MUX".into(), cfg.pll_source.clone()],
        },
        ClockNodeEval {
            id: "PLL_P".into(),
            label: format!("PLLCLK (÷{})", cfg.pllp),
            freq_mhz: pll_sys,
            min_mhz: None,
            max_mhz: Some(spec.max_sysclk_mhz),
            target_mhz: Some(cfg.target_sysclk_mhz),
            deviation_pct: if cfg.target_sysclk_mhz > 0.0 {
                Some(((pll_sys - cfg.target_sysclk_mhz).abs() / cfg.target_sysclk_mhz) * 100.0)
            } else {
                None
            },
            status: if pll_sys <= spec.max_sysclk_mhz + 0.001 && pll_sys > 0.0 {
                "ok".into()
            } else {
                "error".into()
            },
            reason: None,
            upstream: vec!["PLL_VCO".into(), "PLL_MUX".into(), cfg.pll_source.clone()],
        },
        ClockNodeEval {
            id: "SYSCLK".into(),
            label: format!("SYSCLK ({})", cfg.sysclk_source),
            freq_mhz: sysclk,
            min_mhz: Some(1.0),
            max_mhz: Some(spec.max_sysclk_mhz),
            target_mhz: Some(cfg.target_sysclk_mhz),
            deviation_pct: if cfg.target_sysclk_mhz > 0.0 {
                Some(((sysclk - cfg.target_sysclk_mhz).abs() / cfg.target_sysclk_mhz) * 100.0)
            } else {
                None
            },
            status: sys_status,
            reason: if sysclk > spec.max_sysclk_mhz + 0.001 {
                Some(format!("超过最大主频 {:.0} MHz", spec.max_sysclk_mhz))
            } else {
                None
            },
            upstream: sys_upstream.clone(),
        },
        ClockNodeEval {
            id: "AHB".into(),
            label: format!("AHB / HCLK (÷{})", cfg.ahb_div),
            freq_mhz: ahb,
            min_mhz: None,
            max_mhz: Some(spec.max_ahb_mhz),
            target_mhz: None,
            deviation_pct: None,
            status: if ahb <= spec.max_ahb_mhz + 0.001 { "ok".into() } else { "error".into() },
            reason: None,
            upstream: {
                let mut u = vec!["SYSCLK".into()];
                u.extend(sys_upstream.clone());
                u
            },
        },
        ClockNodeEval {
            id: "APB1".into(),
            label: format!("APB1 外设总线 (÷{})", cfg.apb1_div),
            freq_mhz: apb1,
            min_mhz: None,
            max_mhz: Some(spec.max_apb1_mhz),
            target_mhz: None,
            deviation_pct: None,
            status: apb1_status,
            reason: if apb1 > spec.max_apb1_mhz + 0.001 {
                Some(format!("上限 {:.0} MHz", spec.max_apb1_mhz))
            } else {
                None
            },
            upstream: {
                let mut u = vec!["AHB".into(), "SYSCLK".into()];
                u.extend(sys_upstream.clone());
                u
            },
        },
        ClockNodeEval {
            id: "APB2".into(),
            label: format!("APB2 高速总线 (÷{})", cfg.apb2_div),
            freq_mhz: apb2,
            min_mhz: None,
            max_mhz: Some(spec.max_apb2_mhz),
            target_mhz: None,
            deviation_pct: None,
            status: apb2_status,
            reason: if apb2 > spec.max_apb2_mhz + 0.001 {
                Some(format!("上限 {:.0} MHz", spec.max_apb2_mhz))
            } else {
                None
            },
            upstream: {
                let mut u = vec!["AHB".into(), "SYSCLK".into()];
                u.extend(sys_upstream.clone());
                u
            },
        },
        ClockNodeEval {
            id: "PERIPH_USB".into(),
            label: format!("USB 时钟 (PLLQ ÷{})", cfg.pllq),
            freq_mhz: pll_usb,
            min_mhz: Some(47.88),
            max_mhz: Some(48.12),
            target_mhz: Some(48.0),
            deviation_pct: Some(usb_dev_pct),
            status: usb_status,
            reason: usb_reason,
            upstream: vec!["PLL_VCO".into(), "PLL_MUX".into(), cfg.pll_source.clone()],
        },
        ClockNodeEval {
            id: "PERIPH_UART".into(),
            label: "UART / I2C / TIM 时钟".into(),
            freq_mhz: apb1,
            min_mhz: None,
            max_mhz: Some(spec.max_apb1_mhz),
            target_mhz: None,
            deviation_pct: None,
            status: if apb1 <= spec.max_apb1_mhz + 0.001 { "ok".into() } else { "error".into() },
            reason: None,
            upstream: {
                let mut u = vec!["APB1".into(), "AHB".into(), "SYSCLK".into()];
                u.extend(sys_upstream.clone());
                u
            },
        },
        ClockNodeEval {
            id: "PERIPH_SPI_ETH".into(),
            label: "SPI / SDIO / ETH 时钟".into(),
            freq_mhz: apb2,
            min_mhz: None,
            max_mhz: Some(spec.max_apb2_mhz),
            target_mhz: None,
            deviation_pct: None,
            status: if apb2 <= spec.max_apb2_mhz + 0.001 { "ok".into() } else { "error".into() },
            reason: None,
            upstream: {
                let mut u = vec!["APB2".into(), "AHB".into(), "SYSCLK".into()];
                u.extend(sys_upstream.clone());
                u
            },
        },
        ClockNodeEval {
            id: "LSI".into(),
            label: "LSI RC".into(),
            freq_mhz: spec.lsi_khz / 1000.0,
            min_mhz: None,
            max_mhz: None,
            target_mhz: None,
            deviation_pct: None,
            status: "ok".into(),
            reason: None,
            upstream: vec![],
        },
        ClockNodeEval {
            id: "LSE".into(),
            label: "LSE 外部低速晶振".into(),
            freq_mhz: lse_khz / 1000.0,
            min_mhz: None,
            max_mhz: None,
            target_mhz: None,
            deviation_pct: None,
            status: if cfg.lse_enabled { "ok".into() } else { "disabled".into() },
            reason: None,
            upstream: vec![],
        },
        ClockNodeEval {
            id: "RTC".into(),
            label: format!("To RTC ({})", cfg.rtc_source),
            freq_mhz: rtc_khz / 1000.0,
            min_mhz: None,
            max_mhz: None,
            target_mhz: None,
            deviation_pct: None,
            status: if rtc_khz > 0.0 { "ok".into() } else { "error".into() },
            reason: if rtc_khz <= 0.0 { Some("所选 RTC 时钟源未启用".into()) } else { None },
            upstream: vec![match cfg.rtc_source.as_str() {
                "HSE_RTC" => "HSE".into(),
                "LSE" => "LSE".into(),
                _ => "LSI".into(),
            }],
        },
        ClockNodeEval {
            id: "SYSTICK".into(),
            label: "To Cortex System Timer".into(),
            freq_mhz: systick,
            min_mhz: None,
            max_mhz: Some(spec.max_ahb_mhz),
            target_mhz: None,
            deviation_pct: None,
            status: if systick <= spec.max_ahb_mhz + 0.001 { "ok".into() } else { "error".into() },
            reason: None,
            upstream: {
                let mut u = vec!["AHB".into(), "SYSCLK".into()];
                u.extend(sys_upstream.clone());
                u
            },
        },
        ClockNodeEval {
            id: "APB1_TIM".into(),
            label: "APB1 Timer Clocks".into(),
            freq_mhz: apb1_tim,
            min_mhz: None,
            max_mhz: Some(spec.max_ahb_mhz),
            target_mhz: None,
            deviation_pct: None,
            status: if apb1 <= spec.max_apb1_mhz + 0.001 { "ok".into() } else { "error".into() },
            reason: None,
            upstream: {
                let mut u = vec!["APB1".into(), "AHB".into(), "SYSCLK".into()];
                u.extend(sys_upstream.clone());
                u
            },
        },
        ClockNodeEval {
            id: "APB2_TIM".into(),
            label: "APB2 Timer Clocks".into(),
            freq_mhz: apb2_tim,
            min_mhz: None,
            max_mhz: Some(spec.max_ahb_mhz),
            target_mhz: None,
            deviation_pct: None,
            status: if apb2 <= spec.max_apb2_mhz + 0.001 { "ok".into() } else { "error".into() },
            reason: None,
            upstream: {
                let mut u = vec!["APB2".into(), "AHB".into(), "SYSCLK".into()];
                u.extend(sys_upstream.clone());
                u
            },
        },
        ClockNodeEval {
            id: "USART1_CLK".into(),
            label: "To USART1".into(),
            freq_mhz: usart1_mhz,
            min_mhz: None,
            max_mhz: Some(spec.max_sysclk_mhz),
            target_mhz: None,
            deviation_pct: None,
            status: if usart1_mhz > 0.0 { "ok".into() } else { "error".into() },
            reason: if usart1_mhz <= 0.0 { Some("所选时钟源未启用".into()) } else { None },
            upstream: match cfg.usart1_source.as_str() {
                "SYSCLK" => { let mut u = vec!["SYSCLK".into()]; u.extend(sys_upstream.clone()); u }
                "HSI" => vec!["HSI".into()],
                "LSE" => vec!["LSE".into()],
                _ => { let mut u = vec!["APB2".into(), "AHB".into(), "SYSCLK".into()]; u.extend(sys_upstream.clone()); u }
            },
        },
        ClockNodeEval {
            id: "I2C1_CLK".into(),
            label: "To I2C1".into(),
            freq_mhz: i2c1_mhz,
            min_mhz: None,
            max_mhz: Some(spec.max_sysclk_mhz),
            target_mhz: None,
            deviation_pct: None,
            status: if i2c1_mhz > 0.0 { "ok".into() } else { "error".into() },
            reason: None,
            upstream: match cfg.i2c1_source.as_str() {
                "SYSCLK" => { let mut u = vec!["SYSCLK".into()]; u.extend(sys_upstream); u }
                "HSI" => vec!["HSI".into()],
                _ => { let mut u = vec!["APB1".into(), "AHB".into(), "SYSCLK".into()]; u.extend(sys_upstream); u }
            },
        },
    ];

    // Keep physical pin conflicts independent of the generic frequency estimates.
    for issue in &mut issues {
        if issue.target_pin_id.is_none() {
            issue.title = format!("通用试算 · {}", issue.title);
        }
    }
    ClockEvaluation {
        graph: None,
        coverage: device.coverage.clock_tree.clone(),
        nodes,
        issues,
        hse_pin_conflicts,
        affected_if_hse_disabled,
    }
}

pub fn solve_clock(
    device: &DeviceDefinition,
    current: &ClockConfig,
    require_usb_48mhz: bool,
) -> ClockSolveResult {
    if let Some(graph) = graph::for_device(device) {
        return graph.solve(current, require_usb_48mhz, None);
    }
    let Some(spec) = &device.clock_spec else {
        return ClockSolveResult {
            found: false,
            config: current.clone(),
            actual_sysclk_mhz: 0.0,
            actual_usb_mhz: None,
            changes: vec![],
            message: "当前器件缺少时钟树模型，无法自动计算。".into(),
        };
    };
    let target = current.target_sysclk_mhz.min(spec.max_sysclk_mhz).max(1.0);
    let tol = current.target_tolerance_pct.max(0.1);
    let src_in = if current.pll_source == "HSE" && current.hse_enabled {
        current.hse_mhz
    } else {
        spec.hsi_mhz
    };

    let lock_pllm = current.locked_nodes.contains(&"PLLM".to_string());
    let lock_plln = current.locked_nodes.contains(&"PLLN".to_string());
    let lock_pllp = current.locked_nodes.contains(&"PLLP".to_string());
    let lock_pllq = current.locked_nodes.contains(&"PLLQ".to_string());

    // A legacy project may carry divisors from a different hardware profile.
    for (name, locked, valid) in [
        ("PLLM", lock_pllm, (spec.pllm_range.0..=spec.pllm_range.1).contains(&current.pllm)),
        ("PLLN", lock_plln, (spec.plln_range.0..=spec.plln_range.1).contains(&current.plln)),
        ("PLLP", lock_pllp, spec.pllp_options.contains(&current.pllp)),
        ("PLLQ", lock_pllq, spec.pllq_options.contains(&current.pllq)),
    ] {
        if locked && !valid {
            return ClockSolveResult {
                found: false,
                config: current.clone(),
                actual_sysclk_mhz: 0.0,
                actual_usb_mhz: None,
                changes: vec![],
                message: format!("已锁定的 {name} 超出范围，请先解除锁定或修正参数。"),
            };
        }
    }

    let m_range = if lock_pllm {
        current.pllm..=current.pllm
    } else {
        spec.pllm_range.0..=spec.pllm_range.1
    };
    let n_range = if lock_plln {
        current.plln..=current.plln
    } else {
        spec.plln_range.0..=spec.plln_range.1
    };
    let p_opts: Vec<u32> = if lock_pllp {
        vec![current.pllp]
    } else {
        spec.pllp_options.clone()
    };
    let q_opts: Vec<u32> = if lock_pllq {
        vec![current.pllq]
    } else {
        spec.pllq_options.clone()
    };

    let mut best: Option<(f64, u32, u32, u32, u32, f64, f64)> = None;

    for m in m_range {
        let fin = src_in / (m.max(1) as f64);
        if fin < 0.5 || fin > 32.0 {
            continue;
        }
        for n in n_range.clone() {
            let vco = fin * (n as f64);
            if vco < spec.vco_min_mhz || vco > spec.vco_max_mhz {
                continue;
            }
            for &p in &p_opts {
                let sys = vco / (p.max(1) as f64);
                if sys > spec.max_sysclk_mhz + 0.001 {
                    continue;
                }
                let err_pct = ((sys - target).abs() / target) * 100.0;
                if err_pct > tol && best.is_some() {
                    continue;
                }
                for &q in &q_opts {
                    let usb = vco / (q.max(1) as f64);
                    let usb_err = ((usb - 48.0).abs() / 48.0) * 100.0;
                    if require_usb_48mhz && usb_err > spec.usb_tolerance_pct {
                        continue;
                    }
                    let score = err_pct * 10.0 + if require_usb_48mhz { usb_err * 20.0 } else { usb_err * 0.5 };
                    if best.map(|b| score < b.0).unwrap_or(true) {
                        best = Some((score, m, n, p, q, sys, usb));
                    }
                }
            }
        }
    }

    if let Some((_, m, n, p, q, sys, usb)) = best {
        let mut next = current.clone();
        next.sysclk_source = "PLL".into();
        next.pllm = m;
        next.plln = n;
        next.pllp = p;
        next.pllq = q;

        // Compute legal AHB/APB1/APB2 dividers
        let divs = [1u32, 2, 4, 8, 16];
        next.ahb_div = *divs
            .iter()
            .find(|&&d| sys / (d as f64) <= spec.max_ahb_mhz + 0.001)
            .unwrap_or(&1);
        let ahb = sys / (next.ahb_div as f64);
        next.apb1_div = *divs
            .iter()
            .find(|&&d| ahb / (d as f64) <= spec.max_apb1_mhz + 0.001)
            .unwrap_or(&4);
        next.apb2_div = *divs
            .iter()
            .find(|&&d| ahb / (d as f64) <= spec.max_apb2_mhz + 0.001)
            .unwrap_or(&2);

        let mut changes = Vec::new();
        if next.pllm != current.pllm {
            changes.push(format!("PLLM: {} → {}", current.pllm, next.pllm));
        }
        if next.plln != current.plln {
            changes.push(format!("PLLN: {} → {}", current.plln, next.plln));
        }
        if next.pllp != current.pllp {
            changes.push(format!("PLLP: {} → {}", current.pllp, next.pllp));
        }
        if next.pllq != current.pllq {
            changes.push(format!("PLLQ: {} → {}", current.pllq, next.pllq));
        }
        if next.ahb_div != current.ahb_div {
            changes.push(format!("AHB 分频: ÷{} → ÷{}", current.ahb_div, next.ahb_div));
        }
        if next.apb1_div != current.apb1_div {
            changes.push(format!("APB1 分频: ÷{} → ÷{}", current.apb1_div, next.apb1_div));
        }
        if next.apb2_div != current.apb2_div {
            changes.push(format!("APB2 分频: ÷{} → ÷{}", current.apb2_div, next.apb2_div));
        }
        if changes.is_empty() {
            changes.push("当前参数已满足目标频率与约束，无需修改".into());
        }

        ClockSolveResult {
            found: true,
            config: next,
            actual_sysclk_mhz: (sys * 100.0).round() / 100.0,
            actual_usb_mhz: Some((usb * 100.0).round() / 100.0),
            changes,
            message: format!(
                "通用试算结果：SYSCLK = {:.2} MHz，PLLQ = {:.2} MHz",
                sys, usb
            ),
        }
    } else {
        ClockSolveResult {
            found: false,
            config: current.clone(),
            actual_sysclk_mhz: 0.0,
            actual_usb_mhz: None,
            changes: vec![],
            message: "在当前晶振与锁定约束下，未找到满足目标频率和 USB 48MHz 容差的合法 PLL 组合。".into(),
        }
    }
}
