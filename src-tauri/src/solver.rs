use crate::catalog::resolve_device_with_variant;
use crate::clock::{default_clock_for_device, evaluate_clock};
use crate::database::all_summaries;
use crate::models::*;
use std::collections::{HashMap, HashSet};

fn pin_is_assignable(pin: &PinDefinition) -> bool {
    !pin.unrouted
        && pin.internal_use.is_none()
        && matches!(pin.kind, PinKind::Gpio | PinKind::Clock)
}

fn pin_is_gpio(pin: &PinDefinition) -> bool {
    !pin.unrouted && pin.internal_use.is_none() && pin.kind == PinKind::Gpio
}

fn peripheral_matches_requirement(
    spec: &PeripheralInstanceSpec,
    req: &Requirement,
    allow_ulpi_fallback: bool,
) -> (bool, Option<String>) {
    if spec.peripheral_type != req.peripheral_type {
        return (false, None);
    }

    let mut limitation: Option<String> = None;

    for param in &req.params {
        let p = param.to_lowercase();
        if p == "bidirectional" || p == "2ch" || p == "4ch" {
            continue;
        }
        if p == "builtin_phy" {
            if spec.capabilities.iter().any(|c| c == "builtin_phy") {
                continue;
            } else if allow_ulpi_fallback && spec.capabilities.iter().any(|c| c == "ulpi_phy") {
                limitation = Some(format!(
                    "{} 未内置 HS PHY，需外接 ULPI PHY 芯片（增加引脚和 BOM）",
                    spec.instance
                ));
                continue;
            } else {
                return (false, None);
            }
        }
        if !spec.capabilities.iter().any(|c| c.eq_ignore_ascii_case(&p)) {
            return (false, None);
        }
    }

    // For PWM count check
    if req.peripheral_type == "PWM" && req.count > 1 {
        let ch_count = spec.signals.len() as u32;
        if ch_count < req.count {
            return (false, None);
        }
    }

    (true, limitation)
}

fn required_signals_for_req(spec: &PeripheralInstanceSpec, req: &Requirement) -> Vec<String> {
    if req.peripheral_type == "PWM" {
        let n = req.count.max(1) as usize;
        return spec
            .signals
            .iter()
            .take(n)
            .map(|s| s.name.clone())
            .collect();
    }

    let wants_1bit = req.params.iter().any(|p| p.eq_ignore_ascii_case("1bit"));
    spec.signals
        .iter()
        .filter(|s| {
            if !s.required {
                return false;
            }
            if let Some(tag) = &s.mode_tag {
                if tag == "4bit" && wants_1bit {
                    return false;
                }
            }
            true
        })
        .map(|s| s.name.clone())
        .collect()
}

/// Find pin mapping for a peripheral instance given currently occupied pins
fn find_instance_pin_mapping(
    device: &DeviceDefinition,
    spec: &PeripheralInstanceSpec,
    req: &Requirement,
    occupied_pins: &HashSet<String>,
    avoid_boot: bool,
    prefer_side: Option<&str>,
    remap_preference: usize,
) -> Option<(HashMap<String, String>, Option<String>, Vec<String>)> {
    let needed_signals = required_signals_for_req(spec, req);
    let mut warnings = Vec::new();

    // If peripheral uses explicit remap groups, try groups in rotated order
    if !spec.remap_groups.is_empty() {
        let n = spec.remap_groups.len();
        for offset in 0..n {
            let group = &spec.remap_groups[(offset + remap_preference) % n];
            let mut mapping = HashMap::new();
            let mut ok = true;
            let mut group_warns = Vec::new();
            for sig in &needed_signals {
                if let Some(pid) = group.pins.get(sig) {
                    if let Some(pin) = device.pins.iter().find(|p| p.id == *pid) {
                        if pin_is_assignable(pin) && !occupied_pins.contains(pid) {
                            if pin.is_strapping {
                                group_warns.push(format!("引脚 {} 为启动/受限脚", pid));
                            }
                            mapping.insert(sig.clone(), pid.clone());
                            continue;
                        }
                    }
                }
                ok = false;
                break;
            }
            if ok {
                return Some((mapping, Some(group.group_id.clone()), group_warns));
            }
        }
        return None;
    }

    // Standard per-signal pin matching
    let mut mapping: HashMap<String, String> = HashMap::new();
    let mut local_used: HashSet<String> = HashSet::new();

    for sig in &needed_signals {
        let mut candidates: Vec<&PinDefinition> = device
            .pins
            .iter()
            .filter(|p| {
                pin_is_assignable(p)
                    && !occupied_pins.contains(&p.id)
                    && !local_used.contains(&p.id)
                    && p.functions.iter().any(|f| {
                        f.peripheral_instance == spec.instance && f.signal == *sig
                    })
            })
            .collect();

        if candidates.is_empty() {
            return None;
        }

        // Score candidates based on preferences
        candidates.sort_by_key(|p| {
            let mut cost = 0i32;
            if avoid_boot && p.is_strapping {
                cost += 100;
            }
            if let Some(ps) = prefer_side {
                let side_str = format!("{:?}", p.side).to_lowercase();
                if side_str != ps.to_lowercase() {
                    cost += 20;
                }
            }
            // Rotate deterministically when generating multiple candidates
            cost + ((p.order as usize + remap_preference) % 7) as i32
        });

        let chosen = candidates[0];
        if chosen.is_strapping {
            warnings.push(format!(
                "引脚 {} 为特殊/启动脚 ({})",
                chosen.id,
                chosen.strapping_note.as_deref().unwrap_or("注意上电电平")
            ));
        }
        local_used.insert(chosen.id.clone());
        mapping.insert(sig.clone(), chosen.id.clone());
    }

    Some((mapping, None, warnings))
}

