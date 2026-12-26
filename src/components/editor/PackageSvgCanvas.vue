<template>
  <div
    ref="containerRef"
    class="canvas-wrap"
    @wheel.prevent="onWheel"
    @mousedown="onMouseDown"
    @mousemove="onMouseMove"
    @mouseup="onMouseUp"
    @mouseleave="onMouseUp"
    @contextmenu.prevent="emit('close-context-menu')"
  >
    <!-- Module View Switcher (Section 4) -->
    <div v-if="device.category !== 'mcu_soc'" class="module-bar" @mousedown.stop>
      <button
        class="btn-sm"
        :class="{ 'btn-primary': viewMode === 'module_pads' }"
        @click="viewMode = 'module_pads'"
      >
        模组焊盘
      </button>
      <button
        class="btn-sm"
        :class="{ 'btn-primary': viewMode === 'internal_chip' }"
        @click="viewMode = 'internal_chip'"
      >
        内部芯片视图
      </button>
      <button
        class="btn-sm"
        :class="{ 'btn-primary': viewMode === 'mapping_table' }"
        @click="viewMode = 'mapping_table'"
      >
        焊盘映射表
      </button>
    </div>

    <!-- Floating Canvas Toolbar -->
    <div class="canvas-tools" @mousedown.stop>
      <div class="tool-group">
        <button class="btn-sm" title="缩小" @click="zoomBy(-0.15)"><ZoomOut :size="14" /></button>
        <span class="zoom-txt mono">{{ Math.round(store.canvasZoom * 100) }}%</span>
        <button class="btn-sm" title="放大" @click="zoomBy(0.15)"><ZoomIn :size="14" /></button>
        <button class="btn-sm" title="重置视图" @click="resetView"><Maximize2 :size="13" /></button>
        <button class="btn-sm" title="旋转 90°" @click="rotate90"><RotateCw :size="13" /></button>
      </div>
      <div class="tool-group label-toggles">
        <label><input v-model="showPhys" type="checkbox" /> 脚号</label>
        <label><input v-model="showGpio" type="checkbox" /> GPIO</label>
        <label><input v-model="showFunc" type="checkbox" /> 功能</label>
        <label><input v-model="showNet" type="checkbox" /> 网络名</label>
      </div>
    </div>

    <!-- Preview Mode Banner -->
    <div v-if="previewAssignments" class="preview-banner" @mousedown.stop>
      <span>正在预览自动分配方案（尚未提交，仅显示效果）</span>
    </div>

    <!-- Pad Mapping Table Mode (Section 4) -->
    <div v-if="viewMode === 'mapping_table'" class="mapping-wrap" @mousedown.stop>
      <table class="map-table">
        <thead>
          <tr>
            <th>模组焊盘号</th>
            <th>MCU 引脚</th>
            <th>GPIO 名称</th>
            <th>内部用途</th>
            <th>外部功能 / 网络</th>
            <th>可用状态</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="pin in device.pins"
            :key="pin.id"
            :class="{ selected: store.selectedPinId === pin.id }"
            @click="emit('select-pin', pin.id)"
            @contextmenu.prevent.stop="onPinContextMenu($event, pin.id)"
          >
            <td class="mono">{{ pin.unrouted ? "未引出" : pin.physical_pin }}</td>
            <td class="mono">{{ pin.internal_mcu_pin || pin.gpio_name }}</td>
            <td class="mono fw-600">{{ pin.gpio_name }}</td>
            <td>{{ pin.internal_use || "—" }}</td>
            <td class="mono">
              <template v-if="effectiveAssignments[pin.id]?.signal">
                {{ formatAssignedFunctionShort(effectiveAssignments[pin.id]!) }}
                <span v-if="effectiveAssignments[pin.id]?.net_name" class="net-tag">
                  [{{ effectiveAssignments[pin.id]?.net_name }}]
                </span>
              </template>
              <template v-else>—</template>
            </td>
            <td>
              <span v-if="pin.internal_use" class="badge badge-error">内部占用</span>
              <span v-else-if="pin.unrouted" class="badge badge-unverified">未引出</span>
              <span v-else-if="pin.kind !== 'gpio' && pin.kind !== 'clock'" class="badge badge-info">系统固定脚</span>
              <span v-else-if="effectiveAssignments[pin.id]?.locked" class="badge badge-meets_required">已锁定</span>
              <span v-else-if="effectiveAssignments[pin.id]?.signal" class="badge badge-ok">已分配</span>
              <span v-else class="badge badge-unverified">可用</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Interactive SVG Package Diagram -->
    <svg
      v-else
      ref="svgRef"
      class="pkg-svg"
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 1100 840"
    >
      <defs>
        <pattern
          id="hatch-internal"
          width="8"
          height="8"
          patternTransform="rotate(45 0 0)"
          patternUnits="userSpaceOnUse"
        >
          <rect width="8" height="8" fill="#e2e8f0" />
          <line x1="0" y1="0" x2="0" y2="8" stroke="#64748b" stroke-width="2.2" />
        </pattern>
        <pattern
          id="hatch-unrouted"
          width="8"
          height="8"
          patternTransform="rotate(-45 0 0)"
          patternUnits="userSpaceOnUse"
        >
          <rect width="8" height="8" fill="#f8fafc" />
          <line x1="0" y1="0" x2="0" y2="8" stroke="#cbd5e1" stroke-width="1.5" />
        </pattern>
      </defs>

      <!-- Subtle drafting grid -->
      <rect width="1100" height="840" fill="#f8fafc" />

      <g
        :transform="`translate(${550 + store.canvasPanX}, ${420 + store.canvasPanY}) scale(${store.canvasZoom}) rotate(${store.canvasRotation})`"
      >
        <!-- ==================== BGA / WLCSP Ball-Grid Mode ==================== -->
        <template v-if="isBgaPackage">
          <!-- Title above BGA substrate -->
          <text
            x="0"
            :y="-bgaLayout.boardH / 2 - 34"
            text-anchor="middle"
            fill="#0f172a"
            font-size="16"
            font-weight="700"
            font-family="monospace"
          >
            {{ fullPartLabel }}
          </text>
          <text
            x="0"
            :y="-bgaLayout.boardH / 2 - 16"
            text-anchor="middle"
            fill="#64748b"
            font-size="11.5"
            font-family="sans-serif"
          >
            {{ device.vendor }} · {{ device.package_name }} · {{ device.core }} @ {{ device.max_freq_mhz }}MHz ({{ bgaLayout.rows.length }}×{{ bgaLayout.cols.length }} Ball Grid)
          </text>

          <!-- Substrate Outer Frame -->
          <rect
            :x="-bgaLayout.boardW / 2"
            :y="-bgaLayout.boardH / 2"
            :width="bgaLayout.boardW"
            :height="bgaLayout.boardH"
            rx="12"
            fill="#1e293b"
            stroke="#0f172a"
            stroke-width="2.5"
          />
          <!-- A1 Corner Chamfer / Dot -->
          <polygon
            :points="`${-bgaLayout.boardW / 2 + 8},${-bgaLayout.boardH / 2 + 8} ${-bgaLayout.boardW / 2 + 26},${-bgaLayout.boardH / 2 + 8} ${-bgaLayout.boardW / 2 + 8},${-bgaLayout.boardH / 2 + 26}`"
            fill="#38bdf8"
          />

          <!-- Column Headers (1, 2, 3...) -->
          <text
            v-for="col in bgaLayout.cols"
            :key="'col-' + col.label"
            :x="col.x"
            :y="-bgaLayout.boardH / 2 + 18"
            text-anchor="middle"
            dominant-baseline="central"
            fill="#94a3b8"
            font-size="10.5"
            font-weight="700"
            font-family="monospace"
          >
            {{ col.label }}
          </text>

          <!-- Row Headers (A, B, C...) -->
          <text
            v-for="row in bgaLayout.rows"
            :key="'row-' + row.label"
            :x="-bgaLayout.boardW / 2 + 18"
            :y="row.y"
            text-anchor="middle"
            dominant-baseline="central"
            fill="#94a3b8"
            font-size="10.5"
            font-weight="700"
            font-family="monospace"
          >
            {{ row.label }}
          </text>

          <!-- Individual BGA Balls -->
          <g
            v-for="ball in bgaLayout.balls"
            :key="ball.pin.id"
            class="pin-group"
            @click.stop="emit('pin-click', ball.pin.id)"
            @contextmenu.prevent.stop="onPinContextMenu($event, ball.pin.id)"
            @dragover.prevent="onPinDragOver($event, ball.pin.id)"
            @drop.prevent="onPinDrop($event, ball.pin.id)"
          >
            <title>{{ ball.pin.physical_pin }} · {{ formatPinLabel(ball.pin) }}</title>
            <!-- Candidate halo -->
            <circle
              v-if="candidateState(ball.pin.id)"
              :cx="ball.cx"
              :cy="ball.cy"
              :r="bgaLayout.radius + 4"
              fill="none"
              :stroke="candidateHaloColor(ball.pin.id)"
              stroke-width="2.5"
              stroke-dasharray="4 2"
            />
            <!-- Selected halo -->
            <circle
              v-if="store.selectedPinId === ball.pin.id"
              :cx="ball.cx"
              :cy="ball.cy"
              :r="bgaLayout.radius + 4.5"
              fill="none"
              stroke="#38bdf8"
              stroke-width="2.8"
            />
            <!-- Ball Body -->
            <circle
              :cx="ball.cx"
              :cy="ball.cy"
              :r="bgaLayout.radius"
              :fill="pinFill(ball.pin)"
              :stroke="pinStroke(ball.pin)"
              stroke-width="1.3"
            />
            <!-- Ball coordinate (top line) -->
            <text
              v-if="showPhys"
              :x="ball.cx"
              :y="ball.cy - 6"
              text-anchor="middle"
              dominant-baseline="central"
              :fill="pinTextOnFill(ball.pin)"
              font-size="8"
              font-weight="700"
              font-family="monospace"
              opacity="0.88"
            >
              {{ ball.pin.physical_pin }}
            </text>
            <!-- GPIO or assigned signal (bottom line) -->
            <text
              :x="ball.cx"
              :y="showPhys ? ball.cy + 6 : ball.cy"
              text-anchor="middle"
              dominant-baseline="central"
              :fill="pinTextOnFill(ball.pin)"
              font-size="8.5"
              font-weight="700"
              font-family="monospace"
            >
              {{ formatBgaBallText(ball.pin) }}
            </text>
            <!-- Lock badge -->
            <g v-if="effectiveAssignments[ball.pin.id]?.locked">
              <circle
                :cx="ball.cx + bgaLayout.radius - 2"
                :cy="ball.cy - bgaLayout.radius + 2"
                r="5.5"
                fill="#0f172a"
                stroke="#fbbf24"
                stroke-width="1.2"
              />
              <text
                :x="ball.cx + bgaLayout.radius - 2"
                :y="ball.cy - bgaLayout.radius + 2.5"
                text-anchor="middle"
                dominant-baseline="central"
                fill="#fbbf24"
                font-size="7"
                font-weight="700"
              >
                L
              </text>
            </g>
          </g>
        </template>

        <!-- ==================== Perimeter Package Mode (LQFP / QFN / DUAL / Module) ==================== -->
        <template v-else>
        <!-- Package Body -->
        <g>
          <!-- Antenna keepout zone for 3-sided castellated RF modules (only when top edge has no pads) -->
          <rect
            v-if="device.package_type === 'MODULE_CASTELLATED' && viewMode === 'module_pads' && topPins.length === 0"
            :x="-bodyW / 2"
            :y="-bodyH / 2 - 58"
            :width="bodyW"
            height="62"
            rx="8"
            fill="#1e293b"
            stroke="#334155"
            stroke-width="2"
          />
          <text
            v-if="device.package_type === 'MODULE_CASTELLATED' && viewMode === 'module_pads' && topPins.length === 0"
            x="0"
            :y="-bodyH / 2 - 24"
            text-anchor="middle"
            fill="#94a3b8"
            font-size="11"
            font-family="monospace"
          >
            {{ /(?:U|UE|IE)$/i.test(device.part_number) ? "U.FL / IPEX ANTENNA CONNECTOR" : "PCB ANTENNA KEEPOUT" }}
          </text>

          <rect
            :x="-bodyW / 2"
            :y="-bodyH / 2"
            :width="bodyW"
            :height="bodyH"
            :rx="device.package_type === 'QFN' ? 10 : 6"
            fill="#1e293b"
            stroke="#0f172a"
            stroke-width="2.5"
          />
          <!-- Top center notch for DUAL (DIP / TSSOP / SOIC / SOP) packages -->
          <path
            v-if="device.package_type === 'DUAL'"
            :d="`M -18 ${-bodyH / 2} A 18 18 0 0 0 18 ${-bodyH / 2}`"
            fill="#0f172a"
            stroke="#475569"
            stroke-width="1.5"
          />
          <!-- Pin 1 indicator dot -->
          <circle :cx="-bodyW / 2 + 22" :cy="-bodyH / 2 + 22" r="6" fill="#38bdf8" />

          <!-- Center Chip Silkscreen -->
          <text
            x="0"
            y="-18"
            text-anchor="middle"
            fill="#f8fafc"
            font-size="16"
            font-weight="700"
            font-family="monospace"
          >
            {{ fullPartLabel }}
          </text>
          <text
            x="0"
            y="6"
            text-anchor="middle"
            fill="#94a3b8"
            font-size="12"
            font-family="sans-serif"
          >
            {{ device.vendor }} · {{ viewMode === "internal_chip" && device.internal_mcu ? device.internal_mcu : device.package_name }}
          </text>
          <text
            x="0"
            y="28"
            text-anchor="middle"
            fill="#64748b"
            font-size="11"
            font-family="monospace"
          >
            {{ device.core }} @ {{ device.max_freq_mhz }}MHz
          </text>
        </g>

        <!-- Pins around the package -->
        <g
          v-for="item in placedPins"
          :key="item.pin.id"
          class="pin-group"
          @click.stop="emit('pin-click', item.pin.id)"
          @contextmenu.prevent.stop="onPinContextMenu($event, item.pin.id)"
          @dragover.prevent="onPinDragOver($event, item.pin.id)"
          @drop.prevent="onPinDrop($event, item.pin.id)"
        >
          <title>{{ item.pin.physical_pin }} · {{ formatPinLabel(item.pin) }}（右键选择功能）</title>
          <!-- Candidate highlight halo when picking/dragging a signal -->
          <rect
            v-if="candidateState(item.pin.id)"
            :x="item.rectX - 3"
            :y="item.rectY - 3"
            :width="item.rectW + 6"
            :height="item.rectH + 6"
            rx="5"
            fill="none"
            :stroke="candidateHaloColor(item.pin.id)"
            stroke-width="2.5"
            stroke-dasharray="4 2"
          />

          <!-- Selected halo -->
          <rect
            v-if="store.selectedPinId === item.pin.id"
            :x="item.rectX - 4"
            :y="item.rectY - 4"
            :width="item.rectW + 8"
            :height="item.rectH + 8"
            rx="5"
            fill="none"
            stroke="#1d4ed8"
            stroke-width="2.5"
          />

          <!-- Pin Body -->
          <rect
            :x="item.rectX"
            :y="item.rectY"
            :width="item.rectW"
            :height="item.rectH"
            rx="3"
            :fill="pinFill(item.pin)"
            :stroke="pinStroke(item.pin)"
            :stroke-dasharray="item.pin.unrouted && !item.pin.internal_use ? '3 2' : undefined"
            stroke-width="1.3"
          />

          <!-- Physical Pin Number inside pad -->
          <text
            v-if="showPhys"
            :x="item.numX"
            :y="item.numY"
            text-anchor="middle"
            dominant-baseline="central"
            :fill="pinTextOnFill(item.pin)"
            font-size="9.5"
            font-weight="700"
            font-family="monospace"
          >
            {{ item.pin.unrouted ? "×" : item.pin.physical_pin }}
          </text>

          <!-- Lock indicator badge -->
          <g v-if="effectiveAssignments[item.pin.id]?.locked">
            <circle :cx="item.lockX" :cy="item.lockY" r="6" fill="#0f172a" stroke="#fbbf24" stroke-width="1.2" />
            <text
              :x="item.lockX"
              :y="item.lockY + 0.5"
              text-anchor="middle"
              dominant-baseline="central"
              fill="#fbbf24"
              font-size="7.5"
              font-weight="700"
            >
              L
            </text>
          </g>

          <!-- External Text Label -->
          <text
            :x="item.labelX"
            :y="item.labelY"
            :text-anchor="item.anchor"
            dominant-baseline="central"
            :transform="item.textRotate ? `rotate(${item.textRotate}, ${item.labelX}, ${item.labelY})` : undefined"
            :fill="labelColor(item.pin)"
            font-size="10.5"
            font-family="monospace"
            :font-weight="effectiveAssignments[item.pin.id]?.signal ? '600' : '400'"
          >
            {{ formatPinLabel(item.pin) }}
          </text>
        </g>

        <!-- Internal / Unrouted Strip when in Internal Chip View -->
        <g v-if="viewMode === 'internal_chip' && unroutedPins.length > 0">
          <rect
            :x="-bodyW / 2 + 12"
            :y="bodyH / 2 - 78"
            :width="bodyW - 24"
            height="66"
            rx="6"
            fill="#0f172a"
            stroke="#475569"
            stroke-dasharray="4 3"
          />
          <text
            x="0"
            :y="bodyH / 2 - 62"
            text-anchor="middle"
            fill="#cbd5e1"
            font-size="10"
            font-family="sans-serif"
          >
            内部占用 / 未引出至模组焊盘的 MCU 引脚（不可外部分配）
          </text>
          <g
            v-for="(up, idx) in unroutedPins"
            :key="up.id"
            class="pin-group"
            @click.stop="emit('pin-click', up.id)"
            @contextmenu.prevent.stop="onPinContextMenu($event, up.id)"
          >
            <rect
              :x="-bodyW / 2 + 20 + idx * 54"
              :y="bodyH / 2 - 48"
              width="48"
              height="24"
              rx="3"
              :fill="up.internal_use ? 'url(#hatch-internal)' : 'url(#hatch-unrouted)'"
              :stroke="store.selectedPinId === up.id ? '#38bdf8' : '#64748b'"
              :stroke-dasharray="up.internal_use ? undefined : '3 2'"
              stroke-width="1.3"
            />
            <text
              :x="-bodyW / 2 + 44 + idx * 54"
              :y="bodyH / 2 - 36"
              text-anchor="middle"
              dominant-baseline="central"
              fill="#0f172a"
              font-size="9"
              font-weight="600"
              font-family="monospace"
            >
              {{ up.gpio_name.replace("GPIO", "IO") }}
            </text>
          </g>
        </g>
        </template>
      </g>

      <!-- Bottom-left Color Legend (embedded in SVG so SVG/PNG export includes it!) -->
      <g transform="translate(16, 804)">
        <rect x="0" y="-12" width="660" height="28" rx="6" fill="rgba(255,255,255,0.92)" stroke="#dde3ec" />
        <g v-for="(lg, i) in legendItems" :key="lg.label" :transform="`translate(${12 + i * 72}, 2)`">
          <rect x="0" y="-6" width="12" height="12" rx="2" :fill="lg.fill" :stroke="lg.stroke || 'none'" />
          <text x="16" y="4" font-size="10.5" fill="#334155">{{ lg.label }}</text>
        </g>
      </g>
    </svg>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Maximize2, RotateCw, ZoomIn, ZoomOut } from "lucide-vue-next";
