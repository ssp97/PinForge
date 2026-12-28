// Extra WCH parts and families missing from the ch32-data snapshot: CH32
// variant packages, CH32M006/007, CH32X035D8U6, CH564C/F, CH571R/CH592A/D,
// the CH570/572/577/578/579/584/585/586/587/595/596 wireless MCUs, the E8051
// USB MCUs and the Mini RISC family.
//
// Numbers follow WCH's official selection tables (wch.cn) and the
// CH572DS1/CH578DS1/CH579DS1/CH585DS1/CH587DS1/CH595DS1/CH596DS1 datasheets.
// Pin names and alternate functions are resolved from openwch/schpcb_lib in
// scripts/update-catalog.mjs.
const V3_DIVS = [1, 2, 4, 8, 16, 64, 128, 256, 512];
const V00X_DIVS = [1, 2, 3, 4, 5, 6, 7, 8, 16, 32, 64, 128, 256];

// ---------------------------------------------------------------------------
// CH32 variants cloned from a sibling YAML in ch32-data.
// raw.Freq/Flash/SRAM/GPIO/VDD override the base chip's spec table values.
// ---------------------------------------------------------------------------
export const WCH_EXTRA_VARIANTS = [
  {
    part: "CH32V407KEU6", base: "CH32V407RET6.yaml", package: "QFN32",
    raw: {
      Freq: "200MHz", Flash: "480K", SRAM: "200K", GPIO: "25", VDD: "2.9/3.6",
      USB_20: "-", USB_20H: "H/D 内置PHY", Ethernet: "10M/100M PHY",
    },
    clock: { family: "CH32V407", tree: "v4x7", usb: true, divs: [] },
    restrictions: [
      "官方选型表标注 QFN32 封装支持 2 路 USB2.0 HS 与百兆以太网；openwch 符号库暂无该封装符号，外设复用由同系列 CH32V407RET6 外设表按 25 个可用 IO 推导，第二路 USBHS 与以太网引脚未能全部展开。",
    ],
  },
  {
    part: "CH32V305CCT6", base: "CH32V305RBT6.yaml", package: "LQFP48",
    raw: { Freq: "144MHz", Flash: "480K", SRAM: "64K", GPIO: "41", VDD: "2.4/3.6" },
    clock: { family: "CH32V305", tree: "v3_d8c", usb: true, divs: V3_DIVS },
  },
  {
    part: "CH32V303RCT7", base: "CH32V303RCT6.yaml", package: "LQFP64M",
    raw: { Freq: "144MHz", Flash: "480K", SRAM: "64K", GPIO: "51", VDD: "2.4/3.6" },
    clock: { family: "CH32V303", tree: "v3", usb: true, divs: V3_DIVS },
  },
  {
    part: "CH32V203CCT6", base: "CH32V205CCT6.yaml", package: "LQFP48",
    raw: {
      Freq: "192MHz", Flash: "256K", SRAM: "32K", GPIO: "37", VDD: "1.8/3.6",
      USB_20: "D", USB_20H: "-", USBPD: "-", Ethernet: "-",
    },
    keywords: ["USBFS", "CAN", "CMP", "QSPI"],
    omitPeripherals: ["V205_USBHS.yaml", "V205_USBPD.yaml", "V205_PIOC.yaml"],
    clock: { family: "CH32V205", tree: "v205", usb: true, divs: V3_DIVS },
    restrictions: [
      "CH32V203CCT6 为 CH32V205 的精简型号：仅 1 路 USB2.0 FS（无 USBHS / Type-C PD / PIOC），保留 CAN、QSPI、OPA；外设表由 CH32V205 同系列定义剔除上述模块得到。",
    ],
  },
  {
    part: "CH32V203K8U7", base: "CH32V203K8T6.yaml", package: "QFN32",
    raw: { Freq: "144MHz", Flash: "224K", SRAM: "20K", GPIO: "31", VDD: "2.4/3.6", USB_20: "D+H/D" },
    addPeripherals: ["FV2x_USBFS_PB6.yaml", "FV2x_V3x_USART3.yaml", "V203C8_USART4.yaml", "FV2x_V3x_I2C2.yaml"],
    clock: { family: "CH32V203", tree: "v3", usb: true, divs: V3_DIVS },
  },
  {
    part: "CH32V203C6U6", base: "CH32V203C6T6.yaml", package: "QFN48X7",
    raw: { Freq: "144MHz", Flash: "224K", SRAM: "10K", GPIO: "37", VDD: "2.4/3.6" },
    clock: { family: "CH32V203", tree: "v3", usb: true, divs: V3_DIVS },
  },
  {
    part: "CH32V007K8U7", base: "CH32V007x8x6.yaml", package: "QFN32",
    raw: { Freq: "48MHz", Flash: "65K", SRAM: "8K", GPIO: "31", VDD: "2.0/5.5", USB_20: "-" },
    clock: { family: "CH32V007", tree: "v00x", usb: false, divs: V00X_DIVS },
  },
  {
    part: "CH32V007E8R7", base: "CH32V007x8x6.yaml", package: "QSOP24",
    raw: { Freq: "48MHz", Flash: "65K", SRAM: "8K", GPIO: "22", VDD: "2.0/5.5", USB_20: "-" },
    clock: { family: "CH32V007", tree: "v00x", usb: false, divs: V00X_DIVS },
  },
  {
    part: "CH32V006K8U7", base: "CH32V006x8x6.yaml", package: "QFN32",
    raw: { Freq: "48MHz", Flash: "65K", SRAM: "8K", GPIO: "31", VDD: "2.0/5.5", USB_20: "-" },
    clock: { family: "CH32V006", tree: "v00x", usb: false, divs: V00X_DIVS },
  },
  {
    part: "CH32V006E8R7", base: "CH32V006x8x6.yaml", package: "QSOP24",
    raw: { Freq: "48MHz", Flash: "65K", SRAM: "8K", GPIO: "22", VDD: "2.0/5.5", USB_20: "-" },
    clock: { family: "CH32V006", tree: "v00x", usb: false, divs: V00X_DIVS },
  },
  {
    part: "CH32V006F8U7", base: "CH32V006x8x6.yaml", package: "QFN20",
    raw: { Freq: "48MHz", Flash: "65K", SRAM: "8K", GPIO: "18", VDD: "2.0/5.5", USB_20: "-" },
    clock: { family: "CH32V006", tree: "v00x", usb: false, divs: V00X_DIVS },
  },
  {
    part: "CH32V006F8P7", base: "CH32V006x8x6.yaml", package: "TSSOP20",
    raw: { Freq: "48MHz", Flash: "65K", SRAM: "8K", GPIO: "18", VDD: "2.0/5.5", USB_20: "-" },
    clock: { family: "CH32V006", tree: "v00x", usb: false, divs: V00X_DIVS },
  },
  {
    part: "CH32V006D8U7", base: "CH32V006x8x6.yaml", package: "QFN12",
    raw: { Freq: "48MHz", Flash: "65K", SRAM: "8K", GPIO: "11", VDD: "2.0/5.5", USB_20: "-" },
    clock: { family: "CH32V006", tree: "v00x", usb: false, divs: V00X_DIVS },
  },
  {
    part: "CH32L103K8U7", base: "CH32L103K8U6.yaml", package: "QFN32",
    raw: { Freq: "96MHz", Flash: "64K", SRAM: "20K", GPIO: "31", VDD: "1.8/3.6", USB_20: "H/D", USBPD: "1" },
    clock: { family: "CH32L103", tree: "l1", usb: true, divs: V3_DIVS },
  },
];

