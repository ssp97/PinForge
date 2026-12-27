import type { DeviceCoverage, CoverageLevel, MatchStatus, Priority } from "@/types/pinforge";

export const MATCH_STATUS_LABEL: Record<MatchStatus, string> = {
  full_match: "完全匹配",
  meets_required: "满足必要需求",
  with_limitations: "存在限制",
  unsatisfiable: "无法满足",
  unverified: "尚未验证",
};

export const PRIORITY_LABEL: Record<Priority, string> = {
  must: "必须",
  prefer: "优先",
  optional: "可选",
};

export const COVERAGE_LABEL: Record<CoverageLevel, string> = {
  full: "完整",
  partial: "部分",
  missing: "缺失",
};

export const CATEGORY_LABEL: Record<string, string> = {
  idle: "空闲",
  peripheral: "外设",
  gpio: "普通 GPIO",
  debug: "调试",
  crystal: "晶振",
  risk: "风险",
  conflict: "冲突",
};

export const PERIPHERAL_TYPE_OPTIONS = [
  { value: "USB_HS", label: "USB HS (高速 480Mbps)", defaultMode: "Host · 内置 PHY", defaultParams: ["host", "builtin_phy"] },
  { value: "USB_FS", label: "USB FS (全速 12Mbps)", defaultMode: "Device · 内置 PHY", defaultParams: ["device", "builtin_phy"] },
  { value: "ETH", label: "Ethernet 以太网", defaultMode: "100M RMII", defaultParams: ["rmii", "100m"] },
  { value: "SDIO", label: "SDIO / SDMMC", defaultMode: "4 位模式", defaultParams: ["4bit"] },
  { value: "UART", label: "UART / USART 串口", defaultMode: "TX + RX", defaultParams: ["tx_rx"] },
  { value: "I2C", label: "I²C 总线", defaultMode: "Master", defaultParams: ["master"] },
  { value: "SPI", label: "SPI 总线", defaultMode: "Master", defaultParams: ["master"] },
  { value: "PWM", label: "PWM 定时输出", defaultMode: "两路 PWM", defaultParams: ["2ch"] },
  { value: "GPIO", label: "通用 GPIO", defaultMode: "双向 GPIO", defaultParams: ["bidirectional"] },
  { value: "DEBUG", label: "调试接口 (SWD/JTAG)", defaultMode: "SWD", defaultParams: ["swd"] },
  { value: "OSC", label: "外部主晶振 (HSE)", defaultMode: "HSE 外部晶振", defaultParams: ["hse"] },
];

export function formatStorage(flashKb: number, ramKb: number, psramKb = 0): string {
  const fmt = (kb: number) =>
    kb === 0 ? "外置" : kb >= 1024 ? `${(kb / 1024).toFixed(kb % 1024 === 0 ? 0 : 1)}MB` : `${kb}KB`;
  const base = `Flash ${fmt(flashKb)} / RAM ${fmt(ramKb)}`;
  return psramKb > 0 ? `${base} / PSRAM ${fmt(psramKb)}` : base;
}

export function formatDateTime(iso: string): string {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return d.toLocaleString("zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function pinCategoryColor(category: string): string {
  switch (category) {
    case "peripheral":
      return "#16a34a";
    case "gpio":
      return "#2563eb";
    case "debug":
      return "#9333ea";
    case "crystal":
      return "#d97706";
    case "risk":
      return "#ea580c";
    case "conflict":
      return "#dc2626";
    default:
      return "#94a3b8";
  }
}

export function clockCoverageLabel(coverage: DeviceCoverage) {
  if (coverage.clock_model === "reference") return "参考路径";
  if (coverage.clock_model === "partial_graph") return "部分路径";
  if (coverage.clock_tree !== "full") return COVERAGE_LABEL[coverage.clock_tree];
  return coverage.clock_model === "graph" ? "主时钟树" : "通用试算";
}