import { useAppStore } from "@/stores/app";
import type { DeviceDefinition, PinAssignment, PinDefinition } from "@/types/pinforge";
import { pinCategoryColor } from "@/utils/labels";
import { formatAssignedFunctionShort } from "@/utils/pinFunctions";

const props = defineProps<{
  device: DeviceDefinition;
  assignments: Record<string, PinAssignment>;
  previewAssignments?: Record<string, PinAssignment> | null;
  activeSignalFilter?: { instance: string; signal: string; peripheralType: string } | null;
  conflictPinIds: Set<string>;
}>();

const emit = defineEmits<{
  (e: "select-pin", pinId: string): void;
  (e: "pin-click", pinId: string): void;
  (e: "pin-context-menu", payload: { pinId: string; clientX: number; clientY: number }): void;
  (e: "close-context-menu"): void;
  (e: "drop-signal", payload: { pinId: string; instance: string; signal: string; peripheralType: string }): void;
}>();

const store = useAppStore();
const svgRef = ref<SVGSVGElement | null>(null);
const containerRef = ref<HTMLDivElement | null>(null);

const viewMode = ref<"module_pads" | "internal_chip" | "mapping_table">("module_pads");
const showPhys = ref(true);
const showGpio = ref(true);
const showFunc = ref(true);
const showNet = ref(true);