// ---------------------------------------------------------------------------
// Series that are not in ch32-data at all.
// ---------------------------------------------------------------------------
function chip({ name, family, subfamily, core, arch = "riscv", pkg, raw, keywords = [], clock, restrictions = [] }) {
  return {
    name,
    family,
    subfamily,
    cores: [{ name: core, arch, peripherals: [], include_peripherals: [] }],
    packages: [{ name, package: pkg }],
    _raw: raw,
    keywords,
    clock,
    _extra: { kind: "series", restrictions },
  };
}

const BLE_FAMILY = "QingKe RISC-V-based, BLE MCU";

function blePart(name, pkg, { family = BLE_FAMILY, subfamily = "BLE 5.4 MCU", core = "qingke-v3c", freq, flash, sram, gpio, vdd, usb = true, usbHs = false, tree, clockFamily, divs = [], keywords = [], restrictions = [] }) {
  const usb20 = usb ? "H/D" : "-";
  return chip({
    name, family, subfamily, core, arch: "riscv", pkg,
    raw: {
      Freq: `${freq}MHz`, Flash: flash, SRAM: sram, GPIO: String(gpio), VDD: vdd,
      USB: usb ? "1" : "-",
      USB_20: usb20,
      USB_20H: usbHs ? "H/D 内置PHY" : "-",
    },
    keywords: ["BLE", ...keywords],
    clock: { family: clockFamily, tree, usb: !!usb, divs },
    restrictions,
  });
}

const CH32M006 = chip({
  name: "CH32M006A8U7", family: "Low price, motor control MCU", subfamily: "5V full-bridge driver MCU",
  core: "qingke-v2c", arch: "riscv", pkg: "QFN16",
  raw: { Freq: "48MHz", Flash: "65K", SRAM: "8K", GPIO: "7", VDD: "2.0/5.5", USB_20: "-" },
  keywords: ["High voltage", "Full-bridge"],
  clock: { family: "CH32M006", tree: "v00x", usb: false, divs: V00X_DIVS },
  restrictions: [
    "官方选型表列 1 路 UART、3 个 16 位定时器、7/8 路 CAP/PWM；符号仅标出 T1C2/T1C3，未标出 UART 复用脚，外设表仅按可见引脚展开 ADC、I2C 与定时器通道。",
  ],
});

