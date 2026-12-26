use crate::models::*;
use std::collections::HashMap;

fn default_dirs() -> Vec<String> {
    vec![
        "Alternate".into(),
        "Output".into(),
        "Input".into(),
        "Analog".into(),
    ]
}

fn default_pulls() -> Vec<String> {
    vec!["None".into(), "PullUp".into(), "PullDown".into()]
}

fn default_speeds() -> Vec<String> {
    vec![
        "Low".into(),
        "Medium".into(),
        "High".into(),
        "VeryHigh".into(),
    ]
}

fn default_outputs() -> Vec<String> {
    vec!["PushPull".into(), "OpenDrain".into()]
}

fn af(
    signal: &str,
    instance: &str,
    ptype: &str,
    category: &str,
    remap_group: Option<&str>,
    note: Option<&str>,
) -> AlternateFunction {
    AlternateFunction {
        signal: signal.to_string(),
        peripheral_instance: instance.to_string(),
        peripheral_type: ptype.to_string(),
        category: category.to_string(),
        remap_group: remap_group.map(|s| s.to_string()),
        requires_clock: None,
        note: note.map(|s| s.to_string()),
    }
}

fn make_gpio_pin(
    id: &str,
    phys: &str,
    gpio: &str,
    side: PinSide,
    order: u32,
    functions: Vec<AlternateFunction>,
) -> PinDefinition {
    let mut funcs = vec![af("GPIO", "GPIO", "GPIO", "gpio", None, None)];
    funcs.extend(functions);
    PinDefinition {
        id: id.to_string(),
        physical_pin: phys.to_string(),
        gpio_name: gpio.to_string(),
        internal_mcu_pin: None,
        side,
        order,
        kind: PinKind::Gpio,
        is_strapping: false,
        strapping_note: None,
        unrouted: false,
        internal_use: None,
        supported_directions: default_dirs(),
        supported_pulls: default_pulls(),
        supported_speeds: default_speeds(),
        supported_output_types: default_outputs(),
        functions: funcs,
    }
}

fn make_fixed_pin(
    id: &str,
    phys: &str,
    name: &str,
    side: PinSide,
    order: u32,
    kind: PinKind,
    internal_use: Option<&str>,
) -> PinDefinition {
    PinDefinition {
        id: id.to_string(),
        physical_pin: phys.to_string(),
        gpio_name: name.to_string(),
        internal_mcu_pin: None,
        side,
        order,
        kind,
        is_strapping: false,
        strapping_note: None,
        unrouted: false,
        internal_use: internal_use.map(|s| s.to_string()),
        supported_directions: vec![],
        supported_pulls: vec![],
        supported_speeds: vec![],
        supported_output_types: vec![],
        functions: vec![],
    }
}

fn sig(name: &str, required: bool) -> SignalSpec {
    SignalSpec {
        name: name.to_string(),
        required,
        mode_tag: None,
    }
}

fn sig_mode(name: &str, required: bool, mode: &str) -> SignalSpec {
    SignalSpec {
        name: name.to_string(),
        required,
        mode_tag: Some(mode.to_string()),
    }
}

fn pspec(
    instance: &str,
    ptype: &str,
    caps: &[&str],
    signals: Vec<SignalSpec>,
    requires_hse: bool,
    req_clk: Option<f64>,
    tol: Option<f64>,
    note: Option<&str>,
) -> PeripheralInstanceSpec {
    PeripheralInstanceSpec {
        instance: instance.to_string(),
        peripheral_type: ptype.to_string(),
        capabilities: caps.iter().map(|s| s.to_string()).collect(),
        signals,
        remap_groups: vec![],
        requires_hse,
        required_clock_mhz: req_clk,
        clock_tolerance_pct: tol,
        note: note.map(|s| s.to_string()),
    }
}

fn add_af(pins: &mut [PinDefinition], pin_id: &str, func: AlternateFunction) {
    if let Some(p) = pins.iter_mut().find(|p| p.id == pin_id) {
        p.functions.push(func);
    }
}

fn mark_strapping(pins: &mut [PinDefinition], pin_id: &str, note: &str) {
    if let Some(p) = pins.iter_mut().find(|p| p.id == pin_id) {
        p.is_strapping = true;
        p.strapping_note = Some(note.to_string());
    }
}

/// Helper to lay out a standard 4-sided LQFP/QFN pin ring from ordered pin specs
fn assign_quad_sides(pins: &mut [PinDefinition]) {
    let total = pins.len();
    let per_side = (total + 3) / 4;
    for (i, pin) in pins.iter_mut().enumerate() {
        pin.physical_pin = (i + 1).to_string();
        if i < per_side {
            pin.side = PinSide::Left;
            pin.order = i as u32;
        } else if i < per_side * 2 {
            pin.side = PinSide::Bottom;
            pin.order = (i - per_side) as u32;
        } else if i < per_side * 3 {
            pin.side = PinSide::Right;
            pin.order = (per_side * 3 - 1 - i) as u32;
        } else {
            pin.side = PinSide::Top;
            pin.order = (total - 1 - i) as u32;
        }
    }
}

/// 1. MIMXRT1062DVL6A — Dual USB 2.0 HS with Built-in PHY, 100M RMII, SDIO 4-bit (NanoKVM Full Match!)
fn build_mimxrt1062() -> DeviceDefinition {
    let mut pins: Vec<PinDefinition> = Vec::new();
    let pin_names: Vec<(&str, PinKind)> = vec![
        ("VDD_1", PinKind::Power),
        ("VSS_1", PinKind::Ground),
        ("XTALI", PinKind::Clock),
        ("XTALO", PinKind::Clock),
        ("USB_OTG1_DP", PinKind::Gpio),
        ("USB_OTG1_DN", PinKind::Gpio),
        ("USB_OTG1_VBUS", PinKind::Gpio),
        ("USB_OTG2_DP", PinKind::Gpio),
        ("USB_OTG2_DN", PinKind::Gpio),
        ("USB_OTG2_VBUS", PinKind::Gpio),
        ("GPIO_B0_00", PinKind::Gpio),
        ("GPIO_B0_01", PinKind::Gpio),
        ("GPIO_B0_02", PinKind::Gpio),
        ("GPIO_B0_03", PinKind::Gpio),
        ("GPIO_B0_04", PinKind::Gpio),
        ("GPIO_B0_05", PinKind::Gpio),
        ("GPIO_B0_06", PinKind::Gpio),
        ("GPIO_B0_07", PinKind::Gpio),
        ("GPIO_B0_08", PinKind::Gpio),
        ("GPIO_B0_09", PinKind::Gpio),
        ("GPIO_B1_04", PinKind::Gpio),
        ("GPIO_B1_05", PinKind::Gpio),
        ("GPIO_B1_06", PinKind::Gpio),
        ("GPIO_B1_07", PinKind::Gpio),
        ("GPIO_B1_08", PinKind::Gpio),
        ("GPIO_B1_09", PinKind::Gpio),
        ("GPIO_B1_10", PinKind::Gpio),
        ("GPIO_B1_11", PinKind::Gpio),
        ("GPIO_B1_12", PinKind::Gpio),
        ("GPIO_B1_13", PinKind::Gpio),
        ("VDD_2", PinKind::Power),
        ("VSS_2", PinKind::Ground),
        ("GPIO_SD_B0_00", PinKind::Gpio),
        ("GPIO_SD_B0_01", PinKind::Gpio),
        ("GPIO_SD_B0_02", PinKind::Gpio),
        ("GPIO_SD_B0_03", PinKind::Gpio),
        ("GPIO_SD_B0_04", PinKind::Gpio),
        ("GPIO_SD_B0_05", PinKind::Gpio),
        ("GPIO_AD_B0_06", PinKind::Gpio),
        ("GPIO_AD_B0_07", PinKind::Gpio),
        ("GPIO_AD_B0_09", PinKind::Gpio),
        ("GPIO_AD_B0_10", PinKind::Gpio),
        ("GPIO_AD_B0_11", PinKind::Gpio),
        ("GPIO_AD_B0_12", PinKind::Gpio),
        ("GPIO_AD_B0_13", PinKind::Gpio),
        ("GPIO_AD_B0_14", PinKind::Gpio),
        ("GPIO_AD_B0_15", PinKind::Gpio),
        ("GPIO_AD_B1_00", PinKind::Gpio),
        ("GPIO_AD_B1_01", PinKind::Gpio),
        ("GPIO_AD_B1_02", PinKind::Gpio),
        ("GPIO_AD_B1_03", PinKind::Gpio),
        ("GPIO_AD_B1_04", PinKind::Gpio),
        ("GPIO_AD_B1_05", PinKind::Gpio),
        ("GPIO_AD_B1_06", PinKind::Gpio),
        ("GPIO_AD_B1_07", PinKind::Gpio),
        ("GPIO_AD_B1_08", PinKind::Gpio),
        ("GPIO_AD_B1_09", PinKind::Gpio),
        ("GPIO_AD_B1_10", PinKind::Gpio),
        ("GPIO_AD_B1_11", PinKind::Gpio),
        ("GPIO_EMC_00", PinKind::Gpio),
        ("GPIO_EMC_01", PinKind::Gpio),
        ("POR_B", PinKind::Reset),
        ("BOOT_MODE0", PinKind::Boot),
        ("BOOT_MODE1", PinKind::Boot),
    ];

    for (idx, (name, kind)) in pin_names.iter().enumerate() {
        let p = match kind {
            PinKind::Gpio => make_gpio_pin(name, "", name, PinSide::Left, idx as u32, vec![]),
            PinKind::Clock => {
                let sig_name = if *name == "XTALI" { "OSC_IN" } else { "OSC_OUT" };
                let mut cp = make_fixed_pin(name, "", name, PinSide::Left, idx as u32, PinKind::Clock, None);
                cp.functions.push(af(sig_name, "OSC_HSE", "OSC", "crystal", None, Some("24 MHz 外部主晶振")));
                cp
            }
            _ => make_fixed_pin(name, "", name, PinSide::Left, idx as u32, kind.clone(), None),
        };
        pins.push(p);
    }
    assign_quad_sides(&mut pins);

    // Dual USB HS built-in PHY
    add_af(&mut pins, "USB_OTG1_DP", af("DP", "USB_OTG_HS1", "USB_HS", "peripheral", None, Some("内置 HS PHY")));
    add_af(&mut pins, "USB_OTG1_DN", af("DM", "USB_OTG_HS1", "USB_HS", "peripheral", None, Some("内置 HS PHY")));
    add_af(&mut pins, "USB_OTG2_DP", af("DP", "USB_OTG_HS2", "USB_HS", "peripheral", None, Some("内置 HS PHY")));
    add_af(&mut pins, "USB_OTG2_DN", af("DM", "USB_OTG_HS2", "USB_HS", "peripheral", None, Some("内置 HS PHY")));

    // Ethernet 100M RMII (ENET1)
    let rmii = [
        ("GPIO_B1_04", "RXD0"),
        ("GPIO_B1_05", "RXD1"),
        ("GPIO_B1_06", "CRS_DV"),
        ("GPIO_B1_07", "TXD0"),
        ("GPIO_B1_08", "TXD1"),
        ("GPIO_B1_09", "TX_EN"),
        ("GPIO_B1_10", "REF_CLK"),
        ("GPIO_B1_12", "MDC"),
        ("GPIO_B1_13", "MDIO"),
    ];
    for (p, s) in rmii {
        add_af(&mut pins, p, af(s, "ENET1", "ETH", "peripheral", None, Some("100M RMII")));
    }

    // SDIO 4-bit (USDHC1)
    let sdio = [
        ("GPIO_SD_B0_00", "CMD"),
        ("GPIO_SD_B0_01", "CLK"),
        ("GPIO_SD_B0_02", "D0"),
        ("GPIO_SD_B0_03", "D1"),
        ("GPIO_SD_B0_04", "D2"),
        ("GPIO_SD_B0_05", "D3"),
    ];
    for (p, s) in sdio {
        add_af(&mut pins, p, af(s, "USDHC1", "SDIO", "peripheral", None, Some("SDIO 4-bit")));
    }

    // SWD Debug
    add_af(&mut pins, "GPIO_AD_B0_06", af("SWDIO", "DEBUG_SWD", "DEBUG", "debug", None, None));
    add_af(&mut pins, "GPIO_AD_B0_07", af("SWCLK", "DEBUG_SWD", "DEBUG", "debug", None, None));

    // UARTs
    add_af(&mut pins, "GPIO_AD_B0_12", af("TX", "LPUART1", "UART", "peripheral", None, None));
    add_af(&mut pins, "GPIO_AD_B0_13", af("RX", "LPUART1", "UART", "peripheral", None, None));
    add_af(&mut pins, "GPIO_AD_B1_02", af("TX", "LPUART2", "UART", "peripheral", None, None));
    add_af(&mut pins, "GPIO_AD_B1_03", af("RX", "LPUART2", "UART", "peripheral", None, None));
    add_af(&mut pins, "GPIO_AD_B1_06", af("TX", "LPUART3", "UART", "peripheral", None, None));
    add_af(&mut pins, "GPIO_AD_B1_07", af("RX", "LPUART3", "UART", "peripheral", None, None));

    // I2C
    add_af(&mut pins, "GPIO_AD_B1_00", af("SCL", "LPI2C1", "I2C", "peripheral", None, None));
    add_af(&mut pins, "GPIO_AD_B1_01", af("SDA", "LPI2C1", "I2C", "peripheral", None, None));
    add_af(&mut pins, "GPIO_B0_04", af("SCL", "LPI2C2", "I2C", "peripheral", None, None));
    add_af(&mut pins, "GPIO_B0_05", af("SDA", "LPI2C2", "I2C", "peripheral", None, None));

    // SPI
    add_af(&mut pins, "GPIO_B0_00", af("SCK", "LPSPI4", "SPI", "peripheral", None, None));
    add_af(&mut pins, "GPIO_B0_01", af("NSS", "LPSPI4", "SPI", "peripheral", None, None));
    add_af(&mut pins, "GPIO_B0_02", af("MISO", "LPSPI4", "SPI", "peripheral", None, None));
    add_af(&mut pins, "GPIO_B0_03", af("MOSI", "LPSPI4", "SPI", "peripheral", None, None));

    // PWM
    add_af(&mut pins, "GPIO_AD_B0_10", af("CH1", "PWM1", "PWM", "peripheral", None, None));
    add_af(&mut pins, "GPIO_AD_B0_11", af("CH2", "PWM1", "PWM", "peripheral", None, None));
    add_af(&mut pins, "GPIO_B0_06", af("CH1", "PWM2", "PWM", "peripheral", None, None));
    add_af(&mut pins, "GPIO_B0_07", af("CH2", "PWM2", "PWM", "peripheral", None, None));
    add_af(&mut pins, "GPIO_B0_08", af("CH3", "PWM2", "PWM", "peripheral", None, None));
    add_af(&mut pins, "GPIO_B0_09", af("CH4", "PWM2", "PWM", "peripheral", None, None));

    mark_strapping(&mut pins, "GPIO_B0_04", "启动配置采样脚 (BT_CFG)，上电瞬间需避免强拉");
    mark_strapping(&mut pins, "GPIO_B0_05", "启动配置采样脚 (BT_CFG)");

    let peripherals = vec![
        pspec("USB_OTG_HS1", "USB_HS", &["host", "device", "builtin_phy", "hs"], vec![sig("DP", true), sig("DM", true)], true, Some(480.0), Some(0.25), Some("独立内置 HS PHY 控制器 1")),
        pspec("USB_OTG_HS2", "USB_HS", &["host", "device", "builtin_phy", "hs"], vec![sig("DP", true), sig("DM", true)], true, Some(480.0), Some(0.25), Some("独立内置 HS PHY 控制器 2，可与 HS1 并发")),
        pspec("ENET1", "ETH", &["rmii", "100m"], vec![sig("RXD0", true), sig("RXD1", true), sig("CRS_DV", true), sig("TXD0", true), sig("TXD1", true), sig("TX_EN", true), sig("REF_CLK", true), sig("MDC", false), sig("MDIO", false)], true, Some(50.0), Some(0.5), None),
        pspec("USDHC1", "SDIO", &["4bit", "1bit"], vec![sig("CMD", true), sig("CLK", true), sig("D0", true), sig_mode("D1", true, "4bit"), sig_mode("D2", true, "4bit"), sig_mode("D3", true, "4bit")], false, None, None, None),
        pspec("LPUART1", "UART", &["tx_rx"], vec![sig("TX", true), sig("RX", true)], false, None, None, None),
        pspec("LPUART2", "UART", &["tx_rx"], vec![sig("TX", true), sig("RX", true)], false, None, None, None),
        pspec("LPUART3", "UART", &["tx_rx"], vec![sig("TX", true), sig("RX", true)], false, None, None, None),
        pspec("LPI2C1", "I2C", &["master", "slave"], vec![sig("SCL", true), sig("SDA", true)], false, None, None, None),
        pspec("LPI2C2", "I2C", &["master", "slave"], vec![sig("SCL", true), sig("SDA", true)], false, None, None, None),
        pspec("LPSPI4", "SPI", &["master", "slave"], vec![sig("SCK", true), sig("MOSI", true), sig("MISO", true), sig("NSS", false)], false, None, None, None),
        pspec("PWM1", "PWM", &["2ch"], vec![sig("CH1", true), sig("CH2", false)], false, None, None, None),
        pspec("PWM2", "PWM", &["4ch", "2ch"], vec![sig("CH1", true), sig("CH2", false), sig("CH3", false), sig("CH4", false)], false, None, None, None),
        pspec("DEBUG_SWD", "DEBUG", &["swd"], vec![sig("SWDIO", true), sig("SWCLK", true)], false, None, None, None),
        pspec("OSC_HSE", "OSC", &["hse"], vec![sig("OSC_IN", true), sig("OSC_OUT", true)], false, None, None, None),
    ];

    DeviceDefinition {
        id: "mimxrt1062-dvl6a".into(),
        part_number: "MIMXRT1062DVL6A".into(),
        vendor: "NXP".into(),
        series: "i.MX RT1060".into(),
        core: "ARM Cortex-M7".into(),
        max_freq_mhz: 600,
        category: DeviceCategory::McuSoc,
        package_name: "MAPBGA-196 (精简 64 关键引脚视图)".into(),
        package_type: "QFN".into(),
        pin_count: 64,
        flash_kb: 0,
        ram_kb: 1024,
        voltage_min: 3.0,
        voltage_max: 3.6,
        internal_mcu: None,
        variants: vec![],
        coverage: DeviceCoverage {
            clock_model: ClockModel::Generic,
            package: CoverageLevel::Full,
            pins: CoverageLevel::Full,
            conflict_rules: CoverageLevel::Full,
            clock_tree: CoverageLevel::Full,
        },
        data_source: "NXP i.MX RT1060 Reference Manual Rev.3 (内置验证库)".into(),
        summary: "双路独立 USB 2.0 OTG HS（均内置 HS PHY）+ 100M RMII 以太网 + 4-bit SDIO，适合高速 USB/网络桥接与 IP-KVM。".into(),
        restrictions: vec!["无片内 Flash，需外挂 QSPI Flash 启动".into()],
        peripherals,
        pins,
        clock_spec: Some(ClockSpec {
            hsi_mhz: 24.0,
            lsi_khz: 32.768,
            hse_min_mhz: 24.0,
            hse_max_mhz: 24.0,
            hse_default_mhz: 24.0,
            hse_pins: vec!["XTALI".into(), "XTALO".into()],
            lse_pins: vec![],
            max_sysclk_mhz: 600.0,
            max_ahb_mhz: 600.0,
            max_apb1_mhz: 150.0,
            max_apb2_mhz: 150.0,
            vco_min_mhz: 480.0,
            vco_max_mhz: 1200.0,
            pllm_range: (1, 12),
            plln_range: (20, 100),
            pllp_options: vec![2, 4],
            pllq_options: vec![10, 20, 25],
            usb_requires_48mhz: true,
            usb_tolerance_pct: 0.25,
        }),
    }
}