const effectiveAssignments = computed(
  () => props.previewAssignments || props.assignments
);

const fullPartLabel = computed(() => store.fullPartNumber || props.device.part_number);

const legendItems = [
  { label: "空闲", fill: "#94a3b8" },
  { label: "外设", fill: "#16a34a" },
  { label: "GPIO", fill: "#2563eb" },
  { label: "调试", fill: "#9333ea" },
  { label: "晶振", fill: "#d97706" },
  { label: "风险", fill: "#ea580c" },
  { label: "冲突", fill: "#dc2626" },
  { label: "内部占用", fill: "url(#hatch-internal)", stroke: "#64748b" },
  { label: "锁定(L)", fill: "#0f172a", stroke: "#fbbf24" },
];

const leftPins = computed(() =>
  props.device.pins
    .filter((p) => p.side === "left")
    .sort((a, b) => a.order - b.order)
);
const rightPins = computed(() =>
  props.device.pins
    .filter((p) => p.side === "right")
    .sort((a, b) => a.order - b.order)
);
const bottomPins = computed(() =>
  props.device.pins
    .filter((p) => p.side === "bottom")
    .sort((a, b) => a.order - b.order)
);
const topPins = computed(() =>
  props.device.pins
    .filter((p) => p.side === "top")
    .sort((a, b) => a.order - b.order)
);
const unroutedPins = computed(() =>
  props.device.pins.filter((p) => p.side === "unrouted")
);