const CH32M007 = chip({
  name: "CH32M007E8U7", family: "Low price, motor control MCU", subfamily: "24V PN pre-driver + high-voltage LDO MCU",
  core: "qingke-v2c", arch: "riscv", pkg: "QFN26C3",
  raw: { Freq: "48MHz", Flash: "65K", SRAM: "8K", GPIO: "16", VDD: "2.0/5.5", USB_20: "-" },
  keywords: ["High voltage", "Pre-driver"],
  clock: { family: "CH32M007", tree: "v00x", usb: false, divs: V00X_DIVS },
  restrictions: [
    "官方料号为 CH32M007E8U7（QFN26C3），ch32-data 里的 CH32M007E8U6 为同一封装的历史命名。",
    "符号中的 HO1/LO1 等 6 个 PN 驱动脚复用 PA0/PA2/PA3/PB0/PB1/PD0；官方选型表 I/O 16 不计入这些引脚，引脚列表按 openwch 符号展开为 22 个可复用 IO。",
    "官方选型表列 2 路 UART；openwch 符号只标出一组 TX_/RX_，第二组 UART 引脚未展开。",
  ],
});

const CH32X035 = chip({
  name: "CH32X035D8U6", family: "QingKe RISC-V-based, dedicated architecture or special IO", subfamily: "Connectivity (USB, USB PD/Type C)",
  core: "qingke-v4c", arch: "riscv", pkg: "QFN12",
  raw: { Freq: "48MHz", Flash: "65K", SRAM: "20K", GPIO: "11", VDD: "2.0/5.5", USB_20: "H/D" },
  keywords: ["USBFS", "USBPD", "PIOC"],
  clock: { family: "CH32X035", tree: "x0", usb: true, divs: V00X_DIVS },
});

const CH564 = [
  { suffix: "C", pkg: "QFN26C3", gpio: 17 },
  { suffix: "F", pkg: "QFN32", gpio: 20 },
].map(({ suffix, pkg, gpio }) => chip({
  name: `CH564${suffix}`, family: "QingKe RISC-V-based MCU", subfamily: "480Mbps Hi-Speed USB and 100M Ethernet MCUs",
  core: "qingke-v4j", arch: "riscv", pkg,
  raw: { Freq: "120MHz", Flash: "448K", SRAM: "64K", GPIO: String(gpio), VDD: "3.0/5.25", USB_20: "H/D", USB_20H: "H/D 内置PHY", USBPD: "1", Ethernet: "100M" },
  keywords: ["USBHS", "USBPD", "Ethernet"],
  clock: { family: "CH564", tree: "CH564", usb: true, divs: [] },
  restrictions: [
    "现有 CH564 时钟图只覆盖 HSI 20MHz → USB PLL → SYSCLK 主路径，未展开 USB HS 480Mbps、USB PD 与百兆以太网的时钟分频。",
    ...(suffix === "C" ? ["CH564C（QFN26C3）符号未引出以太网差分对，外设按实际引脚展开 USB HS；100M 能力仍按系列选型表记录。"] : []),
  ],
}));

const CH571R = blePart("CH571R", "TSSOP16", {
  family: BLE_FAMILY, subfamily: "RISC-V Core BLE Wireless MCU", core: "qingke-v4",
  freq: 60, flash: "192K", sram: "18K", gpio: 10, vdd: "2.3/3.6", tree: "ch57x", clockFamily: "CH571",
});
const CH592 = [
  ["CH592A", "QFN28", 20],
  ["CH592D", "QFN20", 12],
].map(([name, pkg, gpio]) => blePart(name, pkg, {
  family: BLE_FAMILY, subfamily: "BLE 5.4 MCU", core: "qingke-v4",
  freq: 80, flash: "448K", sram: "26K", gpio, vdd: "1.75/3.6", tree: "ch58x-59x", clockFamily: "CH592",
}));

// CH572 / CH570: CH572DS1 §6.3, Fpll = 32MHz * 18.75 = 600MHz, Fsys up to 100MHz.
const CH572 = [
  ["CH572D", "QFN20", 12, "2.0/5.3", true],
  ["CH572Q", "DFN10X3", 5, "2.0/5.3", true],
  ["CH572R", "TSSOP16", 10, "2.0/3.6", true],
].map(([name, pkg, gpio, vdd, usb]) => blePart(name, pkg, {
  family: BLE_FAMILY, subfamily: "BLE 5.0 MCU", core: "qingke-v3c",
  freq: 100, flash: "240K", sram: "12K", gpio, vdd, usb, tree: "CH572", clockFamily: "CH572", keywords: ["USB"],
}));
const CH570 = [
  ["CH570D", "QFN20", 12, "2.0/5.3", true],
  ["CH570Q", "DFN10X3", 5, "2.0/5.3", true],
  ["CH570E", "SOP8", 3, "2.0/3.6", false],
].map(([name, pkg, gpio, vdd, usb]) => blePart(name, pkg, {
  family: "QingKe RISC-V-based, general-purpose MCU", subfamily: "General-purpose", core: "qingke-v3c",
  freq: 100, flash: "240K", sram: "12K", gpio, vdd, usb, tree: "CH572", clockFamily: "CH570", keywords: usb ? ["USB"] : [],
}));