/// Evaluate how well a device (with optional variant) satisfies a set of requirements
pub fn evaluate_device(
    device_id: &str,
    variant_id: Option<&str>,
    requirements: &[Requirement],
) -> Option<DeviceEvaluation> {
    let device = resolve_device_with_variant(device_id, variant_id)?;
    let total_available_gpio = device.pins.iter().filter(|p| pin_is_gpio(p)).count() as i32;

    if device.coverage.pins == CoverageLevel::Missing {
        let mut unverified_items = vec![
            "上游器件库尚未收录该型号的外设引脚复用映射表，无法进行引脚级复用验证。".into(),
        ];
        if device.coverage.clock_tree != CoverageLevel::Full {
            unverified_items.push("时钟树数据尚未完整覆盖".into());
        }
        let item_results = requirements
            .iter()
            .map(|r| RequirementCheckResult {
                requirement_id: r.id.clone(),
                purpose: r.purpose.clone(),
                priority: r.priority.clone(),
                status: "unverified".into(),
                assigned_instance: None,
                message: "缺少引脚复用数据，暂无法验证引脚分配".into(),
            })
            .collect();
        return Some(DeviceEvaluation {
            device_id: device.id,
            variant_id: variant_id.map(|s| s.to_string()),
            status: MatchStatus::Unverified,
            score: 50,
            estimated_remaining_gpio: total_available_gpio,
            total_available_gpio,
            summary: "上游器件库暂缺该型号的引脚复用映射表（仅支持规格参考与通用 GPIO）。".into(),
            item_results,
            limitations: device.restrictions.clone(),
            unverified_items,
            preview_assignments: vec![],
        });
    }

    if requirements.is_empty() {
        let mut unverified_items = Vec::new();
        if device.coverage.clock_tree != CoverageLevel::Full {
            unverified_items.push("时钟树数据尚未完整覆盖".into());
        }
        return Some(DeviceEvaluation {
            device_id: device.id,
            variant_id: variant_id.map(|s| s.to_string()),
            status: if !unverified_items.is_empty() {
                MatchStatus::Unverified
            } else {
                MatchStatus::FullMatch
            },
            score: 100,
            estimated_remaining_gpio: total_available_gpio,
            total_available_gpio,
            summary: "未设置外设需求，按器件型号直接选型。".into(),
            item_results: vec![],
            limitations: device.restrictions.clone(),
            unverified_items,
            preview_assignments: vec![],
        });
    }

    // Order requirements: Must -> Prefer -> Optional, and scarce peripherals first (USB_HS, ETH, SDIO, OSC, DEBUG, SPI, I2C, UART, PWM, GPIO)
    let mut ordered: Vec<&Requirement> = requirements.iter().collect();
    let type_rank = |t: &str| -> u8 {
        match t {
            "OSC" => 0,
            "USB_HS" => 1,
            "ETH" => 2,
            "SDIO" => 3,
            "USB_FS" => 4,
            "DEBUG" => 5,
            "SPI" => 6,
            "I2C" => 7,
            "UART" => 8,
            "PWM" => 9,
            "GPIO" => 10,
            _ => 11,
        }
    };
    ordered.sort_by_key(|r| {
        let p = match r.priority {
            Priority::Must => 0,
            Priority::Prefer => 1,
            Priority::Optional => 2,
        };
        (p, type_rank(&r.peripheral_type))
    });

    let mut used_instances: HashSet<String> = HashSet::new();
    let mut occupied_pins: HashSet<String> = HashSet::new();
    let mut item_results: Vec<RequirementCheckResult> = Vec::new();
    let mut limitations: Vec<String> = Vec::new();
    let mut unverified_items: Vec<String> = Vec::new();
    let mut preview_assignments: Vec<String> = Vec::new();

    let mut must_failed = false;
    let mut prefer_failed = false;
    let mut has_limitation = false;
    let mut direct_fail_reasons: Vec<String> = Vec::new();
    let mut score = 100i32;

    // Count how many requirements share each peripheral type for clear diagnostics
    let mut type_req_counts: HashMap<String, usize> = HashMap::new();
    for r in requirements {
        *type_req_counts.entry(r.peripheral_type.clone()).or_insert(0) += 1;
    }

    for req in &ordered {
        if req.peripheral_type == "GPIO" {
            let free_gpios: Vec<&PinDefinition> = device
                .pins
                .iter()
                .filter(|p| pin_is_gpio(p) && !occupied_pins.contains(&p.id))
                .collect();
            let needed = req.count.max(1) as usize;
            if free_gpios.len() >= needed {
                let mut picked = Vec::new();
                for p in free_gpios.iter().take(needed) {
                    occupied_pins.insert(p.id.clone());
                    picked.push(p.id.clone());
                }
                preview_assignments.push(format!(
                    "{}: 分配 {} 路 GPIO ({})",
                    req.purpose,
                    needed,
                    picked.join(", ")
                ));
                item_results.push(RequirementCheckResult {
                    requirement_id: req.id.clone(),
                    purpose: req.purpose.clone(),
                    priority: req.priority.clone(),
                    status: "ok".into(),
                    assigned_instance: Some(format!("{}× GPIO", needed)),
                    message: format!("已预留 {} 路可用 GPIO", needed),
                });
            } else {
                let msg = format!(
                    "需要 {} 路通用 GPIO，但扣除已分配外设后仅剩 {} 路可用",
                    needed,
                    free_gpios.len()
                );
                if req.priority == Priority::Must {
                    must_failed = true;
                    direct_fail_reasons.push(format!("「{}」: {}", req.purpose, msg));
                    score -= 35;
                } else if req.priority == Priority::Prefer {
                    prefer_failed = true;
                    score -= 10;
                }
                item_results.push(RequirementCheckResult {
                    requirement_id: req.id.clone(),
                    purpose: req.purpose.clone(),
                    priority: req.priority.clone(),
                    status: "fail".into(),
                    assigned_instance: None,
                    message: msg,
                });
            }
            continue;
        }

        // Special case: module with built-in crystal satisfies HSE requirement with note
        if req.peripheral_type == "OSC"
            && device.category != DeviceCategory::McuSoc
            && device.clock_spec.as_ref().map(|c| c.hse_pins.is_empty()).unwrap_or(false)
        {
            item_results.push(RequirementCheckResult {
                requirement_id: req.id.clone(),
                purpose: req.purpose.clone(),
                priority: req.priority.clone(),
                status: "ok".into(),
                assigned_instance: Some("模组内置主晶振".into()),
                message: "模组已内置主晶振，无需占用外部引脚".into(),
            });
            preview_assignments.push(format!("{}: 模组内置主晶振", req.purpose));
            continue;
        }

        // First try strict match, then allow ULPI fallback as limitation
        let mut matched: Option<(&PeripheralInstanceSpec, HashMap<String, String>, Option<String>, Vec<String>)> = None;

        for allow_fallback in [false, true] {
            for spec in &device.peripherals {
                if used_instances.contains(&spec.instance) {
                    continue;
                }
                let (ok, lim) = peripheral_matches_requirement(spec, req, allow_fallback);
                if !ok {
                    continue;
                }
                if let Some((mapping, _rg, warns)) =
                    find_instance_pin_mapping(&device, spec, req, &occupied_pins, true, None, 0)
                {
                    matched = Some((spec, mapping, lim, warns));
                    break;
                }
            }
            if matched.is_some() {
                break;
            }
        }

        if let Some((spec, mapping, lim, warns)) = matched {
            used_instances.insert(spec.instance.clone());
            let mut pin_pairs: Vec<String> = mapping
                .iter()
                .map(|(s, p)| format!("{}→{}", s, p))
                .collect();
            pin_pairs.sort();
            for p in mapping.values() {
                occupied_pins.insert(p.clone());
            }

            preview_assignments.push(format!(
                "{}: {} ({})",
                req.purpose,
                spec.instance,
                pin_pairs.join(", ")
            ));

            if let Some(l) = lim {
                has_limitation = true;
                limitations.push(format!("「{}」: {}", req.purpose, l));
                score -= 12;
                item_results.push(RequirementCheckResult {
                    requirement_id: req.id.clone(),
                    purpose: req.purpose.clone(),
                    priority: req.priority.clone(),
                    status: "limitation".into(),
                    assigned_instance: Some(spec.instance.clone()),
                    message: l,
                });
            } else if !warns.is_empty() {
                has_limitation = true;
                let w = warns.join("；");
                limitations.push(format!("「{}」: {}", req.purpose, w));
                score -= 5;
                item_results.push(RequirementCheckResult {
                    requirement_id: req.id.clone(),
                    purpose: req.purpose.clone(),
                    priority: req.priority.clone(),
                    status: "limitation".into(),
                    assigned_instance: Some(spec.instance.clone()),
                    message: format!("已分配至 {}，注意：{}", spec.instance, w),
                });
            } else {
                item_results.push(RequirementCheckResult {
                    requirement_id: req.id.clone(),
                    purpose: req.purpose.clone(),
                    priority: req.priority.clone(),
                    status: "ok".into(),
                    assigned_instance: Some(spec.instance.clone()),
                    message: format!("已匹配 {} ({})", spec.instance, pin_pairs.join(", ")),
                });
            }

            if spec.required_clock_mhz.is_some() && device.coverage.clock_tree != CoverageLevel::Full {
                unverified_items.push(format!(
                    "「{}」({}) 所需时钟尚未在时钟树中验证",
                    req.purpose, spec.instance
                ));
            }
        } else {
            // Diagnose exact reason!
            let total_matching_type = device
                .peripherals
                .iter()
                .filter(|s| s.peripheral_type == req.peripheral_type)
                .count();
            let total_matching_caps = device
                .peripherals
                .iter()
                .filter(|s| peripheral_matches_requirement(s, req, false).0)
                .count();
            let total_matching_ulpi = device
                .peripherals
                .iter()
                .filter(|s| peripheral_matches_requirement(s, req, true).0)
                .count();

            let reason = if total_matching_type == 0 {
                format!("器件不具备 {} 硬件外设", req.peripheral_type)
            } else if total_matching_caps == 0 && total_matching_ulpi > 0 {
                format!(
                    "具备 {} 控制器，但缺少内置 PHY（需外接 ULPI PHY），且无剩余可用实例",
                    req.peripheral_type
                )
            } else if total_matching_caps < *type_req_counts.get(&req.peripheral_type).unwrap_or(&1) {
                format!(
                    "仅具备 {} 个满足条件的 {} 控制器，无法同时满足多路并发需求",
                    total_matching_caps, req.peripheral_type
                )
            } else {
                format!(
                    "硬件存在 {} 实例，但可用引脚已被其他外设或模组内部占用导致冲突",
                    req.peripheral_type
                )
            };

            if req.priority == Priority::Must {
                must_failed = true;
                direct_fail_reasons.push(format!("「{}」: {}", req.purpose, reason));
                score -= 30;
            } else if req.priority == Priority::Prefer {
                prefer_failed = true;
                score -= 10;
            } else {
                score -= 3;
            }

            item_results.push(RequirementCheckResult {
                requirement_id: req.id.clone(),
                purpose: req.purpose.clone(),
                priority: req.priority.clone(),
                status: "fail".into(),
                assigned_instance: None,
                message: reason,
            });
        }
    }

    if device.coverage.clock_tree != CoverageLevel::Full && !must_failed {
        unverified_items.push("器件时钟树数据未完整覆盖，时钟尚未验证".into());
    }

    let remaining_gpio = device
        .pins
        .iter()
        .filter(|p| pin_is_gpio(p) && !occupied_pins.contains(&p.id))
        .count() as i32;

    let (status, summary) = if must_failed {
        (
            MatchStatus::Unsatisfiable,
            direct_fail_reasons
                .first()
                .cloned()
                .unwrap_or_else(|| "存在无法满足的必须需求".into()),
        )
    } else if !unverified_items.is_empty() {
        (
            MatchStatus::Unverified,
            format!("引脚需求可行，但存在 {} 项尚未验证内容", unverified_items.len()),
        )
    } else if has_limitation {
        (
            MatchStatus::WithLimitations,
            limitations
                .first()
                .cloned()
                .unwrap_or_else(|| "满足需求但存在使用限制".into()),
        )
    } else if prefer_failed {
        (
            MatchStatus::MeetsRequired,
            "全部必须项已满足，部分优先项未能同时分配".into(),
        )
    } else {
        (
            MatchStatus::FullMatch,
            format!("已找到满足全部 {} 项需求的可行分配方案，预计剩余 {} 路 GPIO", requirements.len(), remaining_gpio),
        )
    };

    Some(DeviceEvaluation {
        device_id: device.id,
        variant_id: variant_id.map(|s| s.to_string()),
        status,
        score: score.max(0),
        estimated_remaining_gpio: remaining_gpio,
        total_available_gpio,
        summary,
        item_results,
        limitations,
        unverified_items,
        preview_assignments,
    })
}