const isBgaPackage = computed(() => props.device.package_type === "BGA");

interface BgaBall {
  pin: PinDefinition;
  row: string;
  col: number;
  cx: number;
  cy: number;
}

const bgaLayout = computed(() => {
  if (!isBgaPackage.value) {
    return {
      rows: [] as { label: string; y: number }[],
      cols: [] as { label: string; x: number }[],
      balls: [] as BgaBall[],
      boardW: 320,
      boardH: 320,
      radius: 17,
    };
  }
  const parsed: { pin: PinDefinition; row: string; col: number }[] = [];
  const rowSet = new Set<string>();
  const colSet = new Set<number>();

  props.device.pins.forEach((pin, idx) => {
    const m = pin.physical_pin.trim().toUpperCase().match(/^([A-Z]+)(\d+)$/);
    if (m) {
      const r = m[1];
      const c = parseInt(m[2], 10);
      rowSet.add(r);
      colSet.add(c);
      parsed.push({ pin, row: r, col: c });
    } else {
      // Fallback grid position if non-standard ball name
      const r = String.fromCharCode(65 + Math.floor(idx / 8));
      const c = (idx % 8) + 1;
      rowSet.add(r);
      colSet.add(c);
      parsed.push({ pin, row: r, col: c });
    }
  });

  const sortedRows = [...rowSet].sort((a, b) =>
    a.length !== b.length ? a.length - b.length : a.localeCompare(b)
  );
  const sortedCols = [...colSet].sort((a, b) => a - b);

  const cellPitch = 44;
  const radius = 17;
  const headerPad = 36;
  const gridW = sortedCols.length * cellPitch;
  const gridH = sortedRows.length * cellPitch;
  const boardW = gridW + headerPad + 18;
  const boardH = gridH + headerPad + 18;

  const startX = -boardW / 2 + headerPad + cellPitch / 2;
  const startY = -boardH / 2 + headerPad + cellPitch / 2;

  const rowMap = new Map<string, number>();
  const rows = sortedRows.map((label, i) => {
    const y = startY + i * cellPitch;
    rowMap.set(label, y);
    return { label, y };
  });
  const colMap = new Map<number, number>();
  const cols = sortedCols.map((num, i) => {
    const x = startX + i * cellPitch;
    colMap.set(num, x);
    return { label: String(num), x };
  });

  const balls: BgaBall[] = parsed.map((item) => ({
    pin: item.pin,
    row: item.row,
    col: item.col,
    cx: colMap.get(item.col) ?? 0,
    cy: rowMap.get(item.row) ?? 0,
  }));

  return { rows, cols, balls, boardW, boardH, radius };
});