// CH584 / CH585: CH585DS1 §6.3, PLL = 624MHz, Fsys up to 78MHz.
const CH584 = [
  ["CH584M", "QFN48", 40, "448K"],
  ["CH584X", "QFN48", 40, "480K"],
  ["CH584F", "QFN32", 24, "448K"],
].map(([name, pkg, gpio, flash]) => blePart(name, pkg, {
  core: "qingke-v4c", freq: 78, flash, sram: "96K", gpio, vdd: "1.85/3.6", tree: "CH584", clockFamily: "CH584", keywords: ["USB"],
  restrictions: ["CH584 内置 32KB DataFlash（不计入 CodeFlash）；CH584X 的 CodeFlash 为 480K。CK32M/CK16M 直出与 PLL 参考共用 RB_OSC32M_SEL 源选择。"],
}));
const CH585 = [
  ["CH585M", "QFN48", 40],
  ["CH585F", "QFN32", 24],
  ["CH585C", "QFN26C3", 17],
  ["CH585D", "QFN20", 12],
].map(([name, pkg, gpio]) => blePart(name, pkg, {
  core: "qingke-v4c", freq: 78, flash: "448K", sram: "128K", gpio, vdd: "1.85/3.6", usbHs: true,
  tree: "CH584", clockFamily: "CH585", keywords: ["USBHS"],
  restrictions: ["CH585 内置 32KB DataFlash；USB HS（480Mbps）时钟由独立 480MHz USBPLL 提供，USB FS 由主 PLL / 13 得到 48MHz。CK32M/CK16M 直出与 PLL 参考共用 RB_OSC32M_SEL 源选择。"],
}));

// CH586 / CH587: CH587DS1 §6.3, PLL = 480/624MHz, Fsys up to 124.8MHz.
const CH586 = [
  ["CH586W", "QFN68X7", 58, "960K"],
  ["CH586M", "QFN48", 40, "448K"],
  ["CH586X", "QFN68X7", 58, "992K"],
].map(([name, pkg, gpio, flash]) => blePart(name, pkg, {
  core: "qingke-v3c", freq: 124, flash, sram: "256K", gpio, vdd: "1.7/3.6", tree: "CH587", clockFamily: "CH586", keywords: ["USB"],
  restrictions: [
    "CH586 由 CH587 精简：去掉 USBHS 与 USBPD，仅保留 USB FS；CH586X 含 4MB FlashROM（992K CodeFlash + 24K + 2976K DataFlash），其余型号为 32KB DataFlash。",
    ...(name === "CH586X" ? ["openwch 符号库暂无 CH586X，符号复用 CH586W（QFN68X7）并标注为别名映射，绘制原理图前请核对数据手册引脚定义表。"] : []),
  ],
}));
const CH587 = [
  ["CH587W", "QFN68X7", 58, "960K", true],
  ["CH587M", "QFN48", 40, "448K", false],
  ["CH587F", "QFN32", 24, "448K", false],
  ["CH587D", "QFN20", 12, "448K", false],
].map(([name, pkg, gpio, flash, usbpd]) => blePart(name, pkg, {
  core: "qingke-v3c", freq: 124, flash, sram: "256K", gpio, vdd: "1.7/3.6", usbHs: true,
  tree: "CH587", clockFamily: "CH587", keywords: usbpd ? ["USBHS", "USBPD"] : ["USBHS"],
  restrictions: ["CH587 内置 32KB DataFlash；USB HS 由独立 480MHz USBPLL 提供，USB FS 由主 PLL（480/624MHz）经分频得到 48MHz；USB PD 由 HCLK 域门控提供，不是 USBPLL / 10。" + (usbpd ? "CH587W 含 1 路 Type-C PD。" : "")],
}));

// CH595 / CH596: CH595DS1 §6.3, PLL = 32MHz * 15 = 480MHz, Fsys up to 80MHz.
const CH595 = [
  ["CH595X", "QFN32", 24],
  ["CH595F", "QFN28", 20],
  ["CH595D", "QFN20", 12],
].map(([name, pkg, gpio]) => blePart(name, pkg, {
  core: "qingke-v3c", freq: 80, flash: "240K", sram: "32K", gpio, vdd: "1.7/3.6",
  tree: "CH595", clockFamily: "CH595", keywords: ["USB"],
}));
const CH596 = blePart("CH596D", "QFN20", {
  core: "qingke-v3c", freq: 80, flash: "240K", sram: "32K", gpio: 15, vdd: "1.2/1.8", usb: false,
  tree: "CH595", clockFamily: "CH596", keywords: [],
});

