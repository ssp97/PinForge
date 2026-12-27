---
name: pinforge-clock-tree
description: 仅在 PinForge 仓库里用于扩展和核对 MCU 时钟树、按系列批量适配、修复时钟求解与画布、审计器件覆盖。适用于 PLL、时钟域、外设选源、功耗约束和晶振引脚联动。普通引脚规划或其他仓库的固件开发不使用此技能。
---

# PinForge 时钟树

确认 Git 根目录含有 `src-tauri/clock-models/models.json`、`src-tauri/src/clock/graph.rs` 和 `scripts/build-clocks.mjs`。仅在这份 PinForge 工作树中使用。相对项目路径均从仓库根目录计算。

## 按请求选择工作

- **查进度、排优先级**。按下方「覆盖统计」读取当前数据。仅查询时保持工作树不变。
- **适配或纠正型号**。先读 [仓库模型说明](../../../src-tauri/clock-models/README.md)，确认芯片实际命中的模型，再按下方「从资料到模型」推进。用户未限定批次时，优先处理 STM32、WCH 中仍为通用试算、参考或部分路径的系列，兼顾能共用硬件结构的其他厂商。
- **深化已有主时钟树**。按 [功能适配指南](references/features.md) 确定哪些功能能用现有节点表达、哪些需要扩展引擎。主时钟已能求解的系列仍可能缺少 USB、音频、多核或低功耗路径。
- **修复显示**。用真实器件和 Rust 求值结果重现。区分模型缺失、上游频率错误和画布排版错误。仅调整布局时保持计算、工程参数和其他系列的显示行为。

## 覆盖统计

先说明统计单位。器件库条目包含开发板，同一主控会出现多次。系列数、独立芯片数、图模型数和已验证功能数分别计算。

- STM32 与 WCH 的导入批次见 `src-tauri/clock-models/coverage.json`。查 `totals`、`groups`、`missing` 和 `boards.review`，有缓存时用 `npm run clock:check` 确认生成物一致。
- 全库以 Rust 的 `database::all_summaries()` 为准，它合并了内置索引与手工维护条目。将 [统计工具](scripts/clock_inventory.rs) 复制到**独立副本**的 `src-tauri/examples/clock_inventory.rs`，在副本根目录运行以下命令。第二条按厂商、系列、料号或板载主控做不区分大小写的子串筛选。

```powershell
cargo run --locked --quiet --manifest-path src-tauri/Cargo.toml --example clock_inventory
cargo run --locked --quiet --manifest-path src-tauri/Cargo.toml --example clock_inventory -- CH32V307 --list
```

`without_main` 包括部分路径、参考路径、通用试算和未验证条目。`without_editable_graph` 排除已有可编辑部分路径的条目。对“还剩多少”同时给出分母、两种差额和主要缺口。没有逐节点基准时不估算硬件功能完成率。

## 从资料到模型

1. 找出当前料号、封装、硅版本、板载主控和用途。用 `src-tauri/src/clock/graph.rs` 中的 `lookup` 核对匹配。手工最长前缀先于生成的精确料号。检查子型号覆盖、板载晶振值及复用引脚，避免宽前缀覆盖不同 RCC 结构。
2. 对照厂商参考手册的时钟图和寄存器章节、数据手册的工作条件、勘误、官方 SDK 与板级例程。记录文档版本、章节、条件和实例来源。分别标明复位值、推荐工作点、最高主频及其供电条件。SVD 和枚举只提供候选字段。遇到冲突，保留有依据的路径并报告缺失资料。
3. 修改代码前列出受影响的既有依赖、入口和功能。按芯片的时钟结构分组，选一颗代表型号和一个封装差异样本。先验证代表型号再批量生成。优先复用现有图、节点、模板和求解器。保留未迁移器件的原有入口。
4. 手工继承改 `models.json`，共享布局改 `layouts.json`。批量提取改 `scripts/clock-input.mjs` 或 `scripts/catalog-input.mjs`，系列规则改 `scripts/clock-profiles.mjs`，批次范围与报告改 `scripts/build-clocks.mjs`。新增厂商要检查导入筛选、手工条目和开发板映射。生成的 JSON 与器件库二进制通过脚本更新。
5. 能编辑并求解主路径的模型标为 `main`，受限分支用 `partial`，只有板级实例用只读 `reference`。资料缺失时保留通用试算或未验证状态。检查器件选择、库管理、资源总览和时钟页显示一致。

## 验证和交付

按仓库指令在 `E:\codex_temp\<session>` 独立副本验证，包含本轮修改。不要把辅助示例、下载的 SDK 或临时截图提交到项目。按影响选择检查项。

- 只改批量模型时运行 `npm run clock:build` 和 `npm run clock:check`。更改索引、封装或主频元数据时运行 `npm run db:build`，它会同时生成模型。先核对本地上游缓存。导入新快照时保留完整输入及来源。
- 计算、模型或联动改动运行 `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib`。复用已有测试，仅针对漏检的具体回归增加用例。前端改动运行 `npm run build`，在正常缩放下检查代表型号与未迁移型号。
- 核对受影响器件和生成物差异，区分脚本自洽、手册核对、渲染检查与实机验证。交付说明已验证的目标、范围变化及剩余缺口。验证后把临时产物移入回收站，先断开副本指向原仓库的目录链接。
- 只有当次请求授权时才提交或推送。核对已有提交、工作树和远端，仅暂存相关文件，推送后核对当前分支与远端提交。
