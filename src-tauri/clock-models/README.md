# 新增时钟模型

在 [models.json](models.json) 中按主控型号注册模型。Rust 编译时嵌入这份文件，首次读取器件库时解析继承关系并生成按依赖排序的节点表。[layouts.json](layouts.json) 单独保存画布和走线。修改后需要重新构建 Rust 后端。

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
| div、mul | 按 values 枚举分频或倍频系数，支持 1.5 等小数。单个固定系数无需 field |
| timer | 上游总线分频大于 1 时输出总线频率的两倍 |
| gate | 通过布尔开关控制单路输入 |
| output | 转发上游频率，可作为频率目标或外设输出 |

频率计算用 Hz。显示与晶振输入的 `unit` 取 1000 或 1000000。`max` 和 `ranges` 约束节点输出，区间包含端点。`bypass` 指向上游选择器某一路，选中后跳过分频和分频频段限制。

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