// CH577 / CH578 / CH579: CH578DS1 / CH579DS1, Cortex-M0, Fsys up to 40MHz.
const CH579_FAMILY = "Arm Cortex-M0 BLE MCU";
const CH579_SUB = "BLE ARM Cortex-M0 MCU";
const CH579_TREE = "CH579";
const ch57xPart = (name, pkg, gpio, { flash, sram, usb, eth, usbpd = false, tree = CH579_TREE, notes = [] }) => chip({
  name, family: CH579_FAMILY, subfamily: CH579_SUB, core: "cortex-m0", arch: "arm", pkg,
  raw: {
    Freq: "40MHz", Flash: flash, SRAM: sram, GPIO: String(gpio), VDD: "2.2/3.6",
    USB_20: usb ? "D+H/D" : "-",
    USB_20H: "-",
    Ethernet: eth ? "10M" : "-",
    ...(usbpd ? { USBPD: "1" } : {}),
  },
  keywords: ["BLE", ...(usb ? ["USB"] : []), ...(eth ? ["Ethernet"] : [])],
  clock: { family: name.slice(0, 5), tree, usb: !!usb, eth: !!eth, divs: [] },
  restrictions: notes,
});
const CH579_GROUP = [
  ch57xPart("CH577F", "QFN28", 20, { flash: "128K", sram: "16K", usb: false, eth: false, tree: "CH577", notes: [
    "CH577 为 CH578 的简化版：去掉 PLL、以太网、USB、LCD、ADC 等模块，FlashROM 128K（CodeFlash 128K + DataFlash 4K），SRAM 16KB；最高 32MHz 由 CK32M 直出。",
  ] }),
  ch57xPart("CH578F", "QFN28", 20, { flash: "160K", sram: "32K", usb: false, eth: false, notes: [
    "CH578F（QFN28）保留主 PLL，但没有 USB、以太网与 LCD 模块；FlashROM 含 160K CodeFlash + 4K DataFlash，SRAM 32KB（含 16K 睡眠保持区）。",
  ] }),
  ch57xPart("CH578M", "QFN48", 40, { flash: "160K", sram: "32K", usb: true, eth: true, notes: [
    "CH578M（QFN48）含 USB FS 与 10M 以太网 PHY；FlashROM 含 160K CodeFlash + 4K DataFlash，SRAM 32KB。",
  ] }),
  ch57xPart("CH579F", "QFN28", 20, { flash: "250K", sram: "32K", usb: true, eth: true, notes: [
    "CH579F（QFN28）含 USB FS 与 10M 以太网 PHY；FlashROM 含 250K CodeFlash + 2K DataFlash，SRAM 32KB。",
  ] }),
  ch57xPart("CH579M", "QFN48", 40, { flash: "250K", sram: "32K", usb: true, eth: true, notes: [
    "CH579M（QFN48）含 USB FS 与 10M 以太网 PHY；FlashROM 含 250K CodeFlash + 2K DataFlash，SRAM 32KB。",
  ] }),
];

// E8051 USB MCUs: 1T 8051 core. Clock trees follow CH543DS1 / CH547DS1 /
// CH552DS1 / CH558DS1 / CH559DS1.
function e8051Part(name, pkg, { family, tree, freq, flash, sram, gpio, usb = "D", vdd = "3.3/5", keywords = ["E8051", "USB"], restrictions = [] }) {
  return chip({
    name, family, subfamily: "E8051 USB MCU", core: "e8051", arch: "mcs51", pkg,
    raw: { Freq: `${freq}MHz`, Flash: flash, SRAM: sram, GPIO: String(gpio), VDD: vdd, USB_20: usb },
    keywords,
    clock: { family, tree, usb: true, divs: [] },
    restrictions,
  });
}