/// Fast O(1) prefilter against DeviceSummary before decompressing full pin shards.
/// Returns Err(reasons) if mandatory peripheral counts definitely cannot be satisfied.
fn prefilter_summary(summary: &DeviceSummary, requirements: &[Requirement]) -> Result<(), Vec<String>> {
    let mut need_usb_hs = 0u32;
    let mut need_usb_fs = 0u32;
    let mut need_eth = 0u32;
    let mut need_sdio = 0u32;
    let mut need_uart = 0u32;
    let mut need_i2c = 0u32;
    let mut need_spi = 0u32;
    let mut need_pwm = 0u32;
    let mut need_can = 0u32;
    let mut need_gpio = 0u32;

    for r in requirements {
        if r.priority != Priority::Must {
            continue;
        }
        let c = r.count.max(1);
        match r.peripheral_type.as_str() {
            "USB_HS" => need_usb_hs += c,
            "USB_FS" => need_usb_fs += c,
            "ETH" => need_eth += c,
            "SDIO" => need_sdio += c,
            "UART" => need_uart += c,
            "I2C" => need_i2c += c,
            "SPI" => need_spi += c,
            "PWM" => need_pwm += 1,
            "CAN" => need_can += c,
            "GPIO" => need_gpio += c,
            _ => {}
        }
    }

    let pc = &summary.periph_counts;
    let mut fails = Vec::new();
    if need_usb_hs > pc.usb_hs {
        fails.push(format!("需要 {} 路 USB HS，器件仅具备 {} 路", need_usb_hs, pc.usb_hs));
    }
    if need_usb_fs > pc.usb_fs && (need_usb_fs + need_usb_hs) > (pc.usb_fs + pc.usb_hs) {
        fails.push(format!("需要 {} 路 USB FS，器件仅具备 {} 路", need_usb_fs, pc.usb_fs));
    }
    if need_eth > pc.eth_rmii {
        fails.push(format!("需要 {} 路以太网 (RMII)，器件无此硬件外设", need_eth));
    }
    if need_sdio > pc.sdio {
        fails.push(format!("需要 {} 路 SDIO/SDMMC，器件仅具备 {} 路", need_sdio, pc.sdio));
    }
    if need_uart > pc.uart {
        fails.push(format!("需要 {} 路 UART，器件仅具备 {} 路", need_uart, pc.uart));
    }
    if need_i2c > pc.i2c {
        fails.push(format!("需要 {} 路 I2C，器件仅具备 {} 路", need_i2c, pc.i2c));
    }
    if need_spi > pc.spi {
        fails.push(format!("需要 {} 路 SPI，器件仅具备 {} 路", need_spi, pc.spi));
    }
    if need_pwm > 0 && pc.pwm == 0 {
        fails.push("需要 PWM 定时器输出，器件无可用通道".into());
    }
    if need_can > pc.can {
        fails.push(format!("需要 {} 路 CAN，器件仅具备 {} 路", need_can, pc.can));
    }
    if need_gpio > summary.gpio_count {
        fails.push(format!("需要 {} 路 GPIO，器件可用 GPIO 仅 {} 路", need_gpio, summary.gpio_count));
    }

    if fails.is_empty() {
        Ok(())
    } else {
        Err(fails)
    }
}

fn quick_summary_eval(
    summary: &DeviceSummary,
    variant_id: Option<&str>,
    requirements: &[Requirement],
    fail_reasons: Option<Vec<String>>,
) -> DeviceEvaluation {
    let total_gpio = summary.gpio_count as i32;
    if let Some(fails) = fail_reasons {
        return DeviceEvaluation {
            device_id: summary.id.clone(),
            variant_id: variant_id.map(|s| s.to_string()),
            status: MatchStatus::Unsatisfiable,
            score: 10,
            estimated_remaining_gpio: total_gpio,
            total_available_gpio: total_gpio,
            summary: fails.first().cloned().unwrap_or_else(|| "不满足必须外设需求".into()),
            item_results: vec![],
            limitations: fails,
            unverified_items: vec![],
            preview_assignments: vec![],
        };
    }

    if requirements.is_empty() {
        let mut unverified_items = Vec::new();
        if summary.coverage.clock_tree != CoverageLevel::Full {
            unverified_items.push("时钟树数据尚未完整覆盖".into());
        }
        return DeviceEvaluation {
            device_id: summary.id.clone(),
            variant_id: variant_id.map(|s| s.to_string()),
            status: if !unverified_items.is_empty() {
                MatchStatus::Unverified
            } else {
                MatchStatus::FullMatch
            },
            score: 100,
            estimated_remaining_gpio: total_gpio,
            total_available_gpio: total_gpio,
            summary: "未设置外设需求，按器件型号直接选型。".into(),
            item_results: vec![],
            limitations: vec![],
            unverified_items,
            preview_assignments: vec![],
        };
    }

    // Fast hardware-level match estimate when >200 devices pass prefilter
    let mut est_pins = 0i32;
    let mut has_ulpi_lim = false;
    for r in requirements {
        let c = r.count.max(1) as i32;
        est_pins += match r.peripheral_type.as_str() {
            "USB_HS" => {
                if r.params.iter().any(|p| p == "builtin_phy") && !summary.periph_counts.usb_hs_builtin_phy {
                    has_ulpi_lim = true;
                    12 * c
                } else {
                    2 * c
                }
            }
            "ETH" => 9 * c,
            "SDIO" => 6 * c,
            "SPI" => 4 * c,
            "UART" | "I2C" | "USB_FS" | "CAN" | "DEBUG" | "OSC" => 2 * c,
            _ => c,
        };
    }
    let rem = (total_gpio - est_pins).max(0);
    let mut unverified = Vec::new();
    if summary.coverage.clock_tree != CoverageLevel::Full {
        unverified.push("时钟树数据尚未完整覆盖".into());
    }
    let (status, score, msg) = if has_ulpi_lim {
        (
            MatchStatus::WithLimitations,
            85,
            "满足外设数量要求（USB HS 需外接 ULPI PHY），选中器件可查看详细引脚预分配".into(),
        )
    } else if !unverified.is_empty() {
        (
            MatchStatus::Unverified,
            90,
            "满足硬件外设规格（选中器件可查看精确引脚校验）".into(),
        )
    } else {
        (
            MatchStatus::FullMatch,
            96,
            format!("满足硬件规格与外设数量，预计剩余 ~{} 路 GPIO（选中后查看引脚级详情）", rem),
        )
    };
    DeviceEvaluation {
        device_id: summary.id.clone(),
        variant_id: variant_id.map(|s| s.to_string()),
        status,
        score,
        estimated_remaining_gpio: rem,
        total_available_gpio: total_gpio,
        summary: msg,
        item_results: vec![],
        limitations: if has_ulpi_lim {
            vec!["USB HS 未内置高速 PHY，需外接 ULPI PHY".into()]
        } else {
            vec![]
        },
        unverified_items: unverified,
        preview_assignments: vec![],
    }
}