/// 2. CH32V307VCT6 — WCH RISC-V4F, LQFP-100 (1x USB HS built-in PHY + 1x USB FS, ETH RMII, SDIO 4-bit, group remap)
fn build_ch32v307() -> DeviceDefinition {
    let mut pins: Vec<PinDefinition> = Vec::new();
    let specs: Vec<(&str, PinKind)> = vec![
        ("VDD_1", PinKind::Power),
        ("VSS_1", PinKind::Ground),
        ("PC13", PinKind::Gpio),
        ("PC14", PinKind::Gpio),
        ("PC15", PinKind::Gpio),
        ("PD0", PinKind::Gpio),
        ("PD1", PinKind::Gpio),
        ("NRST", PinKind::Reset),
        ("PC0", PinKind::Gpio),
        ("PC1", PinKind::Gpio),
        ("PC2", PinKind::Gpio),
        ("PC3", PinKind::Gpio),
        ("PA0", PinKind::Gpio),
        ("PA1", PinKind::Gpio),
        ("PA2", PinKind::Gpio),
        ("PA3", PinKind::Gpio),
        ("PA4", PinKind::Gpio),
        ("PA5", PinKind::Gpio),
        ("PA6", PinKind::Gpio),
        ("PA7", PinKind::Gpio),
        ("PC4", PinKind::Gpio),
        ("PC5", PinKind::Gpio),
        ("PB0", PinKind::Gpio),
        ("PB1", PinKind::Gpio),
        ("PB2", PinKind::Gpio),
        ("PB10", PinKind::Gpio),
        ("PB11", PinKind::Gpio),
        ("PB12", PinKind::Gpio),
        ("PB13", PinKind::Gpio),
        ("PB14", PinKind::Gpio),
        ("PB15", PinKind::Gpio),
        ("VDD_2", PinKind::Power),
        ("VSS_2", PinKind::Ground),
        ("PB6", PinKind::Gpio),
        ("PB7", PinKind::Gpio),
        ("PB8", PinKind::Gpio),
        ("PB9", PinKind::Gpio),
        ("PC6", PinKind::Gpio),
        ("PC7", PinKind::Gpio),
        ("PC8", PinKind::Gpio),
        ("PC9", PinKind::Gpio),
        ("PC10", PinKind::Gpio),
        ("PC11", PinKind::Gpio),
        ("PC12", PinKind::Gpio),
        ("PD2", PinKind::Gpio),
        ("PD5", PinKind::Gpio),
        ("PD6", PinKind::Gpio),
        ("PD8", PinKind::Gpio),
        ("PD9", PinKind::Gpio),
        ("PA8", PinKind::Gpio),
        ("PA9", PinKind::Gpio),
        ("PA10", PinKind::Gpio),
        ("PA11", PinKind::Gpio),
        ("PA12", PinKind::Gpio),
        ("PA13", PinKind::Gpio),
        ("PA14", PinKind::Gpio),
        ("PA15", PinKind::Gpio),
        ("PB3", PinKind::Gpio),
        ("PB4", PinKind::Gpio),
        ("PB5", PinKind::Gpio),
        ("PE0", PinKind::Gpio),
        ("PE1", PinKind::Gpio),
        ("BOOT0", PinKind::Boot),
        ("VSS_3", PinKind::Ground),
    ];

    for (idx, (name, kind)) in specs.iter().enumerate() {
        let p = match kind {
            PinKind::Gpio => make_gpio_pin(name, "", name, PinSide::Left, idx as u32, vec![]),
            _ => make_fixed_pin(name, "", name, PinSide::Left, idx as u32, kind.clone(), None),
        };
        pins.push(p);
    }
    assign_quad_sides(&mut pins);

    // HSE / LSE
    add_af(&mut pins, "PD0", af("OSC_IN", "OSC_HSE", "OSC", "crystal", None, Some("8 MHz 外部主晶振")));
    add_af(&mut pins, "PD1", af("OSC_OUT", "OSC_HSE", "OSC", "crystal", None, Some("8 MHz 外部主晶振")));
    add_af(&mut pins, "PC14", af("OSC32_IN", "OSC_LSE", "OSC", "crystal", None, Some("32.768 kHz RTC 晶振")));
    add_af(&mut pins, "PC15", af("OSC32_OUT", "OSC_LSE", "OSC", "crystal", None, Some("32.768 kHz RTC 晶振")));

    // USB HS (Built-in PHY) on PB6/PB7
    add_af(&mut pins, "PB6", af("DM", "USBHS1", "USB_HS", "peripheral", None, Some("内置 USB2.0 HS PHY")));
    add_af(&mut pins, "PB7", af("DP", "USBHS1", "USB_HS", "peripheral", None, Some("内置 USB2.0 HS PHY")));

    // USB FS on PA11/PA12
    add_af(&mut pins, "PA11", af("DM", "USBFS1", "USB_FS", "peripheral", None, Some("USB 全速 OTG")));
    add_af(&mut pins, "PA12", af("DP", "USBFS1", "USB_FS", "peripheral", None, Some("USB 全速 OTG")));

    // ETH 100M RMII
    for (p, s) in [
        ("PA1", "REF_CLK"),
        ("PA2", "MDIO"),
        ("PC1", "MDC"),
        ("PA7", "CRS_DV"),
        ("PC4", "RXD0"),
        ("PC5", "RXD1"),
        ("PB11", "TX_EN"),
        ("PB12", "TXD0"),
        ("PB13", "TXD1"),
    ] {
        add_af(&mut pins, p, af(s, "ETH1", "ETH", "peripheral", None, Some("100M RMII")));
    }

    // SDIO 4-bit
    for (p, s) in [
        ("PD2", "CMD"),
        ("PC12", "CLK"),
        ("PC8", "D0"),
        ("PC9", "D1"),
        ("PC10", "D2"),
        ("PC11", "D3"),
    ] {
        add_af(&mut pins, p, af(s, "SDIO1", "SDIO", "peripheral", None, None));
    }

    // USART1 (default PA9/PA10, remap PB6/PB7 - note conflicts with USBHS!)
    add_af(&mut pins, "PA9", af("TX", "USART1", "UART", "peripheral", Some("USART1_DEFAULT"), None));
    add_af(&mut pins, "PA10", af("RX", "USART1", "UART", "peripheral", Some("USART1_DEFAULT"), None));
    add_af(&mut pins, "PB6", af("TX", "USART1", "UART", "peripheral", Some("USART1_REMAP"), Some("整组重映射")));
    add_af(&mut pins, "PB7", af("RX", "USART1", "UART", "peripheral", Some("USART1_REMAP"), Some("整组重映射")));

    // USART2 (default PA2/PA3, remap PD5/PD6)
    add_af(&mut pins, "PA2", af("TX", "USART2", "UART", "peripheral", Some("USART2_DEFAULT"), None));
    add_af(&mut pins, "PA3", af("RX", "USART2", "UART", "peripheral", Some("USART2_DEFAULT"), None));
    add_af(&mut pins, "PD5", af("TX", "USART2", "UART", "peripheral", Some("USART2_REMAP"), Some("整组重映射")));
    add_af(&mut pins, "PD6", af("RX", "USART2", "UART", "peripheral", Some("USART2_REMAP"), Some("整组重映射")));

    // USART3 (default PB10/PB11, remap PD8/PD9)
    add_af(&mut pins, "PB10", af("TX", "USART3", "UART", "peripheral", Some("USART3_DEFAULT"), None));
    add_af(&mut pins, "PB11", af("RX", "USART3", "UART", "peripheral", Some("USART3_DEFAULT"), None));
    add_af(&mut pins, "PD8", af("TX", "USART3", "UART", "peripheral", Some("USART3_REMAP"), Some("整组重映射")));
    add_af(&mut pins, "PD9", af("RX", "USART3", "UART", "peripheral", Some("USART3_REMAP"), Some("整组重映射")));

    // I2C1 (PB6/PB7 default, PB8/PB9 remap) & I2C2 (PB10/PB11)
    add_af(&mut pins, "PB6", af("SCL", "I2C1", "I2C", "peripheral", Some("I2C1_DEFAULT"), None));
    add_af(&mut pins, "PB7", af("SDA", "I2C1", "I2C", "peripheral", Some("I2C1_DEFAULT"), None));
    add_af(&mut pins, "PB8", af("SCL", "I2C1", "I2C", "peripheral", Some("I2C1_REMAP"), Some("整组重映射")));
    add_af(&mut pins, "PB9", af("SDA", "I2C1", "I2C", "peripheral", Some("I2C1_REMAP"), Some("整组重映射")));
    add_af(&mut pins, "PB10", af("SCL", "I2C2", "I2C", "peripheral", None, None));
    add_af(&mut pins, "PB11", af("SDA", "I2C2", "I2C", "peripheral", None, None));

    // SPI1 (PA5/PA6/PA7 or PB3/PB4/PB5)
    add_af(&mut pins, "PA5", af("SCK", "SPI1", "SPI", "peripheral", Some("SPI1_DEFAULT"), None));
    add_af(&mut pins, "PA6", af("MISO", "SPI1", "SPI", "peripheral", Some("SPI1_DEFAULT"), None));
    add_af(&mut pins, "PA7", af("MOSI", "SPI1", "SPI", "peripheral", Some("SPI1_DEFAULT"), None));
    add_af(&mut pins, "PB3", af("SCK", "SPI1", "SPI", "peripheral", Some("SPI1_REMAP"), Some("整组重映射")));
    add_af(&mut pins, "PB4", af("MISO", "SPI1", "SPI", "peripheral", Some("SPI1_REMAP"), Some("整组重映射")));
    add_af(&mut pins, "PB5", af("MOSI", "SPI1", "SPI", "peripheral", Some("SPI1_REMAP"), Some("整组重映射")));

    // SPI2
    add_af(&mut pins, "PB13", af("SCK", "SPI2", "SPI", "peripheral", None, None));
    add_af(&mut pins, "PB14", af("MISO", "SPI2", "SPI", "peripheral", None, None));
    add_af(&mut pins, "PB15", af("MOSI", "SPI2", "SPI", "peripheral", None, None));

    // PWM (TIM2 / TIM3 / TIM4)
    add_af(&mut pins, "PA0", af("CH1", "TIM2", "PWM", "peripheral", None, None));
    add_af(&mut pins, "PA1", af("CH2", "TIM2", "PWM", "peripheral", None, None));
    add_af(&mut pins, "PA8", af("CH1", "TIM1", "PWM", "peripheral", None, None));
    add_af(&mut pins, "PA9", af("CH2", "TIM1", "PWM", "peripheral", None, None));
    add_af(&mut pins, "PC6", af("CH1", "TIM3", "PWM", "peripheral", None, None));
    add_af(&mut pins, "PC7", af("CH2", "TIM3", "PWM", "peripheral", None, None));
    add_af(&mut pins, "PB0", af("CH3", "TIM3", "PWM", "peripheral", None, None));
    add_af(&mut pins, "PB1", af("CH4", "TIM3", "PWM", "peripheral", None, None));

    // SWD Debug
    add_af(&mut pins, "PA13", af("SWDIO", "DEBUG_SWD", "DEBUG", "debug", None, None));
    add_af(&mut pins, "PA14", af("SWCLK", "DEBUG_SWD", "DEBUG", "debug", None, None));

    mark_strapping(&mut pins, "PB2", "BOOT1 启动采样脚，请勿在上电时错误拉高");

    let mut usart1 = pspec("USART1", "UART", &["tx_rx"], vec![sig("TX", true), sig("RX", true)], false, None, None, None);
    usart1.remap_groups = vec![
        RemapGroupSpec {
            group_id: "USART1_DEFAULT".into(),
            label: "默认映射 (PA9 / PA10)".into(),
            pins: HashMap::from([("TX".into(), "PA9".into()), ("RX".into(), "PA10".into())]),
        },
        RemapGroupSpec {
            group_id: "USART1_REMAP".into(),
            label: "重映射 (PB6 / PB7，与 USBHS 冲突)".into(),
            pins: HashMap::from([("TX".into(), "PB6".into()), ("RX".into(), "PB7".into())]),
        },
    ];

    let mut usart2 = pspec("USART2", "UART", &["tx_rx"], vec![sig("TX", true), sig("RX", true)], false, None, None, None);
    usart2.remap_groups = vec![
        RemapGroupSpec {
            group_id: "USART2_DEFAULT".into(),
            label: "默认映射 (PA2 / PA3)".into(),
            pins: HashMap::from([("TX".into(), "PA2".into()), ("RX".into(), "PA3".into())]),
        },
        RemapGroupSpec {
            group_id: "USART2_REMAP".into(),
            label: "完全重映射 (PD5 / PD6)".into(),
            pins: HashMap::from([("TX".into(), "PD5".into()), ("RX".into(), "PD6".into())]),
        },
    ];

    let mut spi1 = pspec("SPI1", "SPI", &["master", "slave"], vec![sig("SCK", true), sig("MISO", true), sig("MOSI", true)], false, None, None, None);
    spi1.remap_groups = vec![
        RemapGroupSpec {
            group_id: "SPI1_DEFAULT".into(),
            label: "默认映射 (PA5 / PA6 / PA7)".into(),
            pins: HashMap::from([("SCK".into(), "PA5".into()), ("MISO".into(), "PA6".into()), ("MOSI".into(), "PA7".into())]),
        },
        RemapGroupSpec {
            group_id: "SPI1_REMAP".into(),
            label: "重映射 (PB3 / PB4 / PB5)".into(),
            pins: HashMap::from([("SCK".into(), "PB3".into()), ("MISO".into(), "PB4".into()), ("MOSI".into(), "PB5".into())]),
        },
    ];

    let mut usart3 = pspec("USART3", "UART", &["tx_rx"], vec![sig("TX", true), sig("RX", true)], false, None, None, None);
    usart3.remap_groups = vec![
        RemapGroupSpec {
            group_id: "USART3_DEFAULT".into(),
            label: "默认映射 (PB10 / PB11)".into(),
            pins: HashMap::from([("TX".into(), "PB10".into()), ("RX".into(), "PB11".into())]),
        },
        RemapGroupSpec {
            group_id: "USART3_REMAP".into(),
            label: "完全重映射 (PD8 / PD9)".into(),
            pins: HashMap::from([("TX".into(), "PD8".into()), ("RX".into(), "PD9".into())]),
        },
    ];

    let mut i2c1 = pspec("I2C1", "I2C", &["master", "slave"], vec![sig("SCL", true), sig("SDA", true)], false, None, None, None);
    i2c1.remap_groups = vec![
        RemapGroupSpec {
            group_id: "I2C1_DEFAULT".into(),
            label: "默认映射 (PB6 / PB7，与 USBHS 冲突)".into(),
            pins: HashMap::from([("SCL".into(), "PB6".into()), ("SDA".into(), "PB7".into())]),
        },
        RemapGroupSpec {
            group_id: "I2C1_REMAP".into(),
            label: "重映射 (PB8 / PB9)".into(),
            pins: HashMap::from([("SCL".into(), "PB8".into()), ("SDA".into(), "PB9".into())]),
        },
    ];

    let peripherals = vec![
        pspec("USBHS1", "USB_HS", &["host", "device", "builtin_phy", "hs"], vec![sig("DP", true), sig("DM", true)], true, Some(48.0), Some(0.25), Some("仅 1 路内置 PHY 的 USB HS")),
        pspec("USBFS1", "USB_FS", &["host", "device", "builtin_phy", "fs"], vec![sig("DP", true), sig("DM", true)], true, Some(48.0), Some(0.25), Some("全速 12Mbps USB OTG")),
        pspec("ETH1", "ETH", &["rmii", "100m"], vec![sig("REF_CLK", true), sig("CRS_DV", true), sig("RXD0", true), sig("RXD1", true), sig("TX_EN", true), sig("TXD0", true), sig("TXD1", true), sig("MDC", false), sig("MDIO", false)], true, Some(50.0), Some(0.5), None),
        pspec("SDIO1", "SDIO", &["4bit", "1bit"], vec![sig("CMD", true), sig("CLK", true), sig("D0", true), sig_mode("D1", true, "4bit"), sig_mode("D2", true, "4bit"), sig_mode("D3", true, "4bit")], false, None, None, None),
        usart1,
        usart2,
        usart3,
        i2c1,
        pspec("I2C2", "I2C", &["master", "slave"], vec![sig("SCL", true), sig("SDA", true)], false, None, None, None),
        spi1,
        pspec("SPI2", "SPI", &["master", "slave"], vec![sig("SCK", true), sig("MISO", true), sig("MOSI", true)], false, None, None, None),
        pspec("TIM3", "PWM", &["4ch", "2ch"], vec![sig("CH1", true), sig("CH2", false), sig("CH3", false), sig("CH4", false)], false, None, None, None),
        pspec("TIM1", "PWM", &["2ch"], vec![sig("CH1", true), sig("CH2", false)], false, None, None, None),
        pspec("TIM2", "PWM", &["2ch"], vec![sig("CH1", true), sig("CH2", false)], false, None, None, None),
        pspec("DEBUG_SWD", "DEBUG", &["swd"], vec![sig("SWDIO", true), sig("SWCLK", true)], false, None, None, None),
        pspec("OSC_HSE", "OSC", &["hse"], vec![sig("OSC_IN", true), sig("OSC_OUT", true)], false, None, None, None),
    ];

    DeviceDefinition {
        id: "ch32v307vct6".into(),
        part_number: "CH32V307VCT6".into(),
        vendor: "WCH".into(),
        series: "CH32V30x".into(),
        core: "RISC-V4F (QingKe V4F)".into(),
        max_freq_mhz: 144,
        category: DeviceCategory::McuSoc,
        package_name: "LQFP-100 (64 关键引脚视图)".into(),
        package_type: "LQFP".into(),
        pin_count: 100,
        flash_kb: 256,
        ram_kb: 64,
        voltage_min: 2.5,
        voltage_max: 3.6,
        internal_mcu: None,
        variants: vec![],
        coverage: DeviceCoverage {
            clock_model: ClockModel::Generic,
            package: CoverageLevel::Full,
            pins: CoverageLevel::Full,
            conflict_rules: CoverageLevel::Full,
            clock_tree: CoverageLevel::Full,
        },
        data_source: "WCH CH32V307 Datasheet & Reference Manual v1.8".into(),
        summary: "自带 1 路内置 PHY 的 USB2.0 HS + 1 路 USB FS、100M RMII/10M PHY 以太网与 4-bit SDIO，性价比极高。".into(),
        restrictions: vec![
            "仅具备 1 路 USB HS（内置 PHY），第二路 USB 为 Full-Speed (12Mbps)".into(),
            "USART1 重映射到 PB6/PB7 时与 USBHS1 冲突".into(),
        ],
        peripherals,
        pins,
        clock_spec: Some(ClockSpec {
            hsi_mhz: 8.0,
            lsi_khz: 40.0,
            hse_min_mhz: 4.0,
            hse_max_mhz: 32.0,
            hse_default_mhz: 8.0,
            hse_pins: vec!["PD0".into(), "PD1".into()],
            lse_pins: vec!["PC14".into(), "PC15".into()],
            max_sysclk_mhz: 144.0,
            max_ahb_mhz: 144.0,
            max_apb1_mhz: 144.0,
            max_apb2_mhz: 144.0,
            vco_min_mhz: 96.0,
            vco_max_mhz: 288.0,
            pllm_range: (1, 8),
            plln_range: (12, 72),
            pllp_options: vec![2, 4],
            pllq_options: vec![2, 3, 4, 6],
            usb_requires_48mhz: true,
            usb_tolerance_pct: 0.25,
        }),
    }
}

