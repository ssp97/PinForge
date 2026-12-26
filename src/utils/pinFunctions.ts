import type { AlternateFunction, PinAssignment, PinDefinition } from "@/types/pinforge";

export interface PinMenuFunctionOption {
  key: string;
  label: string;
  hint?: string;
  category: string;
  fn: AlternateFunction;
  defaultDirection: string;
  isGpioMode: boolean;
}

export function getPinExtiSignal(pin: PinDefinition): string {
  const name = pin.gpio_name || pin.id;
  // Match trailing digits such as PC15 -> 15, PA0 -> 0, GPIO12 -> 12, P0.14 -> 14
  const m = name.match(/(\d+)$/);
  return m ? `GPIO_EXTI${m[1]}` : "GPIO_EXTI";
}

export function supportsGpioModes(pin: PinDefinition): boolean {
  if (pin.internal_use || pin.unrouted) return false;
  if (pin.kind === "gpio") return true;
  return pin.functions.some((f) => f.peripheral_instance === "GPIO");
}

export function canEditPin(pin: PinDefinition): boolean {
  return !pin.internal_use && !pin.unrouted && (pin.kind === "gpio" || pin.kind === "clock");
}

export function buildGpioModeOptions(pin: PinDefinition): PinMenuFunctionOption[] {
  if (!supportsGpioModes(pin)) return [];
  const extiSig = getPinExtiSignal(pin);
  const canOutput =
    pin.supported_directions.length === 0 || pin.supported_directions.includes("Output");
  const modes: { signal: string; direction: string; hint: string }[] = [
    { signal: "GPIO_Input", direction: "Input", hint: canOutput ? "输入" : "仅输入" },
  ];
  if (canOutput) {
    modes.push({ signal: "GPIO_Output", direction: "Output", hint: "输出" });
  }
  modes.push(
    { signal: "GPIO_Analog", direction: "Analog", hint: "模拟" },
    { signal: extiSig, direction: "Input", hint: "外部中断" }
  );

  return modes.map((m) => ({
    key: `GPIO|${m.signal}|`,
    label: m.signal,
    hint: m.hint,
    category: "gpio",
    isGpioMode: true,
    defaultDirection: m.direction,
    fn: {
      signal: m.signal,
      peripheral_instance: "GPIO",
      peripheral_type: "GPIO",
      category: "gpio",
      remap_group: null,
      requires_clock: null,
      note: null,
    },
  }));
}

export function formatAlternateFunctionLabel(fn: AlternateFunction): string {
  if (fn.peripheral_instance === "GPIO") {
    return fn.signal || "GPIO";
  }
  if (fn.peripheral_instance.startsWith("OSC_") && fn.signal.startsWith("OSC")) {
    return `${fn.peripheral_instance}.${fn.signal}`;
  }
  return `${fn.peripheral_instance}_${fn.signal}`;
}

export function formatAssignedFunctionShort(assign: PinAssignment): string {
  if (!assign.signal) return "";
  if (!assign.peripheral_instance || assign.peripheral_instance === "GPIO") {
    if (assign.signal === "GPIO") {
      if (assign.direction === "Input") return "GPIO_Input";
      if (assign.direction === "Analog") return "GPIO_Analog";
      return "GPIO_Output";
    }
    return assign.signal;
  }
  return `${assign.peripheral_instance}.${assign.signal}`;
}

export function funcKey(fn: AlternateFunction): string {
  return `${fn.peripheral_instance}|${fn.signal}|${fn.remap_group || ""}`;
}

export function resolveEffectiveAssignmentKey(
  pin: PinDefinition,
  assign: PinAssignment | null
): string {
  if (!assign || !assign.signal || !assign.peripheral_instance) return "";
  if (assign.peripheral_instance === "GPIO") {
    if (assign.signal === "GPIO") {
      if (assign.direction === "Input") return "GPIO|GPIO_Input|";
      if (assign.direction === "Analog") return "GPIO|GPIO_Analog|";
      return "GPIO|GPIO_Output|";
    }
    if (assign.signal.startsWith("GPIO_EXTI")) {
      return `GPIO|${getPinExtiSignal(pin)}|`;
    }
    return `GPIO|${assign.signal}|`;
  }
  return `${assign.peripheral_instance}|${assign.signal}|${assign.remap_group || ""}`;
}

const CATEGORY_ORDER: Record<string, number> = {
  crystal: 0,
  debug: 1,
  peripheral: 2,
  special: 3,
};

export function buildPeripheralFunctionOptions(pin: PinDefinition): PinMenuFunctionOption[] {
  const seen = new Set<string>();
  const items: PinMenuFunctionOption[] = [];

  for (const fn of pin.functions) {
    if (fn.peripheral_instance === "GPIO") continue;
    const key = funcKey(fn);
    if (seen.has(key)) continue;
    seen.add(key);

    const hintParts: string[] = [];
    if (fn.remap_group) hintParts.push(fn.remap_group);
    if (fn.note) hintParts.push(fn.note);

    items.push({
      key,
      label: formatAlternateFunctionLabel(fn),
      hint: hintParts.length > 0 ? hintParts.join(" · ") : undefined,
      category: fn.category || "peripheral",
      isGpioMode: false,
      defaultDirection: "Alternate",
      fn,
    });
  }

  items.sort((a, b) => {
    const oa = CATEGORY_ORDER[a.category] ?? 4;
    const ob = CATEGORY_ORDER[b.category] ?? 4;
    if (oa !== ob) return oa - ob;
    return a.label.localeCompare(b.label, undefined, { numeric: true });
  });

  return items;
}