/// Evaluate the entire embedded catalog (3,000+ devices) in milliseconds using summary prefiltering
/// and targeted pin-level solving for feasible candidates.
pub fn evaluate_catalog_fast(
    requirements: &[Requirement],
    variant_selections: &HashMap<String, String>,
) -> Vec<DeviceEvaluation> {
    let summaries = all_summaries();
    if requirements.is_empty() {
        return summaries
            .iter()
            .map(|s| {
                let vid = variant_selections
                    .get(&s.id)
                    .map(|v| v.as_str())
                    .or_else(|| s.variants.first().map(|v| v.id.as_str()));
                quick_summary_eval(s, vid, requirements, None)
            })
            .collect();
    }

    let mut passed_indices: Vec<usize> = Vec::new();
    let mut results: Vec<Option<DeviceEvaluation>> = vec![None; summaries.len()];

    for (idx, s) in summaries.iter().enumerate() {
        let vid = variant_selections
            .get(&s.id)
            .map(|v| v.as_str())
            .or_else(|| s.variants.first().map(|v| v.id.as_str()));
        match prefilter_summary(s, requirements) {
            Ok(()) => passed_indices.push(idx),
            Err(reasons) => {
                results[idx] = Some(quick_summary_eval(s, vid, requirements, Some(reasons)));
            }
        }
    }

    // Run full pin-level solver on up to 160 feasible candidates (always including hand-curated & non-devboard first)
    let full_solve_limit = 160usize;
    let mut solved_count = 0usize;
    for &idx in &passed_indices {
        let s = &summaries[idx];
        let vid = variant_selections
            .get(&s.id)
            .map(|v| v.as_str())
            .or_else(|| s.variants.first().map(|v| v.id.as_str()));
        let is_priority = s.shard.is_none() || solved_count < full_solve_limit;
        if is_priority {
            solved_count += 1;
            if let Some(ev) = evaluate_device(&s.id, vid, requirements) {
                results[idx] = Some(ev);
                continue;
            }
        }
        results[idx] = Some(quick_summary_eval(s, vid, requirements, None));
    }

    results.into_iter().flatten().collect()
}

/// Suggest relaxed requirements when few/no devices fully match (Section 3: "显示接近要求的器件")
pub fn suggest_relaxations(requirements: &[Requirement]) -> Vec<RelaxationOption> {
    let summaries = all_summaries();
    let empty_vars = HashMap::new();
    let mut options: Vec<RelaxationOption> = Vec::new();

    // Baseline count of feasible devices (FullMatch | MeetsRequired | WithLimitations)
    let count_feasible = |reqs: &[Requirement]| -> Vec<String> {
        let evals = evaluate_catalog_fast(reqs, &empty_vars);
        let mut names = Vec::new();
        for (ev, s) in evals.into_iter().zip(summaries.iter()) {
            if matches!(
                ev.status,
                MatchStatus::FullMatch | MatchStatus::MeetsRequired | MatchStatus::WithLimitations
            ) {
                names.push(s.part_number.clone());
            }
        }
        names
    };

    let base_matches = count_feasible(requirements);

    // 1. Try relaxing second USB_HS -> USB_FS
    let usb_hs_reqs: Vec<&Requirement> = requirements
        .iter()
        .filter(|r| r.peripheral_type == "USB_HS")
        .collect();
    if usb_hs_reqs.len() >= 2 {
        let target_req = usb_hs_reqs[1];
        let mut relaxed = requirements.to_vec();
        if let Some(r) = relaxed.iter_mut().find(|r| r.id == target_req.id) {
            r.peripheral_type = "USB_FS".into();
            r.mode = "Device · USB FS (12Mbps)".into();
            r.params = vec!["device".into(), "builtin_phy".into()];
        }
        let matches = count_feasible(&relaxed);
        if matches.len() > base_matches.len() {
            options.push(RelaxationOption {
                id: format!("relax-usbfs-{}", target_req.id),
                title: format!("将「{}」从 USB HS 放宽为 USB FS", target_req.purpose),
                description: "PC 虚拟键鼠 (HID) 通常仅需全速 USB 12Mbps，放宽后可解锁带单路 HS + 单路 FS 的高性价比 MCU。".into(),
                requirement_id: target_req.id.clone(),
                updated_mode: "USB_FS|Device · USB FS (12Mbps)".into(),
                updated_params: vec!["device".into(), "builtin_phy".into()],
                improved_count: matches.len() - base_matches.len(),
                matching_devices: matches,
            });
        }
    }

    // 2. Try relaxing SDIO 4-bit -> 1-bit
    for req in requirements.iter().filter(|r| r.peripheral_type == "SDIO" && r.params.iter().any(|p| p == "4bit")) {
        let mut relaxed = requirements.to_vec();
        if let Some(r) = relaxed.iter_mut().find(|r| r.id == req.id) {
            r.mode = "1 位模式".into();
            r.params = vec!["1bit".into()];
        }
        let matches = count_feasible(&relaxed);
        options.push(RelaxationOption {
            id: format!("relax-sdio1-{}", req.id),
            title: format!("将「{}」从 SDIO 4 位改为 1 位", req.purpose),
            description: "减少 3 根数据引脚占用 (D1-D3)，释放更多 GPIO 空间并降低封装引脚冲突。".into(),
            requirement_id: req.id.clone(),
            updated_mode: "SDIO|1 位模式".into(),
            updated_params: vec!["1bit".into()],
            improved_count: matches.len().saturating_sub(base_matches.len()),
            matching_devices: matches,
        });
    }

    // 3. Try relaxing USB_HS builtin_phy -> allow external ULPI PHY
    for req in requirements.iter().filter(|r| r.peripheral_type == "USB_HS" && r.params.iter().any(|p| p == "builtin_phy")) {
        let mut relaxed = requirements.to_vec();
        if let Some(r) = relaxed.iter_mut().find(|r| r.id == req.id) {
            r.mode = "允许外接 ULPI PHY".into();
            r.params = r.params.iter().filter(|p| p.as_str() != "builtin_phy").cloned().collect();
        }
        let matches = count_feasible(&relaxed);
        if matches.len() > base_matches.len() {
            options.push(RelaxationOption {
                id: format!("relax-ulpi-{}", req.id),
                title: format!("允许「{}」使用外置 ULPI PHY", req.purpose),
                description: "取消必须内置 HS PHY 的限制，可将 STM32H7/F4 等经典型号纳入候选。".into(),
                requirement_id: req.id.clone(),
                updated_mode: "USB_HS|允许外接 ULPI PHY".into(),
                updated_params: vec!["host".into()],
                improved_count: matches.len() - base_matches.len(),
                matching_devices: matches,
            });
            break;
        }
    }

    options
}