/// 3. STM32H743VIT6 — ST Cortex-M7 @ 480MHz, LQFP-100
fn build_stm32h743() -> DeviceDefinition {
    let mut pins: Vec<PinDefinition> = Vec::new();
    let specs: Vec<(&str, PinKind)> = vec![
        ("VDD_1", PinKind::Power),
        ("VSS_1", PinKind::Ground),
        ("PC13", PinKind::Gpio),
        ("PC14", PinKind::Gpio),
        ("PC15", PinKind::Gpio),
        ("PH0", PinKind::Gpio),
        ("PH1", PinKind::Gpio),
        ("NRST", PinKind::Reset),
        ("PC0", PinKind::Gpio),
        ("PC1", PinKind::Gpio),
        ("PC2", PinKind::Gpio),
        ("PC3", PinKind::Gpio),
        ("PA0", PinKind::Gpio),
        ("PA1", PinKind::Gpio),
        ("PA2", PinKind::Gpio),
        ("PA3", PinKind::Gpio),
        ("PA4", PinKind::Gpio),
        ("PA5", PinKind::Gpio),
        ("PA6", PinKind::Gpio),
        ("PA7", PinKind::Gpio),
        ("PC4", PinKind::Gpio),
        ("PC5", PinKind::Gpio),
        ("PB0", PinKind::Gpio),
        ("PB1", PinKind::Gpio),
        ("PB2", PinKind::Gpio),
        ("PB10", PinKind::Gpio),
        ("PB11", PinKind::Gpio),
        ("PB12", PinKind::Gpio),
        ("PB13", PinKind::Gpio),
        ("PB14", PinKind::Gpio),
        ("PB15", PinKind::Gpio),
        ("VDD_2", PinKind::Power),
        ("VSS_2", PinKind::Ground),
        ("PD8", PinKind::Gpio),
        ("PD9", PinKind::Gpio),
        ("PC6", PinKind::Gpio),
        ("PC7", PinKind::Gpio),
        ("PC8", PinKind::Gpio),
        ("PC9", PinKind::Gpio),
        ("PC10", PinKind::Gpio),
        ("PC11", PinKind::Gpio),
        ("PC12", PinKind::Gpio),
        ("PD2", PinKind::Gpio),
        ("PA8", PinKind::Gpio),
        ("PA9", PinKind::Gpio),
        ("PA10", PinKind::Gpio),
        ("PA11", PinKind::Gpio),
        ("PA12", PinKind::Gpio),
        ("PA13", PinKind::Gpio),
        ("PA14", PinKind::Gpio),
        ("PA15", PinKind::Gpio),
        ("PB3", PinKind::Gpio),
        ("PB4", PinKind::Gpio),
        ("PB5", PinKind::Gpio),
        ("PB6", PinKind::Gpio),
        ("PB7", PinKind::Gpio),
        ("PB8", PinKind::Gpio),
        ("PB9", PinKind::Gpio),
        ("PE0", PinKind::Gpio),
        ("PE1", PinKind::Gpio),
        ("PE2", PinKind::Gpio),
        ("PE3", PinKind::Gpio),
        ("BOOT0", PinKind::Boot),
        ("VSS_3", PinKind::Ground),
    ];

    for (idx, (name, kind)) in specs.iter().enumerate() {
        let p = match kind {
            PinKind::Gpio => make_gpio_pin(name, "", name, PinSide::Left, idx as u32, vec![]),
            _ => make_fixed_pin(name, "", name, PinSide::Left, idx as u32, kind.clone(), None),
        };
        pins.push(p);
    }
    assign_quad_sides(&mut pins);

    add_af(&mut pins, "PH0", af("OSC_IN", "OSC_HSE", "OSC", "crystal", None, Some("25 MHz 外部主晶振")));
    add_af(&mut pins, "PH1", af("OSC_OUT", "OSC_HSE", "OSC", "crystal", None, Some("25 MHz 外部主晶振")));
    add_af(&mut pins, "PA13", af("SWDIO", "DEBUG_SWD", "DEBUG", "debug", None, None));
    add_af(&mut pins, "PA14", af("SWCLK", "DEBUG_SWD", "DEBUG", "debug", None, None));

    // USB OTG HS (FS builtin PHY on PB14/PB15, HS requires ULPI!)
    add_af(&mut pins, "PB14", af("DM", "USB_OTG_HS1", "USB_HS", "peripheral", None, Some("HS 模式需外接 ULPI PHY；直接引出仅支持 FS")));
    add_af(&mut pins, "PB15", af("DP", "USB_OTG_HS1", "USB_HS", "peripheral", None, Some("HS 模式需外接 ULPI PHY；直接引出仅支持 FS")));
    add_af(&mut pins, "PA11", af("DM", "USB_OTG_FS1", "USB_FS", "peripheral", None, None));
    add_af(&mut pins, "PA12", af("DP", "USB_OTG_FS1", "USB_FS", "peripheral", None, None));

    // ETH RMII
    for (p, s) in [
        ("PA1", "REF_CLK"),
        ("PA2", "MDIO"),
        ("PC1", "MDC"),
        ("PA7", "CRS_DV"),
        ("PC4", "RXD0"),
        ("PC5", "RXD1"),
        ("PB11", "TX_EN"),
        ("PB12", "TXD0"),
        ("PB13", "TXD1"),
    ] {
        add_af(&mut pins, p, af(s, "ETH1", "ETH", "peripheral", None, None));
    }

    // SDMMC1 4-bit
    for (p, s) in [
        ("PD2", "CMD"),
        ("PC12", "CLK"),
        ("PC8", "D0"),
        ("PC9", "D1"),
        ("PC10", "D2"),
        ("PC11", "D3"),
    ] {
        add_af(&mut pins, p, af(s, "SDMMC1", "SDIO", "peripheral", None, None));
    }

    // USARTs
    add_af(&mut pins, "PA9", af("TX", "USART1", "UART", "peripheral", None, None));
    add_af(&mut pins, "PA10", af("RX", "USART1", "UART", "peripheral", None, None));
    add_af(&mut pins, "PB6", af("TX", "USART1", "UART", "peripheral", None, None));
    add_af(&mut pins, "PB7", af("RX", "USART1", "UART", "peripheral", None, None));
    add_af(&mut pins, "PD8", af("TX", "USART3", "UART", "peripheral", None, None));
    add_af(&mut pins, "PD9", af("RX", "USART3", "UART", "peripheral", None, None));

    // I2C
    add_af(&mut pins, "PB8", af("SCL", "I2C1", "I2C", "peripheral", None, None));
    add_af(&mut pins, "PB9", af("SDA", "I2C1", "I2C", "peripheral", None, None));
    add_af(&mut pins, "PB10", af("SCL", "I2C2", "I2C", "peripheral", None, None));
    add_af(&mut pins, "PB11", af("SDA", "I2C2", "I2C", "peripheral", None, None));

    // SPI
    add_af(&mut pins, "PA5", af("SCK", "SPI1", "SPI", "peripheral", None, None));
    add_af(&mut pins, "PA6", af("MISO", "SPI1", "SPI", "peripheral", None, None));
    add_af(&mut pins, "PA7", af("MOSI", "SPI1", "SPI", "peripheral", None, None));
    add_af(&mut pins, "PB3", af("SCK", "SPI3", "SPI", "peripheral", None, None));
    add_af(&mut pins, "PB4", af("MISO", "SPI3", "SPI", "peripheral", None, None));
    add_af(&mut pins, "PB5", af("MOSI", "SPI3", "SPI", "peripheral", None, None));

    // PWM
    add_af(&mut pins, "PC6", af("CH1", "TIM3", "PWM", "peripheral", None, None));
    add_af(&mut pins, "PC7", af("CH2", "TIM3", "PWM", "peripheral", None, None));
    add_af(&mut pins, "PB0", af("CH3", "TIM3", "PWM", "peripheral", None, None));
    add_af(&mut pins, "PB1", af("CH4", "TIM3", "PWM", "peripheral", None, None));
    add_af(&mut pins, "PA8", af("CH1", "TIM1", "PWM", "peripheral", None, None));

    let peripherals = vec![
        pspec("USB_OTG_HS1", "USB_HS", &["host", "device", "ulpi_phy", "hs"], vec![sig("DP", true), sig("DM", true)], true, Some(48.0), Some(0.25), Some("HS 速率需外接 ULPI PHY")),
        pspec("USB_OTG_FS1", "USB_FS", &["host", "device", "builtin_phy", "fs"], vec![sig("DP", true), sig("DM", true)], true, Some(48.0), Some(0.25), None),
        pspec("ETH1", "ETH", &["rmii", "100m"], vec![sig("REF_CLK", true), sig("CRS_DV", true), sig("RXD0", true), sig("RXD1", true), sig("TX_EN", true), sig("TXD0", true), sig("TXD1", true), sig("MDC", false), sig("MDIO", false)], true, Some(50.0), Some(0.5), None),
        pspec("SDMMC1", "SDIO", &["4bit", "1bit"], vec![sig("CMD", true), sig("CLK", true), sig("D0", true), sig_mode("D1", true, "4bit"), sig_mode("D2", true, "4bit"), sig_mode("D3", true, "4bit")], false, None, None, None),
        pspec("USART1", "UART", &["tx_rx"], vec![sig("TX", true), sig("RX", true)], false, None, None, None),
        pspec("USART3", "UART", &["tx_rx"], vec![sig("TX", true), sig("RX", true)], false, None, None, None),
        pspec("I2C1", "I2C", &["master", "slave"], vec![sig("SCL", true), sig("SDA", true)], false, None, None, None),
        pspec("I2C2", "I2C", &["master", "slave"], vec![sig("SCL", true), sig("SDA", true)], false, None, None, None),
        pspec("SPI1", "SPI", &["master", "slave"], vec![sig("SCK", true), sig("MISO", true), sig("MOSI", true)], false, None, None, None),
        pspec("SPI3", "SPI", &["master", "slave"], vec![sig("SCK", true), sig("MISO", true), sig("MOSI", true)], false, None, None, None),
        pspec("TIM3", "PWM", &["4ch", "2ch"], vec![sig("CH1", true), sig("CH2", false), sig("CH3", false), sig("CH4", false)], false, None, None, None),
        pspec("TIM1", "PWM", &["2ch"], vec![sig("CH1", true)], false, None, None, None),
        pspec("DEBUG_SWD", "DEBUG", &["swd"], vec![sig("SWDIO", true), sig("SWCLK", true)], false, None, None, None),
        pspec("OSC_HSE", "OSC", &["hse"], vec![sig("OSC_IN", true), sig("OSC_OUT", true)], false, None, None, None),
    ];

    DeviceDefinition {
        id: "stm32h743vit6".into(),
        part_number: "STM32H743VIT6".into(),
        vendor: "STMicroelectronics".into(),
        series: "STM32H7".into(),
        core: "ARM Cortex-M7".into(),
        max_freq_mhz: 480,
        category: DeviceCategory::McuSoc,
        package_name: "LQFP-100 (64 关键引脚视图)".into(),
        package_type: "LQFP".into(),
        pin_count: 100,
        flash_kb: 2048,
        ram_kb: 1024,
        voltage_min: 1.62,
        voltage_max: 3.6,
        internal_mcu: None,
        variants: vec![],
        coverage: DeviceCoverage {
            clock_model: ClockModel::Generic,
            package: CoverageLevel::Full,
            pins: CoverageLevel::Full,
            conflict_rules: CoverageLevel::Full,
            clock_tree: CoverageLevel::Full,
        },
        data_source: "STM32H743xI Datasheet DS12110 Rev 9".into(),
        summary: "480 MHz Cortex-M7，2MB Flash / 1MB RAM，具备 ETH RMII、SDMMC 与丰富外设；USB HS 模式需外接 ULPI PHY。".into(),
        restrictions: vec!["USB_OTG_HS 未内置高速 PHY，480Mbps HS 需外接 ULPI PHY 芯片".into()],
        peripherals,
        pins,
        clock_spec: Some(ClockSpec {
            hsi_mhz: 64.0,
            lsi_khz: 32.0,
            hse_min_mhz: 4.0,
            hse_max_mhz: 48.0,
            hse_default_mhz: 25.0,
            hse_pins: vec!["PH0".into(), "PH1".into()],
            lse_pins: vec!["PC14".into(), "PC15".into()],
            max_sysclk_mhz: 480.0,
            max_ahb_mhz: 240.0,
            max_apb1_mhz: 120.0,
            max_apb2_mhz: 120.0,
            vco_min_mhz: 192.0,
            vco_max_mhz: 960.0,
            pllm_range: (1, 63),
            plln_range: (4, 512),
            pllp_options: vec![2, 4, 6, 8],
            pllq_options: vec![2, 4, 8, 10, 16, 20],
            usb_requires_48mhz: true,
            usb_tolerance_pct: 0.25,
        }),
    }
}