const E8051_SERIES = [
  // Template A: internal 48MHz oscillator, Fsys divider [128,16,4,3,2].
  e8051Part("CH541T", "TSSOP20", { family: "CH541", tree: "e8051-a", freq: 24, flash: "16K", sram: "0K", gpio: 16, usb: "D", restrictions: [
    "CH541/CH543 内部 48MHz 振荡器经 /2、/3、/4、/16、/128 分频得到 Fsys（最高 /2=24MHz，复位 /4=12MHz）；/1（48MHz）仅 CH543 在特定 LDO 电压与温度条件下可定制，模型未开放该档。",
    "RAM 为 256B iRAM + 256B xRAM（选型表 RAM 列 256+256），无 DataFlash；选型表供电列 3.3/5.0/9.0/12V，此处按 3.3~5.0V 记录。",
  ] }),
  e8051Part("CH541G", "SOP16", { family: "CH541", tree: "e8051-a", freq: 24, flash: "16K", sram: "0K", gpio: 12, usb: "D", restrictions: [
    "CH541/CH543 内部 48MHz 振荡器经 /2、/3、/4、/16、/128 分频得到 Fsys（最高 /2=24MHz，复位 /4=12MHz）；/1（48MHz）仅 CH543 在特定 LDO 电压与温度条件下可定制，模型未开放该档。",
    "RAM 为 256B iRAM + 256B xRAM（选型表 RAM 列 256+256），无 DataFlash；选型表供电列 3.3/5.0/9.0/12V，此处按 3.3~5.0V 记录。",
  ] }),
  e8051Part("CH543D", "QFN20", { family: "CH543", tree: "e8051-a", freq: 24, flash: "16K", sram: "0K", gpio: 16, usb: "H/D", restrictions: [
    "CH541/CH543 内部 48MHz 振荡器经 /2、/3、/4、/16、/128 分频得到 Fsys（最高 /2=24MHz，复位 /4=12MHz）；/1（48MHz）仅 CH543 在特定 LDO 电压与温度条件下可定制，模型未开放该档。",
    "RAM 为 256B iRAM + 256B xRAM（选型表 RAM 列 256+256），无 DataFlash；选型表供电列 3.3/5.0/9.0/12V，此处按 3.3~5.0V 记录。",
  ] }),

  // Template B: Fosc 24MHz (HSI or 6~24MHz XTAL) -> PLL x4 = 96MHz.
  ...[
    ["CH545L", "LQFP64", 58, "CH545", "63K", "8K", "4H/17D"],
    ["CH546G", "SOP16", 13, "CH546", "35K", "1K", "D"],
    ["CH546L", "LQFP48", 44, "CH546", "35K", "1K", "D"],
    ["CH547G", "SOP16", 13, "CH547", "63K", "1K", "D"],
    ["CH547F", "QFN28", 25, "CH547", "63K", "1K", "D"],
    ["CH547L", "LQFP48", 44, "CH547", "63K", "1K", "D"],
    ["CH548N", "SOP8", 6, "CH548", "35K", "2K", "H/D"],
    ["CH548G", "SOP16", 13, "CH548", "35K", "2K", "H/D"],
    ["CH548L", "LQFP48", 44, "CH548", "35K", "2K", "H/D"],
    ["CH549G", "SOP16", 13, "CH549", "63K", "2K", "H/D"],
    ["CH549F", "QFN28", 25, "CH549", "63K", "2K", "H/D"],
    ["CH549L", "LQFP48", 44, "CH549", "63K", "2K", "H/D"],
    ["CH555L", "LQFP48", 45, "CH555", "63K", "8K", "D"],
    ["CH555Q", "LQFP64", 58, "CH555", "63K", "8K", "D"],
    ["CH556L", "LQFP48", 45, "CH556", "63K", "8K", "2H/1D"],
    ["CH557Q", "LQFP64", 58, "CH557", "63K", "8K", "4H/1D"],
  ].map(([name, pkg, gpio, family, flash, sram, usb]) => e8051Part(name, pkg, {
    family, tree: "e8051-b", freq: 32, flash, sram, gpio, usb,
    restrictions: [
      "Fosc 可选 24MHz 内部 RC 或 6~24MHz 外部晶振，PLL ×4 = 96MHz；Fsys 由 PLL 分频 [512,128,32,8,6,4,3] 得到（复位 /8=12MHz，模型按 32MHz 工作点 /3）；/2（48MHz）仅部分型号在特定 VDD/LDO 条件下支持，模型未开放。",
      ...(name === "CH555Q" ? ["官方选型表 CH555 的 I/O 列写 45（对应 LQFP48），openwch 符号 CH555Q（LQFP64）给出 58 个 GPIO，此处按符号引脚表展开。"] : []),
      ...(name === "CH548G" ? ["openwch 符号库暂无 CH548G，符号复用 CH549G（SOP16）并标注为别名映射。"] : []),
      ...(name === "CH556L" ? ["官方选型表未单列 CH556，时钟与 USB 规格按 CH557 数据手册推导（2 路 Host / 1 路 Device）。"] : []),
    ],
  })),

  // Template C: Fosc 24MHz -> PLL x4 = 96MHz, Fsys divider [512,128,32,16,8,6,4].
  ...[
    ["CH551G", "SOP16", 12, "CH551", "10K", "1K", "D"],
    ["CH552E", "MSOP10", 6, "CH552", "16K", "1K", "D"],
    ["CH552G", "SOP16", 12, "CH552", "16K", "1K", "D"],
    ["CH552P", "QFN16", 13, "CH552", "16K", "1K", "D"],
    ["CH552T", "TSSOP20", 16, "CH552", "16K", "1K", "D"],
    ["CH554E", "MSOP10", 6, "CH554", "16K", "1K", "H/D"],
    ["CH554G", "SOP16", 12, "CH554", "16K", "1K", "H/D"],
    ["CH554P", "QFN16", 13, "CH554", "16K", "1K", "H/D"],
    ["CH554T", "TSSOP20", 16, "CH554", "16K", "1K", "H/D"],
  ].map(([name, pkg, gpio, family, flash, sram, usb]) => e8051Part(name, pkg, {
    family, tree: "e8051-c", freq: 24, flash, sram, gpio, usb,
    restrictions: [
      "Fosc 可选 24MHz 内部 RC 或 6~25MHz 外部晶振，PLL ×4 = 96MHz；Fsys 由 PLL 分频 [512,128,32,16,8,6,4] 得到（复位 /16=6MHz，模型按 24MHz 工作点 /4，24MHz 需 VCC > 4.5V，16MHz 需 VCC > 3.8V），USB = Fpll / 2 = 48MHz。",
      "DataFlash 128B；CH551 RAM 为 512B xRAM + 256B iRAM，CH552/CH554 为 1KB xRAM + 256B iRAM。",
    ],
  })),

  // Template D: HSI 12MHz or 4~20MHz XTAL, programmable PLL x1..31.
  ...[
    ["CH558L", "LQFP48", 45, "CH558", "35K", "4K", "D"],
    ["CH558T", "SSOP20", 17, "CH558", "35K", "4K", "D"],
    ["CH559L", "LQFP48", 45, "CH559", "63K", "6K", "2H/1D"],
    ["CH559T", "SSOP20", 17, "CH559", "63K", "6K", "2H/1D"],
  ].map(([name, pkg, gpio, family, flash, sram, usb]) => e8051Part(name, pkg, {
    family, tree: "e8051-d", freq: 56, flash, sram, gpio, usb,
    restrictions: [
      "Fosc 可选 12MHz 内部 RC 或 4~20MHz 外部晶振，PLL 倍频 1~31（建议 24~350MHz），Fsys 分频 1~32（最高 56MHz）；USB 时钟由 PLL 经独立 1~8 分频得到 48MHz（复位 plln=24、pllp=24、usb_div=6，即 12MHz / 48MHz）。",
      ...(family === "CH558" ? ["DataFlash 5KB。"] : ["DataFlash 1KB。"]),
    ],
  })),
];