/// Auto-assign solver producing up to 4 candidate plans without modifying locked pins!
pub fn auto_assign_pins(
    device: &DeviceDefinition,
    project: &ProjectFile,
    prefs: &AssignmentPrefs,
) -> Vec<AutoAssignCandidate> {
    let mut candidates: Vec<AutoAssignCandidate> = Vec::new();
    let total_reqs = project.requirements.len();

    let strategies: Vec<(&str, usize, bool, Option<&str>)> = vec![
        ("方案 A · 均衡优先", 0, prefs.avoid_boot_pins, prefs.prefer_side.as_deref()),
        ("方案 B · 备选重映射/通道", 1, prefs.avoid_boot_pins, prefs.prefer_side.as_deref()),
        ("方案 C · 侧边紧凑布线", 2, prefs.avoid_boot_pins, Some(prefs.prefer_side.as_deref().unwrap_or("left"))),
        ("方案 D · 最大兼容备选", 3, false, None),
    ];

    let mut seen_signatures: HashSet<String> = HashSet::new();

    for (idx, (label, remap_pref, avoid_boot, pref_side)) in strategies.into_iter().enumerate() {
        let mut next_map: HashMap<String, PinAssignment> = HashMap::new();
        let mut occupied_pins: HashSet<String> = HashSet::new();
        let mut used_instances: HashSet<String> = HashSet::new();
        let mut satisfied_reqs: HashSet<String> = HashSet::new();

        // 1. Always preserve LOCKED pins first!
        for (pid, assign) in &project.pin_assignments {
            let keep = if assign.locked {
                true
            } else {
                prefs.mode == "fill_empty"
            };
            if keep && (assign.signal.is_some() || assign.category != "idle") {
                next_map.insert(pid.clone(), assign.clone());
                occupied_pins.insert(pid.clone());
                if let Some(inst) = &assign.peripheral_instance {
                    if inst != "GPIO" {
                        used_instances.insert(inst.clone());
                    }
                }
                if let Some(rid) = &assign.requirement_id {
                    satisfied_reqs.insert(rid.clone());
                }
            }
        }

        if device.coverage.clock_model == ClockModel::WchBle && project.clock_config.lse_enabled {
            if let Some(spec) = &device.clock_spec {
                occupied_pins.extend(spec.lse_pins.iter().cloned());
                used_instances.insert("OSC_LSE".into());
            }
        }

        // Also if HSE is enabled in clock config, reserve HSE pins
        if project.clock_config.hse_enabled {
            if let Some(cspec) = &device.clock_spec {
                for (i, pid) in cspec.hse_pins.iter().enumerate() {
                    if !occupied_pins.contains(pid) {
                        let sig = if i == 0 { "OSC_IN" } else { "OSC_OUT" };
                        next_map.insert(
                            pid.clone(),
                            PinAssignment {
                                pin_id: pid.clone(),
                                signal: Some(sig.into()),
                                peripheral_instance: Some("OSC_HSE".into()),
                                peripheral_type: Some("OSC".into()),
                                requirement_id: None,
                                category: "crystal".into(),
                                remap_group: None,
                                net_name: format!("HSE_{}", sig),
                                direction: "Alternate".into(),
                                pull: "None".into(),
                                speed: "High".into(),
                                output_type: "PushPull".into(),
                                notes: "时钟树外部主晶振自动保留".into(),
                                locked: false,
                            },
                        );
                        occupied_pins.insert(pid.clone());
                        used_instances.insert("OSC_HSE".into());
                    }
                }
            }
        }

        // If preserve_debug is set and no DEBUG requirement already satisfied, reserve SWD if free
        if prefs.preserve_debug && !used_instances.iter().any(|i| i.starts_with("DEBUG")) {
            if let Some(dbg_spec) = device.peripherals.iter().find(|p| p.peripheral_type == "DEBUG") {
                let dummy_req = Requirement {
                    id: "sys-dbg".into(),
                    purpose: "调试接口".into(),
                    peripheral_type: "DEBUG".into(),
                    count: 1,
                    mode: "SWD".into(),
                    params: vec!["swd".into()],
                    priority: Priority::Prefer,
                };
                if let Some((mapping, rg, _)) = find_instance_pin_mapping(
                    device,
                    dbg_spec,
                    &dummy_req,
                    &occupied_pins,
                    avoid_boot,
                    pref_side,
                    remap_pref,
                ) {
                    for (sig_name, pid) in mapping {
                        next_map.insert(
                            pid.clone(),
                            PinAssignment {
                                pin_id: pid.clone(),
                                signal: Some(sig_name.clone()),
                                peripheral_instance: Some(dbg_spec.instance.clone()),
                                peripheral_type: Some("DEBUG".into()),
                                requirement_id: project
                                    .requirements
                                    .iter()
                                    .find(|r| r.peripheral_type == "DEBUG")
                                    .map(|r| r.id.clone()),
                                category: "debug".into(),
                                remap_group: rg.clone(),
                                net_name: format!("DBG_{}", sig_name),
                                direction: "Alternate".into(),
                                pull: "None".into(),
                                speed: "High".into(),
                                output_type: "PushPull".into(),
                                notes: "自动保留调试接口".into(),
                                locked: false,
                            },
                        );
                        occupied_pins.insert(pid);
                    }
                    used_instances.insert(dbg_spec.instance.clone());
                    if let Some(r) = project.requirements.iter().find(|r| r.peripheral_type == "DEBUG") {
                        satisfied_reqs.insert(r.id.clone());
                    }
                }
            }
        }

        // Detect requirements already satisfied by locked/preserved pins (e.g., locked UART TX/RX)
        for req in &project.requirements {
            if satisfied_reqs.contains(&req.id) {
                continue;
            }
            if req.peripheral_type == "GPIO" {
                let existing_gpio = next_map
                    .values()
                    .filter(|a| a.category == "gpio" && a.requirement_id.as_deref() == Some(&req.id))
                    .count();
                if existing_gpio >= req.count.max(1) as usize {
                    satisfied_reqs.insert(req.id.clone());
                }
            } else {
                // Check if an existing locked peripheral of this type already covers its required signals
                let mut by_inst: HashMap<&str, HashSet<&str>> = HashMap::new();
                for a in next_map.values() {
                    if a.peripheral_type.as_deref() == Some(req.peripheral_type.as_str()) {
                        if let (Some(inst), Some(s)) = (a.peripheral_instance.as_deref(), a.signal.as_deref()) {
                            by_inst.entry(inst).or_default().insert(s);
                        }
                    }
                }
                for (inst, sigs) in by_inst {
                    if let Some(spec) = device.peripherals.iter().find(|p| p.instance == inst) {
                        let req_sigs = required_signals_for_req(spec, req);
                        if req_sigs.iter().all(|rs| sigs.contains(rs.as_str())) {
                            satisfied_reqs.insert(req.id.clone());
                            break;
                        }
                    }
                }
            }
        }

        // Order remaining requirements by Priority
        let mut pending: Vec<&Requirement> = project
            .requirements
            .iter()
            .filter(|r| !satisfied_reqs.contains(&r.id))
            .collect();
        pending.sort_by_key(|r| match r.priority {
            Priority::Must => 0,
            Priority::Prefer => 1,
            Priority::Optional => 2,
        });

        let mut penalties: Vec<String> = Vec::new();
        let mut score = 100i32;

        for req in pending {
            if req.peripheral_type == "GPIO" {
                let mut free_gpios: Vec<&PinDefinition> = device
                    .pins
                    .iter()
                    .filter(|p| pin_is_gpio(p) && !occupied_pins.contains(&p.id))
                    .collect();
                free_gpios.sort_by_key(|p| {
                    let mut c = 0i32;
                    if avoid_boot && p.is_strapping {
                        c += 100;
                    }
                    if let Some(ps) = pref_side {
                        if format!("{:?}", p.side).to_lowercase() != ps.to_lowercase() {
                            c += 25;
                        }
                    }
                    c + ((p.order as usize + remap_pref * 3) % 13) as i32
                });
                let needed = req.count.max(1) as usize;
                let assigned_cnt = free_gpios.len().min(needed);
                for (gi, p) in free_gpios.into_iter().take(assigned_cnt).enumerate() {
                    if p.is_strapping {
                        score -= 12;
                        penalties.push(format!("GPIO 分配使用了特殊脚 {} (-12)", p.id));
                    }
                    next_map.insert(
                        p.id.clone(),
                        PinAssignment {
                            pin_id: p.id.clone(),
                            signal: Some("GPIO".into()),
                            peripheral_instance: Some("GPIO".into()),
                            peripheral_type: Some("GPIO".into()),
                            requirement_id: Some(req.id.clone()),
                            category: if p.is_strapping { "risk".into() } else { "gpio".into() },
                            remap_group: None,
                            net_name: format!("{}_{}", req.purpose, gi + 1),
                            direction: "Output".into(),
                            pull: "None".into(),
                            speed: "Low".into(),
                            output_type: "PushPull".into(),
                            notes: req.purpose.clone(),
                            locked: false,
                        },
                    );
                    occupied_pins.insert(p.id.clone());
                }
                if assigned_cnt == needed {
                    satisfied_reqs.insert(req.id.clone());
                } else {
                    score -= 25;
                    penalties.push(format!("「{}」仅分配到 {}/{} 路 GPIO (-25)", req.purpose, assigned_cnt, needed));
                }
                continue;
            }

            // Try to find a free peripheral instance
            let mut allocated = false;
            let specs_len = device.peripherals.len();
            for s_idx in 0..specs_len {
                let spec = &device.peripherals[(s_idx + remap_pref) % specs_len];
                if used_instances.contains(&spec.instance) {
                    continue;
                }
                let (ok, lim) = peripheral_matches_requirement(spec, req, true);
                if !ok {
                    continue;
                }
                if let Some((mapping, rg, warns)) = find_instance_pin_mapping(
                    device,
                    spec,
                    req,
                    &occupied_pins,
                    avoid_boot,
                    pref_side,
                    remap_pref,
                ) {
                    if let Some(l) = lim {
                        score -= 10;
                        penalties.push(format!("{} (-10)", l));
                    }
                    for w in warns {
                        score -= 8;
                        penalties.push(format!("{} (-8)", w));
                    }
                    let cat = match req.peripheral_type.as_str() {
                        "DEBUG" => "debug",
                        "OSC" => "crystal",
                        _ => "peripheral",
                    };
                    for (sig_name, pid) in mapping {
                        let is_strap = device
                            .pins
                            .iter()
                            .find(|p| p.id == pid)
                            .map(|p| p.is_strapping)
                            .unwrap_or(false);
                        next_map.insert(
                            pid.clone(),
                            PinAssignment {
                                pin_id: pid.clone(),
                                signal: Some(sig_name.clone()),
                                peripheral_instance: Some(spec.instance.clone()),
                                peripheral_type: Some(spec.peripheral_type.clone()),
                                requirement_id: Some(req.id.clone()),
                                category: if is_strap { "risk".into() } else { cat.into() },
                                remap_group: rg.clone(),
                                net_name: format!("{}_{}", spec.instance, sig_name),
                                direction: "Alternate".into(),
                                pull: if req.peripheral_type == "I2C" { "PullUp".into() } else { "None".into() },
                                speed: "High".into(),
                                output_type: if req.peripheral_type == "I2C" { "OpenDrain".into() } else { "PushPull".into() },
                                notes: req.purpose.clone(),
                                locked: false,
                            },
                        );
                        occupied_pins.insert(pid);
                    }
                    used_instances.insert(spec.instance.clone());
                    satisfied_reqs.insert(req.id.clone());
                    allocated = true;
                    break;
                }
            }

            if !allocated {
                let deduct = match req.priority {
                    Priority::Must => 30,
                    Priority::Prefer => 12,
                    Priority::Optional => 4,
                };
                score -= deduct;
                penalties.push(format!("未满足「{}」(-{})", req.purpose, deduct));
            }
        }

        // Compute diff vs current project
        let mut diff_summary = Vec::new();
        let mut change_count = 0usize;
        let all_keys: HashSet<&String> = next_map
            .keys()
            .chain(project.pin_assignments.keys())
            .collect();
        let mut sorted_keys: Vec<&String> = all_keys.into_iter().collect();
        sorted_keys.sort();

        for k in sorted_keys {
            let old = project.pin_assignments.get(k);
            let new = next_map.get(k);
            match (old, new) {
                (None, Some(n)) => {
                    change_count += 1;
                    diff_summary.push(format!(
                        "+ {}: {}.{}",
                        k,
                        n.peripheral_instance.as_deref().unwrap_or("GPIO"),
                        n.signal.as_deref().unwrap_or("GPIO")
                    ));
                }
                (Some(o), None) => {
                    if o.signal.is_some() {
                        change_count += 1;
                        diff_summary.push(format!(
                            "- {}: 释放 {}.{}",
                            k,
                            o.peripheral_instance.as_deref().unwrap_or("GPIO"),
                            o.signal.as_deref().unwrap_or("GPIO")
                        ));
                    }
                }
                (Some(o), Some(n)) => {
                    if o.signal != n.signal || o.peripheral_instance != n.peripheral_instance {
                        change_count += 1;
                        diff_summary.push(format!(
                            "~ {}: {}.{} → {}.{}",
                            k,
                            o.peripheral_instance.as_deref().unwrap_or("空闲"),
                            o.signal.as_deref().unwrap_or(""),
                            n.peripheral_instance.as_deref().unwrap_or("GPIO"),
                            n.signal.as_deref().unwrap_or("GPIO")
                        ));
                    }
                }
                _ => {}
            }
        }

        if prefs.minimize_changes && change_count > 0 {
            let penalty = (change_count as i32).min(15);
            score -= penalty;
            penalties.push(format!("变更 {} 个引脚 (-{})", change_count, penalty));
        }

        let remaining_gpio = device
            .pins
            .iter()
            .filter(|p| pin_is_gpio(p) && !occupied_pins.contains(&p.id))
            .count() as i32;

        // Deduplicate identical pin assignments
        let mut sig_parts: Vec<String> = next_map
            .iter()
            .map(|(k, v)| {
                format!(
                    "{}:{}:{}",
                    k,
                    v.peripheral_instance.as_deref().unwrap_or(""),
                    v.signal.as_deref().unwrap_or("")
                )
            })
            .collect();
        sig_parts.sort();
        let signature = sig_parts.join("|");
        if seen_signatures.contains(&signature) && !candidates.is_empty() {
            continue;
        }
        seen_signatures.insert(signature);

        candidates.push(AutoAssignCandidate {
            id: format!("cand-{}", idx + 1),
            label: label.to_string(),
            satisfied_count: satisfied_reqs.len(),
            total_requirements: total_reqs,
            change_count,
            remaining_gpio,
            score: score.max(0),
            penalties,
            assignments: next_map,
            diff_summary,
        });
    }

    candidates.sort_by(|a, b| {
        b.satisfied_count
            .cmp(&a.satisfied_count)
            .then_with(|| b.score.cmp(&a.score))
            .then_with(|| a.change_count.cmp(&b.change_count))
    });
    candidates
}