/// 4. STM32F407VGT6 — ST Cortex-M4 @ 168MHz, LQFP-100
fn build_stm32f407() -> DeviceDefinition {
    let mut base = build_stm32h743();
    base.id = "stm32f407vgt6".into();
    base.part_number = "STM32F407VGT6".into();
    base.series = "STM32F4".into();
    base.core = "ARM Cortex-M4F".into();
    base.max_freq_mhz = 168;
    base.flash_kb = 1024;
    base.ram_kb = 192;
    base.voltage_min = 1.8;
    base.data_source = "STM32F407xx Datasheet DS8626 Rev 9".into();
    base.summary = "经典 168 MHz Cortex-M4F，集成 ETH RMII、SDIO 4-bit 与 USB OTG；USB HS 需外置 ULPI PHY。".into();
    base.clock_spec = Some(ClockSpec {
        hsi_mhz: 16.0,
        lsi_khz: 32.0,
        hse_min_mhz: 4.0,
        hse_max_mhz: 26.0,
        hse_default_mhz: 8.0,
        hse_pins: vec!["PH0".into(), "PH1".into()],
        lse_pins: vec!["PC14".into(), "PC15".into()],
        max_sysclk_mhz: 168.0,
        max_ahb_mhz: 168.0,
        max_apb1_mhz: 42.0,
        max_apb2_mhz: 84.0,
        vco_min_mhz: 100.0,
        vco_max_mhz: 432.0,
        pllm_range: (2, 63),
        plln_range: (50, 432),
        pllp_options: vec![2, 4, 6, 8],
        pllq_options: vec![2, 3, 4, 5, 6, 7, 8, 9, 10],
        usb_requires_48mhz: true,
        usb_tolerance_pct: 0.25,
    });
    base
}