function formatBgaBallText(pin: PinDefinition): string {
  const a = effectiveAssignments.value[pin.id];
  if (a && a.signal && showFunc.value) {
    if (showNet.value && a.net_name) return a.net_name.slice(0, 6);
    if (a.peripheral_instance && a.peripheral_instance !== "GPIO") {
      return `${a.peripheral_instance.replace(/^USART/, "U").replace(/^USB_OTG_/, "U")}`.slice(0, 6);
    }
    if (a.signal === "GPIO_Input") return "IN";
    if (a.signal === "GPIO_Output") return "OUT";
    if (a.signal === "GPIO_Analog") return "ANA";
    if (a.signal.startsWith("GPIO_EXTI")) return a.signal.replace("GPIO_", "").slice(0, 6);
    return "GPIO";
  }
  return pin.gpio_name.slice(0, 5);
}

const pitch = 24;
const bodyW = computed(() => {
  if (props.device.package_type === "DUAL") {
    return 196;
  }
  const horizCount = Math.max(bottomPins.value.length, topPins.value.length, 10);
  return Math.max(280, horizCount * pitch + 48);
});
const bodyH = computed(() => {
  const vertCount = Math.max(leftPins.value.length, rightPins.value.length, 6);
  return Math.max(props.device.package_type === "DUAL" ? 210 : 280, vertCount * pitch + 56);
});

