<template>
  <div class="cubemx-clock-page">
    <!-- Unverified Clock Banner when device lacks full clock tree data -->
    <div v-if="!clockEval || (!graph && (!device.clock_spec || clockEval.coverage !== 'full'))" class="unverified-banner">
      <AlertTriangle :size="18" />
      <div>
        <strong>时钟尚未验证</strong>
        <p>
          当前器件 <span class="mono">{{ device.part_number }}</span> 缺少完整时钟树数据（覆盖度：{{ COVERAGE_LABEL[device.coverage.clock_tree] }}）。
          您仍可在「引脚配置」页面完成引脚规划，时钟参数请结合数据手册核对。
        </p>
      </div>
    </div>

    <template v-else>
      <!-- STM32CubeMX-style compact top toolbar -->
      <div class="cmx-toolbar">
        <div v-if="graph?.scope === 'reference'" class="tb-group">开发板参考路径 · {{ graph.reference }}</div>
        <div v-else class="tb-group">
          <button class="btn-sm btn-ghost" :disabled="!store.canUndo" title="撤销 (Ctrl+Z)" @click="store.undo()">
            <Undo2 :size="14" />
          </button>
          <button class="btn-sm btn-ghost" :disabled="!store.canRedo" title="重做 (Ctrl+Y)" @click="store.redo()">
            <Redo2 :size="14" />
          </button>
          <button class="btn-sm btn-ghost" title="重置为默认合法时钟" @click="resetClockToDefault">
            <RotateCcw :size="14" />
          </button>
          <div class="tb-sep" />
          <button
            class="btn-sm"
            :class="hasClockErrors ? 'btn-resolve-alert' : 'btn-resolve'"
            @click="runClockAutoSolve"
          >
            <Sparkles :size="13" />
            <span>Resolve Clock Issues / 自动求解</span>
          </button>
          <label v-if="!graph && !isStm32" class="usb-chk">
            <input v-model="expandGeneric" type="checkbox" />
            <span>展开通用试算</span>
          </label>
          <label v-if="graph ? usbAdjustable : (expanded || hasUsb)" class="usb-chk">
            <input v-model="solveRequireUsb" type="checkbox" />
            <span>约束 USB 48MHz</span>
          </label>
          <span v-if="graph?.scope === 'partial'" class="usb-chk" :title="graph.reference">部分时钟路径</span>
          <ClockTargets v-if="graph" :graph="graph" :cfg="cfg" />
        </div>

        <div class="tb-group">
          <span v-if="store.highlightedClockNode" class="path-pill">
            来源路径：{{ activeUpstreamText }}
            <button class="pill-x" @click="store.highlightedClockNode = null">×</button>
          </span>
          <button class="btn-sm btn-ghost" title="缩小" @click="zoom = Math.max(0.6, +(zoom - 0.1).toFixed(2))">
            <ZoomOut :size="14" />
          </button>
          <span class="mono zoom-lbl">{{ Math.round(zoom * 100) }}%</span>
          <button class="btn-sm btn-ghost" title="重置缩放" @click="zoom = 1">
            <Maximize2 :size="13" />
          </button>
          <button class="btn-sm btn-ghost" title="放大" @click="zoom = Math.min(1.5, +(zoom + 0.1).toFixed(2))">
            <ZoomIn :size="14" />
          </button>
        </div>
      </div>

      <!-- Scrollable Schematic Viewport -->
      <div class="cmx-viewport">
        <ClockCanvas v-if="graph" :graph="graph" :zoom="zoom"
          :cfg="cfg" :nodes="clockEval.nodes" :highlighted="highlightedSet"
          @select="selectNode" @target="solveForTargetFreq" @lock="toggleClockLock" @edit="editGraph" />
        <div
          v-else-if="device.clock_spec"
          class="cmx-sheet-scaler"
          :style="{ width: `${sheetWidth * zoom}px`, height: `${sheetHeight * zoom}px` }"
        >
          <div
            class="cmx-sheet"
            :style="{ transform: `scale(${zoom})`, transformOrigin: 'top left', width: sheetWidth + 'px', height: sheetHeight + 'px', overflow: 'hidden' }"
          >
            <span v-if="!isStm32" class="model-note">通用试算 · 未核对 {{ device.part_number }} 的硬件时钟树</span>
            <div :style="{ position: 'absolute', top: expanded ? '0' : '-160px' }">
            <!-- SVG Orthogonal Wires, Dividers, Arrowheads, and Trapezoid Mux Outlines -->
            <svg class="cmx-svg" width="1280" height="690" viewBox="0 0 1280 690">
              <defs>
                <marker id="arr-gray" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                  <path d="M0,1 L9,5 L0,9 z" fill="#94a3b8" />
                </marker>
                <marker id="arr-blue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                  <path d="M0,1 L9,5 L0,9 z" fill="#0284c7" />
                </marker>
                <marker id="arr-hi" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                  <path d="M0,1 L9,5 L0,9 z" fill="#1d4ed8" />
                </marker>
              </defs>

              <!-- Left Input Rail Line (iconic CubeMX vertical rail) -->
              <line x1="126" y1="16" x2="126" y2="672" stroke="#94a3b8" stroke-width="1.2" />

              <template v-if="expanded">
              <!-- ===== RTC & IWDG Upper Wires ===== -->
              <!-- HSE -> /32 -> RTC Mux -->
              <path d="M 116 254 L 180 254 L 180 42 L 222 42" fill="none" :stroke="wireColor('HSE', cfg.rtc_source === 'HSE_RTC' && cfg.hse_enabled)" :stroke-width="wireWidth('HSE', cfg.rtc_source === 'HSE_RTC' && cfg.hse_enabled)" />
              <path d="M 272 42 L 328 42" fill="none" :stroke="wireColor('HSE', cfg.rtc_source === 'HSE_RTC' && cfg.hse_enabled)" :stroke-width="wireWidth('HSE', cfg.rtc_source === 'HSE_RTC' && cfg.hse_enabled)" :marker-end="wireArrow('HSE', cfg.rtc_source === 'HSE_RTC' && cfg.hse_enabled)" />
              <!-- LSE -> RTC Mux -->
              <path d="M 116 68 L 328 68" fill="none" :stroke="wireColor('LSE', cfg.rtc_source === 'LSE' && cfg.lse_enabled)" :stroke-width="wireWidth('LSE', cfg.rtc_source === 'LSE' && cfg.lse_enabled)" :marker-end="wireArrow('LSE', cfg.rtc_source === 'LSE' && cfg.lse_enabled)" />
              <!-- LSI -> RTC Mux & IWDG -->
              <path d="M 116 126 L 265 126 L 265 94 L 328 94" fill="none" :stroke="wireColor('LSI', cfg.rtc_source === 'LSI')" :stroke-width="wireWidth('LSI', cfg.rtc_source === 'LSI')" :marker-end="wireArrow('LSI', cfg.rtc_source === 'LSI')" />
              <path d="M 265 126 L 418 126" fill="none" :stroke="wireColor('LSI', true)" :stroke-width="wireWidth('LSI', true)" :marker-end="wireArrow('LSI', true)" />
              <!-- RTC Mux -> To RTC -->
              <path d="M 364 68 L 418 68" fill="none" :stroke="wireColor('RTC', true)" :stroke-width="wireWidth('RTC', true)" :marker-end="wireArrow('RTC', true)" />
              </template>

              <!-- ===== PLL Source & Main PLL Chain ===== -->
              <!-- HSE -> PLL Mux -->
              <path d="M 116 254 L 222 254" fill="none" :stroke="wireColor('HSE', cfg.pll_source === 'HSE' && cfg.hse_enabled)" :stroke-width="wireWidth('HSE', cfg.pll_source === 'HSE' && cfg.hse_enabled)" :marker-end="wireArrow('HSE', cfg.pll_source === 'HSE' && cfg.hse_enabled)" />
              <!-- HSI -> PLL Mux -->
              <path d="M 116 374 L 196 374 L 196 294 L 222 294" fill="none" :stroke="wireColor('HSI', cfg.pll_source === 'HSI')" :stroke-width="wireWidth('HSI', cfg.pll_source === 'HSI')" :marker-end="wireArrow('HSI', cfg.pll_source === 'HSI')" />
              <!-- PLL Mux -> /M -> *N -> VCO -> /P & /Q -->
              <path d="M 258 274 L 286 274" fill="none" :stroke="wireColor('PLL_MUX', pllActive)" :stroke-width="wireWidth('PLL_MUX', pllActive)" :marker-end="wireArrow('PLL_MUX', pllActive)" />
              <path d="M 346 274 L 368 274" fill="none" :stroke="wireColor('PLL_VCO', pllActive)" :stroke-width="wireWidth('PLL_VCO', pllActive)" :marker-end="wireArrow('PLL_VCO', pllActive)" />
              <path d="M 436 274 L 468 274" fill="none" :stroke="wireColor('PLL_VCO', pllActive)" :stroke-width="wireWidth('PLL_VCO', pllActive)" :marker-end="wireArrow('PLL_VCO', pllActive)" />
              <!-- VCO -> /P -> SysMux -->
              <path d="M 526 274 L 588 274" fill="none" :stroke="wireColor('PLL_P', cfg.sysclk_source === 'PLL')" :stroke-width="wireWidth('PLL_P', cfg.sysclk_source === 'PLL')" :marker-end="wireArrow('PLL_P', cfg.sysclk_source === 'PLL')" />
              <template v-if="expanded">
              <!-- VCO -> /Q -> USB 48MHz -->
              <path d="M 452 274 L 452 382 L 468 382" fill="none" :stroke="wireColor('PERIPH_USB', pllActive)" :stroke-width="wireWidth('PERIPH_USB', pllActive)" :marker-end="wireArrow('PERIPH_USB', pllActive)" />
              <path d="M 526 382 L 584 382" fill="none" :stroke="wireColor('PERIPH_USB', pllActive)" :stroke-width="wireWidth('PERIPH_USB', pllActive)" :marker-end="wireArrow('PERIPH_USB', pllActive)" />
              </template>

              <!-- Direct HSE & HSI bypass wires to System Clock Mux -->
              <path d="M 180 254 L 180 202 L 560 202 L 560 242 L 588 242" fill="none" :stroke="wireColor('HSE', cfg.sysclk_source === 'HSE' && cfg.hse_enabled)" :stroke-width="wireWidth('HSE', cfg.sysclk_source === 'HSE' && cfg.hse_enabled)" :marker-end="wireArrow('HSE', cfg.sysclk_source === 'HSE' && cfg.hse_enabled)" />
              <path d="M 196 374 L 196 332 L 560 332 L 560 306 L 588 306" fill="none" :stroke="wireColor('HSI', cfg.sysclk_source === 'HSI')" :stroke-width="wireWidth('HSI', cfg.sysclk_source === 'HSI')" :marker-end="wireArrow('HSI', cfg.sysclk_source === 'HSI')" />

              <!-- ===== System Clock Mux -> SYSCLK -> AHB Prescaler -> HCLK ===== -->
              <path d="M 626 274 L 664 274" fill="none" :stroke="wireColor('SYSCLK', true)" :stroke-width="wireWidth('SYSCLK', true)" :marker-end="wireArrow('SYSCLK', true)" />
              <template v-if="expanded">
              <path d="M 744 274 L 774 274" fill="none" :stroke="wireColor('AHB', true)" :stroke-width="wireWidth('AHB', true)" :marker-end="wireArrow('AHB', true)" />
              <path d="M 836 274 L 864 274" fill="none" :stroke="wireColor('AHB', true)" :stroke-width="wireWidth('AHB', true)" :marker-end="wireArrow('AHB', true)" />

              <!-- ===== HCLK Fanout to Core, SysTick, FCLK, APB1, APB2 ===== -->
              <path d="M 944 274 L 972 274" fill="none" :stroke="wireColor('AHB', true)" :stroke-width="wireWidth('AHB', true)" />
              <!-- Vertical HCLK spine -->
              <line x1="972" y1="84" x2="972" y2="416" :stroke="wireColor('AHB', true)" :stroke-width="wireWidth('AHB', true)" />
              <!-- To AHB Core/DMA -->
              <path d="M 972 84 L 1068 84" fill="none" :stroke="wireColor('AHB', true)" :stroke-width="wireWidth('AHB', true)" :marker-end="wireArrow('AHB', true)" />
              <!-- To SysTick -->
              <path d="M 972 138 L 994 138" fill="none" :stroke="wireColor('SYSTICK', true)" :stroke-width="wireWidth('SYSTICK', true)" :marker-end="wireArrow('SYSTICK', true)" />
              <path d="M 1052 138 L 1068 138" fill="none" :stroke="wireColor('SYSTICK', true)" :stroke-width="wireWidth('SYSTICK', true)" :marker-end="wireArrow('SYSTICK', true)" />
              <!-- To FCLK -->
              <path d="M 972 190 L 1068 190" fill="none" :stroke="wireColor('AHB', true)" :stroke-width="wireWidth('AHB', true)" :marker-end="wireArrow('AHB', true)" />
              <!-- To APB1 Prescaler -> PCLK1 & Timer1 -->
              <path d="M 972 274 L 994 274" fill="none" :stroke="wireColor('APB1', true)" :stroke-width="wireWidth('APB1', true)" :marker-end="wireArrow('APB1', true)" />
              <path d="M 1054 274 L 1094 274" fill="none" :stroke="wireColor('APB1', true)" :stroke-width="wireWidth('APB1', true)" :marker-end="wireArrow('APB1', true)" />
              <path d="M 1072 274 L 1072 326 L 1094 326" fill="none" :stroke="wireColor('APB1_TIM', true)" :stroke-width="wireWidth('APB1_TIM', true)" :marker-end="wireArrow('APB1_TIM', true)" />
              <!-- To APB2 Prescaler -> PCLK2 & Timer2 -->
              <path d="M 972 416 L 994 416" fill="none" :stroke="wireColor('APB2', true)" :stroke-width="wireWidth('APB2', true)" :marker-end="wireArrow('APB2', true)" />
              <path d="M 1054 416 L 1094 416" fill="none" :stroke="wireColor('APB2', true)" :stroke-width="wireWidth('APB2', true)" :marker-end="wireArrow('APB2', true)" />
              <path d="M 1072 416 L 1072 468 L 1094 468" fill="none" :stroke="wireColor('APB2_TIM', true)" :stroke-width="wireWidth('APB2_TIM', true)" :marker-end="wireArrow('APB2_TIM', true)" />

              <!-- ===== Bottom Row Peripheral Clock Muxes ===== -->
              <!-- USART1 Mux output -->
              <path d="M 332 574 L 392 574" fill="none" :stroke="wireColor('USART1_CLK', true)" :stroke-width="wireWidth('USART1_CLK', true)" :marker-end="wireArrow('USART1_CLK', true)" />
              <!-- I2C1 Mux output -->
              <path d="M 692 574 L 752 574" fill="none" :stroke="wireColor('I2C1_CLK', true)" :stroke-width="wireWidth('I2C1_CLK', true)" :marker-end="wireArrow('I2C1_CLK', true)" />
              <!-- SPI/ETH output -->
              <path d="M 992 574 L 1058 574" fill="none" :stroke="wireColor('PERIPH_SPI_ETH', true)" :stroke-width="wireWidth('PERIPH_SPI_ETH', true)" :marker-end="wireArrow('PERIPH_SPI_ETH', true)" />
              </template>

              <!-- ===== Trapezoid Mux Polygons (exact STM32CubeMX style) ===== -->
              <template v-if="expanded">
              <!-- RTC Clock Mux -->
              <polygon points="330,24 364,36 364,100 330,112" fill="#e2e8f0" stroke="#64748b" stroke-width="1.3" />
              </template>
              <!-- PLL Source Mux -->
              <polygon points="224,238 258,250 258,298 224,310" fill="#e2e8f0" stroke="#64748b" stroke-width="1.3" />
              <!-- System Clock Mux -->
              <polygon points="590,224 626,238 626,310 590,324" fill="#e2e8f0" stroke="#64748b" stroke-width="1.3" />
              <template v-if="expanded">
              <!-- USART1 Clock Mux -->
              <polygon points="296,522 332,534 332,614 296,626" fill="#e2e8f0" stroke="#64748b" stroke-width="1.3" />
              <!-- I2C1 Clock Mux -->
              <polygon points="656,530 692,542 692,606 656,618" fill="#e2e8f0" stroke="#64748b" stroke-width="1.3" />
              </template>
            </svg>

            <!-- ===== INTERACTIVE HTML OVERLAY NODES ===== -->

            <template v-if="expanded">
            <!-- 1. LSE Oscillator -->
            <div class="n-lbl" style="left: 16px; top: 32px">Input frequency (LSE)</div>
            <div class="n-box-row" style="left: 16px; top: 52px">
              <input
                type="number"
                step="0.001"
                class="cmx-input mono"
                :class="{ disabled: !cfg.lse_enabled }"
                :disabled="!cfg.lse_enabled"
                :value="cfg.lse_khz"
                style="width: 62px"
                @change="updateClockField('lse_khz', parseFloat(($event.target as HTMLInputElement).value) || 32.768)"
              />
              <button
                class="osc-chip"
                :class="{ on: cfg.lse_enabled }"
                title="点击启用/关闭 LSE 外部低速晶振"
                @click="updateClockField('lse_enabled', !cfg.lse_enabled)"
              >
                LSE
              </button>
            </div>
            <div class="n-range" style="left: 16px; top: 82px">32.768 kHz</div>

            <!-- 2. LSI RC -->
            <div class="n-lbl" style="left: 16px; top: 100px">LSI RC</div>
            <div class="cmx-fixed-blue mono" style="left: 16px; top: 114px; width: 98px" @click="selectNode('LSI')">
              {{ device.clock_spec.lsi_khz }} kHz
            </div>

            </template>
            <!-- 3. HSE Oscillator (Cross-page pin conflict check!) -->
            <div class="n-lbl" style="left: 16px; top: 218px">Input frequency (HSE)</div>
            <div class="n-box-row" style="left: 16px; top: 238px">
              <input
                type="number"
                step="0.5"
                class="cmx-input mono"
                :class="{
                  disabled: !cfg.hse_enabled,
                  error: nodeStatus('HSE') === 'error',
                }"
                :disabled="!cfg.hse_enabled"
                :value="cfg.hse_mhz"
                style="width: 62px"
                @change="updateClockField('hse_mhz', parseFloat(($event.target as HTMLInputElement).value) || 8)"
              />
              <button
                class="osc-chip"
                :class="{ on: cfg.hse_enabled, err: nodeStatus('HSE') === 'error' }"
                title="启用/关闭 HSE 外部主晶振（自动检查晶振引脚冲突）"
                @click="requestToggleHse(!cfg.hse_enabled)"
              >
                HSE
              </button>
            </div>
            <div class="n-range" :class="{ err: nodeStatus('HSE') === 'error' }" style="left: 16px; top: 270px">
              {{ device.clock_spec.hse_min_mhz }}-{{ device.clock_spec.hse_max_mhz }} MHz
              <span v-if="device.clock_spec.hse_pins.length">({{ device.clock_spec.hse_pins.join("/") }})</span>
            </div>

            <!-- 4. HSI RC -->
            <div class="n-lbl" style="left: 16px; top: 344px">HSI RC</div>
            <div class="cmx-fixed-blue mono" style="left: 16px; top: 360px; width: 98px" @click="selectNode('HSI')">
              {{ device.clock_spec.hsi_mhz }} MHz
            </div>

            <template v-if="expanded">
            <!-- ===== RTC & IWDG Controls ===== -->
            <div class="cmx-prescaler-static mono" style="left: 222px; top: 29px">/ 32</div>
            <div class="n-lbl" style="left: 312px; top: 8px">RTC Clock Mux</div>
            <div class="mux-tag" style="left: 278px; top: 34px">HSE_RTC</div>
            <div class="mux-tag" style="left: 298px; top: 60px">LSE</div>
            <div class="mux-tag" style="left: 300px; top: 86px">LSI</div>
            <button class="mux-dot" :class="{ active: cfg.rtc_source === 'HSE_RTC' }" :disabled="!cfg.hse_enabled" style="left: 341px; top: 36px" @click="updateClockField('rtc_source', 'HSE_RTC')" />
            <button class="mux-dot" :class="{ active: cfg.rtc_source === 'LSE' }" :disabled="!cfg.lse_enabled" style="left: 341px; top: 62px" @click="updateClockField('rtc_source', 'LSE')" />
            <button class="mux-dot" :class="{ active: cfg.rtc_source === 'LSI' }" style="left: 341px; top: 88px" @click="updateClockField('rtc_source', 'LSI')" />

            <div class="cmx-out-box mono" :class="outBoxClass('RTC')" style="left: 422px; top: 54px" @click="selectNode('RTC')">
              {{ formatKhz(nodeFreq('RTC')) }}
            </div>
            <div class="out-lbl" style="left: 504px; top: 61px">To RTC (kHz)</div>

            <div class="cmx-out-box mono" style="left: 422px; top: 112px" @click="selectNode('LSI')">
              {{ device.clock_spec.lsi_khz.toFixed(1) }}
            </div>
            <div class="out-lbl" style="left: 504px; top: 119px">To IWDG (kHz)</div>

            </template>
            <!-- ===== PLL Source Mux & PLLM / PLLN / PLLP / PLLQ ===== -->
            <div class="n-lbl" style="left: 206px; top: 220px">PLL Source Mux</div>
            <div class="mux-tag" style="left: 192px; top: 245px">HSE</div>
            <div class="mux-tag" style="left: 194px; top: 286px">HSI</div>
            <button class="mux-dot" :class="{ active: cfg.pll_source === 'HSE' }" :disabled="!cfg.hse_enabled" style="left: 235px; top: 248px" @click="updateClockField('pll_source', 'HSE')" />
            <button class="mux-dot" :class="{ active: cfg.pll_source === 'HSI' }" style="left: 235px; top: 288px" @click="updateClockField('pll_source', 'HSI')" />

            <!-- / M -->
            <div class="n-lbl" style="left: 288px; top: 244px">PLLM</div>
            <div class="inline-ctrl" style="left: 286px; top: 260px">
              <select class="cmx-select mono" :value="cfg.pllm" @change="updateClockField('pllm', parseInt(($event.target as HTMLSelectElement).value))">
                <option v-for="m in pllmOptions" :key="m" :value="m">/ {{ m }}</option>
              </select>
              <button class="mini-lock" :class="{ locked: isNodeLocked('PLLM') }" title="锁定 PLLM" @click="toggleClockLock('PLLM')">
                <Lock :size="10" />
              </button>
            </div>

            <!-- * N -->
            <div class="n-lbl" style="left: 374px; top: 244px">PLLN (×)</div>
            <div class="inline-ctrl" style="left: 368px; top: 260px">
              <input
                type="number"
                class="cmx-input mono"
                :class="{ error: nodeStatus('PLL_VCO') === 'error' }"
                :min="device.clock_spec.plln_range[0]"
                :max="device.clock_spec.plln_range[1]"
                :value="cfg.plln"
                style="width: 54px"
                @change="updateClockField('plln', parseInt(($event.target as HTMLInputElement).value) || 16)"
              />
              <button class="mini-lock" :class="{ locked: isNodeLocked('PLLN') }" title="锁定 PLLN" @click="toggleClockLock('PLLN')">
                <Lock :size="10" />
              </button>
            </div>
            <div
              class="vco-badge mono"
              :class="{ err: nodeStatus('PLL_VCO') === 'error' }"
              style="left: 356px; top: 294px"
              @click="selectNode('PLL_VCO')"
            >
              VCO {{ nodeFreq('PLL_VCO').toFixed(1) }} MHz
              <span>({{ device.clock_spec.vco_min_mhz }}~{{ device.clock_spec.vco_max_mhz }})</span>
            </div>

            <!-- / P -->
            <div class="n-lbl" style="left: 472px; top: 244px">PLLP</div>
            <div class="inline-ctrl" style="left: 468px; top: 260px">
              <select class="cmx-select mono" :value="cfg.pllp" @change="updateClockField('pllp', parseInt(($event.target as HTMLSelectElement).value))">
                <option v-for="p in device.clock_spec.pllp_options" :key="p" :value="p">/ {{ p }}</option>
              </select>
              <button class="mini-lock" :class="{ locked: isNodeLocked('PLLP') }" title="锁定 PLLP" @click="toggleClockLock('PLLP')">
                <Lock :size="10" />
              </button>
            </div>

            <template v-if="expanded">
            <!-- / Q -> USB 48MHz -->
            <div class="n-lbl" style="left: 472px; top: 352px">PLLQ</div>
            <div class="inline-ctrl" style="left: 468px; top: 368px">
              <select class="cmx-select mono" :value="cfg.pllq" @change="updateClockField('pllq', parseInt(($event.target as HTMLSelectElement).value))">
                <option v-for="q in device.clock_spec.pllq_options" :key="q" :value="q">/ {{ q }}</option>
              </select>
              <button class="mini-lock" :class="{ locked: isNodeLocked('PLLQ') }" title="锁定 PLLQ" @click="toggleClockLock('PLLQ')">
                <Lock :size="10" />
              </button>
            </div>

            <div class="cmx-out-box mono" :class="outBoxClass('PERIPH_USB')" style="left: 588px; top: 368px" @click="selectNode('PERIPH_USB')">
              {{ nodeFreq('PERIPH_USB').toFixed(2) }}
            </div>
            <div class="out-lbl" style="left: 670px; top: 370px">
              To USB / SDIO (MHz)
              <div class="n-range" :class="{ err: nodeStatus('PERIPH_USB') === 'error' }" style="position: static">
                48 MHz ±{{ device.clock_spec.usb_tolerance_pct }}%
              </div>
            </div>

            </template>
            <!-- ===== System Clock Mux -> SYSCLK -> AHB Prescaler -> HCLK ===== -->
            <div class="n-lbl" style="left: 562px; top: 206px">System Clock Mux</div>
            <div class="mux-tag" style="left: 556px; top: 234px">HSE</div>
            <div class="mux-tag" style="left: 540px; top: 266px">PLLCLK</div>
            <div class="mux-tag" style="left: 558px; top: 298px">HSI</div>
            <button class="mux-dot" :class="{ active: cfg.sysclk_source === 'HSE' }" :disabled="!cfg.hse_enabled" style="left: 602px; top: 236px" @click="updateClockField('sysclk_source', 'HSE')" />
            <button class="mux-dot" :class="{ active: cfg.sysclk_source === 'PLL' }" style="left: 602px; top: 268px" @click="updateClockField('sysclk_source', 'PLL')" />
            <button class="mux-dot" :class="{ active: cfg.sysclk_source === 'HSI' }" style="left: 602px; top: 300px" @click="updateClockField('sysclk_source', 'HSI')" />

            <!-- SYSCLK (Editable target!) -->
            <div class="n-lbl" style="left: 668px; top: 242px">SYSCLK (MHz)</div>
            <input
              type="number"
              step="1"
              class="cmx-target-input mono"
              :class="{ error: nodeStatus('SYSCLK') === 'error', hi: store.highlightedClockNode === 'SYSCLK' }"
              :value="Number(nodeFreq('SYSCLK').toFixed(2))"
              style="left: 666px; top: 258px; width: 78px"
              title="输入目标 SYSCLK 频率并回车自动求解"
              @click="selectNode('SYSCLK')"
              @keyup.enter="solveForTargetFreq(parseFloat(($event.target as HTMLInputElement).value))"
              @change="solveForTargetFreq(parseFloat(($event.target as HTMLInputElement).value))"
            />
            <div class="n-max" :class="{ err: nodeStatus('SYSCLK') === 'error' }" style="left: 666px; top: 292px">
              {{ device.clock_spec.max_sysclk_mhz }} MHz max
            </div>

            <template v-if="expanded">
            <!-- AHB Prescaler -->
            <div class="n-lbl" style="left: 770px; top: 242px">AHB Prescaler</div>
            <select
              class="cmx-select mono"
              style="position: absolute; left: 776px; top: 260px; width: 58px"
              :value="cfg.ahb_div"
              @change="updateClockField('ahb_div', parseInt(($event.target as HTMLSelectElement).value))"
            >
              <option v-for="d in [1, 2, 4, 8, 16]" :key="d" :value="d">/ {{ d }}</option>
            </select>

            <!-- HCLK (Editable target, iconic CubeMX entry point!) -->
            <div class="n-lbl" style="left: 870px; top: 242px">HCLK (MHz)</div>
            <input
              type="number"
              step="1"
              class="cmx-target-input mono"
              :class="{ error: nodeStatus('AHB') === 'error', hi: store.highlightedClockNode === 'AHB' }"
              :value="Number(nodeFreq('AHB').toFixed(2))"
              style="left: 866px; top: 258px; width: 78px"
              title="输入目标 HCLK 频率并回车自动求解"
              @click="selectNode('AHB')"
              @keyup.enter="solveForTargetFreq(parseFloat(($event.target as HTMLInputElement).value) * cfg.ahb_div)"
              @change="solveForTargetFreq(parseFloat(($event.target as HTMLInputElement).value) * cfg.ahb_div)"
            />
            <div class="n-max" :class="{ err: nodeStatus('AHB') === 'error' }" style="left: 866px; top: 292px">
              {{ device.clock_spec.max_ahb_mhz }} MHz max
            </div>

            <!-- ===== Right Column Outputs ===== -->
            <div class="cmx-out-box mono" :class="outBoxClass('AHB')" style="left: 1072px; top: 70px" @click="selectNode('AHB')">
              {{ nodeFreq('AHB').toFixed(2) }}
            </div>
            <div class="out-lbl" style="left: 1154px; top: 71px">HCLK to AHB bus, core,<br />memory and DMA (MHz)</div>

            <select
              class="cmx-select mono"
              style="position: absolute; left: 996px; top: 124px; width: 54px"
              :value="cfg.systick_div"
              @change="updateClockField('systick_div', parseInt(($event.target as HTMLSelectElement).value))"
            >
              <option :value="1">/ 1</option>
              <option :value="8">/ 8</option>
            </select>
            <div class="cmx-out-box mono" :class="outBoxClass('SYSTICK')" style="left: 1072px; top: 124px" @click="selectNode('SYSTICK')">
              {{ nodeFreq('SYSTICK').toFixed(2) }}
            </div>
            <div class="out-lbl" style="left: 1154px; top: 126px">System timer (MHz)</div>

            <div class="cmx-out-box mono" :class="outBoxClass('AHB')" style="left: 1072px; top: 176px" @click="selectNode('AHB')">
              {{ nodeFreq('AHB').toFixed(2) }}
            </div>
            <div class="out-lbl" style="left: 1154px; top: 183px">FCLK (MHz)</div>

            <!-- APB1 -->
            <div class="n-lbl" style="left: 988px; top: 242px">APB1 Prescaler</div>
            <select
              class="cmx-select mono"
              style="position: absolute; left: 996px; top: 260px; width: 56px"
              :value="cfg.apb1_div"
              @change="updateClockField('apb1_div', parseInt(($event.target as HTMLSelectElement).value))"
            >
              <option v-for="d in [1, 2, 4, 8, 16]" :key="d" :value="d">/ {{ d }}</option>
            </select>
            <div class="cmx-out-box mono" :class="outBoxClass('APB1')" style="left: 1098px; top: 260px" @click="selectNode('APB1')">
              {{ nodeFreq('APB1').toFixed(2) }}
            </div>
            <div class="out-lbl" style="left: 1180px; top: 256px">
              PCLK1 (MHz)
              <div class="n-max" :class="{ err: nodeStatus('APB1') === 'error' }" style="position: static">
                {{ device.clock_spec.max_apb1_mhz }} MHz max
              </div>
            </div>

            <div class="cmx-prescaler-static mono" style="left: 1054px; top: 313px; width: 34px">
              ×{{ cfg.apb1_div > 1 ? 2 : 1 }}
            </div>
            <div class="cmx-out-box mono" :class="outBoxClass('APB1_TIM')" style="left: 1098px; top: 312px" @click="selectNode('APB1_TIM')">
              {{ nodeFreq('APB1_TIM').toFixed(2) }}
            </div>
            <div class="out-lbl" style="left: 1180px; top: 319px">APB1 timer clocks</div>

            <!-- APB2 -->
            <div class="n-lbl" style="left: 988px; top: 384px">APB2 Prescaler</div>
            <select
              class="cmx-select mono"
              style="position: absolute; left: 996px; top: 402px; width: 56px"
              :value="cfg.apb2_div"
              @change="updateClockField('apb2_div', parseInt(($event.target as HTMLSelectElement).value))"
            >
              <option v-for="d in [1, 2, 4, 8, 16]" :key="d" :value="d">/ {{ d }}</option>
            </select>
            <div class="cmx-out-box mono" :class="outBoxClass('APB2')" style="left: 1098px; top: 402px" @click="selectNode('APB2')">
              {{ nodeFreq('APB2').toFixed(2) }}
            </div>
            <div class="out-lbl" style="left: 1180px; top: 398px">
              PCLK2 (MHz)
              <div class="n-max" :class="{ err: nodeStatus('APB2') === 'error' }" style="position: static">
                {{ device.clock_spec.max_apb2_mhz }} MHz max
              </div>
            </div>

            <div class="cmx-prescaler-static mono" style="left: 1054px; top: 455px; width: 34px">
              ×{{ cfg.apb2_div > 1 ? 2 : 1 }}
            </div>
            <div class="cmx-out-box mono" :class="outBoxClass('APB2_TIM')" style="left: 1098px; top: 454px" @click="selectNode('APB2_TIM')">
              {{ nodeFreq('APB2_TIM').toFixed(2) }}
            </div>
            <div class="out-lbl" style="left: 1180px; top: 461px">APB2 timer clocks</div>

            <!-- ===== Bottom Row Peripheral Clock Muxes (like CubeMX lower section) ===== -->
            <!-- USART1 Clock Mux -->
            <div class="n-lbl" style="left: 266px; top: 504px">USART1 Clock Mux</div>
            <div class="mux-tag" style="left: 248px; top: 530px">PCLK2</div>
            <div class="mux-tag" style="left: 240px; top: 554px">SYSCLK</div>
            <div class="mux-tag" style="left: 264px; top: 578px">HSI</div>
            <div class="mux-tag" style="left: 262px; top: 602px">LSE</div>
            <button class="mux-dot" :class="{ active: cfg.usart1_source === 'PCLK2' }" style="left: 308px; top: 532px" @click="updateClockField('usart1_source', 'PCLK2')" />
            <button class="mux-dot" :class="{ active: cfg.usart1_source === 'SYSCLK' }" style="left: 308px; top: 556px" @click="updateClockField('usart1_source', 'SYSCLK')" />
            <button class="mux-dot" :class="{ active: cfg.usart1_source === 'HSI' }" style="left: 308px; top: 580px" @click="updateClockField('usart1_source', 'HSI')" />
            <button class="mux-dot" :class="{ active: cfg.usart1_source === 'LSE' }" :disabled="!cfg.lse_enabled" style="left: 308px; top: 604px" @click="updateClockField('usart1_source', 'LSE')" />
            <div class="cmx-out-box mono" :class="outBoxClass('USART1_CLK')" style="left: 396px; top: 560px" @click="selectNode('USART1_CLK')">
              {{ nodeFreq('USART1_CLK').toFixed(2) }}
            </div>
            <div class="out-lbl" style="left: 478px; top: 567px">To USART1 (MHz)</div>

            <!-- I2C1 Clock Mux -->
            <div class="n-lbl" style="left: 632px; top: 512px">I2C1 Clock Mux</div>
            <div class="mux-tag" style="left: 608px; top: 540px">PCLK1</div>
            <div class="mux-tag" style="left: 600px; top: 566px">SYSCLK</div>
            <div class="mux-tag" style="left: 624px; top: 592px">HSI</div>
            <button class="mux-dot" :class="{ active: cfg.i2c1_source === 'PCLK1' }" style="left: 668px; top: 542px" @click="updateClockField('i2c1_source', 'PCLK1')" />
            <button class="mux-dot" :class="{ active: cfg.i2c1_source === 'SYSCLK' }" style="left: 668px; top: 568px" @click="updateClockField('i2c1_source', 'SYSCLK')" />
            <button class="mux-dot" :class="{ active: cfg.i2c1_source === 'HSI' }" style="left: 668px; top: 594px" @click="updateClockField('i2c1_source', 'HSI')" />
            <div class="cmx-out-box mono" :class="outBoxClass('I2C1_CLK')" style="left: 756px; top: 560px" @click="selectNode('I2C1_CLK')">
              {{ nodeFreq('I2C1_CLK').toFixed(2) }}
            </div>
            <div class="out-lbl" style="left: 838px; top: 567px">To I2C1 (MHz)</div>

            <!-- SPI / ETH -->
            <div class="mux-tag" style="left: 948px; top: 566px">PCLK2</div>
            <div class="cmx-out-box mono" :class="outBoxClass('PERIPH_SPI_ETH')" style="left: 1062px; top: 560px" @click="selectNode('PERIPH_SPI_ETH')">
              {{ nodeFreq('PERIPH_SPI_ETH').toFixed(2) }}
            </div>
            <div class="out-lbl" style="left: 1144px; top: 567px">To SPI / ETH (MHz)</div>
            </template>
            </div>
          </div>
        </div>
      </div>

      <!-- Compact Clock Issues Strip (shown only when issues exist) -->
      <div v-if="clockEval && clockEval.issues.length > 0" class="clock-issues-bar">
        <div
          v-for="iss in clockEval.issues"
          :key="iss.id"
          class="clk-issue-chip"
          :class="iss.severity"
          @click="store.jumpToIssue(iss)"
        >
          <AlertTriangle :size="13" />
          <strong>{{ iss.title }}</strong>
          <span>{{ iss.detail }}</span>
        </div>
      </div>
    </template>

    <!-- Cross-page HSE Enable Conflict Modal -->
    <div v-if="hseConflictModal" class="modal-backdrop">
      <div class="modal-card" style="width: 540px">
        <div class="modal-header">
          <h3>启用外部主晶振 (HSE) · 引脚占用冲突</h3>
          <button class="btn-ghost btn-sm" @click="hseConflictModal = null"><X :size="15" /></button>
        </div>
        <div class="modal-body">
          <p style="margin-top: 0">
            启用外部主晶振 HSE 需要占用引脚
            <strong class="mono">{{ device.clock_spec?.hse_pins.join(" / ") }}</strong>，但检测到以下引脚冲突：
          </p>
          <ul class="conflict-ul">
            <li v-for="(c, i) in hseConflictModal.conflicts" :key="i">{{ c }}</li>
          </ul>
          <p v-if="hseConflictModal.hasLockedConflict" style="color: #b91c1c; font-size: 12px">
            存在已锁定引脚，系统不会自动解除锁定。请先定位到引脚配置页手动处理，或取消操作（两页配置均保持原样）。
          </p>
        </div>
        <div class="modal-footer">
          <button @click="hseConflictModal = null">取消（保持两页原样）</button>
          <button @click="jumpToConflictPin">定位到冲突引脚</button>
          <button
            v-if="!hseConflictModal.hasLockedConflict"
            class="btn-primary"
            @click="forceEnableHseCrossPage"
          >
            释放未锁定占用并启用 HSE
          </button>
        </div>
      </div>
    </div>

    <!-- Disable HSE Impact Confirmation Modal -->
    <div v-if="hseDisableModal" class="modal-backdrop">
      <div class="modal-card" style="width: 500px">
        <div class="modal-header">
          <h3>取消外部主晶振 (HSE) · 影响确认</h3>
          <button class="btn-ghost btn-sm" @click="hseDisableModal = null"><X :size="15" /></button>
        </div>
        <div class="modal-body">
          <p style="margin-top: 0">取消 HSE 将释放晶振引脚并自动将时钟源切回内部 HSI，以下外设或时钟路径可能受到影响：</p>
          <ul class="conflict-ul">
            <li v-for="(a, i) in hseDisableModal.affected" :key="i">{{ a }}</li>
          </ul>
        </div>
        <div class="modal-footer">
          <button @click="hseDisableModal = null">取消</button>
          <button class="btn-primary" @click="confirmDisableHse">确认关闭 HSE</button>
        </div>
      </div>
    </div>

    <!-- Auto-Solve Clock Result Preview Modal -->
    <div v-if="solveModal" class="modal-backdrop">
      <div class="modal-card" style="width: 500px">
        <div class="modal-header">
          <h3>{{ graph ? "时钟树自动计算结果" : "通用时钟试算结果" }}</h3>
          <button class="btn-ghost btn-sm" @click="solveModal = null"><X :size="15" /></button>
        </div>
        <div class="modal-body">
          <p style="margin-top: 0">{{ solveModal.message }}</p>
          <div v-if="solveModal.found" class="solve-changes">
            <div style="font-weight: 600; margin-bottom: 6px">修改清单：</div>
            <ul class="mono" style="margin: 0; padding-left: 18px; font-size: 12px">
              <li v-for="(c, i) in solveModal.changes" :key="i">{{ c }}</li>
            </ul>
          </div>
        </div>
        <div class="modal-footer">
          <button @click="solveModal = null">取消</button>
          <button v-if="solveModal.found" class="btn-primary" @click="applyClockSolve">
            应用时钟方案
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import ClockCanvas from "./ClockCanvas.vue";
import ClockTargets from "./ClockTargets.vue";
import {
  AlertTriangle,
  Lock,
  Maximize2,
  Redo2,
  RotateCcw,
  Sparkles,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-vue-next";
import { backend } from "@/api/backend";
import { useAppStore } from "@/stores/app";
import type {
  ClockConfig,
  ClockValue,
  ClockNodeEval,
  ClockSolveResult,
  DeviceDefinition,
  ProjectFile,
} from "@/types/pinforge";
import { COVERAGE_LABEL } from "@/utils/labels";

const store = useAppStore();
const device = computed(() => store.resolvedDevice as DeviceDefinition);
const project = computed(() => store.project as ProjectFile);
const cfg = computed(() => project.value.clock_config);
const clockEval = computed(() => store.clockEval);
const graph = computed(() => clockEval.value?.graph);
const usbAdjustable = computed(() => graph.value?.controls.some(n => n.id === graph.value?.usb && n.solve));
const isStm32 = computed(() => (device.value.internal_mcu || device.value.part_number).startsWith("STM32"));

const zoom = ref(1);
const expandGeneric = ref(false);
const expanded = computed(() => isStm32.value || expandGeneric.value);
const sheetWidth = computed(() => expanded.value ? 1280 : 800);
const sheetHeight = computed(() => expanded.value ? 690 : 268);
const hasUsb = computed(() => device.value.peripherals.some(p => p.peripheral_type.startsWith("USB")));
const solveRequireUsb = ref(hasUsb.value && (!graph.value || nodeStatus("PERIPH_USB") === "ok"));
const requireUsb = computed(() => graph.value
  ? !!graph.value.usb && (!usbAdjustable.value || solveRequireUsb.value)
  : (expanded.value || hasUsb.value) && solveRequireUsb.value);
const solveModal = ref<ClockSolveResult | null>(null);
const hseConflictModal = ref<{
  conflicts: string[];
  conflictPinId: string | null;
  hasLockedConflict: boolean;
} | null>(null);
const hseDisableModal = ref<{ affected: string[] } | null>(null);

const pllmOptions = computed(() => {
  const spec = device.value.clock_spec;
  if (!spec) return [1, 2, 4, 8];
  const [lo, hi] = spec.pllm_range;
  const list: number[] = [];
  for (let i = lo; i <= Math.min(hi, 32); i++) list.push(i);
  if (!list.includes(cfg.value.pllm)) list.push(cfg.value.pllm);
  return list.sort((a, b) => a - b);
});

const pllActive = computed(() => cfg.value.sysclk_source === "PLL" || requireUsb.value);
const hasClockErrors = computed(() =>
  Boolean(clockEval.value?.issues.some((i) => i.severity === "error"))
);

function nodeObj(id: string): ClockNodeEval | undefined {
  return clockEval.value?.nodes.find((n) => n.id === id);
}

function nodeFreq(id: string): number {
  return nodeObj(id)?.freq_mhz ?? 0;
}

function nodeStatus(id: string): string {
  return nodeObj(id)?.status ?? "ok";
}

function formatKhz(mhz: number): string {
  const khz = mhz * 1000;
  return khz >= 100 ? khz.toFixed(0) : khz.toFixed(2);
}

const highlightedSet = computed<Set<string>>(() => {
  const s = new Set<string>();
  if (!store.highlightedClockNode) return s;
  s.add(store.highlightedClockNode);
  const nd = nodeObj(store.highlightedClockNode);
  if (nd) {
    for (const u of nd.upstream) s.add(u);
  }
  return s;
});

const activeUpstreamText = computed(() => {
  if (!store.highlightedClockNode) return "";
  const nd = nodeObj(store.highlightedClockNode);
  if (!nd) return store.highlightedClockNode;
  return [...nd.upstream].reverse().concat(nd.id).join(" → ");
});

function selectNode(id: string) {
  store.highlightedClockNode = store.highlightedClockNode === id ? null : id;
}

function wireColor(nodeId: string, active: boolean): string {
  if (highlightedSet.value.has(nodeId)) return "#1d4ed8";
  if (nodeStatus(nodeId) === "error") return "#dc2626";
  return active ? "#0284c7" : "#cbd5e1";
}

function wireWidth(nodeId: string, active: boolean): number {
  if (highlightedSet.value.has(nodeId)) return 2.8;
  return active ? 1.8 : 1.3;
}

function wireArrow(nodeId: string, active: boolean): string {
  if (highlightedSet.value.has(nodeId)) return "url(#arr-hi)";
  return active ? "url(#arr-blue)" : "url(#arr-gray)";
}

function outBoxClass(id: string) {
  return {
    error: nodeStatus(id) === "error",
    warn: nodeStatus(id) === "warning",
    hi: highlightedSet.value.has(id),
  };
}

function isNodeLocked(name: string): boolean {
  return cfg.value.locked_nodes.includes(name);
}

// Apply oscillator reservations and parameters in a single undo snapshot.
function applyConfig(p: ProjectFile, next: ClockConfig) {
  p.clock_config = JSON.parse(JSON.stringify(next));
  for (const n of graph.value?.controls ?? []) {
    if (!n.pins || !n.field) continue;
    const enabled = next[n.field as keyof ClockConfig];
    n.pin_ids.forEach((pin, i) => {
      const old = p.pin_assignments[pin];
      if (old?.locked) return;
      if (!enabled) {
        if (old?.peripheral_instance === n.pins && old.category === "crystal" && (old.notes.startsWith("时钟树") || old.notes === "外部主晶振 (由时钟树启用)")) {
          delete p.pin_assignments[pin];
        }
        return;
      }
      if (old && (old.category !== "idle" || old.signal)) return;
      const sig = (n.pins === "OSC_LSE" ? "OSC32_" : "OSC_") + (i ? "OUT" : "IN");
      p.pin_assignments[pin] = {
        pin_id: pin, signal: sig, peripheral_instance: n.pins, peripheral_type: "OSC",
        category: "crystal", net_name: n.id + "_" + sig, notes: "时钟树自动保留",
        direction: "Alternate", pull: "None", speed: "High", output_type: "PushPull",
        requirement_id: null, remap_group: null, locked: false,
      };
    });
  }
}

async function editGraph(field: string, value: ClockValue) {
  if (field === "hse_enabled") return requestToggleHse(Boolean(value));
  try {
    const next = await backend.editClockNode(project.value, field, value);
    await store.commitProjectMutation("修改时钟参数 " + field, p => applyConfig(p, next));
  } catch (err) {
    store.notify(String(err), "error");
  }
}

async function toggleClockLock(name: string) {
  await store.commitProjectMutation(`切换时钟节点 ${name} 锁定`, (proj) => {
    const arr = proj.clock_config.locked_nodes;
    const idx = arr.indexOf(name);
    if (idx >= 0) arr.splice(idx, 1);
    else arr.push(name);
  });
}

async function updateClockField<K extends keyof ClockConfig>(field: K, value: ClockConfig[K]) {
  await store.commitProjectMutation(`修改时钟参数 ${String(field)}`, (proj) => {
    (proj.clock_config[field] as ClockConfig[K]) = value;
  });
}

/** Typing directly into SYSCLK or HCLK auto-solves just like STM32CubeMX! */
async function solveForTargetFreq(targetSysclk: number) {
  if (!Number.isFinite(targetSysclk) || targetSysclk <= 0) return;
  const spec = device.value.clock_spec;
  if (!spec && !graph.value) return;
  const clamped = graph.value || !spec ? targetSysclk : Math.min(targetSysclk, spec.max_sysclk_mhz);
  const probeProj: ProjectFile = JSON.parse(JSON.stringify(project.value));
  probeProj.clock_config.target_sysclk_mhz = clamped;
  try {
    const res = await backend.autoSolveClock(probeProj, requireUsb.value);
    if (res.found) {
      await store.commitProjectMutation(`目标主频自动求解 (${res.actual_sysclk_mhz} MHz)`, (proj) => {
        applyConfig(proj, res.config);
        proj.clock_config.target_sysclk_mhz = clamped;
      });
      store.notify(`${graph.value?.system ?? "试算 SYSCLK"} = ${res.actual_sysclk_mhz} MHz`, "success");
    } else {
      store.notify(res.message, "error");
    }
  } catch (err) {
    store.notify(String(err), "error");
  }
}

async function resetClockToDefault() {
  const spec = device.value.clock_spec;
  if (graph.value) {
    const reset = graph.value.reset;
    await store.commitProjectMutation("重置时钟树", p => applyConfig(p, reset));
    return;
  }
  if (!spec) return;
  const probeProj: ProjectFile = JSON.parse(JSON.stringify(project.value));
  probeProj.clock_config.target_sysclk_mhz = spec.max_sysclk_mhz;
  probeProj.clock_config.locked_nodes = [];
  const res = await backend.autoSolveClock(probeProj, false);
  if (res.found) {
    await store.commitProjectMutation("重置时钟树为默认合法配置", (proj) => {
      applyConfig(proj, res.config);
    });
    store.notify("已重置为默认合法时钟配置", "success");
  }
}

async function requestToggleHse(enable: boolean) {
  const spec = device.value.clock_spec;
  if (!spec) return;

  if (enable) {
    const conflicts: string[] = [];
    let firstConflictPin: string | null = null;
    let hasLocked = false;

    for (const pid of spec.hse_pins) {
      const a = project.value.pin_assignments[pid];
      if (a && (a.signal || a.locked || a.category !== "idle") && !(a.category === "crystal" && a.peripheral_instance === "OSC_HSE")) {
        if (!firstConflictPin) firstConflictPin = pid;
        if (a.locked) hasLocked = true;
        conflicts.push(
          `引脚 ${pid} 已被 ${a.peripheral_instance || "GPIO"}.${a.signal} (网络: ${a.net_name || "未命名"})${a.locked ? " [已锁定]" : ""} 占用`
        );
      }
    }

    if (conflicts.length > 0) {
      hseConflictModal.value = {
        conflicts,
        conflictPinId: firstConflictPin,
        hasLockedConflict: hasLocked,
      };
      return;
    }

    await commitEnableHse();
  } else {
    const affected = clockEval.value?.affected_if_hse_disabled || [];
    if (affected.length > 0) {
      hseDisableModal.value = { affected };
      return;
    }
    await confirmDisableHse();
  }
}

async function commitEnableHse() {
  const spec = device.value.clock_spec;
  if (!spec) return;
  await store.commitProjectMutation("启用外部主晶振 HSE 并占用晶振引脚", (proj) => {
    proj.clock_config.hse_enabled = true;
    spec.hse_pins.forEach((pid, idx) => {
      if (proj.pin_assignments[pid]?.locked) return;
      const sig = idx === 0 ? "OSC_IN" : "OSC_OUT";
      proj.pin_assignments[pid] = {
        pin_id: pid,
        signal: sig,
        peripheral_instance: "OSC_HSE",
        peripheral_type: "OSC",
        requirement_id: proj.requirements.find((r) => r.peripheral_type === "OSC")?.id || null,
        category: "crystal",
        remap_group: null,
        net_name: `HSE_${sig}`,
        direction: "Alternate",
        pull: "None",
        speed: "High",
        output_type: "PushPull",
        notes: "时钟树自动保留",
        locked: false,
      };
    });
  });
  store.notify("已启用 HSE 并同步占用晶振引脚（可 Ctrl+Z 撤销）", "success");
}

async function forceEnableHseCrossPage() {
  hseConflictModal.value = null;
  await commitEnableHse();
}

function jumpToConflictPin() {
  const pid = hseConflictModal.value?.conflictPinId || null;
  hseConflictModal.value = null;
  store.activeEditorTab = "pins";
  if (pid) store.selectedPinId = pid;
}

async function confirmDisableHse() {
  const spec = device.value.clock_spec;
  hseDisableModal.value = null;
  if (graph.value) {
    try {
      const next = await backend.editClockNode(project.value, "hse_enabled", false);
      await store.commitProjectMutation("关闭 HSE", p => applyConfig(p, next));
    } catch (err) {
      store.notify(String(err), "error");
    }
    return;
  }
  await store.commitProjectMutation("关闭外部主晶振 HSE 并释放晶振引脚", (proj) => {
    proj.clock_config.hse_enabled = false;
    if (proj.clock_config.pll_source === "HSE") proj.clock_config.pll_source = "HSI";
    if (proj.clock_config.sysclk_source === "HSE") proj.clock_config.sysclk_source = "HSI";
    if (proj.clock_config.rtc_source === "HSE_RTC") proj.clock_config.rtc_source = "LSI";
    if (spec) {
      for (const pid of spec.hse_pins) {
        const a = proj.pin_assignments[pid];
        if (a && a.peripheral_instance === "OSC_HSE" && !a.locked) {
          delete proj.pin_assignments[pid];
        }
      }
    }
  });
  store.notify("已关闭 HSE 并释放晶振引脚（可 Ctrl+Z 撤销）");
}

async function runClockAutoSolve() {
  try {
    solveModal.value = await backend.autoSolveClock(project.value, requireUsb.value);
  } catch (err) {
    store.notify(`时钟求解失败: ${String(err)}`, "error");
  }
}

async function applyClockSolve() {
  if (!solveModal.value?.found) return;
  const nextCfg = solveModal.value.config;
  solveModal.value = null;
  await store.commitProjectMutation("应用自动计算时钟方案", (proj) => {
    applyConfig(proj, nextCfg);
  });
  store.notify("已应用时钟树自动求解结果", "success");
}

defineExpose({ runClockAutoSolve });
</script>

<style scoped src="./clock-schematic.css"></style>
<style scoped>
.model-note {
  position: absolute;
  right: 16px;
  top: 12px;
  color: #92400e;
  font-size: 12px;
}

.cubemx-clock-page {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: #edf1f7;
  overflow: hidden;
}

.unverified-banner {
  margin: 24px auto;
  max-width: 680px;
  background: #fffbeb;
  border: 1px solid #fde68a;
  color: #92400e;
  border-radius: var(--radius-lg);
  padding: 18px 22px;
  display: flex;
  gap: 14px;
  align-items: flex-start;
}

.unverified-banner p {
  margin: 6px 0 0;
  line-height: 1.6;
}

.cmx-toolbar {
  height: 40px;
  padding: 0 14px;
  background: #ffffff;
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
}

.tb-group {
  display: flex;
  align-items: center;
  gap: 6px;
}

.tb-sep {
  width: 1px;
  height: 18px;
  background: var(--border);
  margin: 0 4px;
}

.btn-resolve {
  background: #e2e8f0;
  border-color: #cbd5e1;
  color: #334155;
  font-weight: 500;
}

.btn-resolve:hover {
  background: #cbd5e1;
}

.btn-resolve-alert {
  background: #dc2626;
  border-color: #b91c1c;
  color: #fff;
  font-weight: 600;
}

.btn-resolve-alert:hover {
  background: #b91c1c;
}

.usb-chk {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--text-secondary);
  margin-left: 6px;
  cursor: pointer;
}