/// 5. STM32F103C8T6 — Classic LQFP-48 with authentic 48 pins, group remap, HSE conflict test!
fn build_stm32f103() -> DeviceDefinition {
    let pin_list: Vec<(&str, PinKind)> = vec![
        ("VBAT", PinKind::Power),
        ("PC13", PinKind::Gpio),
        ("PC14", PinKind::Gpio),
        ("PC15", PinKind::Gpio),
        ("PD0", PinKind::Gpio),
        ("PD1", PinKind::Gpio),
        ("NRST", PinKind::Reset),
        ("VSSA", PinKind::Ground),
        ("VDDA", PinKind::Power),
        ("PA0", PinKind::Gpio),
        ("PA1", PinKind::Gpio),
        ("PA2", PinKind::Gpio),
        ("PA3", PinKind::Gpio),
        ("PA4", PinKind::Gpio),
        ("PA5", PinKind::Gpio),
        ("PA6", PinKind::Gpio),
        ("PA7", PinKind::Gpio),
        ("PB0", PinKind::Gpio),
        ("PB1", PinKind::Gpio),
        ("PB2", PinKind::Gpio),
        ("PB10", PinKind::Gpio),
        ("PB11", PinKind::Gpio),
        ("VSS_1", PinKind::Ground),
        ("VDD_1", PinKind::Power),
        ("PB12", PinKind::Gpio),
        ("PB13", PinKind::Gpio),
        ("PB14", PinKind::Gpio),
        ("PB15", PinKind::Gpio),
        ("PA8", PinKind::Gpio),
        ("PA9", PinKind::Gpio),
        ("PA10", PinKind::Gpio),
        ("PA11", PinKind::Gpio),
        ("PA12", PinKind::Gpio),
        ("PA13", PinKind::Gpio),
        ("VSS_2", PinKind::Ground),
        ("VDD_2", PinKind::Power),
        ("PA14", PinKind::Gpio),
        ("PA15", PinKind::Gpio),
        ("PB3", PinKind::Gpio),
        ("PB4", PinKind::Gpio),
        ("PB5", PinKind::Gpio),
        ("PB6", PinKind::Gpio),
        ("PB7", PinKind::Gpio),
        ("BOOT0", PinKind::Boot),
        ("PB8", PinKind::Gpio),
        ("PB9", PinKind::Gpio),
        ("VSS_3", PinKind::Ground),
        ("VDD_3", PinKind::Power),
    ];

    let mut pins: Vec<PinDefinition> = pin_list
        .iter()
        .enumerate()
        .map(|(i, (name, kind))| match kind {
            PinKind::Gpio => make_gpio_pin(name, "", name, PinSide::Left, i as u32, vec![]),
            _ => make_fixed_pin(name, "", name, PinSide::Left, i as u32, kind.clone(), None),
        })
        .collect();
    assign_quad_sides(&mut pins);

    add_af(&mut pins, "PD0", af("OSC_IN", "OSC_HSE", "OSC", "crystal", None, Some("8 MHz 外部主晶振")));
    add_af(&mut pins, "PD1", af("OSC_OUT", "OSC_HSE", "OSC", "crystal", None, Some("8 MHz 外部主晶振")));
    add_af(&mut pins, "PC14", af("OSC32_IN", "OSC_LSE", "OSC", "crystal", None, None));
    add_af(&mut pins, "PC15", af("OSC32_OUT", "OSC_LSE", "OSC", "crystal", None, None));

    // SWD
    add_af(&mut pins, "PA13", af("SWDIO", "DEBUG_SWD", "DEBUG", "debug", None, None));
    add_af(&mut pins, "PA14", af("SWCLK", "DEBUG_SWD", "DEBUG", "debug", None, None));

    // USB FS
    add_af(&mut pins, "PA11", af("DM", "USB_FS1", "USB_FS", "peripheral", None, None));
    add_af(&mut pins, "PA12", af("DP", "USB_FS1", "USB_FS", "peripheral", None, None));

    // USART1 (group remap!)
    add_af(&mut pins, "PA9", af("TX", "USART1", "UART", "peripheral", Some("USART1_DEFAULT"), None));
    add_af(&mut pins, "PA10", af("RX", "USART1", "UART", "peripheral", Some("USART1_DEFAULT"), None));
    add_af(&mut pins, "PB6", af("TX", "USART1", "UART", "peripheral", Some("USART1_REMAP"), Some("整组重映射")));
    add_af(&mut pins, "PB7", af("RX", "USART1", "UART", "peripheral", Some("USART1_REMAP"), Some("整组重映射")));

    // USART2 / USART3
    add_af(&mut pins, "PA2", af("TX", "USART2", "UART", "peripheral", None, None));
    add_af(&mut pins, "PA3", af("RX", "USART2", "UART", "peripheral", None, None));
    add_af(&mut pins, "PB10", af("TX", "USART3", "UART", "peripheral", None, None));
    add_af(&mut pins, "PB11", af("RX", "USART3", "UART", "peripheral", None, None));

    // I2C1 (default PB6/PB7, remap PB8/PB9) & I2C2
    add_af(&mut pins, "PB6", af("SCL", "I2C1", "I2C", "peripheral", Some("I2C1_DEFAULT"), None));
    add_af(&mut pins, "PB7", af("SDA", "I2C1", "I2C", "peripheral", Some("I2C1_DEFAULT"), None));
    add_af(&mut pins, "PB8", af("SCL", "I2C1", "I2C", "peripheral", Some("I2C1_REMAP"), Some("整组重映射")));
    add_af(&mut pins, "PB9", af("SDA", "I2C1", "I2C", "peripheral", Some("I2C1_REMAP"), Some("整组重映射")));
    add_af(&mut pins, "PB10", af("SCL", "I2C2", "I2C", "peripheral", None, None));
    add_af(&mut pins, "PB11", af("SDA", "I2C2", "I2C", "peripheral", None, None));

    // SPI1 (group remap!) & SPI2
    add_af(&mut pins, "PA5", af("SCK", "SPI1", "SPI", "peripheral", Some("SPI1_DEFAULT"), None));
    add_af(&mut pins, "PA6", af("MISO", "SPI1", "SPI", "peripheral", Some("SPI1_DEFAULT"), None));
    add_af(&mut pins, "PA7", af("MOSI", "SPI1", "SPI", "peripheral", Some("SPI1_DEFAULT"), None));
    add_af(&mut pins, "PB3", af("SCK", "SPI1", "SPI", "peripheral", Some("SPI1_REMAP"), Some("整组重映射")));
    add_af(&mut pins, "PB4", af("MISO", "SPI1", "SPI", "peripheral", Some("SPI1_REMAP"), Some("整组重映射")));
    add_af(&mut pins, "PB5", af("MOSI", "SPI1", "SPI", "peripheral", Some("SPI1_REMAP"), Some("整组重映射")));
    add_af(&mut pins, "PB13", af("SCK", "SPI2", "SPI", "peripheral", None, None));
    add_af(&mut pins, "PB14", af("MISO", "SPI2", "SPI", "peripheral", None, None));
    add_af(&mut pins, "PB15", af("MOSI", "SPI2", "SPI", "peripheral", None, None));

    // PWM (note PA9 also has TIM1_CH2 so locking debug UART TX on PA9 makes a realistic conflict!)
    add_af(&mut pins, "PA8", af("CH1", "TIM1", "PWM", "peripheral", None, None));
    add_af(&mut pins, "PA9", af("CH2", "TIM1", "PWM", "peripheral", None, None));
    add_af(&mut pins, "PA0", af("CH1", "TIM2", "PWM", "peripheral", None, None));
    add_af(&mut pins, "PA1", af("CH2", "TIM2", "PWM", "peripheral", None, None));
    add_af(&mut pins, "PA6", af("CH1", "TIM3", "PWM", "peripheral", None, None));
    add_af(&mut pins, "PA7", af("CH2", "TIM3", "PWM", "peripheral", None, None));
    add_af(&mut pins, "PB0", af("CH3", "TIM3", "PWM", "peripheral", None, None));
    add_af(&mut pins, "PB1", af("CH4", "TIM3", "PWM", "peripheral", None, None));

    mark_strapping(&mut pins, "PB2", "BOOT1 启动配置脚");

    let mut usart1 = pspec("USART1", "UART", &["tx_rx"], vec![sig("TX", true), sig("RX", true)], false, None, None, None);
    usart1.remap_groups = vec![
        RemapGroupSpec {
            group_id: "USART1_DEFAULT".into(),
            label: "默认映射 (PA9 / PA10)".into(),
            pins: HashMap::from([("TX".into(), "PA9".into()), ("RX".into(), "PA10".into())]),
        },
        RemapGroupSpec {
            group_id: "USART1_REMAP".into(),
            label: "重映射 (PB6 / PB7)".into(),
            pins: HashMap::from([("TX".into(), "PB6".into()), ("RX".into(), "PB7".into())]),
        },
    ];

    let mut i2c1 = pspec("I2C1", "I2C", &["master", "slave"], vec![sig("SCL", true), sig("SDA", true)], false, None, None, None);
    i2c1.remap_groups = vec![
        RemapGroupSpec {
            group_id: "I2C1_DEFAULT".into(),
            label: "默认映射 (PB6 / PB7)".into(),
            pins: HashMap::from([("SCL".into(), "PB6".into()), ("SDA".into(), "PB7".into())]),
        },
        RemapGroupSpec {
            group_id: "I2C1_REMAP".into(),
            label: "重映射 (PB8 / PB9)".into(),
            pins: HashMap::from([("SCL".into(), "PB8".into()), ("SDA".into(), "PB9".into())]),
        },
    ];

    let mut spi1 = pspec("SPI1", "SPI", &["master", "slave"], vec![sig("SCK", true), sig("MISO", true), sig("MOSI", true)], false, None, None, None);
    spi1.remap_groups = vec![
        RemapGroupSpec {
            group_id: "SPI1_DEFAULT".into(),
            label: "默认映射 (PA5 / PA6 / PA7)".into(),
            pins: HashMap::from([("SCK".into(), "PA5".into()), ("MISO".into(), "PA6".into()), ("MOSI".into(), "PA7".into())]),
        },
        RemapGroupSpec {
            group_id: "SPI1_REMAP".into(),
            label: "重映射 (PB3 / PB4 / PB5)".into(),
            pins: HashMap::from([("SCK".into(), "PB3".into()), ("MISO".into(), "PB4".into()), ("MOSI".into(), "PB5".into())]),
        },
    ];

    let peripherals = vec![
        pspec("USB_FS1", "USB_FS", &["device", "builtin_phy", "fs"], vec![sig("DP", true), sig("DM", true)], true, Some(48.0), Some(0.25), Some("仅支持 USB FS Device")),
        usart1,
        pspec("USART2", "UART", &["tx_rx"], vec![sig("TX", true), sig("RX", true)], false, None, None, None),
        pspec("USART3", "UART", &["tx_rx"], vec![sig("TX", true), sig("RX", true)], false, None, None, None),
        i2c1,
        pspec("I2C2", "I2C", &["master", "slave"], vec![sig("SCL", true), sig("SDA", true)], false, None, None, None),
        spi1,
        pspec("SPI2", "SPI", &["master", "slave"], vec![sig("SCK", true), sig("MISO", true), sig("MOSI", true)], false, None, None, None),
        pspec("TIM1", "PWM", &["2ch"], vec![sig("CH1", true), sig("CH2", false)], false, None, None, None),
        pspec("TIM2", "PWM", &["2ch"], vec![sig("CH1", true), sig("CH2", false)], false, None, None, None),
        pspec("TIM3", "PWM", &["4ch", "2ch"], vec![sig("CH1", true), sig("CH2", false), sig("CH3", false), sig("CH4", false)], false, None, None, None),
        pspec("DEBUG_SWD", "DEBUG", &["swd"], vec![sig("SWDIO", true), sig("SWCLK", true)], false, None, None, None),
        pspec("OSC_HSE", "OSC", &["hse"], vec![sig("OSC_IN", true), sig("OSC_OUT", true)], false, None, None, None),
    ];

    DeviceDefinition {
        id: "stm32f103c8t6".into(),
        part_number: "STM32F103C8T6".into(),
        vendor: "STMicroelectronics".into(),
        series: "STM32F1".into(),
        core: "ARM Cortex-M3".into(),
        max_freq_mhz: 72,
        category: DeviceCategory::McuSoc,
        package_name: "LQFP-48".into(),
        package_type: "LQFP".into(),
        pin_count: 48,
        flash_kb: 64,
        ram_kb: 20,
        voltage_min: 2.0,
        voltage_max: 3.6,
        internal_mcu: None,
        variants: vec![],
        coverage: DeviceCoverage {
            clock_model: ClockModel::Generic,
            package: CoverageLevel::Full,
            pins: CoverageLevel::Full,
            conflict_rules: CoverageLevel::Full,
            clock_tree: CoverageLevel::Full,
        },
        data_source: "STM32F103x8 Datasheet DS5319 Rev 18".into(),
        summary: "经典入门 48 脚 Cortex-M3，支持整组外设重映射（AFIO Remap），适合验证重映射与引脚冲突。".into(),
        restrictions: vec!["外设重映射以整组生效，不可单独迁移单一信号".into()],
        peripherals,
        pins,
        clock_spec: Some(ClockSpec {
            hsi_mhz: 8.0,
            lsi_khz: 40.0,
            hse_min_mhz: 4.0,
            hse_max_mhz: 16.0,
            hse_default_mhz: 8.0,
            hse_pins: vec!["PD0".into(), "PD1".into()],
            lse_pins: vec!["PC14".into(), "PC15".into()],
            max_sysclk_mhz: 72.0,
            max_ahb_mhz: 72.0,
            max_apb1_mhz: 36.0,
            max_apb2_mhz: 72.0,
            vco_min_mhz: 16.0,
            vco_max_mhz: 144.0,
            pllm_range: (1, 2),
            plln_range: (2, 18),
            pllp_options: vec![1, 2],
            pllq_options: vec![1, 2, 3],
            usb_requires_48mhz: true,
            usb_tolerance_pct: 0.25,
        }),
    }
}

/// 6. CH32X035G8U6 — WCH QFN-28 with Missing clock tree (demonstrates "时钟尚未验证"!)
fn build_ch32x035() -> DeviceDefinition {
    let pin_list: Vec<(&str, PinKind)> = vec![
        ("PA0", PinKind::Gpio),
        ("PA1", PinKind::Gpio),
        ("PA2", PinKind::Gpio),
        ("PA3", PinKind::Gpio),
        ("PA4", PinKind::Gpio),
        ("PA5", PinKind::Gpio),
        ("PA6", PinKind::Gpio),
        ("PA7", PinKind::Gpio),
        ("PB0", PinKind::Gpio),
        ("PB1", PinKind::Gpio),
        ("PB3", PinKind::Gpio),
        ("VSS", PinKind::Ground),
        ("VDD", PinKind::Power),
        ("PB11", PinKind::Gpio),
        ("PB12", PinKind::Gpio),
        ("PC0", PinKind::Gpio),
        ("PC3", PinKind::Gpio),
        ("PC14", PinKind::Gpio),
        ("PC15", PinKind::Gpio),
        ("PC16", PinKind::Gpio),
        ("PC17", PinKind::Gpio),
        ("PC18", PinKind::Gpio),
        ("PC19", PinKind::Gpio),
        ("PB7", PinKind::Gpio),
        ("PA10", PinKind::Gpio),
        ("PA11", PinKind::Gpio),
        ("PA12", PinKind::Gpio),
        ("NRST", PinKind::Reset),
    ];
    let mut pins: Vec<PinDefinition> = pin_list
        .iter()
        .enumerate()
        .map(|(i, (name, kind))| match kind {
            PinKind::Gpio => make_gpio_pin(name, "", name, PinSide::Left, i as u32, vec![]),
            _ => make_fixed_pin(name, "", name, PinSide::Left, i as u32, kind.clone(), None),
        })
        .collect();
    assign_quad_sides(&mut pins);

    add_af(&mut pins, "PC16", af("DM", "USBFS1", "USB_FS", "peripheral", None, None));
    add_af(&mut pins, "PC17", af("DP", "USBFS1", "USB_FS", "peripheral", None, None));
    add_af(&mut pins, "PC18", af("SWDIO", "DEBUG_SWD", "DEBUG", "debug", None, None));
    add_af(&mut pins, "PC19", af("SWCLK", "DEBUG_SWD", "DEBUG", "debug", None, None));
    add_af(&mut pins, "PB10", af("TX", "USART1", "UART", "peripheral", None, None));
    add_af(&mut pins, "PB11", af("TX", "USART1", "UART", "peripheral", None, None));
    add_af(&mut pins, "PB12", af("RX", "USART1", "UART", "peripheral", None, None));
    add_af(&mut pins, "PA2", af("TX", "USART2", "UART", "peripheral", None, None));
    add_af(&mut pins, "PA3", af("RX", "USART2", "UART", "peripheral", None, None));
    add_af(&mut pins, "PA10", af("SCL", "I2C1", "I2C", "peripheral", None, None));
    add_af(&mut pins, "PA11", af("SDA", "I2C1", "I2C", "peripheral", None, None));
    add_af(&mut pins, "PA5", af("SCK", "SPI1", "SPI", "peripheral", None, None));
    add_af(&mut pins, "PA6", af("MISO", "SPI1", "SPI", "peripheral", None, None));
    add_af(&mut pins, "PA7", af("MOSI", "SPI1", "SPI", "peripheral", None, None));
    add_af(&mut pins, "PB0", af("CH1", "TIM1", "PWM", "peripheral", None, None));
    add_af(&mut pins, "PB1", af("CH2", "TIM1", "PWM", "peripheral", None, None));

    let peripherals = vec![
        pspec("USBFS1", "USB_FS", &["device", "builtin_phy", "fs"], vec![sig("DP", true), sig("DM", true)], false, None, None, None),
        pspec("USART1", "UART", &["tx_rx"], vec![sig("TX", true), sig("RX", true)], false, None, None, None),
        pspec("USART2", "UART", &["tx_rx"], vec![sig("TX", true), sig("RX", true)], false, None, None, None),
        pspec("I2C1", "I2C", &["master", "slave"], vec![sig("SCL", true), sig("SDA", true)], false, None, None, None),
        pspec("SPI1", "SPI", &["master", "slave"], vec![sig("SCK", true), sig("MISO", true), sig("MOSI", true)], false, None, None, None),
        pspec("TIM1", "PWM", &["2ch"], vec![sig("CH1", true), sig("CH2", false)], false, None, None, None),
        pspec("DEBUG_SWD", "DEBUG", &["swd"], vec![sig("SWDIO", true), sig("SWCLK", true)], false, None, None, None),
    ];

    DeviceDefinition {
        id: "ch32x035g8u6".into(),
        part_number: "CH32X035G8U6".into(),
        vendor: "WCH".into(),
        series: "CH32X035".into(),
        core: "RISC-V4C".into(),
        max_freq_mhz: 48,
        category: DeviceCategory::McuSoc,
        package_name: "QFN-28".into(),
        package_type: "QFN".into(),
        pin_count: 28,
        flash_kb: 62,
        ram_kb: 20,
        voltage_min: 2.0,
        voltage_max: 5.5,
        internal_mcu: None,
        variants: vec![],
        coverage: DeviceCoverage {
            clock_model: ClockModel::Generic,
            package: CoverageLevel::Full,
            pins: CoverageLevel::Full,
            conflict_rules: CoverageLevel::Full,
            clock_tree: CoverageLevel::Missing,
        },
        data_source: "WCH CH32X035 Datasheet v1.4 (时钟树模型待补充)".into(),
        summary: "内置 USB-PD 与宽压 5V 供电的紧凑型 RISC-V MCU；当前器件库缺少时钟树模型，可进行引脚规划。".into(),
        restrictions: vec!["时钟树数据尚未收录，需手动核对内部 48MHz RC 精度".into()],
        peripherals,
        pins,
        clock_spec: None,
    }
}