interface PlacedPin {
  pin: PinDefinition;
  rectX: number;
  rectY: number;
  rectW: number;
  rectH: number;
  numX: number;
  numY: number;
  lockX: number;
  lockY: number;
  labelX: number;
  labelY: number;
  anchor: "start" | "end" | "middle";
  textRotate: number;
}

const placedPins = computed<PlacedPin[]>(() => {
  const res: PlacedPin[] = [];
  const w = bodyW.value;
  const h = bodyH.value;
  const padLen = 28;
  const padThick = 16;

  const placeVert = (list: PinDefinition[], isLeft: boolean) => {
    const startY = -((list.length - 1) * pitch) / 2;
    list.forEach((pin, idx) => {
      const cy = startY + idx * pitch;
      const rectX = isLeft ? -w / 2 - padLen : w / 2;
      const rectY = cy - padThick / 2;
      res.push({
        pin,
        rectX,
        rectY,
        rectW: padLen,
        rectH: padThick,
        numX: rectX + padLen / 2,
        numY: cy,
        lockX: isLeft ? rectX + 4 : rectX + padLen - 4,
        lockY: rectY,
        labelX: isLeft ? rectX - 8 : rectX + padLen + 8,
        labelY: cy,
        anchor: isLeft ? "end" : "start",
        textRotate: 0,
      });
    });
  };

  const placeHoriz = (list: PinDefinition[], isTop: boolean) => {
    const startX = -((list.length - 1) * pitch) / 2;
    list.forEach((pin, idx) => {
      const cx = startX + idx * pitch;
      const rectX = cx - padThick / 2;
      const rectY = isTop ? -h / 2 - padLen : h / 2;
      res.push({
        pin,
        rectX,
        rectY,
        rectW: padThick,
        rectH: padLen,
        numX: cx,
        numY: rectY + padLen / 2,
        lockX: rectX + padThick,
        lockY: isTop ? rectY + 4 : rectY + padLen - 4,
        labelX: cx,
        labelY: isTop ? rectY - 8 : rectY + padLen + 8,
        anchor: isTop ? "start" : "end",
        textRotate: -90,
      });
    });
  };

  placeVert(leftPins.value, true);
  placeVert(rightPins.value, false);
  placeHoriz(topPins.value, true);
  placeHoriz(bottomPins.value, false);
  return res;
});

