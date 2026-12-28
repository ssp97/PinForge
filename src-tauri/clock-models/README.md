# 新增时钟模型

Rust 编译时嵌入 [手工模型](models.json)、[批量生成的模型](generated.json) 和[画布布局](layouts.json)。首次读取器件库时解析继承关系并按依赖排序。开发板按内部主控匹配。手工模型优先，批量模型按完整料号查找，未匹配的型号保留通用试算或缺少资料提示。

## 批量更新

在仓库根目录运行以下命令。常规构建直接读取已提交的 JSON。重新导入需要器件库脚本使用的本地上游目录。

| 命令 | 用途 |
|---|---|
| `npm run db:build` | 重建器件索引、数据分片和时钟模型 |
| `npm run clock:build` | 只更新时钟模型和[覆盖报告](coverage.json) |
| `npm run clock:check` | 从本地输入重新计算并比对已提交的输出，数据有差异时返回失败 |
| `npm run clock:check -- --draft=review.json --svd=svd` | 额外保存候选字段、器件匹配、板级观测值和寄存器枚举。草稿文件须为新文件 |

[输入解析器](../../scripts/clock-input.mjs) 读取 [ST MCU XML 与板级 IOC](https://github.com/STMicroelectronics/STM32_open_pin_data) 和 [WCH 芯片、封装与 RCC 枚举](https://github.com/ch32-rs/ch32-data)；未收录的 WCH 补充系列及 CH32 封装变体由 [补充数据](../../scripts/wch-extra-data.mjs) 合并，依据 WCH 官网选型表、CH572/CH578/CH579/CH585/CH587/CH595/CH596/CH543/CH547/CH552/CH558/CH559 等数据手册与 `openwch/schpcb_lib` 的引脚复用标注。`--svd` 可选，仅提取 CMSIS-SVD 明确列出的字段供核对，不展开继承、数组和寄存器簇。板级检查按系列选取实际输出字段，例如 L4 的 PLLR、H7 的 DIVP1，与选用 PLL 的 SYSCLK 记录比对。

非 STM32/WCH 器件由 [`scripts/clock-vendors/`](../../scripts/clock-vendors) 下的厂商模块按器件目录行生成，[`scripts/build-clocks.mjs`](../../scripts/build-clocks.mjs) 中的 `vendorSpecs` 统一加载这些模块并写入 `generated.json`。每个模块导出 `vendor` 与 `resolve(row, ctx)`；`ctx` 提供 `part`、`series`、`maxFreq`、`usb`、`usbHs`、`root`、`cache`、`row`。单厂商可用 `node scripts/clock-vendors/_selftest.mjs <vendor>`（例如 `microchip`、`nxp`）检查图结构、默认值、目标频率和 USB 48 MHz 路径。

更新 [HAL 约束](st-hal.json) 时，传入 `--hal=目录`，目录中的文件名用 `stm32f4xx_hal_rcc.h` 或 `f4.h`。更新 [WCH SDK 参数](wch-sdk.json) 时，传入 `--sdk=目录`，每个仓库放一份同名的系统初始化源码和来源地址，例如 `ch32v307.c` 与 `ch32v307.url`。两份 JSON 都记录了来源。传入目录时会重建对应快照，请准备完整输入。

在 [系列规则](../../scripts/clock-profiles.mjs) 中选择已核对的时钟连接、频率范围、分频值和布局。相同结构与参数会共用一个模型。新增分支后执行构建与检查，核对报告的 `missing`、`boards.review` 和对应系列条目数。未收录于 `ch32-data` 的 WCH 系列与引脚复用同步维护在 [补充数据](../../scripts/wch-extra-data.mjs)。请勿直接编辑 `generated.json`。

## 覆盖范围

- **主时钟树** 支持所列晶振、主 PLL（含整数、分数与多 PLL 域）、系统和总线分频、外设选源的计算与求解。STM32MP1/MP2、STM32N6 与 STM32WB0/WL3/WL4 按具体子系统建模，WCH CH32H4、CH32V4x7、CH32X0、CH32X3x5、CH564（含 CH564C/F）、CH565/CH569，以及 CH570/572/577/578/579、CH584/585/586/587/595/596、E8051 CH54x/55x、CH32M006/007、CH32X035D8U6、CH571R/CH592A/D 等也已进入可编辑主路径。目录中其余 14 家厂商的 3319 条条目同样全部进入可编辑主路径；`coverage.json` 显示 `main: 6659`、`partial: 12`、`generic: 2`，12 条 partial 为 Mini RISC（CH521/522/525/527/531/532），generic 仍是 `CH645F`、`CH645W`。只展示已建模的外设路径，未包含供电档位与 Flash 等待周期。
- **部分路径** 只开放部分已知时钟源和设置，用于资料暂不足以补齐主路径的系列。当前 12 条为 Mini RISC（CH521/522/525/527/531/532）：内部 RC 或 PLL 倍频系数与 USB 48 MHz 时钟来源缺少寄存器级资料，模型只保留 6 MHz/12 MHz 主频档位；CH32M006/007 的 UART 复用脚、CH531/532 的外部晶振范围等公开资料边界记录在各器件的 `restrictions` 中。
- **参考路径** 只读展示板级时钟实例并保留来源文件名，不支持编辑和求解。当前 STM32MP1/MP2 已按可编辑主路径建模。
- **通用试算** 仅用于估算。CH645F、CH645W 可从 [WCH 产品页](https://www.wch.cn/products/CH645.html) 核对主频上限，具体分频规则仍待核对。

器件库管理页的时钟筛选项显示当前厂商、分类及搜索条件下的条目数。报告按器件和开发板条目计数，包含手工维护的器件和核心板。

### 多厂商主时钟树

下表按当前器件目录统计，14 家共 3319 条，合计 329 个独立图。各图 `reference` 字段记录对应手册章节或本地数据源；同一系列内结构一致的封装共用模型。

| 厂商 | 条目 | 独立图 | 依据与覆盖 |
|---|---:|---:|---|
| Microchip | 586 | 45 | AVR CLKPR/CLKCTRL/PLL 与 SAM/SAMD/SAME/SAML/SAMV 手册；本地 `modm-devices`、KiCad 符号 |
| TI | 568 | 19 | MSP430F1/F2/G2/AFE2/FR57/F5/CC430 的 SLAU049F/144K/208Q/272D/259E BCM+/UCS/FLL 与封装时钟路径；MSPM0 SLAU846G/847/893D/923 与官方 SDK（commit `e6793f41`）的 C110x/G350/G351/G5187、ULPCLK、MFCLK/MFPCLK 和 USBFLL；L/H 系列仍部分依赖本地 `mspm0-data-generated` |
| Infineon (英飞凌) | 548 | 32 | 本地 `infineon-device-db` 4.43.0.11698；PSoC4/6/Control/Edge、XMC、TRAVEO T2G、EZ-USB、AIROC 的 SRSS/PATH/SCU 章节 |
| Nuvoton (新唐) | 521 | 103 | M460/M55M1/M5531/M3331/M3351/M480 等 TRM 与本地 NuMicro DFP 1.0.3/1.0.7/3.1.6、OpenNuvoton BSP 的 CLK 驱动；NUC980 依据非 OS BSP 与 Linux CCF；AX58200、MA35 A35 主域、N9H/NUC970/NUC990 和其他 M23/8051 仍为待核实家族模板 |
| NXP | 452 | 42 | 本地 `hal_nxp` DTS；Kinetis/LPC/MCX/S32K/i.MX RT 的 SCG/CCM/时钟分频章节，含手工补充的 `MIMXRT1062DVL6A` |
| Renesas (瑞萨) | 196 | 26 | RA0/2/4/6/8 Hardware Manual CGC 章节与本地 FSP 6.7.0 pack（commit `d685696e`）；补 RA8 PLL 输入/VCO/输出、PCLKE、USB FS 48 MHz/USBHS U60CK 60 MHz，并确认无 PCLKF |
| GigaDevice (兆易创新) | 162 | 16 | Zephyr `hal_gigadevice` RCU 驱动（commit `0d5f4f06e8119ceab2d001f7abac55e5ea80f4ae`）及官方 GD32E50x 固件库/系统配置；GD32A50x UM v1.8 的 PLLSEL/PREDV/DPLL 与 GD32E50x UM 的 PLL2/PLLUSB、四路 CK48M、ADC 分频；A503 double-PLL 公式与 E507 低压 ADC 上限仍待手册确认 |
| Puya (普冉) | 96 | 12 | 本地 `py32-data` 的 RCC/芯片/SVD 与 OpenPuya F0/F002B/L020/F071/T020/F4xx 固件的 LSI、RTC/LSE/LSC/LSCO、LPTIM 和 USB 路径；PY32F002A/003/002B/T020 已拆分无 PLL/RTC 差异；MS32C001B LSI 与 T020 LPTIM 仍属推断/待证 |
| Espressif | 76 | 11 | 本地 `esp-hal` 的 `esp-metadata/devices/*/clocks.toml` |
| HPMicro (先楫) | 44 | 9 | 本地 `hpm-data` 的 PLLCTL v2/v67 与 SYSCTL 寄存器，HPM SDK 驱动/系列头文件的 PLL 数量、postdiv、总线上限；HPM5E00/HPM6P00 三 PLL、HPM6300 166 MHz AHB、HPM5300 CLK3 文档冲突及独立 AXIF/AXIS/AXIC/AXIN 仍待展开 |
| SiFli (思澈) | 36 | 2 | SF32LB52/56/57/58 HPSYS RCC 时钟源、DLL/PLL、总线与低功耗域 |
| Bouffalo Lab (博流) | 13 | 5 | `bl_mcu_sdk` 的 BL602/616/702/808 `clock.c` 与本地上游资料 |
| Nordic | 12 | 5 | nRF51/52/53/91 的 CLOCK/HFCLK 与双核时钟路径 |
| Raspberry Pi | 9 | 2 | RP2040/RP2350 CLOCKS/PLL、USB、外设与 32 kHz 路径 |

部分型号的上游描述不完整，相关模块采用系列级模板并在图的 `reference` 中标注。当前仍明确保留的限制包括：Nuvoton AX58200、MA35 A35 主域、N9H、NUC970、NUC990 与部分 M23/8051 缺少逐寄存器资料；TI MSP430F5/FR57xx 的 XT1 高频模式和 CC430 射频晶振容差未逐型号确认；Renesas RA8 的 HOCO→PLL1 条件 CPUCLK 上限、跨时钟域比例、Flash 等待周期和电压档位无法由现有图节点表达；GigaDevice GD32A503 double-PLL 公式与 GD32E507 低压 ADC 条件仍待手册；Puya MS32C001B LSI 与 PY32T020 LPTIM 仍待交叉确认；HPMicro HPM5300 CLK3 文档冲突与独立 AXIF/AXIS 分支尚未展开。

以上依据来自公开手册、官方 SDK/BSP 和本地快照的静态核对；自检验证图结构与默认频率，未等同于逐型号实机测量。

后续补齐具体 TRM 时只需修改对应厂商模块，再执行 `npm run clock:build` 与 `npm run clock:check`。

## 器件匹配与复用

- `prefixes` 按最长前缀匹配。开发板优先使用 `internal_mcu`。未声明前缀的条目只用作模板。
- `extends` 继承父模型。对象逐字段合并，数组整体替换，`null` 删除继承项。删除节点时一并更新引用它的输入和目标。可对照 `ch571k`。
- `reference` 记录数据来源。`system` 是主频目标节点。`usb` 指定 48 MHz 输出，`usb_source` 可限定其上游必须包含的节点。
- `defaults` 保存新工程和重置使用的参数。增加控制字段时设置对应默认值，沿用旧字段时保持原有类型。模型专属字段随工程保存。旧工程只在用户应用求解结果或重置时迁移旧 PLL 参数。
- 现有器件库提供晶振引脚和传统时钟规格。新增型号还需确认器件已收录并具备时钟规格。涉及 WCH 系列主频目录数据时，在仓库根目录运行 `npm run db:build`。

## 节点

| kind | 行为 |
|---|---|
| osc | 固定频率用 hz，可选布尔开关 field，外部输入用 tune 指向可编辑频率字段 |
| mux | 从 inputs 选择一路，可用 keys 将选项映射到工程中的原有名称 |
| div、mul | 按 values 枚举分频或倍频系数，支持 1.5 等小数。单个固定系数无需 field；省略 values 并设置 value_min、value_max 时按 value_step 步进修改数值参数 |
| add | 将全部 inputs 的频率相加，用于 PLL 整数与小数反馈项合并 |
| timer | 上游总线分频大于 1 时输出总线频率的两倍 |
| gate | 通过布尔开关控制单路输入 |
| output | 转发上游频率，可作为频率目标或外设输出 |

频率计算用 Hz。显示与晶振输入的 `unit` 取 1000 或 1000000。`max` 和 `ranges` 约束节点输出，区间包含端点。`bypass` 指向上游选择器某一路，选中后跳过分频和分频频段限制。数值倍率或分频节点用 `scale` 与 `offset` 将工程字段中的原始整数换算为实际倍率（例如 `scale = 1 / 2^24`）；`fit` 允许求解器拟合该数值，`fit_fine` 标记需要细步进搜索的分数项。

给可调节点设置 `field`，同一字段只在一个节点上定义。`solve` 允许自动求解器修改此参数，`lock` 可保留旧工程的锁定名称，默认使用节点 ID。求解器优先减小主频误差，同等误差时优先保留已有设置。附加目标按 Hz 精确匹配。工程已使用 USB 时，求解器始终检查 USB 时钟。

`pins` 通过 OSC_HSE 或 OSC_LSE 关联封装晶振引脚。`fallback` 指定关闭时钟源时选择的备用输入。`follow_oscillator` 用于晶振开关和低频选择器同步切换的结构，最后一路为内部时钟。

## 布局与验证

画布大小由 `size` 指定。`positions` 保存节点中心坐标，`routes` 中的 `源节点>目标节点` 保存折线拐点。省略布局时按依赖深度分列，省略走线时自动生成正交连线。相同拓扑可以共用布局。

在独立工作目录运行 `cargo test --manifest-path src-tauri/Cargo.toml --lib` 和 `npm run build`。重点检查默认频率、非法组合、引脚冲突及最小封装的可见节点。

## 首批模型依据

- [ST RM0008，第 7 章](https://www.st.com/resource/en/reference_manual/rm0008-stm32f101xx-stm32f102xx-stm32f103xx-stm32f105xx-and-stm32f107xx-advanced-armbased-32bit-mcus-stmicroelectronics.pdf#page=93)
- [CH573/CH571，第 6 章](https://datasheet.lcsc.com/lcsc/2408071117_WCH-Jiangsu-Qin-Heng-CH571R_C39831291.pdf#page=30)
- [CH583/CH582/CH581，第 6 章](https://atta.szlcsc.com/upload/public/pdf/source/20240313/394547ED5A7928EDA339D35727DC0F6D.pdf#page=34)
- [CH592/CH591，第 6 章](https://atta.szlcsc.com/upload/public/pdf/source/20240813/63AB2097B590BBC8977785D322046D38.pdf#page=35)