/// 7. ESP32-S3-WROOM-1 — Module with selectable Flash/PSRAM variants, internal Flash/Octal PSRAM occupation, unrouted pins!
fn build_esp32_s3_wroom1() -> DeviceDefinition {
    // 41 physical pads on 3 sides (Left 1..14, Bottom 15..26, Right 27..40) + unrouted internal MCU pins!
    struct PadDef {
        pad: &'static str,
        id: &'static str,
        gpio: &'static str,
        mcu_pin: &'static str,
        side: PinSide,
        order: u32,
        kind: PinKind,
        strap: Option<&'static str>,
        internal: Option<&'static str>,
    }

    let pad_defs = vec![
        // Left side (1..14)
        PadDef { pad: "1", id: "GND_1", gpio: "GND", mcu_pin: "VSS", side: PinSide::Left, order: 0, kind: PinKind::Ground, strap: None, internal: None },
        PadDef { pad: "2", id: "3V3", gpio: "3V3", mcu_pin: "VDD3P3", side: PinSide::Left, order: 1, kind: PinKind::Power, strap: None, internal: None },
        PadDef { pad: "3", id: "EN", gpio: "EN", mcu_pin: "CHIP_PU", side: PinSide::Left, order: 2, kind: PinKind::Reset, strap: None, internal: None },
        PadDef { pad: "4", id: "IO4", gpio: "GPIO4", mcu_pin: "GPIO4 (Pin 9)", side: PinSide::Left, order: 3, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "5", id: "IO5", gpio: "GPIO5", mcu_pin: "GPIO5 (Pin 10)", side: PinSide::Left, order: 4, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "6", id: "IO6", gpio: "GPIO6", mcu_pin: "GPIO6 (Pin 11)", side: PinSide::Left, order: 5, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "7", id: "IO7", gpio: "GPIO7", mcu_pin: "GPIO7 (Pin 12)", side: PinSide::Left, order: 6, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "8", id: "IO15", gpio: "GPIO15", mcu_pin: "GPIO15 (Pin 21)", side: PinSide::Left, order: 7, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "9", id: "IO16", gpio: "GPIO16", mcu_pin: "GPIO16 (Pin 22)", side: PinSide::Left, order: 8, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "10", id: "IO17", gpio: "GPIO17", mcu_pin: "GPIO17 (Pin 23)", side: PinSide::Left, order: 9, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "11", id: "IO18", gpio: "GPIO18", mcu_pin: "GPIO18 (Pin 24)", side: PinSide::Left, order: 10, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "12", id: "IO8", gpio: "GPIO8", mcu_pin: "GPIO8 (Pin 13)", side: PinSide::Left, order: 11, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "13", id: "IO19", gpio: "GPIO19", mcu_pin: "GPIO19 (Pin 25)", side: PinSide::Left, order: 12, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "14", id: "IO20", gpio: "GPIO20", mcu_pin: "GPIO20 (Pin 26)", side: PinSide::Left, order: 13, kind: PinKind::Gpio, strap: None, internal: None },
        // Bottom side (15..26)
        PadDef { pad: "15", id: "IO3", gpio: "GPIO3", mcu_pin: "GPIO3 (Pin 8)", side: PinSide::Bottom, order: 0, kind: PinKind::Gpio, strap: Some("JTAG 信号源 Strapping 引脚"), internal: None },
        PadDef { pad: "16", id: "IO46", gpio: "GPIO46", mcu_pin: "GPIO46 (Pin 50)", side: PinSide::Bottom, order: 1, kind: PinKind::Gpio, strap: Some("Strapping 引脚，仅输入或弱驱动"), internal: None },
        PadDef { pad: "17", id: "IO9", gpio: "GPIO9", mcu_pin: "GPIO9 (Pin 14)", side: PinSide::Bottom, order: 2, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "18", id: "IO10", gpio: "GPIO10", mcu_pin: "GPIO10 (Pin 15)", side: PinSide::Bottom, order: 3, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "19", id: "IO11", gpio: "GPIO11", mcu_pin: "GPIO11 (Pin 16)", side: PinSide::Bottom, order: 4, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "20", id: "IO12", gpio: "GPIO12", mcu_pin: "GPIO12 (Pin 17)", side: PinSide::Bottom, order: 5, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "21", id: "IO13", gpio: "GPIO13", mcu_pin: "GPIO13 (Pin 18)", side: PinSide::Bottom, order: 6, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "22", id: "IO14", gpio: "GPIO14", mcu_pin: "GPIO14 (Pin 19)", side: PinSide::Bottom, order: 7, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "23", id: "IO21", gpio: "GPIO21", mcu_pin: "GPIO21 (Pin 27)", side: PinSide::Bottom, order: 8, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "24", id: "IO47", gpio: "GPIO47", mcu_pin: "GPIO47 (Pin 48)", side: PinSide::Bottom, order: 9, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "25", id: "IO48", gpio: "GPIO48", mcu_pin: "GPIO48 (Pin 49)", side: PinSide::Bottom, order: 10, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "26", id: "IO45", gpio: "GPIO45", mcu_pin: "GPIO45 (Pin 47)", side: PinSide::Bottom, order: 11, kind: PinKind::Gpio, strap: Some("VDD_SPI 电压选择 Strapping 脚"), internal: None },
        // Right side (27..40, bottom to top -> order 13 down to 0)
        PadDef { pad: "27", id: "IO0", gpio: "GPIO0", mcu_pin: "GPIO0 (Pin 4)", side: PinSide::Right, order: 13, kind: PinKind::Gpio, strap: Some("BOOT 启动模式 Strapping 脚，拉低进入下载模式"), internal: None },
        PadDef { pad: "28", id: "IO35", gpio: "GPIO35", mcu_pin: "GPIO35 (Pin 37)", side: PinSide::Right, order: 12, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "29", id: "IO36", gpio: "GPIO36", mcu_pin: "GPIO36 (Pin 38)", side: PinSide::Right, order: 11, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "30", id: "IO37", gpio: "GPIO37", mcu_pin: "GPIO37 (Pin 39)", side: PinSide::Right, order: 10, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "31", id: "IO38", gpio: "GPIO38", mcu_pin: "GPIO38 (Pin 40)", side: PinSide::Right, order: 9, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "32", id: "IO39", gpio: "GPIO39", mcu_pin: "GPIO39 (Pin 41)", side: PinSide::Right, order: 8, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "33", id: "IO40", gpio: "GPIO40", mcu_pin: "GPIO40 (Pin 42)", side: PinSide::Right, order: 7, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "34", id: "IO41", gpio: "GPIO41", mcu_pin: "GPIO41 (Pin 43)", side: PinSide::Right, order: 6, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "35", id: "IO42", gpio: "GPIO42", mcu_pin: "GPIO42 (Pin 44)", side: PinSide::Right, order: 5, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "36", id: "RXD0", gpio: "GPIO44", mcu_pin: "GPIO44 (Pin 46)", side: PinSide::Right, order: 4, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "37", id: "TXD0", gpio: "GPIO43", mcu_pin: "GPIO43 (Pin 45)", side: PinSide::Right, order: 3, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "38", id: "IO2", gpio: "GPIO2", mcu_pin: "GPIO2 (Pin 7)", side: PinSide::Right, order: 2, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "39", id: "IO1", gpio: "GPIO1", mcu_pin: "GPIO1 (Pin 6)", side: PinSide::Right, order: 1, kind: PinKind::Gpio, strap: None, internal: None },
        PadDef { pad: "40", id: "GND_2", gpio: "GND", mcu_pin: "VSS", side: PinSide::Right, order: 0, kind: PinKind::Ground, strap: None, internal: None },
    ];

    let mut pins: Vec<PinDefinition> = Vec::new();
    for pd in pad_defs {
        let mut p = if pd.kind == PinKind::Gpio {
            make_gpio_pin(pd.id, pd.pad, pd.gpio, pd.side, pd.order, vec![])
        } else {
            make_fixed_pin(pd.id, pd.pad, pd.gpio, pd.side, pd.order, pd.kind, pd.internal)
        };
        p.internal_mcu_pin = Some(pd.mcu_pin.to_string());
        if let Some(s) = pd.strap {
            p.is_strapping = true;
            p.strapping_note = Some(s.to_string());
        }
        pins.push(p);
    }

    // Internal-only Flash pins (not broken out to module pads AND internally occupied!)
    for (i, (gpio, desc)) in [
        ("GPIO26", "模组内部 SPI Flash (SPICS1)"),
        ("GPIO27", "模组内部 SPI Flash (SPIHD)"),
        ("GPIO28", "模组内部 SPI Flash (SPIWP)"),
        ("GPIO29", "模组内部 SPI Flash (SPICS0)"),
        ("GPIO30", "模组内部 SPI Flash (SPICLK)"),
        ("GPIO31", "模组内部 SPI Flash (SPIQ)"),
        ("GPIO32", "模组内部 SPI Flash (SPID)"),
    ]
    .iter()
    .enumerate()
    {
        let mut p = make_fixed_pin(gpio, "—", gpio, PinSide::Unrouted, i as u32, PinKind::Special, Some(desc));
        p.internal_mcu_pin = Some(format!("{} (内部连接)", gpio));
        p.unrouted = true;
        pins.push(p);
    }

    // Unrouted MCU GPIOs (not connected internally, simply not broken out to module pads!)
    for (i, gpio) in ["GPIO33", "GPIO34"].iter().enumerate() {
        let mut p = make_fixed_pin(gpio, "—", gpio, PinSide::Unrouted, (10 + i) as u32, PinKind::Gpio, None);
        p.internal_mcu_pin = Some(format!("{} (未引出至模组焊盘)", gpio));
        p.unrouted = true;
        pins.push(p);
    }

    // Add ESP32-S3 functions
    add_af(&mut pins, "IO19", af("DM", "USB_OTG_FS1", "USB_FS", "peripheral", None, Some("内置 USB Serial/JTAG & OTG FS")));
    add_af(&mut pins, "IO20", af("DP", "USB_OTG_FS1", "USB_FS", "peripheral", None, Some("内置 USB Serial/JTAG & OTG FS")));
    add_af(&mut pins, "IO19", af("SWDIO", "DEBUG_USB_JTAG", "DEBUG", "debug", None, Some("内置 USB-JTAG 调试")));
    add_af(&mut pins, "IO20", af("SWCLK", "DEBUG_USB_JTAG", "DEBUG", "debug", None, Some("内置 USB-JTAG 调试")));

    add_af(&mut pins, "TXD0", af("TX", "UART0", "UART", "peripheral", None, Some("默认下载/调试串口")));
    add_af(&mut pins, "RXD0", af("RX", "UART0", "UART", "peripheral", None, Some("默认下载/调试串口")));
    add_af(&mut pins, "IO17", af("TX", "UART1", "UART", "peripheral", None, None));
    add_af(&mut pins, "IO18", af("RX", "UART1", "UART", "peripheral", None, None));
    add_af(&mut pins, "IO8", af("SCL", "I2C0", "I2C", "peripheral", None, None));
    add_af(&mut pins, "IO9", af("SDA", "I2C0", "I2C", "peripheral", None, None));
    add_af(&mut pins, "IO4", af("SCL", "I2C1", "I2C", "peripheral", None, None));
    add_af(&mut pins, "IO5", af("SDA", "I2C1", "I2C", "peripheral", None, None));

    // SDIO 4-bit (via GPIO matrix / dedicated IOMUX)
    for (p, s) in [
        ("IO11", "CMD"),
        ("IO12", "CLK"),
        ("IO13", "D0"),
        ("IO14", "D1"),
        ("IO10", "D2"),
        ("IO21", "D3"),
    ] {
        add_af(&mut pins, p, af(s, "SDMMC0", "SDIO", "peripheral", None, None));
    }

    // SPI2
    add_af(&mut pins, "IO12", af("SCK", "SPI2", "SPI", "peripheral", None, None));
    add_af(&mut pins, "IO11", af("MOSI", "SPI2", "SPI", "peripheral", None, None));
    add_af(&mut pins, "IO13", af("MISO", "SPI2", "SPI", "peripheral", None, None));
    add_af(&mut pins, "IO10", af("NSS", "SPI2", "SPI", "peripheral", None, None));

    // SPI3 (note on IO35/36/37 which get locked out on N16R8 Octal PSRAM!)
    add_af(&mut pins, "IO36", af("SCK", "SPI3", "SPI", "peripheral", None, Some("R8 规格被内部 PSRAM 占用")));
    add_af(&mut pins, "IO35", af("MOSI", "SPI3", "SPI", "peripheral", None, Some("R8 规格被内部 PSRAM 占用")));
    add_af(&mut pins, "IO37", af("MISO", "SPI3", "SPI", "peripheral", None, Some("R8 规格被内部 PSRAM 占用")));

    // PWM (LEDC)
    add_af(&mut pins, "IO4", af("CH1", "LEDC0", "PWM", "peripheral", None, None));
    add_af(&mut pins, "IO5", af("CH2", "LEDC0", "PWM", "peripheral", None, None));
    add_af(&mut pins, "IO6", af("CH3", "LEDC0", "PWM", "peripheral", None, None));
    add_af(&mut pins, "IO7", af("CH4", "LEDC0", "PWM", "peripheral", None, None));
    add_af(&mut pins, "IO38", af("CH1", "LEDC1", "PWM", "peripheral", None, None));
    add_af(&mut pins, "IO39", af("CH2", "LEDC1", "PWM", "peripheral", None, None));

    let variants = vec![
        DeviceVariant {
            id: "N4".into(),
            name: "ESP32-S3-WROOM-1-N4 (4MB Quad Flash / 无 PSRAM)".into(),
            flash_kb: 4096,
            ram_kb: 512,
            psram_kb: 0,
            internal_occupied_pins: vec![],
            notes: vec!["IO35/IO36/IO37 可自由分配给外部外设".into()],
        },
        DeviceVariant {
            id: "N8".into(),
            name: "ESP32-S3-WROOM-1-N8 (8MB Quad Flash / 无 PSRAM)".into(),
            flash_kb: 8192,
            ram_kb: 512,
            psram_kb: 0,
            internal_occupied_pins: vec![],
            notes: vec!["IO35/IO36/IO37 可自由分配给外部外设".into()],
        },
        DeviceVariant {
            id: "N8R2".into(),
            name: "ESP32-S3-WROOM-1-N8R2 (8MB Flash + 2MB Quad PSRAM)".into(),
            flash_kb: 8192,
            ram_kb: 512,
            psram_kb: 2048,
            internal_occupied_pins: vec![],
            notes: vec!["Quad PSRAM 复用内部 SPI 总线，IO35/IO36/IO37 仍可用".into()],
        },
        DeviceVariant {
            id: "N16R8".into(),
            name: "ESP32-S3-WROOM-1-N16R8 (16MB Flash + 8MB Octal PSRAM)".into(),
            flash_kb: 16384,
            ram_kb: 512,
            psram_kb: 8192,
            internal_occupied_pins: vec![
                InternalPinReservation {
                    pin_id: "IO35".into(),
                    reason: "该引脚已连接模组内部 Octal PSRAM，无法分配给外部信号。".into(),
                },
                InternalPinReservation {
                    pin_id: "IO36".into(),
                    reason: "该引脚已连接模组内部 Octal PSRAM，无法分配给外部信号。".into(),
                },
                InternalPinReservation {
                    pin_id: "IO37".into(),
                    reason: "该引脚已连接模组内部 Octal PSRAM，无法分配给外部信号。".into(),
                },
            ],
            notes: vec![
                "Octal PSRAM 内部占用 GPIO35 / GPIO36 / GPIO37，对应焊盘 28/29/30 不可外部分配".into(),
            ],
        },
    ];

    let peripherals = vec![
        pspec("USB_OTG_FS1", "USB_FS", &["host", "device", "builtin_phy", "fs"], vec![sig("DP", true), sig("DM", true)], false, Some(48.0), Some(0.25), Some("内置 40MHz 模组晶振")),
        pspec("SDMMC0", "SDIO", &["4bit", "1bit"], vec![sig("CMD", true), sig("CLK", true), sig("D0", true), sig_mode("D1", true, "4bit"), sig_mode("D2", true, "4bit"), sig_mode("D3", true, "4bit")], false, None, None, None),
        pspec("UART0", "UART", &["tx_rx"], vec![sig("TX", true), sig("RX", true)], false, None, None, None),
        pspec("UART1", "UART", &["tx_rx"], vec![sig("TX", true), sig("RX", true)], false, None, None, None),
        pspec("I2C0", "I2C", &["master", "slave"], vec![sig("SCL", true), sig("SDA", true)], false, None, None, None),
        pspec("I2C1", "I2C", &["master", "slave"], vec![sig("SCL", true), sig("SDA", true)], false, None, None, None),
        pspec("SPI2", "SPI", &["master", "slave"], vec![sig("SCK", true), sig("MOSI", true), sig("MISO", true), sig("NSS", false)], false, None, None, None),
        pspec("SPI3", "SPI", &["master", "slave"], vec![sig("SCK", true), sig("MOSI", true), sig("MISO", true)], false, None, None, Some("N16R8 规格中引脚被 Octal PSRAM 占用")),
        pspec("LEDC0", "PWM", &["4ch", "2ch"], vec![sig("CH1", true), sig("CH2", false), sig("CH3", false), sig("CH4", false)], false, None, None, None),
        pspec("LEDC1", "PWM", &["2ch"], vec![sig("CH1", true), sig("CH2", false)], false, None, None, None),
        pspec("DEBUG_USB_JTAG", "DEBUG", &["swd", "jtag"], vec![sig("SWDIO", true), sig("SWCLK", true)], false, None, None, None),
    ];

    DeviceDefinition {
        id: "esp32-s3-wroom-1".into(),
        part_number: "ESP32-S3-WROOM-1".into(),
        vendor: "Espressif".into(),
        series: "ESP32-S3".into(),
        core: "Dual Xtensa LX7".into(),
        max_freq_mhz: 240,
        category: DeviceCategory::ModuleCore,
        package_name: "SMD-41 邮票孔模组 (18×25.5mm)".into(),
        package_type: "MODULE_CASTELLATED".into(),
        pin_count: 41,
        flash_kb: 8192,
        ram_kb: 512,
        voltage_min: 3.0,
        voltage_max: 3.6,
        internal_mcu: Some("ESP32-S3 (QFN-56)".into()),
        variants,
        coverage: DeviceCoverage {
            clock_model: ClockModel::Generic,
            package: CoverageLevel::Full,
            pins: CoverageLevel::Full,
            conflict_rules: CoverageLevel::Full,
            clock_tree: CoverageLevel::Full,
        },
        data_source: "Espressif ESP32-S3-WROOM-1 Datasheet v1.5".into(),
        summary: "内置 Wi-Fi 4 + BLE 5.0 与 40MHz 晶振的通用 AIoT 模组；选择 N16R8 (Octal PSRAM) 后 GPIO35-37 将被内部占用。".into(),
        restrictions: vec![
            "模组内部已集成 40MHz 主晶振与 SPI Flash (GPIO26-32 未引出)".into(),
            "GPIO33/GPIO34 未引出至模组焊盘".into(),
            "无硬件以太网 MAC 与 USB HS 控制器".into(),
        ],
        peripherals,
        pins,
        clock_spec: Some(ClockSpec {
            hsi_mhz: 17.5,
            lsi_khz: 136.0,
            hse_min_mhz: 40.0,
            hse_max_mhz: 40.0,
            hse_default_mhz: 40.0,
            hse_pins: vec![], // Internal module crystal
            lse_pins: vec![],
            max_sysclk_mhz: 240.0,
            max_ahb_mhz: 240.0,
            max_apb1_mhz: 80.0,
            max_apb2_mhz: 80.0,
            vco_min_mhz: 320.0,
            vco_max_mhz: 480.0,
            pllm_range: (1, 2),
            plln_range: (8, 12),
            pllp_options: vec![2, 4],
            pllq_options: vec![10],
            usb_requires_48mhz: true,
            usb_tolerance_pct: 0.25,
        }),
    }
}