// Mini RISC (mini assembly) family: internal RC only, no PLL.
function miniPart(name, pkg, { family, tree, freq, flash, sram, gpio, vdd, usb = "-", restrictions = [] }) {
  return chip({
    name, family, subfamily: "Mini 8-bit RISC MCU", core: "risc8", arch: "risc8", pkg,
    raw: { Freq: `${freq}MHz`, Flash: flash, SRAM: sram, GPIO: String(gpio), VDD: vdd, USB_20: usb },
    keywords: usb !== "-" ? ["Mini RISC", "USB"] : ["Mini RISC"],
    clock: { family, tree, usb: usb !== "-", divs: [] },
    restrictions,
  });
}
const MINI_6M_NOTE = "极简汇编系列使用内部 RC（6MHz 档），无 PLL；官方资料未给出外设时钟分频，模型按主频上限提供部分路径。";
const MINI_12M_NOTE = "CH531/CH532 资料明确内置振荡器与 PLL、支持 6MHz/12MHz 主频档及全速/低速 USB Device，但未公开时钟寄存器、PLL 倍频系数与 USB 48MHz 来源；模型只提供部分主频路径，USB 时钟路径缺失。";
const MINI_RAM_NOTE = "DataRAM 以字节计（选型表 80/96/128B），不足 1KB 时 RAM 记为 0KB。";