/// Full project validator (pins + remap integrity + strapping + requirements + clock)
pub fn validate_project(device: &DeviceDefinition, project: &ProjectFile) -> Vec<ValidationIssue> {
    let mut issues: Vec<ValidationIssue> = Vec::new();
    let mut seen_signals: HashMap<(String, String), Vec<String>> = HashMap::new();
    let mut used_remap_groups: HashMap<String, HashSet<String>> = HashMap::new();

    for (pid, assign) in &project.pin_assignments {
        if assign.category == "idle" && assign.signal.is_none() {
            continue;
        }

        let Some(pin_def) = device.pins.iter().find(|p| p.id == *pid) else {
            issues.push(ValidationIssue {
                id: format!("pin-missing-{}", pid),
                severity: "error".into(),
                source: "pin".into(),
                title: format!("引脚 {} 不存在于当前器件", pid),
                detail: "该引脚配置在当前封装中找不到对应物理引脚。".into(),
                target_pin_id: Some(pid.clone()),
                target_clock_node: None,
                requirement_id: None,
                suggestion: Some("清除无效引脚配置或重新分配".into()),
            });
            continue;
        };

        if pin_def.unrouted {
            issues.push(ValidationIssue {
                id: format!("pin-unrouted-{}", pid),
                severity: "error".into(),
                source: "pin".into(),
                title: format!("未引出引脚 {} 不可外部分配", pid),
                detail: "该引脚未引出至模组外部焊盘，无法承载外部信号。".into(),
                target_pin_id: Some(pid.clone()),
                target_clock_node: None,
                requirement_id: None,
                suggestion: Some("请将信号改配至其他可用外部焊盘".into()),
            });
        }

        if let Some(reason) = &pin_def.internal_use {
            issues.push(ValidationIssue {
                id: format!("pin-internal-{}", pid),
                severity: "error".into(),
                source: "pin".into(),
                title: format!("内部占用引脚 {} 不可外部分配", pid),
                detail: reason.clone(),
                target_pin_id: Some(pid.clone()),
                target_clock_node: None,
                requirement_id: None,
                suggestion: Some("释放此引脚并改用其他可用焊盘".into()),
            });
        }

        if pin_def.is_strapping {
            issues.push(ValidationIssue {
                id: format!("pin-strap-{}", pid),
                severity: "warning".into(),
                source: "pin".into(),
                title: format!("引脚 {} 为启动/受限脚", pid),
                detail: pin_def
                    .strapping_note
                    .clone()
                    .unwrap_or_else(|| "上电采样期间需保证合法电平".into()),
                target_pin_id: Some(pid.clone()),
                target_clock_node: None,
                requirement_id: None,
                suggestion: Some("如非必要，建议改配至普通 GPIO 或增加外部上下拉保护".into()),
            });
        }

        if let (Some(inst), Some(sig)) = (&assign.peripheral_instance, &assign.signal) {
            if inst != "GPIO" {
                seen_signals
                    .entry((inst.clone(), sig.clone()))
                    .or_default()
                    .push(pid.clone());
            }
            if let Some(rg) = &assign.remap_group {
                used_remap_groups
                    .entry(inst.clone())
                    .or_default()
                    .insert(rg.clone());
            }
        }
    }

    // Duplicate signal assignment check
    for ((inst, sig), pids) in seen_signals {
        if pids.len() > 1 {
            issues.push(ValidationIssue {
                id: format!("dup-{}-{}", inst, sig),
                severity: "error".into(),
                source: "pin".into(),
                title: format!("信号 {}.{} 重复分配到多个引脚", inst, sig),
                detail: format!("同时分配到了引脚：{}", pids.join(", ")),
                target_pin_id: pids.first().cloned(),
                target_clock_node: None,
                requirement_id: None,
                suggestion: Some("保留一个引脚，释放另一个重复分配".into()),
            });
        }
    }

    // Mixed remap groups check
    for (inst, groups) in used_remap_groups {
        if groups.len() > 1 {
            issues.push(ValidationIssue {
                id: format!("remap-split-{}", inst),
                severity: "error".into(),
                source: "pin".into(),
                title: format!("{} 跨越了多个重映射分组", inst),
                detail: format!(
                    "该器件要求 {} 整组重映射，当前同时使用了 {:?}，硬件无法工作。",
                    inst, groups
                ),
                target_pin_id: None,
                target_clock_node: None,
                requirement_id: None,
                suggestion: Some("请将外设统一切换到同一重映射分组".into()),
            });
        }
    }

    // Check requirement fulfillment on current pin assignments
    let mut assigned_by_type: HashMap<String, HashSet<String>> = HashMap::new();
    let mut gpio_count = 0usize;
    for a in project.pin_assignments.values() {
        if a.category == "gpio" || a.peripheral_type.as_deref() == Some("GPIO") {
            gpio_count += 1;
        } else if let (Some(pt), Some(inst)) = (&a.peripheral_type, &a.peripheral_instance) {
            assigned_by_type
                .entry(pt.clone())
                .or_default()
                .insert(inst.clone());
        }
    }

    let mut req_type_needed: HashMap<String, Vec<&Requirement>> = HashMap::new();
    for req in &project.requirements {
        req_type_needed
            .entry(req.peripheral_type.clone())
            .or_default()
            .push(req);
    }

    for (ptype, reqs) in req_type_needed {
        if ptype == "GPIO" {
            let total_needed: usize = reqs.iter().map(|r| r.count.max(1) as usize).sum();
            if gpio_count < total_needed {
                let first = reqs[0];
                issues.push(ValidationIssue {
                    id: format!("req-gpio-short-{}", first.id),
                    severity: if first.priority == Priority::Must {
                        "error".into()
                    } else {
                        "warning".into()
                    },
                    source: "requirement".into(),
                    title: format!("通用 GPIO 分配不足 ({}/{})", gpio_count, total_needed),
                    detail: format!("需求「{}」共需要 {} 路 GPIO，当前仅分配 {} 路。", first.purpose, total_needed, gpio_count),
                    target_pin_id: None,
                    target_clock_node: None,
                    requirement_id: Some(first.id.clone()),
                    suggestion: Some("使用「自动分配」快速补全剩余 GPIO".into()),
                });
            }
            continue;
        }

        // Skip OSC check if module has internal crystal
        if ptype == "OSC"
            && device.category != DeviceCategory::McuSoc
            && device.clock_spec.as_ref().map(|c| c.hse_pins.is_empty()).unwrap_or(false)
        {
            continue;
        }

        let used_cnt = assigned_by_type.get(&ptype).map(|s| s.len()).unwrap_or(0);
        if used_cnt < reqs.len() {
            for missing_req in reqs.iter().skip(used_cnt) {
                issues.push(ValidationIssue {
                    id: format!("req-unmet-{}", missing_req.id),
                    severity: match missing_req.priority {
                        Priority::Must => "error".into(),
                        Priority::Prefer => "warning".into(),
                        Priority::Optional => "info".into(),
                    },
                    source: "requirement".into(),
                    title: format!("需求「{}」({}) 尚未完成引脚分配", missing_req.purpose, missing_req.peripheral_type),
                    detail: format!(
                        "模式：{}，当前已分配 {} 个同类实例，需求共 {} 项。",
                        missing_req.mode, used_cnt, reqs.len()
                    ),
                    target_pin_id: None,
                    target_clock_node: None,
                    requirement_id: Some(missing_req.id.clone()),
                    suggestion: Some("在左侧外设树中选择信号分配，或点击「自动分配」".into()),
                });
            }
        }
    }

    // Clock issues
    let clock_eval = evaluate_clock(device, project);
    issues.extend(clock_eval.issues);

    issues
}