.path-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  color: #1e40af;
  padding: 2px 8px;
  border-radius: 999px;
}

.pill-x {
  border: none;
  background: transparent;
  padding: 0 2px;
  color: #1e40af;
  font-size: 14px;
}

.zoom-lbl {
  font-size: 11.5px;
  min-width: 38px;
  text-align: center;
  color: var(--text-secondary);
}

.cmx-viewport {
  flex: 1;
  overflow: auto;
  padding: 16px;
  display: flex;
  justify-content: flex-start;
  align-items: flex-start;
}

.clock-issues-bar {
  background: #ffffff;
  border-top: 1px solid var(--border);
  padding: 7px 14px;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  max-height: 86px;
  overflow: auto;
  flex-shrink: 0;
}

.clk-issue-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 4px;
  font-size: 12px;
  cursor: pointer;
}

.clk-issue-chip.error {
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #991b1b;
}

.clk-issue-chip.warning {
  background: #fff7ed;
  border: 1px solid #fed7aa;
  color: #9a3412;
}

.conflict-ul {
  background: #fef2f2;
  border: 1px solid #fecaca;
  border-radius: var(--radius-md);
  padding: 10px 14px 10px 26px;
  color: #991b1b;
  font-size: 12.5px;
}

.solve-changes {
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 10px 12px;
}
</style>