/// 8. ESP32-C3-MINI-1 — Compact RISC-V Wi-Fi/BLE module
fn build_esp32_c3_mini1() -> DeviceDefinition {
    let pads = vec![
        ("1", "GND_1", "GND", PinSide::Left, 0, PinKind::Ground),
        ("2", "3V3", "3V3", PinSide::Left, 1, PinKind::Power),
        ("3", "EN", "EN", PinSide::Left, 2, PinKind::Reset),
        ("4", "IO4", "GPIO4", PinSide::Left, 3, PinKind::Gpio),
        ("5", "IO5", "GPIO5", PinSide::Left, 4, PinKind::Gpio),
        ("6", "IO6", "GPIO6", PinSide::Left, 5, PinKind::Gpio),
        ("7", "IO7", "GPIO7", PinSide::Left, 6, PinKind::Gpio),
        ("8", "IO8", "GPIO8", PinSide::Bottom, 0, PinKind::Gpio),
        ("9", "IO9", "GPIO9", PinSide::Bottom, 1, PinKind::Gpio),
        ("10", "IO10", "GPIO10", PinSide::Bottom, 2, PinKind::Gpio),
        ("11", "IO18", "GPIO18", PinSide::Bottom, 3, PinKind::Gpio),
        ("12", "IO19", "GPIO19", PinSide::Bottom, 4, PinKind::Gpio),
        ("13", "IO20", "GPIO20", PinSide::Right, 5, PinKind::Gpio),
        ("14", "IO21", "GPIO21", PinSide::Right, 4, PinKind::Gpio),
        ("15", "IO0", "GPIO0", PinSide::Right, 3, PinKind::Gpio),
        ("16", "IO1", "GPIO1", PinSide::Right, 2, PinKind::Gpio),
        ("17", "IO2", "GPIO2", PinSide::Right, 1, PinKind::Gpio),
        ("18", "IO3", "GPIO3", PinSide::Right, 0, PinKind::Gpio),
    ];
    let mut pins: Vec<PinDefinition> = pads
        .into_iter()
        .map(|(pad, id, gpio, side, order, kind)| {
            let mut p = if kind == PinKind::Gpio {
                make_gpio_pin(id, pad, gpio, side, order, vec![])
            } else {
                make_fixed_pin(id, pad, gpio, side, order, kind, None)
            };
            p.internal_mcu_pin = Some(gpio.to_string());
            p
        })
        .collect();

    for (i, gpio) in ["GPIO12", "GPIO13", "GPIO14", "GPIO15", "GPIO16", "GPIO17"].iter().enumerate() {
        let mut p = make_fixed_pin(gpio, "—", gpio, PinSide::Unrouted, i as u32, PinKind::Special, Some("模组内部 SPI Flash"));
        p.internal_mcu_pin = Some(format!("{} (内部 Flash)", gpio));
        p.unrouted = true;
        pins.push(p);
    }

    add_af(&mut pins, "IO18", af("DM", "USB_JTAG", "USB_FS", "peripheral", None, None));
    add_af(&mut pins, "IO19", af("DP", "USB_JTAG", "USB_FS", "peripheral", None, None));
    add_af(&mut pins, "IO21", af("TX", "UART0", "UART", "peripheral", None, None));
    add_af(&mut pins, "IO20", af("RX", "UART0", "UART", "peripheral", None, None));
    add_af(&mut pins, "IO8", af("SCL", "I2C0", "I2C", "peripheral", None, None));
    add_af(&mut pins, "IO9", af("SDA", "I2C0", "I2C", "peripheral", None, None));
    add_af(&mut pins, "IO4", af("CH1", "LEDC0", "PWM", "peripheral", None, None));
    add_af(&mut pins, "IO5", af("CH2", "LEDC0", "PWM", "peripheral", None, None));
    add_af(&mut pins, "IO18", af("SWDIO", "DEBUG_JTAG", "DEBUG", "debug", None, None));
    add_af(&mut pins, "IO19", af("SWCLK", "DEBUG_JTAG", "DEBUG", "debug", None, None));
    mark_strapping(&mut pins, "IO9", "BOOT 下载模式 Strapping 脚");

    DeviceDefinition {
        id: "esp32-c3-mini-1".into(),
        part_number: "ESP32-C3-MINI-1".into(),
        vendor: "Espressif".into(),
        series: "ESP32-C3".into(),
        core: "RISC-V 32-bit".into(),
        max_freq_mhz: 160,
        category: DeviceCategory::ModuleCore,
        package_name: "SMD-18 紧凑模组 (13.2×16.6mm)".into(),
        package_type: "MODULE_CASTELLATED".into(),
        pin_count: 18,
        flash_kb: 4096,
        ram_kb: 400,
        voltage_min: 3.0,
        voltage_max: 3.6,
        internal_mcu: Some("ESP32-C3FH4 (QFN-32)".into()),
        variants: vec![
            DeviceVariant {
                id: "N4".into(),
                name: "ESP32-C3-MINI-1-N4 (4MB Flash, 85°C)".into(),
                flash_kb: 4096,
                ram_kb: 400,
                psram_kb: 0,
                internal_occupied_pins: vec![],
                notes: vec!["内置 4MB Flash 与 PCB 天线".into()],
            },
            DeviceVariant {
                id: "H4".into(),
                name: "ESP32-C3-MINI-1-H4 (4MB Flash, 105°C 高温版)".into(),
                flash_kb: 4096,
                ram_kb: 400,
                psram_kb: 0,
                internal_occupied_pins: vec![],
                notes: vec!["支持 105°C 工业温度范围".into()],
            },
        ],
        coverage: DeviceCoverage {
            clock_model: ClockModel::Generic,
            package: CoverageLevel::Full,
            pins: CoverageLevel::Full,
            conflict_rules: CoverageLevel::Full,
            clock_tree: CoverageLevel::Partial,
        },
        data_source: "Espressif ESP32-C3-MINI-1 Datasheet v1.4".into(),
        summary: "超小尺寸 RISC-V Wi-Fi/BLE 模组，内置 4MB Flash 与 USB Serial/JTAG。".into(),
        restrictions: vec!["GPIO12-17 连接内部 Flash 且未引出".into()],
        peripherals: vec![
            pspec("USB_JTAG", "USB_FS", &["device", "builtin_phy", "fs"], vec![sig("DP", true), sig("DM", true)], false, None, None, None),
            pspec("UART0", "UART", &["tx_rx"], vec![sig("TX", true), sig("RX", true)], false, None, None, None),
            pspec("I2C0", "I2C", &["master", "slave"], vec![sig("SCL", true), sig("SDA", true)], false, None, None, None),
            pspec("LEDC0", "PWM", &["2ch"], vec![sig("CH1", true), sig("CH2", false)], false, None, None, None),
            pspec("DEBUG_JTAG", "DEBUG", &["swd"], vec![sig("SWDIO", true), sig("SWCLK", true)], false, None, None, None),
        ],
        pins,
        clock_spec: None,
    }
}

/// 9. RP2040 — QFN-56 Dual Cortex-M0+
fn build_rp2040() -> DeviceDefinition {
    let mut specs: Vec<(String, PinKind)> = vec![
        ("IOVDD_1".into(), PinKind::Power),
        ("XIN".into(), PinKind::Clock),
        ("XOUT".into(), PinKind::Clock),
        ("USB_DM".into(), PinKind::Gpio),
        ("USB_DP".into(), PinKind::Gpio),
        ("SWCLK".into(), PinKind::Gpio),
        ("SWDIO".into(), PinKind::Gpio),
        ("RUN".into(), PinKind::Reset),
    ];
    for i in 0..30 {
        specs.push((format!("GPIO{}", i), PinKind::Gpio));
    }
    specs.push(("DVDD".into(), PinKind::Power));
    specs.push(("GND".into(), PinKind::Ground));

    let mut pins: Vec<PinDefinition> = specs
        .iter()
        .enumerate()
        .map(|(i, (name, kind))| match kind {
            PinKind::Gpio => make_gpio_pin(name, "", name, PinSide::Left, i as u32, vec![]),
            PinKind::Clock => {
                let s = if name == "XIN" { "OSC_IN" } else { "OSC_OUT" };
                let mut cp = make_fixed_pin(name, "", name, PinSide::Left, i as u32, PinKind::Clock, None);
                cp.functions.push(af(s, "OSC_HSE", "OSC", "crystal", None, Some("12 MHz 外部晶振")));
                cp
            }
            _ => make_fixed_pin(name, "", name, PinSide::Left, i as u32, kind.clone(), None),
        })
        .collect();
    assign_quad_sides(&mut pins);

    add_af(&mut pins, "USB_DM", af("DM", "USB_FS1", "USB_FS", "peripheral", None, None));
    add_af(&mut pins, "USB_DP", af("DP", "USB_FS1", "USB_FS", "peripheral", None, None));
    add_af(&mut pins, "SWDIO", af("SWDIO", "DEBUG_SWD", "DEBUG", "debug", None, None));
    add_af(&mut pins, "SWCLK", af("SWCLK", "DEBUG_SWD", "DEBUG", "debug", None, None));
    add_af(&mut pins, "GPIO0", af("TX", "UART0", "UART", "peripheral", None, None));
    add_af(&mut pins, "GPIO1", af("RX", "UART0", "UART", "peripheral", None, None));
    add_af(&mut pins, "GPIO4", af("TX", "UART1", "UART", "peripheral", None, None));
    add_af(&mut pins, "GPIO5", af("RX", "UART1", "UART", "peripheral", None, None));
    add_af(&mut pins, "GPIO2", af("SDA", "I2C1", "I2C", "peripheral", None, None));
    add_af(&mut pins, "GPIO3", af("SCL", "I2C1", "I2C", "peripheral", None, None));
    add_af(&mut pins, "GPIO8", af("SDA", "I2C0", "I2C", "peripheral", None, None));
    add_af(&mut pins, "GPIO9", af("SCL", "I2C0", "I2C", "peripheral", None, None));
    add_af(&mut pins, "GPIO16", af("MISO", "SPI0", "SPI", "peripheral", None, None));
    add_af(&mut pins, "GPIO18", af("SCK", "SPI0", "SPI", "peripheral", None, None));
    add_af(&mut pins, "GPIO19", af("MOSI", "SPI0", "SPI", "peripheral", None, None));
    add_af(&mut pins, "GPIO10", af("CH1", "PWM5", "PWM", "peripheral", None, None));
    add_af(&mut pins, "GPIO11", af("CH2", "PWM5", "PWM", "peripheral", None, None));

    DeviceDefinition {
        id: "rp2040".into(),
        part_number: "RP2040".into(),
        vendor: "Raspberry Pi".into(),
        series: "RP2040".into(),
        core: "Dual ARM Cortex-M0+".into(),
        max_freq_mhz: 133,
        category: DeviceCategory::McuSoc,
        package_name: "QFN-56 (40 关键引脚视图)".into(),
        package_type: "QFN".into(),
        pin_count: 56,
        flash_kb: 0,
        ram_kb: 264,
        voltage_min: 1.8,
        voltage_max: 3.3,
        internal_mcu: None,
        variants: vec![],
        coverage: DeviceCoverage {
            clock_model: ClockModel::Generic,
            package: CoverageLevel::Full,
            pins: CoverageLevel::Full,
            conflict_rules: CoverageLevel::Full,
            clock_tree: CoverageLevel::Full,
        },
        data_source: "Raspberry Pi RP2040 Datasheet".into(),
        summary: "双核 M0+ 与可编程 PIO，30 路灵活 GPIO，需外接 QSPI Flash。".into(),
        restrictions: vec!["无片内 Flash，需外置 QSPI Flash".into()],
        peripherals: vec![
            pspec("USB_FS1", "USB_FS", &["host", "device", "builtin_phy", "fs"], vec![sig("DP", true), sig("DM", true)], true, Some(48.0), Some(0.25), None),
            pspec("UART0", "UART", &["tx_rx"], vec![sig("TX", true), sig("RX", true)], false, None, None, None),
            pspec("UART1", "UART", &["tx_rx"], vec![sig("TX", true), sig("RX", true)], false, None, None, None),
            pspec("I2C0", "I2C", &["master", "slave"], vec![sig("SCL", true), sig("SDA", true)], false, None, None, None),
            pspec("I2C1", "I2C", &["master", "slave"], vec![sig("SCL", true), sig("SDA", true)], false, None, None, None),
            pspec("SPI0", "SPI", &["master", "slave"], vec![sig("SCK", true), sig("MOSI", true), sig("MISO", true)], false, None, None, None),
            pspec("PWM5", "PWM", &["2ch"], vec![sig("CH1", true), sig("CH2", false)], false, None, None, None),
            pspec("DEBUG_SWD", "DEBUG", &["swd"], vec![sig("SWDIO", true), sig("SWCLK", true)], false, None, None, None),
            pspec("OSC_HSE", "OSC", &["hse"], vec![sig("OSC_IN", true), sig("OSC_OUT", true)], false, None, None, None),
        ],
        pins,
        clock_spec: Some(ClockSpec {
            hsi_mhz: 6.5,
            lsi_khz: 32.0,
            hse_min_mhz: 12.0,
            hse_max_mhz: 15.0,
            hse_default_mhz: 12.0,
            hse_pins: vec!["XIN".into(), "XOUT".into()],
            lse_pins: vec![],
            max_sysclk_mhz: 133.0,
            max_ahb_mhz: 133.0,
            max_apb1_mhz: 133.0,
            max_apb2_mhz: 133.0,
            vco_min_mhz: 750.0,
            vco_max_mhz: 1600.0,
            pllm_range: (1, 4),
            plln_range: (60, 140),
            pllp_options: vec![6, 12],
            pllq_options: vec![16, 20, 25],
            usb_requires_48mhz: true,
            usb_tolerance_pct: 0.25,
        }),
    }
}