/// Resource overview separating hardware instances vs currently pin-assignable capacity (Section 5.4)
pub fn compute_resource_overview(
    device: &DeviceDefinition,
    project: &ProjectFile,
) -> ResourceOverview {
    let mut occupied_pins: HashSet<String> = HashSet::new();
    let mut used_instances: HashSet<String> = HashSet::new();
    let mut category_counts: HashMap<String, usize> = HashMap::new();

    for (pid, a) in &project.pin_assignments {
        if a.signal.is_some() || a.category != "idle" {
            occupied_pins.insert(pid.clone());
            *category_counts.entry(a.category.clone()).or_insert(0) += 1;
            if let Some(inst) = &a.peripheral_instance {
                if inst != "GPIO" {
                    used_instances.insert(inst.clone());
                }
            }
        }
    }

    let type_labels = [
        ("USB_HS", "USB 高速 (HS)"),
        ("USB_FS", "USB 全速 (FS)"),
        ("ETH", "以太网 (ETH)"),
        ("SDIO", "SDIO / SDMMC"),
        ("UART", "串口 (UART)"),
        ("I2C", "I²C 总线"),
        ("SPI", "SPI 总线"),
        ("PWM", "定时器 PWM"),
        ("DEBUG", "调试接口"),
        ("OSC", "外部晶振"),
    ];

    let mut peripheral_summaries = Vec::new();
    for (ptype, label) in type_labels {
        let specs: Vec<&PeripheralInstanceSpec> = device
            .peripherals
            .iter()
            .filter(|p| p.peripheral_type == ptype)
            .collect();
        if specs.is_empty() {
            continue;
        }
        let total = specs.len();
        let used = specs.iter().filter(|s| used_instances.contains(&s.instance)).count();
        let free = total - used;
        let mut assignable_now = 0usize;
        let mut blocking_details = Vec::new();

        for spec in specs.iter().filter(|s| !used_instances.contains(&s.instance)) {
            let dummy = Requirement {
                id: "chk".into(),
                purpose: label.into(),
                peripheral_type: ptype.into(),
                count: 1,
                mode: "".into(),
                params: vec![],
                priority: Priority::Optional,
            };
            if find_instance_pin_mapping(device, spec, &dummy, &occupied_pins, false, None, 0).is_some() {
                assignable_now += 1;
            } else {
                // Find which pins block this instance
                let req_sigs = required_signals_for_req(spec, &dummy);
                let mut blockers = Vec::new();
                for sig in req_sigs {
                    let cand_pins: Vec<&PinDefinition> = device
                        .pins
                        .iter()
                        .filter(|p| {
                            p.functions
                                .iter()
                                .any(|f| f.peripheral_instance == spec.instance && f.signal == sig)
                        })
                        .collect();
                    for cp in cand_pins {
                        if let Some(reason) = &cp.internal_use {
                            blockers.push(format!("{} ({}): {}", cp.id, sig, reason));
                        } else if let Some(assign) = project.pin_assignments.get(&cp.id) {
                            blockers.push(format!(
                                "{} ({}) 已被 {}.{} 占用{}",
                                cp.id,
                                sig,
                                assign.peripheral_instance.as_deref().unwrap_or("GPIO"),
                                assign.signal.as_deref().unwrap_or("GPIO"),
                                if assign.locked { " [锁定]" } else { "" }
                            ));
                        }
                    }
                }
                if blockers.is_empty() {
                    blockers.push(format!("{} 缺少可用外部焊盘", spec.instance));
                }
                blocking_details.push(format!("{}: {}", spec.instance, blockers.join("；")));
            }
        }

        let availability_state = if free == 0 {
            "exhausted".to_string()
        } else if assignable_now > 0 {
            "available".to_string()
        } else {
            "needs_pin_adjustment".to_string()
        };

        peripheral_summaries.push(PeripheralResourceSummary {
            peripheral_type: ptype.to_string(),
            label: label.to_string(),
            total_instances: total,
            used_instances: used,
            free_instances: free,
            assignable_now,
            availability_state,
            blocking_details,
        });
    }

    let gpio_internal = device.pins.iter().filter(|p| p.internal_use.is_some()).count();
    let gpio_unrouted = device.pins.iter().filter(|p| p.unrouted && p.internal_use.is_none()).count();
    let gpio_total = device.pins.iter().filter(|p| pin_is_gpio(p)).count();
    let gpio_used = device
        .pins
        .iter()
        .filter(|p| pin_is_gpio(p) && occupied_pins.contains(&p.id))
        .count();
    let gpio_free = gpio_total.saturating_sub(gpio_used);

    let eval = evaluate_device(&device.id, project.variant_id.as_deref(), &project.requirements);
    let requirement_results = eval.map(|e| e.item_results).unwrap_or_default();

    ResourceOverview {
        peripheral_summaries,
        gpio_total,
        gpio_used,
        gpio_free,
        gpio_internal,
        gpio_unrouted,
        category_counts,
        requirement_results,
    }
}

