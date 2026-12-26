<template>
  <div class="selector-page">
    <!-- Top Header -->
    <header class="selector-topbar">
      <div class="top-left">
        <template v-if="store.selectorMode === 'create'">
          <button class="btn-ghost btn-sm" @click="goBack">
            <ArrowLeft :size="15" />
            <span>返回首页</span>
          </button>
          <span class="step-pill active">选择器件</span>
          <span class="draft-tag">保存时再指定文件名与路径</span>
        </template>
        <template v-else>
          <span class="step-pill active">
            {{ store.selectorMode === "save-as-replace" ? "另存为并更换器件" : "更换器件" }}
          </span>
          <span class="draft-tag">当前：{{ store.project?.name }} ({{ store.fullPartNumber }})</span>
          <label class="inherit-chk">
            <input v-model="inheritRequirements" type="checkbox" />
            <span>继承需求</span>
          </label>
          <label class="inherit-chk">
            <input v-model="inheritAssignments" type="checkbox" />
            <span>继承引脚配置</span>
          </label>
        </template>
      </div>

      <!-- Category Tabs -->
      <div class="cat-tabs">
        <button
          v-for="tab in categoryTabs"
          :key="tab.value"
          class="cat-tab"
          :class="{ active: store.draft.category === tab.value }"
          @click="store.draft.category = tab.value"
        >
          {{ tab.label }}
          <span class="count-chip">{{ countByCat(tab.value) }}</span>
        </button>
      </div>
    </header>

    <!-- Search & Action Strip -->
    <div class="search-strip">
      <div class="search-box">
        <Search :size="15" class="search-ic" />
        <input
          v-model="store.draft.searchQuery"
          type="text"
          placeholder="已知型号可直接搜索，如 STM32H743、CH32V307、MIMXRT1062、ESP32-S3..."
        />
        <button
          v-if="store.draft.searchQuery"
          class="btn-ghost btn-sm"
          @click="store.draft.searchQuery = ''"
        >
          清空
        </button>
      </div>

      <button
        :class="{ 'btn-primary': store.draft.filtersExpanded }"
        @click="store.draft.filtersExpanded = !store.draft.filtersExpanded"
      >
        <SlidersHorizontal :size="14" />
        <span>{{ store.draft.filtersExpanded ? "收起筛选条件" : "展开按需求筛选" }}</span>
        <span v-if="store.draft.requirements.length" class="req-pill">
          {{ store.draft.requirements.length }} 项需求
        </span>
      </button>

      <select class="tpl-select" @change="applyTemplate($event)">
        <option value="">载入需求模板...</option>
        <option v-for="tpl in store.templates" :key="tpl.id" :value="tpl.id">
          {{ tpl.name }}
        </option>
      </select>

      <button
        v-if="store.draft.requirements.length > 0"
        class="btn-sm"
        @click="openRelaxationPreview"
      >
        <Sparkles :size="14" />
        <span>显示接近要求的器件</span>
      </button>
    </div>

    <!-- Main Body -->
    <div class="selector-body" :class="{ 'with-filters': store.draft.filtersExpanded }">
      <!-- Left Filter & Requirement Panel -->
      <aside v-if="store.draft.filtersExpanded" class="filter-sidebar">
        <div class="filter-section">
          <div class="section-head">
            <span>外设需求 ({{ store.draft.requirements.length }})</span>
            <div class="head-ops">
              <button class="btn-sm btn-primary" @click="showAddReqModal = true">
                <Plus :size="13" />
                <span>添加外设</span>
              </button>
              <button
                v-if="store.draft.requirements.length > 0"
                class="btn-sm"
                title="将当前需求保存为模板"
                @click="openSaveTemplate"
              >
                保存模板
              </button>
            </div>
          </div>

          <div v-if="store.draft.requirements.length === 0" class="mini-empty">
            尚未添加外设需求，可点击「添加外设」或直接载入「NanoKVM（示例需求）」模板。
          </div>

          <div v-else class="req-list">
            <div v-for="r in store.draft.requirements" :key="r.id" class="req-card">
              <div class="req-top">
                <strong>{{ r.purpose }}</strong>
                <span class="badge" :class="'badge-' + r.priority">
                  {{ PRIORITY_LABEL[r.priority] }}
                </span>
                <button class="icon-x" title="删除需求" @click="removeRequirement(r.id)">
                  <X :size="13" />
                </button>
              </div>
              <div class="req-sub">
                <span class="mono">{{ r.peripheral_type }}</span>
                <span>× {{ r.count }}</span>
                <span>· {{ r.mode }}</span>
              </div>
            </div>
          </div>
        </div>

        <div class="filter-section">
          <div class="section-head">
            <span>硬件规格筛选</span>
            <button class="btn-ghost btn-sm" @click="resetAttrFilters">重置</button>
          </div>
          <div class="attr-grid">
            <label>
              <span>厂商</span>
              <select v-model="store.draft.vendorFilter">
                <option value="">全部厂商</option>
                <option v-for="v in uniqueVendors" :key="v" :value="v">{{ v }}</option>
              </select>
            </label>
            <label>
              <span>系列</span>
              <select v-model="store.draft.seriesFilter">
                <option value="">全部系列</option>
                <option v-for="s in uniqueSeries" :key="s" :value="s">{{ s }}</option>
              </select>
            </label>
            <label>
              <span>内核</span>
              <select v-model="store.draft.coreFilter">
                <option value="">全部内核</option>
                <option v-for="c in uniqueCores" :key="c" :value="c">{{ c }}</option>
              </select>
            </label>
            <label>
              <span>封装类型</span>
              <select v-model="store.draft.packageFilter">
                <option value="">全部封装</option>
                <option value="LQFP">LQFP</option>
                <option value="QFN">QFN / DFN</option>
                <option value="BGA">BGA / WLCSP</option>
                <option value="DUAL">TSSOP / SOP / DIP</option>
                <option value="MODULE_CASTELLATED">邮票孔模组</option>
              </select>
            </label>
            <label>
              <span>最少引脚数</span>
              <input v-model.number="store.draft.minPins" type="number" min="0" placeholder="如 48" />
            </label>
            <label>
              <span>工作电压</span>
              <select v-model="store.draft.voltageFilter">
                <option value="">不限</option>
                <option value="1.8">支持 1.8V</option>
                <option value="3.3">支持 3.3V</option>
                <option value="5.0">支持 5.0V</option>
              </select>
            </label>
            <label>
              <span>最少 Flash (KB)</span>
              <input v-model.number="store.draft.minFlashKb" type="number" min="0" placeholder="如 256" />
            </label>
            <label>
              <span>最少 RAM (KB)</span>
              <input v-model.number="store.draft.minRamKb" type="number" min="0" placeholder="如 64" />
            </label>
          </div>

          <div class="sub-filter-title">硬件外设筛选（最少数量）</div>
          <div class="periph-filter-grid">
            <label>
              <span>USB HS</span>
              <select v-model.number="store.draft.periphFilters.usbHsMin">
                <option :value="0">不限</option>
                <option :value="1">≥ 1</option>
                <option :value="2">≥ 2</option>
              </select>
            </label>
            <label>
              <span>USB FS</span>
              <select v-model.number="store.draft.periphFilters.usbFsMin">
                <option :value="0">不限</option>
                <option :value="1">≥ 1</option>
              </select>
            </label>
            <label>
              <span>Ethernet</span>
              <select v-model.number="store.draft.periphFilters.ethMin">
                <option :value="0">不限</option>
                <option :value="1">≥ 1 (RMII)</option>
              </select>
            </label>
            <label>
              <span>SDIO</span>
              <select v-model.number="store.draft.periphFilters.sdioMin">
                <option :value="0">不限</option>
                <option :value="1">≥ 1</option>
              </select>
            </label>
            <label>
              <span>UART</span>
              <input v-model.number="store.draft.periphFilters.uartMin" type="number" min="0" max="12" />
            </label>
            <label>
              <span>I²C</span>
              <input v-model.number="store.draft.periphFilters.i2cMin" type="number" min="0" max="8" />
            </label>
            <label>
              <span>SPI</span>
              <input v-model.number="store.draft.periphFilters.spiMin" type="number" min="0" max="8" />
            </label>
            <label>
              <span>PWM 定时器</span>
              <input v-model.number="store.draft.periphFilters.pwmMin" type="number" min="0" max="8" />
            </label>
          </div>
          <label class="phy-chk">
            <input v-model="store.draft.periphFilters.usbHsBuiltinPhy" type="checkbox" />
            <span>USB HS 要求内置高速 PHY</span>
          </label>
        </div>
      </aside>

      <!-- Right Table + Bottom Detail Pane -->
      <section class="selector-main">
        <!-- Candidate Table -->
        <div class="table-pane">
          <div v-if="filteredDevices.length === 0" class="no-match-box">
            <div>当前筛选条件下没有候选器件。</div>
            <div style="display: flex; gap: 8px; margin-top: 10px">
              <button @click="resetAttrFilters">重置属性筛选</button>
              <button
                v-if="store.draft.requirements.length > 0"
                class="btn-primary"
                @click="openRelaxationPreview"
              >
                显示接近要求的器件
              </button>
            </div>
          </div>

          <table v-else class="cand-table">
            <thead>
              <tr>
                <th style="width: 38px; text-align: center">对比</th>
                <th>完整型号</th>
                <th>厂商</th>
                <th>封装 / 模组规格</th>
                <th>存储容量</th>
                <th style="width: 110px">预计剩余 GPIO</th>
                <th style="width: 120px">匹配状态</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="dev in pagedDevices"
                :key="dev.id"
                :class="{ selected: store.draft.selectedDeviceId === dev.id }"
                @click="selectDevice(dev)"
                @dblclick="handleRowDblClick(dev)"
              >
                <td style="text-align: center" @click.stop>
                  <input
                    type="checkbox"
                    :checked="store.draft.compareIds.includes(dev.id)"
                    :disabled="!store.draft.compareIds.includes(dev.id) && store.draft.compareIds.length >= 4"
                    @change="toggleCompare(dev.id)"
                  />
                </td>
                <td>
                  <div class="part-cell">
                    <span class="mono fw-600">{{ displayPartName(dev) }}</span>
                    <span v-if="dev.variants.length > 0 && !store.draft.selectedVariants[dev.id]" class="need-spec">
                      需选规格
                    </span>
                  </div>
                  <div class="sub-cell">{{ dev.core }} · {{ dev.max_freq_mhz }}MHz</div>
                </td>
                <td>{{ dev.vendor }}</td>
                <td>{{ dev.package_name }}</td>
                <td class="mono" style="font-size: 12px">{{ displayStorage(dev) }}</td>
                <td class="mono">
                  <template v-if="evalOf(dev.id)">
                    {{ evalOf(dev.id)!.estimated_remaining_gpio }} / {{ evalOf(dev.id)!.total_available_gpio }}
                  </template>
                  <template v-else>—</template>
                </td>
                <td>
                  <span
                    v-if="evalOf(dev.id)"
                    class="badge"
                    :class="'badge-' + evalOf(dev.id)!.status"
                  >
                    {{ MATCH_STATUS_LABEL[evalOf(dev.id)!.status] }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>

          <div v-if="filteredDevices.length > 0" class="list-pager">
            <span>
              当前显示 <strong>{{ pagedDevices.length }}</strong> / {{ filteredDevices.length }} 颗匹配器件
            </span>
            <div v-if="pagedDevices.length < filteredDevices.length" class="pager-actions">
              <button class="btn-sm" @click="visibleLimit += 200">加载更多 (+200)</button>
              <button
                v-if="filteredDevices.length <= 1000"
                class="btn-sm btn-ghost"
                @click="visibleLimit = filteredDevices.length"
              >
                显示全部
              </button>
            </div>
          </div>
        </div>

        <!-- Bottom Detail Pane -->
        <div class="detail-pane">
          <div v-if="!selectedDevice" class="detail-empty">
            在上方列表中单选一个器件，即可查看详细参数、模组规格占用、逐项需求验证与数据来源。
          </div>

          <div v-else class="detail-grid">
            <!-- Left: Device Params & Module Variant Selection -->
            <div class="detail-col">
              <div class="detail-title-row">
                <h3 class="mono">{{ displayPartName(selectedDevice) }}</h3>
                <span
                  v-if="selectedEval"
                  class="badge"
                  :class="'badge-' + selectedEval.status"
                >
                  {{ MATCH_STATUS_LABEL[selectedEval.status] }}
                </span>
              </div>
              <p class="detail-summary">{{ selectedDevice.summary }}</p>

              <!-- Module Variant Picker (Section 4) -->
              <div v-if="selectedDevice.variants.length > 0" class="variant-box">
                <div class="variant-label">
                  <span>选择具体存储规格 <span class="req">*</span></span>
                  <span v-if="!selectedVariant" class="warn-txt">尚未确定规格</span>
                </div>
                <div class="variant-chips">
                  <button
                    v-for="v in selectedDevice.variants"
                    :key="v.id"
                    class="btn-sm"
                    :class="{ 'btn-primary': store.draft.selectedVariants[selectedDevice.id] === v.id }"
                    @click="selectVariant(selectedDevice.id, v.id)"
                  >
                    {{ v.id }}
                  </button>
                </div>
                <div v-if="selectedVariant" class="variant-info">
                  <div><strong>{{ selectedVariant.name }}</strong></div>
                  <div class="mono" style="margin-top: 3px">
                    内部 MCU: {{ selectedDevice.internal_mcu }} ·
                    {{ formatStorage(selectedVariant.flash_kb, selectedVariant.ram_kb, selectedVariant.psram_kb) }}
                  </div>
                  <div v-if="selectedDetail" style="margin-top: 4px; color: var(--text-secondary)">
                    可用焊盘: {{ selectedDetail.pins.filter((p) => !p.unrouted && !p.internal_use && !isVariantOccupied(p.id)).length }} ·
                    内部占用: {{ selectedDetail.pins.filter((p) => p.internal_use || isVariantOccupied(p.id)).length }} ·
                    未引出: {{ selectedDetail.pins.filter((p) => p.unrouted && !p.internal_use).length }}
                  </div>
                  <ul v-if="selectedVariant.notes.length" class="mini-notes">
                    <li v-for="(n, i) in selectedVariant.notes" :key="i">{{ n }}</li>
                  </ul>
                </div>
              </div>

              <div class="spec-kvs">
                <div><span>内核</span><strong>{{ selectedDevice.core }} ({{ selectedDevice.max_freq_mhz }} MHz)</strong></div>
                <div><span>供电电压</span><strong>{{ selectedDevice.voltage_min }}V ~ {{ selectedDevice.voltage_max }}V</strong></div>
                <div><span>封装</span><strong>{{ selectedDevice.package_name }}</strong></div>
                <div><span>数据来源</span><strong>{{ selectedDevice.data_source }}</strong></div>
              </div>

              <div class="cov-row">
                <span>库覆盖度：</span>
                <span class="badge" :class="'badge-' + selectedDevice.coverage.package">封装: {{ COVERAGE_LABEL[selectedDevice.coverage.package] }}</span>
                <span class="badge" :class="'badge-' + selectedDevice.coverage.pins">引脚: {{ COVERAGE_LABEL[selectedDevice.coverage.pins] }}</span>
                <span class="badge" :class="'badge-' + selectedDevice.coverage.conflict_rules">冲突: {{ COVERAGE_LABEL[selectedDevice.coverage.conflict_rules] }}</span>
                <span class="badge" :class="'badge-' + (selectedDevice.coverage.clock_model === 'generic' && selectedDevice.coverage.clock_tree === 'full' ? 'partial' : selectedDevice.coverage.clock_tree)">时钟: {{ clockCoverageLabel(selectedDevice.coverage) }}</span>
              </div>
            </div>

            <!-- Right: Item-by-item Verification & Limitations -->
            <div class="detail-col">
              <div class="col-title">逐项验证结果与限制</div>
              <div v-if="selectedEval" class="eval-summary-banner" :class="selectedEval.status">
                {{ selectedEval.summary }}
              </div>

              <div v-if="selectedEval && selectedEval.item_results.length > 0" class="verify-list">
                <div
                  v-for="item in selectedEval.item_results"
                  :key="item.requirement_id"
                  class="verify-row"
                >
                  <span class="badge" :class="'badge-' + item.status">
                    {{ item.status === "ok" ? "通过" : item.status === "limitation" ? "受限" : "未满足" }}
                  </span>
                  <div class="verify-text">
                    <strong>{{ item.purpose }}</strong>
                    <span class="priority-tag">[{{ PRIORITY_LABEL[item.priority] }}]</span>
                    <div class="verify-msg">{{ item.message }}</div>
                  </div>
                </div>
              </div>

              <div v-if="selectedDetail && selectedDetail.restrictions.length > 0" class="restrict-box">
                <div class="sub-h">器件限制说明</div>
                <ul>
                  <li v-for="(r, i) in selectedDetail.restrictions" :key="i">{{ r }}</li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>

    <!-- Bottom Footer -->
    <footer class="selector-footer">
      <div class="footer-left">
        <button @click="goBack">
          <ArrowLeft :size="15" />
          <span>{{ store.selectorMode === "create" ? "返回首页" : "取消更换" }}</span>
        </button>
        <button
          :disabled="store.draft.compareIds.length < 2"
          @click="openCompareModal"
        >
          <Columns3 :size="15" />
          <span>器件对比 ({{ store.draft.compareIds.length }}/4)</span>
        </button>
      </div>

      <div class="footer-right">
        <span v-if="missingReason" class="missing-hint">
          <AlertCircle :size="14" />
          <span>{{ missingReason }}</span>
        </span>
        <button
          class="btn-primary"
          :disabled="Boolean(missingReason) || busy"
          @click="handleConfirm"
        >
          <span>{{ confirmButtonLabel }}</span>
          <ArrowRight :size="15" />
        </button>
      </div>
    </footer>

    <!-- Add Peripheral Requirement Modal -->
    <div v-if="showAddReqModal" class="modal-backdrop">
      <div class="modal-card" style="width: 480px">
        <div class="modal-header">
          <h3>添加外设需求</h3>
          <button class="btn-ghost btn-sm" @click="showAddReqModal = false"><X :size="15" /></button>
        </div>
        <div class="modal-body">
          <div class="m-field">
            <label>用途名称 *</label>
            <input v-model="newReq.purpose" type="text" placeholder="例如：HDMI 采集卡 / PC 虚拟键鼠" />
          </div>
          <div class="m-row">
            <div class="m-field" style="flex: 2">
              <label>外设类型</label>
              <select v-model="newReq.peripheral_type" @change="onReqTypeChange">
                <option v-for="opt in PERIPHERAL_TYPE_OPTIONS" :key="opt.value" :value="opt.value">
                  {{ opt.label }}
                </option>
              </select>
            </div>
            <div class="m-field" style="flex: 1">
              <label>数量 / 通道数</label>
              <input v-model.number="newReq.count" type="number" min="1" max="32" />
            </div>
          </div>
          <div class="m-field">
            <label>工作模式描述</label>
            <input v-model="newReq.mode" type="text" placeholder="例如：Host · 内置 PHY / 100M RMII / 4 位" />
          </div>
          <div class="m-field">
            <label>约束参数（按需勾选）</label>
            <div class="param-chips">
              <label v-for="p in availableParamsForType(newReq.peripheral_type)" :key="p.key" class="param-chip">
                <input
                  type="checkbox"
                  :checked="newReq.params.includes(p.key)"
                  @change="toggleNewReqParam(p.key)"
                />
                <span>{{ p.label }}</span>
              </label>
            </div>
          </div>
          <div class="m-field">
            <label>优先级</label>
            <select v-model="newReq.priority">
              <option value="must">必须（决定器件是否可行）</option>
              <option value="prefer">优先（影响候选排序）</option>
              <option value="optional">可选（展示额外能力）</option>
            </select>
          </div>
        </div>
        <div class="modal-footer">
          <button @click="showAddReqModal = false">取消</button>
          <button class="btn-primary" :disabled="!newReq.purpose.trim()" @click="addRequirement">
            添加到需求列表
          </button>
        </div>
      </div>
    </div>

    <!-- Compare Modal (up to 4 devices, "仅显示差异" toggle) -->
    <div v-if="showCompareModal" class="modal-backdrop">
      <div class="modal-card" style="width: 920px">
        <div class="modal-header">
          <div style="display: flex; align-items: center; gap: 14px">
            <h3>器件参数对比 ({{ compareDevices.length }}/4)</h3>
            <label style="display: flex; align-items: center; gap: 6px; font-size: 12.5px; cursor: pointer">
              <input v-model="onlyShowDiff" type="checkbox" />
              <span>仅显示差异</span>
            </label>
          </div>
          <button class="btn-ghost btn-sm" @click="showCompareModal = false"><X :size="15" /></button>
        </div>
        <div class="modal-body">
          <table class="compare-table">
            <thead>
              <tr>
                <th style="width: 150px">对比项</th>
                <th v-for="d in compareDevices" :key="d.id" class="mono">
                  {{ displayPartName(d) }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in visibleCompareRows" :key="row.label">
                <td class="row-label">{{ row.label }}</td>
                <td v-for="(val, idx) in row.values" :key="idx">{{ val }}</td>
              </tr>
            </tbody>
          </table>

          <div v-if="filteredDevices.length > 0" class="list-pager">
            <span>
              当前显示 <strong>{{ pagedDevices.length }}</strong> / {{ filteredDevices.length }} 颗匹配器件
            </span>
            <div v-if="pagedDevices.length < filteredDevices.length" class="pager-actions">
              <button class="btn-sm" @click="visibleLimit += 200">加载更多 (+200)</button>
              <button
                v-if="filteredDevices.length <= 1000"
                class="btn-sm btn-ghost"
                @click="visibleLimit = filteredDevices.length"
              >
                显示全部
              </button>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button @click="showCompareModal = false">关闭</button>
        </div>
      </div>
    </div>

    <!-- Near-Match Relaxation Modal (Section 3) -->
    <div v-if="showRelaxModal" class="modal-backdrop">
      <div class="modal-card" style="width: 640px">
        <div class="modal-header">
          <h3>接近要求的器件 · 需求放宽预览</h3>
          <button class="btn-ghost btn-sm" @click="showRelaxModal = false"><X :size="15" /></button>
        </div>
        <div class="modal-body">
          <p style="margin-top: 0; color: var(--text-secondary)">
            以下预览放宽单条约束后可解锁的候选器件。仅在您点击「确认应用此调整」后才会更新原始需求清单。
          </p>
          <div v-if="relaxOptions.length === 0" class="mini-empty">
            暂无可建议的自动放宽项，您可手动调整左侧外设需求或优先级。
          </div>
          <div v-else class="relax-list">
            <div v-for="opt in relaxOptions" :key="opt.id" class="relax-card">
              <div class="relax-head">
                <strong>{{ opt.title }}</strong>
                <span class="badge badge-ok">
                  可行器件 {{ opt.matching_devices.length }} 款 (+{{ opt.improved_count }})
                </span>
              </div>
              <p class="relax-desc">{{ opt.description }}</p>
              <div class="relax-devs">
                候选：
                <span v-for="m in opt.matching_devices" :key="m" class="part-pill mono">{{ m }}</span>
              </div>
              <div style="margin-top: 10px; display: flex; justify-content: flex-end">
                <button class="btn-sm btn-primary" @click="applyRelaxation(opt)">
                  确认应用此调整
                </button>
              </div>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button @click="showRelaxModal = false">关闭（保持原需求）</button>
        </div>
      </div>
    </div>

    <!-- Confirm Create with Unresolved Requirements Modal -->
    <div v-if="showUnresolvedWarn" class="modal-backdrop">
      <div class="modal-card" style="width: 500px">
        <div class="modal-header">
          <h3>存在未完全满足的需求</h3>
        </div>
        <div class="modal-body">
          <p style="margin-top: 0">
            所选器件 <strong class="mono">{{ selectedDevice ? displayPartName(selectedDevice) : "" }}</strong>
            当前匹配状态为
            <span v-if="selectedEval" class="badge" :class="'badge-' + selectedEval.status">
              {{ MATCH_STATUS_LABEL[selectedEval.status] }}
            </span>。
          </p>
          <p style="color: var(--text-secondary)">
            {{ selectedEval?.summary }}
          </p>
          <p style="color: var(--text-muted); font-size: 12px; margin-bottom: 0">
            仍可继续创建方案，未解决的需求问题将被带入编辑器并在底部问题面板中持续提示。
          </p>
        </div>
        <div class="modal-footer">
          <button @click="showUnresolvedWarn = false">返回调整</button>
          <button class="btn-primary" @click="doCreateProject">仍要创建方案</button>
        </div>
      </div>
    </div>

    <!-- Device Replacement / Save-As-Replace Migration Preview Modal (Section 6) -->
    <div v-if="migrationPreview" class="modal-backdrop">
      <div class="modal-card" style="width: 780px">
        <div class="modal-header">
          <h3>
            {{ store.selectorMode === "save-as-replace" ? "另存为并更换器件 · 迁移预览" : "更换器件 · 迁移预览" }}
          </h3>
          <button class="btn-ghost btn-sm" @click="migrationPreview = null"><X :size="15" /></button>
        </div>
        <div class="modal-body">
          <div class="mig-banner">
            <span>{{ store.fullPartNumber }}</span>
            <ArrowRight :size="15" />
            <strong class="mono">{{ migrationPreview.target_part_number }}</strong>
            <span class="mig-note">（按用途与信号语义核对映射，不盲目沿用同名引脚）</span>
          </div>

          <div class="mig-sections">
            <div class="mig-sec">
              <h4><span class="badge badge-ok">可保留 ({{ migrationPreview.preserved.length }})</span></h4>
              <div v-if="migrationPreview.preserved.length === 0" class="mini-empty">无</div>
              <div v-for="(m, i) in migrationPreview.preserved" :key="i" class="mig-item">
                <strong class="mono">{{ m.label }}</strong>
                <span>{{ m.detail }}</span>
              </div>
            </div>

            <div class="mig-sec">
              <h4><span class="badge badge-meets_required">需重分配 ({{ migrationPreview.needs_reassign.length }})</span></h4>
              <div v-if="migrationPreview.needs_reassign.length === 0" class="mini-empty">无</div>
              <div v-for="(m, i) in migrationPreview.needs_reassign" :key="i" class="mig-item">
                <strong class="mono">{{ m.label }}</strong>
                <span>{{ m.detail }}</span>
              </div>
            </div>

            <div class="mig-sec">
              <h4><span class="badge badge-error">目标不支持 ({{ migrationPreview.unsupported.length }})</span></h4>
              <div v-if="migrationPreview.unsupported.length === 0" class="mini-empty">无</div>
              <div v-for="(m, i) in migrationPreview.unsupported" :key="i" class="mig-item">
                <strong class="mono">{{ m.label }}</strong>
                <span>{{ m.detail }}</span>
              </div>
            </div>

            <div class="mig-sec">
              <h4><span class="badge badge-unverified">未验证 / 受限 ({{ migrationPreview.unverified.length }})</span></h4>
              <div v-if="migrationPreview.unverified.length === 0" class="mini-empty">无</div>
              <div v-for="(m, i) in migrationPreview.unverified" :key="i" class="mig-item">
                <strong class="mono">{{ m.label }}</strong>
                <span>{{ m.detail }}</span>
              </div>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button @click="migrationPreview = null">取消（恢复原方案）</button>
          <button class="btn-primary" @click="commitMigration">
            {{ store.selectorMode === "save-as-replace" ? "选择新文件位置并保存" : "确认迁移器件" }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Columns3,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-vue-next";
import { backend } from "@/api/backend";
import { useAppStore } from "@/stores/app";
import type {
  DeviceCategory,
  DeviceDefinition,
  DeviceEvaluation,
  DeviceSummary,
  MigrationPreview,
  Priority,
  RelaxationOption,
  Requirement,
} from "@/types/pinforge";
import {
  clockCoverageLabel,
  COVERAGE_LABEL,
  MATCH_STATUS_LABEL,
  PERIPHERAL_TYPE_OPTIONS,
  PRIORITY_LABEL,
  formatStorage,
} from "@/utils/labels";

const store = useAppStore();

const categoryTabs: { value: DeviceCategory; label: string }[] = [
  { value: "mcu_soc", label: "MCU / SoC" },
  { value: "module_core", label: "模组 / 核心板" },
  { value: "dev_board", label: "开发板" },
];

const busy = ref(false);
const visibleLimit = ref(100);
const selectedDetail = ref<DeviceDefinition | null>(null);
const compareDetailMap = ref<Record<string, DeviceDefinition>>({});
const showAddReqModal = ref(false);
const showCompareModal = ref(false);
const onlyShowDiff = ref(false);
const showRelaxModal = ref(false);
const relaxOptions = ref<RelaxationOption[]>([]);
const showUnresolvedWarn = ref(false);
const inheritRequirements = ref(true);
const inheritAssignments = ref(true);
const migrationPreview = ref<MigrationPreview | null>(null);

const newReq = reactive<{
  purpose: string;
  peripheral_type: string;
  count: number;
  mode: string;
  params: string[];
  priority: Priority;
}>({
  purpose: "",
  peripheral_type: "USB_HS",
  count: 1,
  mode: "Host · 内置 PHY",
  params: ["host", "builtin_phy"],
  priority: "must",
});

function availableParamsForType(t: string): { key: string; label: string }[] {
  switch (t) {
    case "USB_HS":
      return [
        { key: "host", label: "Host" },
        { key: "device", label: "Device" },
        { key: "builtin_phy", label: "内置 HS PHY" },
      ];
    case "USB_FS":
      return [
        { key: "host", label: "Host" },
        { key: "device", label: "Device" },
        { key: "builtin_phy", label: "内置 PHY" },
      ];
    case "ETH":
      return [
        { key: "rmii", label: "100M RMII" },
        { key: "100m", label: "100Mbps" },
      ];
    case "SDIO":
      return [
        { key: "4bit", label: "4 位数据" },
        { key: "1bit", label: "1 位数据" },
      ];
    case "UART":
      return [{ key: "tx_rx", label: "TX + RX" }];
    case "I2C":
      return [{ key: "master", label: "Master" }];
    case "SPI":
      return [{ key: "master", label: "Master" }];
    case "DEBUG":
      return [{ key: "swd", label: "SWD" }];
    case "OSC":
      return [{ key: "hse", label: "HSE 外部晶振" }];
    default:
      return [{ key: "bidirectional", label: "双向" }];
  }
}

function onReqTypeChange() {
  const found = PERIPHERAL_TYPE_OPTIONS.find((o) => o.value === newReq.peripheral_type);
  if (found) {
    newReq.mode = found.defaultMode;
    newReq.params = [...found.defaultParams];
  }
}

function toggleNewReqParam(key: string) {
  if (newReq.params.includes(key)) {
    newReq.params = newReq.params.filter((p) => p !== key);
  } else {
    newReq.params.push(key);
  }
}

async function addRequirement() {
  if (!newReq.purpose.trim()) return;
  const req: Requirement = {
    id: `req-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    purpose: newReq.purpose.trim(),
    peripheral_type: newReq.peripheral_type,
    count: Math.max(1, newReq.count || 1),
    mode: newReq.mode.trim() || newReq.peripheral_type,
    params: [...newReq.params],
    priority: newReq.priority,
  };
  store.draft.requirements.push(req);
  newReq.purpose = "";
  showAddReqModal.value = false;
  await store.evaluateSelectorCatalog();
}

async function removeRequirement(id: string) {
  store.draft.requirements = store.draft.requirements.filter((r) => r.id !== id);
  await store.evaluateSelectorCatalog();
}

async function applyTemplate(ev: Event) {
  const select = ev.target as HTMLSelectElement;
  const tplId = select.value;
  if (!tplId) return;
  const tpl = store.templates.find((t) => t.id === tplId);
  if (tpl) {
    store.draft.requirements = JSON.parse(JSON.stringify(tpl.requirements));
    store.draft.filtersExpanded = true;
    await store.evaluateSelectorCatalog();
    store.notify(`已载入需求模板「${tpl.name}」`, "success");
  }
  select.value = "";
}

async function openSaveTemplate() {
  const name = window.prompt("请输入新需求模板名称：", `${store.draft.name || "自定义"}需求模板`);
  if (!name?.trim()) return;
  try {
    store.templates = await backend.saveTemplate({
      id: `tpl-custom-${Date.now()}`,
      name: name.trim(),
      description: `包含 ${store.draft.requirements.length} 项外设需求`,
      builtin: false,
      requirements: JSON.parse(JSON.stringify(store.draft.requirements)),
    });
    store.notify("已保存需求模板", "success");
  } catch (err) {
    store.notify(String(err), "error");
  }
}

function resetAttrFilters() {
  store.draft.vendorFilter = "";
  store.draft.seriesFilter = "";
  store.draft.coreFilter = "";
  store.draft.packageFilter = "";
  store.draft.minPins = null;
  store.draft.minFlashKb = null;
  store.draft.minRamKb = null;
  store.draft.voltageFilter = "";
  store.draft.periphFilters = {
    usbHsMin: 0,
    usbHsBuiltinPhy: false,
    usbFsMin: 0,
    ethMin: 0,
    sdioMin: 0,
    uartMin: 0,
    i2cMin: 0,
    spiMin: 0,
    pwmMin: 0,
  };
}

const uniqueVendors = computed(() =>
  [...new Set(store.catalog.map((d) => d.vendor))].sort()
);
const uniqueSeries = computed(() => {
  const list = store.draft.vendorFilter
    ? store.catalog.filter((d) => d.vendor === store.draft.vendorFilter)
    : store.catalog;
  return [...new Set(list.map((d) => d.series))].sort();
});
const uniqueCores = computed(() =>
  [...new Set(store.catalog.map((d) => d.core))].sort()
);

function countByCat(cat: DeviceCategory): number {
  const q = store.draft.searchQuery.trim().toLowerCase();
  return store.catalog
    .filter((d) => d.category === cat)
    .filter((d) => {
      if (!q) return true;
      return (
        d.part_number.toLowerCase().includes(q) ||
        d.vendor.toLowerCase().includes(q) ||
        d.series.toLowerCase().includes(q) ||
        d.core.toLowerCase().includes(q) ||
        d.variants.some((v) => v.name.toLowerCase().includes(q))
      );
    }).length;
}

function evalOf(deviceId: string): DeviceEvaluation | undefined {
  return store.evaluations[deviceId];
}

const filteredDevices = computed<DeviceSummary[]>(() => {
  const q = store.draft.searchQuery.trim().toLowerCase();
  const statusRank: Record<string, number> = {
    full_match: 0,
    meets_required: 1,
    with_limitations: 2,
    unverified: 3,
    unsatisfiable: 4,
  };

  const pf = store.draft.periphFilters;
  const vf = store.draft.voltageFilter ? parseFloat(store.draft.voltageFilter) : null;

  return store.catalog
    .filter((d) => d.category === store.draft.category)
    .filter((d) => {
      if (!q) return true;
      return (
        d.part_number.toLowerCase().includes(q) ||
        d.vendor.toLowerCase().includes(q) ||
        d.series.toLowerCase().includes(q) ||
        d.core.toLowerCase().includes(q) ||
        (d.internal_mcu && d.internal_mcu.toLowerCase().includes(q)) ||
        d.variants.some((v) => v.name.toLowerCase().includes(q))
      );
    })
    .filter((d) => !store.draft.vendorFilter || d.vendor === store.draft.vendorFilter)
    .filter((d) => !store.draft.seriesFilter || d.series === store.draft.seriesFilter)
    .filter((d) => !store.draft.coreFilter || d.core === store.draft.coreFilter)
    .filter((d) => !store.draft.packageFilter || d.package_type === store.draft.packageFilter)
    .filter((d) => !store.draft.minPins || d.pin_count >= store.draft.minPins)
    .filter((d) => !store.draft.minFlashKb || d.flash_kb >= store.draft.minFlashKb)
    .filter((d) => !store.draft.minRamKb || d.ram_kb >= store.draft.minRamKb)
    .filter((d) => vf === null || (d.voltage_min <= vf && d.voltage_max >= vf))
    .filter((d) => {
      const pc = d.periph_counts;
      if (pf.usbHsMin > 0) {
        if (pc.usb_hs < pf.usbHsMin) return false;
        if (pf.usbHsBuiltinPhy && !pc.usb_hs_builtin_phy) return false;
      } else if (pf.usbHsBuiltinPhy && !pc.usb_hs_builtin_phy) {
        return false;
      }
      if (pf.usbFsMin > 0 && pc.usb_fs < pf.usbFsMin) return false;
      if (pf.ethMin > 0 && pc.eth_rmii < pf.ethMin) return false;
      if (pf.sdioMin > 0 && pc.sdio < pf.sdioMin) return false;
      if (pf.uartMin > 0 && pc.uart < pf.uartMin) return false;
      if (pf.i2cMin > 0 && pc.i2c < pf.i2cMin) return false;
      if (pf.spiMin > 0 && pc.spi < pf.spiMin) return false;
      if (pf.pwmMin > 0 && pc.pwm < pf.pwmMin) return false;
      return true;
    })
    .sort((a, b) => {
      const ea = evalOf(a.id);
      const eb = evalOf(b.id);
      const ra = ea ? statusRank[ea.status] ?? 9 : 9;
      const rb = eb ? statusRank[eb.status] ?? 9 : 9;
      if (ra !== rb) return ra - rb;
      const sd = (eb?.score ?? 0) - (ea?.score ?? 0);
      if (sd !== 0) return sd;
      return a.part_number.localeCompare(b.part_number);
    });
});

const pagedDevices = computed<DeviceSummary[]>(() =>
  filteredDevices.value.slice(0, visibleLimit.value)
);

watch(
  () => [
    store.draft.category,
    store.draft.searchQuery,
    store.draft.vendorFilter,
    store.draft.seriesFilter,
    store.draft.coreFilter,
    store.draft.packageFilter,
    store.draft.minPins,
    store.draft.minFlashKb,
    store.draft.minRamKb,
    store.draft.voltageFilter,
    JSON.stringify(store.draft.periphFilters),
  ],
  () => {
    visibleLimit.value = 100;
  }
);

const selectedDevice = computed<DeviceSummary | null>(() => {
  if (!store.draft.selectedDeviceId) return null;
  return store.catalog.find((d) => d.id === store.draft.selectedDeviceId) || null;
});

const selectedVariant = computed(() => {
  if (!selectedDevice.value) return null;
  const vid = store.draft.selectedVariants[selectedDevice.value.id];
  if (!vid) return null;
  return selectedDevice.value.variants.find((v) => v.id === vid) || null;
});

const selectedEval = computed(() =>
  selectedDevice.value ? evalOf(selectedDevice.value.id) || null : null
);

function isVariantOccupied(pinId: string): boolean {
  return Boolean(
    selectedVariant.value?.internal_occupied_pins.some((p) => p.pin_id === pinId)
  );
}

async function selectDevice(dev: DeviceSummary) {
  store.draft.selectedDeviceId = dev.id;
  const vid = store.draft.selectedVariants[dev.id] || null;
  selectedDetail.value = await store.ensureDeviceDetail(dev.id, vid);

  // If requirements exist and this device only received fast summary prefilter, run exact pin-level check on demand
  if (store.draft.requirements.length > 0) {
    const curEval = store.evaluations[dev.id];
    if (!curEval || curEval.item_results.length === 0) {
      try {
        const exact = await backend.evaluateSingleDevice(dev.id, vid, store.draft.requirements);
        store.evaluations[dev.id] = exact;
      } catch {
        // ignore transient error
      }
    }
  }
}

function handleRowDblClick(dev: DeviceSummary) {
  store.draft.selectedDeviceId = dev.id;
  if (dev.variants.length === 0 || store.draft.selectedVariants[dev.id]) {
    handleConfirm();
  }
}

async function selectVariant(deviceId: string, variantId: string) {
  store.draft.selectedVariants[deviceId] = variantId;
  selectedDetail.value = await store.ensureDeviceDetail(deviceId, variantId);
  await store.evaluateSelectorCatalog();
}

function displayPartName(dev: DeviceSummary): string {
  const vid = store.draft.selectedVariants[dev.id];
  return vid ? `${dev.part_number}-${vid}` : dev.part_number;
}

function displayStorage(dev: DeviceSummary): string {
  const vid = store.draft.selectedVariants[dev.id];
  const v = dev.variants.find((x) => x.id === vid);
  if (v) return formatStorage(v.flash_kb, v.ram_kb, v.psram_kb);
  return formatStorage(dev.flash_kb, dev.ram_kb, 0);
}

function toggleCompare(deviceId: string) {
  if (store.draft.compareIds.includes(deviceId)) {
    store.draft.compareIds = store.draft.compareIds.filter((id) => id !== deviceId);
  } else if (store.draft.compareIds.length < 4) {
    store.draft.compareIds.push(deviceId);
  }
}

async function openCompareModal() {
  if (store.draft.compareIds.length < 2) return;
  try {
    const details = await backend.getDevicesBatch(store.draft.compareIds);
    const map: Record<string, DeviceDefinition> = {};
    for (const d of details) map[d.id] = d;
    compareDetailMap.value = map;
  } catch {
    compareDetailMap.value = {};
  }
  showCompareModal.value = true;
}

const compareDevices = computed<DeviceSummary[]>(() =>
  store.draft.compareIds
    .map((id) => store.catalog.find((d) => d.id === id))
    .filter((d): d is DeviceSummary => Boolean(d))
);

const visibleCompareRows = computed(() => {
  const devs = compareDevices.value;
  const rows = [
    { label: "厂商", values: devs.map((d) => d.vendor) },
    { label: "系列", values: devs.map((d) => d.series) },
    { label: "内核", values: devs.map((d) => d.core) },
    { label: "最高主频", values: devs.map((d) => `${d.max_freq_mhz} MHz`) },
    { label: "封装 / 规格", values: devs.map((d) => d.package_name) },
    { label: "存储容量", values: devs.map((d) => displayStorage(d)) },
    { label: "供电电压", values: devs.map((d) => `${d.voltage_min}V ~ ${d.voltage_max}V`) },
    {
      label: "USB / ETH / SDIO",
      values: devs.map((d) => {
        const pc = d.periph_counts;
        const parts = [];
        if (pc.usb_hs) parts.push(`USB HS×${pc.usb_hs}${pc.usb_hs_builtin_phy ? "(内置PHY)" : "(ULPI)"}`);
        if (pc.usb_fs) parts.push(`USB FS×${pc.usb_fs}`);
        if (pc.eth_rmii) parts.push(`ETH×${pc.eth_rmii}`);
        if (pc.sdio) parts.push(`SDIO×${pc.sdio}`);
        return parts.join(" · ") || "无";
      }),
    },
    {
      label: "UART / I2C / SPI / CAN",
      values: devs.map((d) => {
        const pc = d.periph_counts;
        return `${pc.uart} / ${pc.i2c} / ${pc.spi} / ${pc.can}`;
      }),
    },
    {
      label: "匹配状态",
      values: devs.map((d) => {
        const e = evalOf(d.id);
        return e ? MATCH_STATUS_LABEL[e.status] : "—";
      }),
    },
    {
      label: "预计剩余 GPIO",
      values: devs.map((d) => {
        const e = evalOf(d.id);
        return e ? `${e.estimated_remaining_gpio} / ${e.total_available_gpio}` : "—";
      }),
    },
    {
      label: "时钟树覆盖",
      values: devs.map((d) => clockCoverageLabel(d.coverage)),
    },
    {
      label: "主要限制",
      values: devs.map((d) => compareDetailMap.value[d.id]?.restrictions.join("；") || "无"),
    },
  ];
  if (!onlyShowDiff.value) return rows;
  return rows.filter((r) => new Set(r.values).size > 1);
});

async function openRelaxationPreview() {
  relaxOptions.value = await backend.getRelaxationOptions(store.draft.requirements);
  showRelaxModal.value = true;
}

async function applyRelaxation(opt: RelaxationOption) {
  const target = store.draft.requirements.find((r) => r.id === opt.requirement_id);
  if (target) {
    const [newType, newMode] = opt.updated_mode.split("|");
    if (newType) target.peripheral_type = newType;
    if (newMode) target.mode = newMode;
    target.params = [...opt.updated_params];
  }
  showRelaxModal.value = false;
  await store.evaluateSelectorCatalog();
  store.notify(`已更新需求：${opt.title}`, "success");
}

const missingReason = computed<string | null>(() => {
  if (!selectedDevice.value) return "请先从列表中选择一个器件型号";
  if (
    selectedDevice.value.variants.length > 0 &&
    !store.draft.selectedVariants[selectedDevice.value.id]
  ) {
    return `请先在下方详情中选择 ${selectedDevice.value.part_number} 的具体存储规格（如 N16R8）`;
  }
  return null;
});

const confirmButtonLabel = computed(() => {
  if (store.selectorMode === "create") return "开始配置";
  return "预览迁移并确认";
});

function goBack() {
  if (store.selectorMode === "create") {
    store.page = "home";
  } else {
    store.page = "editor";
  }
}

async function handleConfirm() {
  if (missingReason.value || !selectedDevice.value) return;

  if (store.selectorMode === "create") {
    const st = selectedEval.value?.status;
    if (
      store.draft.requirements.length > 0 &&
      st &&
      (st === "unsatisfiable" || st === "with_limitations" || st === "unverified")
    ) {
      showUnresolvedWarn.value = true;
      return;
    }
    await doCreateProject();
  } else if (store.project) {
    busy.value = true;
    try {
      const vid = store.draft.selectedVariants[selectedDevice.value.id] || null;
      migrationPreview.value = await backend.previewMigration({
        project: store.project,
        targetDeviceId: selectedDevice.value.id,
        targetVariantId: vid,
        inheritRequirements: inheritRequirements.value,
        inheritAssignments: inheritAssignments.value,
      });
    } catch (err) {
      store.notify(`迁移分析失败: ${String(err)}`, "error");
    } finally {
      busy.value = false;
    }
  }
}

async function doCreateProject() {
  if (!selectedDevice.value) return;
  showUnresolvedWarn.value = false;
  busy.value = true;
  try {
    const vid = store.draft.selectedVariants[selectedDevice.value.id] || null;
    const proj = await backend.createUnsavedProject({
      deviceId: selectedDevice.value.id,
      variantId: vid,
      requirements: store.draft.requirements,
    });
    await store.loadIntoEditor(proj, null, true);
    store.notify(`已进入 ${store.fullPartNumber} 编辑器（保存时指定文件名与位置）`, "success");
  } catch (err) {
    store.notify(`初始化失败：${String(err)}`, "error");
  } finally {
    busy.value = false;
  }
}

async function commitMigration() {
  if (!migrationPreview.value) return;
  const migrated = migrationPreview.value.migrated_project;

  if (store.selectorMode === "save-as-replace") {
    const defaultName = `${migrated.name}_${migrationPreview.value.target_part_number}`;
    const newPath = await backend.pickSaveProjectFile(defaultName);
    if (!newPath) return;
    try {
      const newName = newPath.replace(/^.*[\\/]/, "").replace(/\.pforge$/i, "");
      if (newName) migrated.name = newName;
      await backend.saveProject(migrated, newPath, true);
      migrationPreview.value = null;
      await store.loadIntoEditor(migrated, newPath, false);
      store.notify(`已另存为新方案并更换为 ${store.fullPartNumber}（原文件保持不变）`, "success");
    } catch (err) {
      store.notify(`另存并换型失败: ${String(err)}`, "error");
    }
  } else {
    const currentPath = store.filePath || "";
    migrationPreview.value = null;
    await store.loadIntoEditor(migrated, currentPath, true);
    store.notify(`已更换器件为 ${store.fullPartNumber}，请检查迁移提示后保存`, "success");
  }
}
</script>

<style scoped>
.selector-page {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--bg-app);
}

.selector-topbar {
  height: 52px;
  padding: 0 20px;
  background: var(--bg-surface);
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.top-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.step-pill {
  padding: 4px 11px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
  background: var(--bg-muted);
  color: var(--text-muted);
}

.step-pill.done {
  background: #dcfce7;
  color: #166534;
}

.step-pill.active {
  background: var(--accent);
  color: #fff;
}

.draft-tag {
  font-size: 12px;
  color: var(--text-secondary);
  margin-left: 6px;
}

.inherit-chk {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  margin-left: 8px;
  cursor: pointer;
}

.cat-tabs {
  display: flex;
  background: var(--bg-muted);
  padding: 3px;
  border-radius: 7px;
  gap: 3px;
}

.cat-tab {
  border: none;
  background: transparent;
  padding: 5px 12px;
  border-radius: 5px;
  font-size: 12.5px;
  color: var(--text-secondary);
}

.cat-tab.active {
  background: var(--bg-surface);
  color: var(--text-primary);
  font-weight: 600;
  box-shadow: var(--shadow-sm);
}

.count-chip {
  font-size: 11px;
  background: var(--bg-muted);
  padding: 0 5px;
  border-radius: 999px;
  color: var(--text-muted);
}

.search-strip {
  padding: 10px 20px;
  background: var(--bg-surface);
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  gap: 10px;
}

.search-box {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 0 10px;
  background: var(--bg-subtle);
}

.search-box input {
  flex: 1;
  border: none;
  background: transparent;
  box-shadow: none;
  padding: 7px 0;
}

.search-ic {
  color: var(--text-muted);
}

.req-pill {
  background: rgba(255, 255, 255, 0.2);
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
}

.tpl-select {
  max-width: 210px;
}

.selector-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 1fr;
}

.selector-body.with-filters {
  grid-template-columns: 320px 1fr;
}

.filter-sidebar {
  background: var(--bg-surface);
  border-right: 1px solid var(--border);
  overflow: auto;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.filter-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-weight: 600;
  font-size: 12.5px;
  color: var(--text-secondary);
}

.head-ops {
  display: flex;
  gap: 6px;
}

.req-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.req-card {
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 8px 10px;
  background: var(--bg-subtle);
}

.req-top {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
}

.req-top strong {
  flex: 1;
  font-size: 12.5px;
}

.icon-x {
  padding: 2px;
  border: none;
  background: transparent;
  color: var(--text-muted);
}

.req-sub {
  font-size: 11.5px;
  color: var(--text-muted);
  display: flex;
  gap: 5px;
}

.attr-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.attr-grid label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 11.5px;
  color: var(--text-secondary);
}

.sub-filter-title {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed var(--border);
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-secondary);
}

.periph-filter-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 7px 8px;
}

.periph-filter-grid label {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 11.5px;
  color: var(--text-secondary);
}

.phy-chk {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-primary);
  cursor: pointer;
  margin-top: 2px;
}

.selector-main {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.table-pane {
  flex: 1;
  min-height: 180px;
  overflow: auto;
  background: var(--bg-surface);
  border-bottom: 1px solid var(--border);
}

.no-match-box {
  padding: 40px;
  text-align: center;
  color: var(--text-secondary);
  display: flex;
  flex-direction: column;
  align-items: center;
}

.cand-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}

.cand-table th {
  position: sticky;
  top: 0;
  background: var(--bg-subtle);
  text-align: left;
  padding: 9px 12px;
  border-bottom: 1px solid var(--border);
  font-weight: 600;
  color: var(--text-secondary);
  z-index: 2;
}

.cand-table td {
  padding: 9px 12px;
  border-bottom: 1px solid var(--border);
  vertical-align: middle;
}

.cand-table tr {
  cursor: pointer;
}

.cand-table tr:hover td {
  background: var(--bg-subtle);
}

.cand-table tr.selected td {
  background: var(--accent-soft);
}

.part-cell {
  display: flex;
  align-items: center;
  gap: 6px;
}

.need-spec {
  font-size: 10.5px;
  background: #fef3c7;
  color: #92400e;
  padding: 1px 6px;
  border-radius: 4px;
}

.sub-cell {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 2px;
}

.fw-600 {
  font-weight: 600;
}

.detail-pane {
  height: 290px;
  overflow: auto;
  background: var(--bg-subtle);
  padding: 14px 18px;
}

.detail-empty {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
}

.detail-grid {
  display: grid;
  grid-template-columns: 1.1fr 1fr;
  gap: 20px;
}

.detail-col {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.detail-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.detail-title-row h3 {
  margin: 0;
  font-size: 16px;
}

.detail-summary {
  margin: 0;
  font-size: 12.5px;
  color: var(--text-secondary);
  line-height: 1.5;
}

.variant-box {
  background: var(--bg-surface);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-md);
  padding: 10px 12px;
}

.variant-label {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  font-weight: 600;
  margin-bottom: 8px;
}

.warn-txt {
  color: #b45309;
}

.req {
  color: #dc2626;
}

.variant-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.variant-info {
  margin-top: 8px;
  font-size: 12px;
  padding-top: 8px;
  border-top: 1px solid var(--border);
}

.mini-notes {
  margin: 6px 0 0;
  padding-left: 16px;
  color: #9a3412;
  font-size: 11.5px;
}

.spec-kvs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px 14px;
  font-size: 12px;
}

.spec-kvs > div {
  display: flex;
  flex-direction: column;
}

.spec-kvs span {
  color: var(--text-muted);
  font-size: 11px;
}

.cov-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 12px;
  color: var(--text-muted);
}

.col-title {
  font-weight: 600;
  font-size: 13px;
}

.eval-summary-banner {
  padding: 8px 10px;
  border-radius: var(--radius-md);
  font-size: 12.5px;
  background: var(--bg-surface);
  border: 1px solid var(--border);
}

.eval-summary-banner.full_match {
  background: #f0fdf4;
  border-color: #bbf7d0;
  color: #166534;
}

.eval-summary-banner.unsatisfiable {
  background: #fef2f2;
  border-color: #fecaca;
  color: #991b1b;
}

.verify-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.verify-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  padding: 6px 8px;
  font-size: 12px;
}

.verify-text {
  flex: 1;
}

.priority-tag {
  font-size: 11px;
  color: var(--text-muted);
  margin-left: 6px;
}

.verify-msg {
  color: var(--text-secondary);
  margin-top: 2px;
}

.restrict-box {
  background: #fff7ed;
  border: 1px solid #fed7aa;
  border-radius: var(--radius-md);
  padding: 8px 12px;
  font-size: 12px;
  color: #9a3412;
}

.restrict-box ul {
  margin: 4px 0 0;
  padding-left: 16px;
}

.sub-h {
  font-weight: 600;
}

.selector-footer {
  height: 56px;
  padding: 0 20px;
  background: var(--bg-surface);
  border-top: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.footer-left,
.footer-right {
  display: flex;
  align-items: center;
  gap: 10px;
}

.missing-hint {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: #b45309;
}

.mini-empty {
  font-size: 12px;
  color: var(--text-muted);
  padding: 8px 0;
}

.m-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-bottom: 12px;
}

.m-field label {
  font-weight: 600;
  font-size: 12px;
}

.m-row {
  display: flex;
  gap: 10px;
}

.param-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.param-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 9px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-weight: 400 !important;
}

.compare-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}

.compare-table th,
.compare-table td {
  padding: 8px 10px;
  border: 1px solid var(--border);
  text-align: left;
}

.compare-table th {
  background: var(--bg-subtle);
}

.row-label {
  font-weight: 600;
  background: var(--bg-subtle);
}

.relax-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.relax-card {
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 12px 14px;
  background: var(--bg-subtle);
}

.list-pager {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 14px;
  background: var(--bg-subtle);
  border-top: 1px solid var(--border);
  font-size: 12px;
  color: var(--text-secondary);
}

.pager-actions {
  display: flex;
  gap: 8px;
}

.relax-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.relax-desc {
  margin: 6px 0;
  font-size: 12px;
  color: var(--text-secondary);
}

.relax-devs {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}

.part-pill {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  padding: 2px 7px;
  border-radius: 4px;
  font-size: 11.5px;
}

.mig-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  background: var(--accent-soft);
  border: 1px solid #bfdbfe;
  border-radius: var(--radius-md);
  margin-bottom: 14px;
}

.mig-note {
  font-size: 12px;
  color: var(--text-secondary);
}

.mig-sections {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.mig-sec {
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 10px 12px;
  background: var(--bg-subtle);
}

.mig-sec h4 {
  margin: 0 0 8px;
}

.mig-item {
  background: var(--bg-surface);
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 6px 8px;
  margin-bottom: 6px;
  font-size: 12px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.mig-item span {
  color: var(--text-secondary);
  font-size: 11.5px;
}
</style>