function pinFill(pin: PinDefinition): string {
  if (pin.internal_use) return "url(#hatch-internal)";
  if (pin.unrouted) return "url(#hatch-unrouted)";
  if (props.conflictPinIds.has(pin.id)) return "#dc2626";
  const a = effectiveAssignments.value[pin.id];
  if (a && (a.signal || a.category !== "idle")) {
    if (pin.is_strapping && a.category !== "conflict") return "#ea580c";
    return pinCategoryColor(a.category);
  }
  if (pin.kind === "power") return "#fca5a5";
  if (pin.kind === "ground") return "#475569";
  if (pin.kind === "reset" || pin.kind === "boot") return "#fed7aa";
  if (pin.is_strapping) return "#ffedd5";
  return "#e2e8f0";
}

function pinStroke(pin: PinDefinition): string {
  if (props.conflictPinIds.has(pin.id)) return "#991b1b";
  if (pin.internal_use) return "#475569";
  const a = effectiveAssignments.value[pin.id];
  if (a && a.signal) return "#0f172a";
  return "#64748b";
}

function pinTextOnFill(pin: PinDefinition): string {
  if (pin.internal_use || pin.unrouted) return "#0f172a";
  if (props.conflictPinIds.has(pin.id)) return "#ffffff";
  const a = effectiveAssignments.value[pin.id];
  if (a && a.signal) return "#ffffff";
  if (pin.kind === "ground") return "#f8fafc";
  return "#1e293b";
}

function labelColor(pin: PinDefinition): string {
  if (props.conflictPinIds.has(pin.id)) return "#dc2626";
  if (pin.internal_use) return "#64748b";
  const a = effectiveAssignments.value[pin.id];
  if (a && a.signal) return "#0f172a";
  return "#475569";
}

function formatPinLabel(pin: PinDefinition): string {
  const parts: string[] = [];
  if (showGpio.value) parts.push(pin.gpio_name);
  if (pin.internal_use) {
    parts.push("[内部占用]");
    return parts.join(" ");
  }
  const a = effectiveAssignments.value[pin.id];
  if (a && a.signal) {
    if (showFunc.value) {
      parts.push(formatAssignedFunctionShort(a));
    }
    if (showNet.value && a.net_name) {
      parts.push(`(${a.net_name})`);
    }
  }
  return parts.join(" ");
}

function candidateState(pinId: string): "direct" | "adjust" | "blocked" | null {
  const f = props.activeSignalFilter;
  if (!f) return null;
  const pin = props.device.pins.find((p) => p.id === pinId);
  if (!pin) return null;
  const supports =
    f.peripheralType === "GPIO"
      ? pin.kind === "gpio"
      : pin.functions.some(
          (fn) => fn.peripheral_instance === f.instance && fn.signal === f.signal
        );
  if (!supports) return null;
  if (pin.internal_use || pin.unrouted) return "blocked";
  const cur = effectiveAssignments.value[pinId];
  if (!cur || !cur.signal) return "direct";
  if (cur.locked) return "blocked";
  return "adjust";
}

function candidateHaloColor(pinId: string): string {
  const st = candidateState(pinId);
  if (st === "direct") return "#16a34a";
  if (st === "adjust") return "#d97706";
  return "#dc2626";
}

// Pan & Zoom
const dragging = ref(false);
let lastX = 0;
let lastY = 0;

function onWheel(e: WheelEvent) {
  emit("close-context-menu");
  const delta = e.deltaY < 0 ? 0.1 : -0.1;
  zoomBy(delta);
}

function zoomBy(delta: number) {
  emit("close-context-menu");
  store.canvasZoom = Math.min(2.6, Math.max(0.28, +(store.canvasZoom + delta).toFixed(2)));
}