const MINI_SERIES = [
  miniPart("CH521K", "SOT23-6", { family: "CH521", tree: "mini-6m", freq: 6, flash: "2K", sram: "0K", gpio: 4, vdd: "3.3(3~12)", restrictions: [MINI_6M_NOTE, MINI_RAM_NOTE] }),
  miniPart("CH522K", "ESSOP10", { family: "CH522", tree: "mini-6m", freq: 6, flash: "3K", sram: "0K", gpio: 7, vdd: "3.3(3~12)", restrictions: [MINI_6M_NOTE, MINI_RAM_NOTE] }),
  miniPart("CH522P", "QFN16", { family: "CH522", tree: "mini-6m", freq: 6, flash: "3K", sram: "0K", gpio: 7, vdd: "3.3(3~12)", restrictions: [MINI_6M_NOTE, MINI_RAM_NOTE, "openwch 符号库暂无 CH522P（QFN16）符号，引脚按选型表 I/O 数生成占位。"] }),
  miniPart("CH525S", "SSOP10", { family: "CH525", tree: "mini-6m", freq: 6, flash: "4K", sram: "0K", gpio: 6, vdd: "3.3(3~12)", restrictions: [MINI_6M_NOTE, MINI_RAM_NOTE] }),
  miniPart("CH525K", "SOT23-6", { family: "CH525", tree: "mini-6m", freq: 6, flash: "4K", sram: "0K", gpio: 6, vdd: "3.3(3~12)", restrictions: [MINI_6M_NOTE, MINI_RAM_NOTE, "openwch 符号库暂无 CH525K（SOT23-6）符号；该封装物理只有 6 个引脚，选型表 I/O 数 6+2 包含复用脚，实际可用 GPIO 少于 6 个。"] }),
  miniPart("CH527S", "ESSOP10", { family: "CH527", tree: "mini-6m", freq: 6, flash: "4K", sram: "0K", gpio: 6, vdd: "3.3(3~20)", restrictions: [MINI_6M_NOTE, MINI_RAM_NOTE, "openwch 符号库暂无 CH527S（ESSOP10）符号，引脚按选型表 I/O 数生成占位。"] }),
  miniPart("CH531N", "SOP8", { family: "CH531", tree: "mini-12m", freq: 12, flash: "2K", sram: "0K", gpio: 3, vdd: "3.0/3.3/5.0", usb: "D", restrictions: [MINI_12M_NOTE, MINI_RAM_NOTE, "符号带有 UD+/UD-（USB）引脚，仅建立 USB FS 外设能力；USB 时钟路径缺失。"] }),
  miniPart("CH531S", "ESSOP10", { family: "CH531", tree: "mini-12m", freq: 12, flash: "2K", sram: "0K", gpio: 5, vdd: "3.0/3.3/5.0", usb: "D", restrictions: [MINI_12M_NOTE, MINI_RAM_NOTE, "符号带有 UD+/UD-（USB）引脚，仅建立 USB FS 外设能力；USB 时钟路径缺失。"] }),
  miniPart("CH531G", "SOP16", { family: "CH531", tree: "mini-12m", freq: 12, flash: "2K", sram: "0K", gpio: 11, vdd: "3.0/3.3/5.0", usb: "D", restrictions: [MINI_12M_NOTE, MINI_RAM_NOTE, "openwch 符号库暂无 CH531G（SOP16）符号，引脚按选型表 I/O 数生成占位。"] }),
  miniPart("CH532N", "SOP28", { family: "CH532", tree: "mini-12m-xtal", freq: 12, flash: "4K", sram: "0K", gpio: 25, vdd: "3.0/3.3/5.0", usb: "D", restrictions: [MINI_12M_NOTE, MINI_RAM_NOTE, "官方公开资料未给出 CH532 外部晶振频率范围（框图仅标出可选 XI/XO）；openwch 符号库暂无 CH532 符号，晶振引脚未绑定。"] }),
  miniPart("CH532S", "SOP16", { family: "CH532", tree: "mini-12m-xtal", freq: 12, flash: "4K", sram: "0K", gpio: 25, vdd: "3.0/3.3/5.0", usb: "D", restrictions: [MINI_12M_NOTE, MINI_RAM_NOTE, "官方选型表 CH532 的 I/O 列为 25（SOP28 封装），SOP16 物理引脚不足以引出全部 I/O；官方公开资料未给出外部晶振频率范围；openwch 符号库暂无 CH532 符号，晶振引脚未绑定。"] }),
  miniPart("CH532F", "QFN28", { family: "CH532", tree: "mini-12m-xtal", freq: 12, flash: "4K", sram: "0K", gpio: 25, vdd: "3.0/3.3/5.0", usb: "D", restrictions: [MINI_12M_NOTE, MINI_RAM_NOTE, "官方公开资料未给出 CH532F 外部晶振频率范围（框图仅标出可选 XI/XO）；openwch 符号库暂无 CH532F 符号，晶振引脚未绑定。"] }),
];

export const WCH_EXTRA_SERIES = [
  CH32M006, CH32M007, CH32X035,
  ...CH564, CH571R, ...CH592,
  ...CH572, ...CH570,
  ...CH584, ...CH585,
  ...CH586, ...CH587,
  ...CH595, CH596,
  ...CH579_GROUP,
  ...E8051_SERIES,
  ...MINI_SERIES,
];

export function wchExtraClockDevices() {
  const out = new Map();
  const add = (part, clock) => {
    if (out.has(part)) throw new Error(`Duplicate WCH extra part ${part}`);
    out.set(part, { family: clock.family, tree: clock.tree, usb: !!clock.usb, eth: !!clock.eth, divs: [...(clock.divs ?? [])], extra: true });
  };
  for (const v of WCH_EXTRA_VARIANTS) add(v.part, v.clock);
  for (const s of WCH_EXTRA_SERIES) for (const p of s.packages) add(p.name, s.clock);
  return out;
}