/// 10. nRF52840-QIAA — Nordic BLE 5.3 MCU with Partial clock coverage
fn build_nrf52840() -> DeviceDefinition {
    let mut specs: Vec<(String, PinKind)> = vec![
        ("VDD_1".into(), PinKind::Power),
        ("VSS_1".into(), PinKind::Ground),
        ("D_MINUS".into(), PinKind::Gpio),
        ("D_PLUS".into(), PinKind::Gpio),
        ("SWDIO".into(), PinKind::Gpio),
        ("SWDCLK".into(), PinKind::Gpio),
    ];
    for i in 0..22 {
        specs.push((format!("P0.{:02}", i), PinKind::Gpio));
    }
    let mut pins: Vec<PinDefinition> = specs
        .iter()
        .enumerate()
        .map(|(i, (name, kind))| match kind {
            PinKind::Gpio => make_gpio_pin(name, "", name, PinSide::Left, i as u32, vec![]),
            _ => make_fixed_pin(name, "", name, PinSide::Left, i as u32, kind.clone(), None),
        })
        .collect();
    assign_quad_sides(&mut pins);

    add_af(&mut pins, "D_MINUS", af("DM", "USBD", "USB_FS", "peripheral", None, None));
    add_af(&mut pins, "D_PLUS", af("DP", "USBD", "USB_FS", "peripheral", None, None));
    add_af(&mut pins, "SWDIO", af("SWDIO", "DEBUG_SWD", "DEBUG", "debug", None, None));
    add_af(&mut pins, "SWDCLK", af("SWCLK", "DEBUG_SWD", "DEBUG", "debug", None, None));
    add_af(&mut pins, "P0.06", af("TX", "UARTE0", "UART", "peripheral", None, None));
    add_af(&mut pins, "P0.08", af("RX", "UARTE0", "UART", "peripheral", None, None));
    add_af(&mut pins, "P0.04", af("SCL", "TWIM0", "I2C", "peripheral", None, None));
    add_af(&mut pins, "P0.05", af("SDA", "TWIM0", "I2C", "peripheral", None, None));
    add_af(&mut pins, "P0.13", af("CH1", "PWM0", "PWM", "peripheral", None, None));
    add_af(&mut pins, "P0.14", af("CH2", "PWM0", "PWM", "peripheral", None, None));

    DeviceDefinition {
        id: "nrf52840-qiaa".into(),
        part_number: "nRF52840-QIAA".into(),
        vendor: "Nordic".into(),
        series: "nRF52".into(),
        core: "ARM Cortex-M4F".into(),
        max_freq_mhz: 64,
        category: DeviceCategory::McuSoc,
        package_name: "aQFN-73 (28 关键引脚视图)".into(),
        package_type: "QFN".into(),
        pin_count: 73,
        flash_kb: 1024,
        ram_kb: 256,
        voltage_min: 1.7,
        voltage_max: 5.5,
        internal_mcu: None,
        variants: vec![],
        coverage: DeviceCoverage {
            clock_model: ClockModel::Generic,
            package: CoverageLevel::Partial,
            pins: CoverageLevel::Full,
            conflict_rules: CoverageLevel::Partial,
            clock_tree: CoverageLevel::Partial,
        },
        data_source: "Nordic nRF52840 PS v1.7 (时钟树尚未完整验证)".into(),
        summary: "低功耗蓝牙 5.3 / Zigbee / Thread SoC，带全速 USB Device；时钟树处于部分覆盖状态。".into(),
        restrictions: vec!["RF 射频路径与部分时钟树参数尚未纳入完整验证".into()],
        peripherals: vec![
            pspec("USBD", "USB_FS", &["device", "builtin_phy", "fs"], vec![sig("DP", true), sig("DM", true)], false, None, None, None),
            pspec("UARTE0", "UART", &["tx_rx"], vec![sig("TX", true), sig("RX", true)], false, None, None, None),
            pspec("TWIM0", "I2C", &["master"], vec![sig("SCL", true), sig("SDA", true)], false, None, None, None),
            pspec("PWM0", "PWM", &["2ch"], vec![sig("CH1", true), sig("CH2", false)], false, None, None, None),
            pspec("DEBUG_SWD", "DEBUG", &["swd"], vec![sig("SWDIO", true), sig("SWCLK", true)], false, None, None, None),
        ],
        pins,
        clock_spec: None,
    }
}

/// 11. DevBoard: WeAct-CH32V307-Core
fn build_devboard_ch32v307() -> DeviceDefinition {
    let mut dev = build_ch32v307();
    dev.id = "weact-ch32v307-core".into();
    dev.part_number = "WeAct-CH32V307VCT6-Core".into();
    dev.category = DeviceCategory::DevBoard;
    dev.package_name = "双排插针开发板 (板载 8MHz 晶振 + LED/KEY)".into();
    dev.package_type = "LQFP".into();
    dev.internal_mcu = Some("CH32V307VCT6".into());
    dev.summary = "基于 CH32V307VCT6 的核心开发板，板载 8MHz HSE、LED(PA15) 与按键(PB3)。".into();
    dev.restrictions.push("板载 LED 占用 PA15，如需复用作他用请拆除跳线".into());
    if let Some(p) = dev.pins.iter_mut().find(|p| p.id == "PA15") {
        p.is_strapping = true;
        p.strapping_note = Some("板载用户蓝色 LED".into());
    }
    dev
}

/// 12. DevBoard: ESP32-S3-DevKitC-1
fn build_devboard_esp32s3() -> DeviceDefinition {
    let mut dev = build_esp32_s3_wroom1();
    dev.id = "esp32-s3-devkitc-1".into();
    dev.part_number = "ESP32-S3-DevKitC-1".into();
    dev.category = DeviceCategory::DevBoard;
    dev.package_name = "44-Pin 双排开发板 (含 RGB LED + 双 Type-C)".into();
    dev.internal_mcu = Some("ESP32-S3-WROOM-1".into());
    dev.summary = "乐鑫官方 ESP32-S3 开发板，板载 USB-UART 桥接芯片 (TXD0/RXD0) 与 WS2812 RGB LED (GPIO48)。".into();
    dev.restrictions.push("板载 WS2812 RGB LED 连接至 GPIO48".into());
    if let Some(p) = dev.pins.iter_mut().find(|p| p.id == "IO48") {
        p.is_strapping = true;
        p.strapping_note = Some("板载 WS2812 RGB LED".into());
    }
    dev
}

/// Hand-curated non-STM32/non-Espressif MCUs and finely verified WCH chips.
/// STM32 full catalog, Espressif ESP32 full series (SoCs + official modules + DevKits),
/// and remaining WCH CH32/CH5xx/CH6xx chips are loaded from embedded sharded database.
pub fn hand_curated_catalog() -> Vec<DeviceDefinition> {
    vec![
        build_mimxrt1062(),
        build_ch32v307(),
        build_ch32x035(),
        build_devboard_ch32v307(),
    ]
}

#[allow(dead_code)]
pub fn built_in_catalog() -> Vec<DeviceDefinition> {
    let _ = (
        build_stm32h743,
        build_stm32f407,
        build_stm32f103,
        build_esp32_s3_wroom1,
        build_esp32_c3_mini1,
        build_devboard_esp32s3,
        build_rp2040,
        build_nrf52840,
    );
    hand_curated_catalog()
}

pub fn find_device(device_id: &str) -> Option<DeviceDefinition> {
    crate::database::get_device_by_id(device_id)
}

/// Apply variant-specific internal pin reservations to a device copy
pub fn resolve_device_with_variant(
    device_id: &str,
    variant_id: Option<&str>,
) -> Option<DeviceDefinition> {
    let mut dev = find_device(device_id)?;
    if let Some(vid) = variant_id {
        if let Some(var) = dev.variants.iter().find(|v| v.id == vid).cloned() {
            dev.flash_kb = var.flash_kb;
            dev.ram_kb = var.ram_kb;
            for res in &var.internal_occupied_pins {
                if let Some(pin) = dev.pins.iter_mut().find(|p| p.id == res.pin_id) {
                    pin.internal_use = Some(res.reason.clone());
                }
            }
        }
    }
    Some(dev)
}

pub fn built_in_templates() -> Vec<RequirementTemplate> {
    vec![
        RequirementTemplate {
            id: "tpl-nanokvm".into(),
            name: "NanoKVM（示例需求）".into(),
            description: "双 USB HS（内置 PHY 并发）+ 100M RMII 以太网 + 4-bit SDIO + 调试串口/I2C/PWM/GPIO".into(),
            builtin: true,
            requirements: vec![
                Requirement {
                    id: "req-hdmi".into(),
                    purpose: "HDMI 采集卡".into(),
                    peripheral_type: "USB_HS".into(),
                    count: 1,
                    mode: "Host · 内置 PHY".into(),
                    params: vec!["host".into(), "builtin_phy".into()],
                    priority: Priority::Must,
                },
                Requirement {
                    id: "req-hid".into(),
                    purpose: "PC 虚拟键鼠".into(),
                    peripheral_type: "USB_HS".into(),
                    count: 1,
                    mode: "Device · 内置 PHY（与 Host 同时工作）".into(),
                    params: vec!["device".into(), "builtin_phy".into()],
                    priority: Priority::Must,
                },
                Requirement {
                    id: "req-eth".into(),
                    purpose: "有线网络".into(),
                    peripheral_type: "ETH".into(),
                    count: 1,
                    mode: "100M RMII".into(),
                    params: vec!["rmii".into(), "100m".into()],
                    priority: Priority::Must,
                },
                Requirement {
                    id: "req-sdio".into(),
                    purpose: "虚拟光驱".into(),
                    peripheral_type: "SDIO".into(),
                    count: 1,
                    mode: "4 位模式".into(),
                    params: vec!["4bit".into()],
                    priority: Priority::Must,
                },
                Requirement {
                    id: "req-uart".into(),
                    purpose: "调试串口".into(),
                    peripheral_type: "UART".into(),
                    count: 1,
                    mode: "TX + RX".into(),
                    params: vec!["tx_rx".into()],
                    priority: Priority::Prefer,
                },
                Requirement {
                    id: "req-i2c".into(),
                    purpose: "辅助控制".into(),
                    peripheral_type: "I2C".into(),
                    count: 1,
                    mode: "Master".into(),
                    params: vec!["master".into()],
                    priority: Priority::Must,
                },
                Requirement {
                    id: "req-pwm".into(),
                    purpose: "风扇控制".into(),
                    peripheral_type: "PWM".into(),
                    count: 2,
                    mode: "两路 PWM".into(),
                    params: vec!["2ch".into()],
                    priority: Priority::Prefer,
                },
                Requirement {
                    id: "req-gpio".into(),
                    purpose: "通用控制".into(),
                    peripheral_type: "GPIO".into(),
                    count: 6,
                    mode: "双向 GPIO".into(),
                    params: vec!["bidirectional".into()],
                    priority: Priority::Must,
                },
                Requirement {
                    id: "req-dbg".into(),
                    purpose: "系统调试接口".into(),
                    peripheral_type: "DEBUG".into(),
                    count: 1,
                    mode: "SWD".into(),
                    params: vec!["swd".into()],
                    priority: Priority::Prefer,
                },
                Requirement {
                    id: "req-osc".into(),
                    purpose: "外部主晶振".into(),
                    peripheral_type: "OSC".into(),
                    count: 1,
                    mode: "HSE 外部晶振".into(),
                    params: vec!["hse".into()],
                    priority: Priority::Must,
                },
            ],
        },
        RequirementTemplate {
            id: "tpl-iot-node".into(),
            name: "通用传感器与控制节点".into(),
            description: "USB FS + 调试串口 + I2C 传感器 + SPI 显示屏 + 2 路 PWM + 4 路 GPIO".into(),
            builtin: true,
            requirements: vec![
                Requirement {
                    id: "req-usb".into(),
                    purpose: "USB 通讯".into(),
                    peripheral_type: "USB_FS".into(),
                    count: 1,
                    mode: "Device".into(),
                    params: vec!["device".into()],
                    priority: Priority::Must,
                },
                Requirement {
                    id: "req-uart".into(),
                    purpose: "调试串口".into(),
                    peripheral_type: "UART".into(),
                    count: 1,
                    mode: "TX + RX".into(),
                    params: vec!["tx_rx".into()],
                    priority: Priority::Must,
                },
                Requirement {
                    id: "req-i2c".into(),
                    purpose: "温湿度传感器".into(),
                    peripheral_type: "I2C".into(),
                    count: 1,
                    mode: "Master".into(),
                    params: vec!["master".into()],
                    priority: Priority::Must,
                },
                Requirement {
                    id: "req-spi".into(),
                    purpose: "OLED 屏幕".into(),
                    peripheral_type: "SPI".into(),
                    count: 1,
                    mode: "Master".into(),
                    params: vec!["master".into()],
                    priority: Priority::Prefer,
                },
                Requirement {
                    id: "req-pwm".into(),
                    purpose: "风扇调速".into(),
                    peripheral_type: "PWM".into(),
                    count: 2,
                    mode: "两路 PWM".into(),
                    params: vec!["2ch".into()],
                    priority: Priority::Prefer,
                },
                Requirement {
                    id: "req-gpio".into(),
                    purpose: "状态指示与按键".into(),
                    peripheral_type: "GPIO".into(),
                    count: 4,
                    mode: "双向 GPIO".into(),
                    params: vec!["bidirectional".into()],
                    priority: Priority::Must,
                },
                Requirement {
                    id: "req-dbg".into(),
                    purpose: "SWD 调试".into(),
                    peripheral_type: "DEBUG".into(),
                    count: 1,
                    mode: "SWD".into(),
                    params: vec!["swd".into()],
                    priority: Priority::Prefer,
                },
            ],
        },
    ]
}