function computeFitZoom(): number {
  const totalW = isBgaPackage.value ? bgaLayout.value.boardW + 90 : bodyW.value + 340;
  const totalH = isBgaPackage.value ? bgaLayout.value.boardH + 110 : bodyH.value + 320;
  const sx = 1040 / Math.max(totalW, 1);
  const sy = 760 / Math.max(totalH, 1);
  return Math.min(1.0, Math.max(0.32, +Math.min(sx, sy).toFixed(2)));
}

function resetView() {
  store.canvasZoom = computeFitZoom();
  store.canvasPanX = 0;
  store.canvasPanY = 0;
  store.canvasRotation = 0;
}

let lastFittedDeviceId = "";

watch(
  () => props.device.id,
  (newId) => {
    if (newId && newId !== lastFittedDeviceId) {
      lastFittedDeviceId = newId;
      resetView();
    }
  },
  { immediate: true }
);

function rotate90() {
  emit("close-context-menu");
  store.canvasRotation = (store.canvasRotation + 90) % 360;
}

function onPinContextMenu(e: MouseEvent, pinId: string) {
  dragging.value = false;
  emit("pin-context-menu", {
    pinId,
    clientX: e.clientX,
    clientY: e.clientY,
  });
}

function onMouseDown(e: MouseEvent) {
  if (viewMode.value === "mapping_table") return;
  if (e.button !== 0) return;
  emit("close-context-menu");
  dragging.value = true;
  lastX = e.clientX;
  lastY = e.clientY;
}

function onMouseMove(e: MouseEvent) {
  if (!dragging.value) return;
  store.canvasPanX += e.clientX - lastX;
  store.canvasPanY += e.clientY - lastY;
  lastX = e.clientX;
  lastY = e.clientY;
}

function onMouseUp() {
  dragging.value = false;
}

function onPinDragOver(e: DragEvent, pinId: string) {
  if (e.dataTransfer) {
    const st = candidateState(pinId);
    e.dataTransfer.dropEffect = st === "blocked" ? "none" : "move";
  }
}

function onPinDrop(e: DragEvent, pinId: string) {
  const raw = e.dataTransfer?.getData("application/pinforge-signal");
  if (!raw) return;
  try {
    const data = JSON.parse(raw);
    emit("drop-signal", {
      pinId,
      instance: data.instance,
      signal: data.signal,
      peripheralType: data.peripheralType,
    });
  } catch {
    // ignore invalid drop
  }
}

function getSvgMarkup(): string | null {
  if (!svgRef.value) return null;
  const clone = svgRef.value.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("width", "1100");
  clone.setAttribute("height", "840");
  return new XMLSerializer().serializeToString(clone);
}

defineExpose({ getSvgMarkup });
</script>

<style scoped>
.canvas-wrap {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #f8fafc;
  user-select: none;
}

.module-bar {
  position: absolute;
  top: 10px;
  left: 12px;
  z-index: 10;
  display: flex;
  gap: 4px;
  background: rgba(255, 255, 255, 0.94);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 4px;
  box-shadow: var(--shadow-sm);
}

.canvas-tools {
  position: absolute;
  top: 10px;
  right: 12px;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 8px;
  background: rgba(255, 255, 255, 0.94);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 4px 8px;
  box-shadow: var(--shadow-sm);
}

.tool-group {
  display: flex;
  align-items: center;
  gap: 4px;
}

.zoom-txt {
  font-size: 11.5px;
  min-width: 38px;
  text-align: center;
}

.label-toggles {
  border-left: 1px solid var(--border);
  padding-left: 8px;
  font-size: 11.5px;
  color: var(--text-secondary);
  gap: 8px;
}

.label-toggles label {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  cursor: pointer;
}

.preview-banner {
  position: absolute;
  bottom: 14px;
  right: 16px;
  z-index: 10;
  background: #1e40af;
  color: #fff;
  padding: 6px 12px;
  border-radius: var(--radius-md);
  font-size: 12px;
  box-shadow: var(--shadow-md);
}

.pkg-svg {
  width: 100%;
  height: 100%;
  cursor: grab;
}

.pkg-svg:active {
  cursor: grabbing;
}

.pin-group {
  cursor: pointer;
}

.mapping-wrap {
  width: 100%;
  height: 100%;
  overflow: auto;
  padding: 56px 16px 16px;
  background: var(--bg-surface);
}

.map-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}

.map-table th {
  position: sticky;
  top: 0;
  background: var(--bg-subtle);
  text-align: left;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
}

.map-table td {
  padding: 7px 10px;
  border-bottom: 1px solid var(--border);
}

.map-table tr {
  cursor: pointer;
}

.map-table tr.selected td {
  background: var(--accent-soft);
}

.fw-600 {
  font-weight: 600;
}

.net-tag {
  color: var(--accent);
  margin-left: 4px;
}
</style>