/// Preview device replacement / Save-As-and-Replace (Section 6)
/// Maps strictly by purpose & signal semantics, never blindly by pin name!
pub fn preview_device_migration(
    _old_device: &DeviceDefinition,
    project: &ProjectFile,
    target_device_id: &str,
    target_variant_id: Option<&str>,
    inherit_requirements: bool,
    inherit_assignments: bool,
) -> Option<MigrationPreview> {
    let target_device = resolve_device_with_variant(target_device_id, target_variant_id)?;

    let mut preserved: Vec<MigrationItem> = Vec::new();
    let mut needs_reassign: Vec<MigrationItem> = Vec::new();
    let mut unsupported: Vec<MigrationItem> = Vec::new();
    let mut unverified: Vec<MigrationItem> = Vec::new();

    let new_reqs = if inherit_requirements {
        project.requirements.clone()
    } else {
        vec![]
    };

    let mut new_assignments: HashMap<String, PinAssignment> = HashMap::new();
    let mut occupied: HashSet<String> = HashSet::new();
    let mut used_instances: HashSet<String> = HashSet::new();

    if inherit_assignments {
        // Group old assignments by peripheral instance so we map semantically
        let mut by_inst: HashMap<String, Vec<&PinAssignment>> = HashMap::new();
        for a in project.pin_assignments.values() {
            if a.category == "idle" && a.signal.is_none() {
                continue;
            }
            let key = a
                .peripheral_instance
                .clone()
                .unwrap_or_else(|| format!("GPIO_{}", a.pin_id));
            by_inst.entry(key).or_default().push(a);
        }

        let mut keys: Vec<String> = by_inst.keys().cloned().collect();
        keys.sort();

        for inst_key in keys {
            let group = &by_inst[&inst_key];
            let first = group[0];
            let ptype = first.peripheral_type.as_deref().unwrap_or("GPIO");

            if ptype == "GPIO" || first.category == "gpio" {
                for a in group {
                    // Preserve on same pin name ONLY if target pin exists and is assignable GPIO; else reassign
                    if let Some(tp) = target_device.pins.iter().find(|p| p.id == a.pin_id && pin_is_gpio(p) && !occupied.contains(&p.id)) {
                        let mut cloned = (*a).clone();
                        cloned.pin_id = tp.id.clone();
                        new_assignments.insert(tp.id.clone(), cloned);
                        occupied.insert(tp.id.clone());
                        preserved.push(MigrationItem {
                            label: format!("GPIO ({})", if a.net_name.is_empty() { &a.pin_id } else { &a.net_name }),
                            purpose: a.notes.clone(),
                            detail: format!("目标器件同名 GPIO {} 可直接保留", tp.id),
                            old_pin: Some(a.pin_id.clone()),
                            new_pin: Some(tp.id.clone()),
                        });
                    } else if let Some(tp) = target_device.pins.iter().find(|p| pin_is_gpio(p) && !occupied.contains(&p.id)) {
                        let mut cloned = (*a).clone();
                        cloned.pin_id = tp.id.clone();
                        cloned.locked = false;
                        new_assignments.insert(tp.id.clone(), cloned);
                        occupied.insert(tp.id.clone());
                        needs_reassign.push(MigrationItem {
                            label: format!("GPIO ({})", if a.net_name.is_empty() { &a.pin_id } else { &a.net_name }),
                            purpose: a.notes.clone(),
                            detail: format!("原引脚 {} 在目标器件不可直接兼容，已重映射到 {}", a.pin_id, tp.id),
                            old_pin: Some(a.pin_id.clone()),
                            new_pin: Some(tp.id.clone()),
                        });
                    } else {
                        unsupported.push(MigrationItem {
                            label: format!("GPIO ({})", a.net_name),
                            purpose: a.notes.clone(),
                            detail: "目标器件可用 GPIO 数量不足".into(),
                            old_pin: Some(a.pin_id.clone()),
                            new_pin: None,
                        });
                    }
                }
                continue;
            }

            // Peripheral group: match by peripheral_type + signals semantically!
            let matching_spec = target_device
                .peripherals
                .iter()
                .find(|s| s.peripheral_type == ptype && !used_instances.contains(&s.instance));

            if let Some(spec) = matching_spec {
                let dummy = Requirement {
                    id: first.requirement_id.clone().unwrap_or_default(),
                    purpose: first.notes.clone(),
                    peripheral_type: ptype.to_string(),
                    count: group.len() as u32,
                    mode: "".into(),
                    params: vec![],
                    priority: Priority::Must,
                };
                if let Some((mapping, rg, _)) =
                    find_instance_pin_mapping(&target_device, spec, &dummy, &occupied, true, None, 0)
                {
                    used_instances.insert(spec.instance.clone());
                    for old_a in group {
                        let sig = old_a.signal.as_deref().unwrap_or("");
                        if let Some(new_pid) = mapping.get(sig) {
                            let same_pin = *new_pid == old_a.pin_id;
                            let mut cloned = (*old_a).clone();
                            cloned.pin_id = new_pid.clone();
                            cloned.peripheral_instance = Some(spec.instance.clone());
                            cloned.remap_group = rg.clone();
                            if !same_pin {
                                cloned.locked = false;
                            }
                            new_assignments.insert(new_pid.clone(), cloned);
                            occupied.insert(new_pid.clone());

                            let item = MigrationItem {
                                label: format!("{}.{} → {}.{}", inst_key, sig, spec.instance, sig),
                                purpose: old_a.notes.clone(),
                                detail: if same_pin {
                                    format!("语义与引脚 {} 均兼容，保留原网络名 {}", new_pid, old_a.net_name)
                                } else {
                                    format!("按外设信号语义迁移至 {}（网络名 {} 已保留，原锁定已解除待确认）", new_pid, old_a.net_name)
                                },
                                old_pin: Some(old_a.pin_id.clone()),
                                new_pin: Some(new_pid.clone()),
                            };
                            if same_pin {
                                preserved.push(item);
                            } else {
                                needs_reassign.push(item);
                            }
                        } else {
                            unsupported.push(MigrationItem {
                                label: format!("{}.{}", inst_key, sig),
                                purpose: old_a.notes.clone(),
                                detail: format!("目标外设 {} 不支持信号 {}", spec.instance, sig),
                                old_pin: Some(old_a.pin_id.clone()),
                                new_pin: None,
                            });
                        }
                    }
                } else {
                    unsupported.push(MigrationItem {
                        label: format!("{} ({})", inst_key, ptype),
                        purpose: first.notes.clone(),
                        detail: "目标器件同类外设引脚冲突或被内部占用，无法自动迁移".into(),
                        old_pin: Some(first.pin_id.clone()),
                        new_pin: None,
                    });
                }
            } else {
                unsupported.push(MigrationItem {
                    label: format!("{} ({})", inst_key, ptype),
                    purpose: first.notes.clone(),
                    detail: format!("目标器件 {} 缺少足够的 {} 硬件外设实例", target_device.part_number, ptype),
                    old_pin: Some(first.pin_id.clone()),
                    new_pin: None,
                });
            }
        }
    }

    // Check inherited requirements against target device to catch unsupported requirements clearly!
    if inherit_requirements {
        if let Some(ev) = evaluate_device(target_device_id, target_variant_id, &new_reqs) {
            for r in ev.item_results {
                if r.status == "fail" {
                    let already = unsupported.iter().any(|u| u.purpose == r.purpose);
                    if !already {
                        unsupported.push(MigrationItem {
                            label: format!("需求：{}", r.purpose),
                            purpose: r.purpose.clone(),
                            detail: r.message,
                            old_pin: None,
                            new_pin: None,
                        });
                    }
                } else if r.status == "limitation" {
                    unverified.push(MigrationItem {
                        label: format!("受限需求：{}", r.purpose),
                        purpose: r.purpose.clone(),
                        detail: r.message,
                        old_pin: None,
                        new_pin: None,
                    });
                }
            }
        }
    }

    if target_device.coverage.clock_tree != CoverageLevel::Full {
        unverified.push(MigrationItem {
            label: "时钟树配置".into(),
            purpose: "系统时钟".into(),
            detail: "目标器件缺少完整时钟树数据，时钟配置尚未验证".into(),
            old_pin: None,
            new_pin: None,
        });
    } else {
        needs_reassign.push(MigrationItem {
            label: "时钟树参数".into(),
            purpose: "系统时钟".into(),
            detail: format!(
                "已初始化为 {} 的默认合法时钟参数，请在时钟树页面复核",
                target_device.part_number
            ),
            old_pin: None,
            new_pin: None,
        });
    }

    let mut migrated = project.clone();
    migrated.catalog_version = CATALOG_VERSION.to_string();
    migrated.device_id = target_device.id.clone();
    migrated.variant_id = target_variant_id.map(|s| s.to_string());
    migrated.requirements = new_reqs;
    migrated.pin_assignments = new_assignments;
    migrated.clock_config = default_clock_for_device(&target_device);
    migrated.updated_at = chrono::Utc::now().to_rfc3339();

    let full_part = if let Some(vid) = target_variant_id {
        format!("{}-{}", target_device.part_number, vid)
    } else {
        target_device.part_number.clone()
    };

    Some(MigrationPreview {
        target_device_id: target_device.id,
        target_variant_id: target_variant_id.map(|s| s.to_string()),
        target_part_number: full_part,
        preserved,
        needs_reassign,
        unsupported,
        unverified,
        migrated_project: migrated,
    })
}
