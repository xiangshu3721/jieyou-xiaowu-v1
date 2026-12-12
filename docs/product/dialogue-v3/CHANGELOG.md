# 解忧小屋 V3 设计成果归档与进度日志

## 2026-12-06｜D7 已批准；D8 系统整合设计与代码只读审计归档

- 产品负责人批准 D7 四方法（抱持聆听、同理、共情、赞美）及整合合同：PRODUCT_APPROVED，仅设计，不等于代码或真实体验通过。
- 从当前 PR #87 分支只读核对 `server/rules.ts`、`server/issue.ts`、`server/current-job.ts`、`server/model-guidance.ts`、`server/structured.ts`、`worker/handler.ts`、`server/http.ts`、`src/shared.ts` 与 `ai/*.md`。已有安全、Issue、意图、主策略、DeepSeek 调用、回复校验与回退；JTBD 五类尚为影子分类。
- 新增 [D8 代码只读审计](D8-runtime-audit.md)、[D8 统一决策与输出合同](D8-conversation-orchestrator.md)、[D8 36 独立场景+8 组多轮测试设计](D8-conversation-system-cases.md)、[D8 最小迁移与验收计划](D8-minimal-migration-plan.md)。
- 关键方向：沿用一个决策源，每轮仅一个主要回应动作，方法按需使用；不新建 Agent、不增加每轮独立模型调用或数据库；不允许改变现有安全、预约及 Issue 边界。
- 记录当前输出校验的部分语义局限及 Worker 与本地 HTTP 入口差异，作为后续实现测试项；不是已修复的线上缺陷。
- D8 状态：DESIGN_DRAFT / PRODUCT_REVIEW_PENDING；Handler、真实模型、导师盲评、Staging、Production 均 NOT_TESTED。
- 本轮仅 Markdown 文档；未修改运行代码、Prompt、H5、DeepSeek、CloudBase、Pages、飞书、ASVA、运营统计或生产环境。


## 2026-12-06｜D6「量化」正式批准；D7 四种深层陪伴能力首轮设计归档

- 产品负责人明确批准 D6 / MM-03「量化」整体设计，保留单维 Q05 与多因素 MM-03 的分工；所有规则/Handler、真实模型、导师盲评仍未测试。
- 重新核对《镜像技术(1).pdf》第 6～9 页：六、抱持聆听；七、同理；八、共情；九、赞美。相关辅助原典为《导师状态：空静爱(1).pdf》第2页、《导师十原则.pdf》第1～3页。
- 分别新增 MM-06～MM-09 规则卡（每项 12 条规则）与独立案例（每项 18 个虚构场景、5 组多轮轨迹），共 48 条规则、72 个虚构场景、20 组虚构多轮。
- 新增 [D7 整合与冲突合同](D7-integration-and-boundaries.md)：10 个跨方法场景；四种方法不固定串联，用户意愿、证据与安全优先。
- 原典保真：抱持聆听关注事实、情绪、观点、身份、期待、关系等；同理重认知理解，共情重情感连接；原典共情包含“成交共情”与“专业共情”；原典赞美四层为表象、性格、过往荣誉、潜能。
- 文字 H5 产品边界：不谎称看到/听到未提供的现场线索；不声称 AI 拥有亲身情绪；默认专业共情、不用情绪营销；赞美有依据，不预测必然成功；不预设人格、原生家庭或未被说出的秘密。
- 当前 D7 状态：DESIGN_DRAFT / PRODUCT_REVIEW_PENDING；GitHub PR #87 保持 Draft，不合并、不部署；仅文档变更。


## 2026-12-06｜D5「厘清」获批，D6 / MM-03「量化」设计启动

- 产品负责人明确回复「通过，继续」，将 D5 / MM-04「厘清」标记 PRODUCT_APPROVED（仅设计），保留原 16 条规则、18 个独立虚构场景与 5 组多轮轨迹；所有真实运行/模型评测仍未执行。
- 重读 SRC-MIRROR-01《镜像技术(1).pdf》第 4–5 页，区分第 4 页 MM-03「量化：数据化」的多因素/多选项梳理、比较与第 5 页 Q05「刻度尺」的单一主观维度评分。
- 同步对照历史 V1.2 PRD 的按需量化与不机械打分原则，不把旧版自动导诊/分流合同写成新运行规则。
- 新增 MM-03 [规则卡](method-cards/MM-03-quantify.md)与[设计级验收案例](method-cards/MM-03-quantify-cases.md)：16 条规则、18 个独立虚构场景与 5 组多轮；包含真实候选、口头排序、主观分数、百分比边界、因子重叠、拒绝/疲劳/纠正与高优先路由。
- 明确无须强制固定个数、打分、归一化占比或额外独立模型/数据库；分数和比较结果不构成诊断、客观权重或人生决定。
- 当前状态：D6 / DESIGN_DRAFT / PRODUCT_REVIEW_PENDING；等待产品负责人审核。PR #87 仍保持 Draft，不合并、不部署。
- 本轮只变更设计 Markdown；未修改运行代码、H5、Prompt、模型配置、CloudBase、飞书、ASVA 或生产环境。


## 2026-12-06｜Q08 产品批准，D4 收束；启动 D5 / MM-04「厘清」

- 产品负责人明确回复「通过」，Q08「挤牙膏式提问」设计状态更新为 PRODUCT_APPROVED（仅设计）；规则卡、18 个虚构独立场景与 5 组多轮轨迹保留。
- D4 / MM-05 的 Q01–Q08 八种开放式提问设计包收束。该状态不代表规则/Handler、真实模型、导师盲评、Staging 或 Production 已通过。
- 重读 SRC-MIRROR-01《镜像技术(1).pdf》第 5 页「四、厘清」；确认原典重点为表达清晰化、询问具体所指，以及在 A→B 主题变化时呈现并请用户确认。
- 对照历史 PRODUCT-V19-01《解忧小屋 V1.2 · AI 轻量心理导诊规则 PRD》第 3 页：历史产品化方向是把模糊表述变为具体场景/可描述问题，同时避免追细节追到咨询化。该材料作为历史参考，不自动覆盖 V3.1 最新合同。
- 新增 D5 / MM-04「厘清」规则卡与验收案例：16 条规则、18 个虚构独立场景、5 组多轮轨迹；重点区分语义澄清、指代澄清、场景/范围澄清、A→B 关系确认、表面矛盾与理解纠正。
- 明确 MM-04 与 MM-02「聚焦」、MM-03「量化」、MM-05 Q01/Q07/Q08 的职责边界；原典中「今天最想探索哪一点」的示例保留其来源，但多主题选择仍由 MM-02 处理。
- D5 当前状态：DESIGN_DRAFT / PRODUCT_REVIEW_PENDING；等待产品负责人审阅。
- **仅 Markdown 设计文档**：未修改运行代码、Prompt、H5、API、CloudBase、Pages、飞书、用户数据、Worker、Cron、数据库或生产配置。


## 2026-12-06｜D4.6–D4.8 / Q06–Q08「换视角、描述现状、挤牙膏式提问」

- 重读《镜像技术(1).pdf》第 5–6 页，核对原典：Q06 换视角；Q07 描述现状；Q08 挤牙膏式提问。原文强调开放式提问时不要打断、持续邀请表达并捕捉关键信息。
- 依据产品负责人此前明确批准的意见，归档 Q06：朋友视角与未来视角均保留，具体问法允许后续调整。
- 依据产品负责人本轮批准，归档 Q07：仅描述用户已表达或授权可观察的信息；区分行为、时间、重复模式和状态变化；不把观察升级为心理解释。
- 新增 Q08 规则卡与设计级验收：12 条产品规则、18 个虚构独立场景、5 组多轮轨迹；将原典的“持续引导表达更多”产品化为低压力邀请，不允许机械连问或强迫披露。
- 新增 Q06/Q07/Q08 各自规则卡与案例文档；更新 MM-05 总控、方法映射、方法应用登记、README 与当前路线图。
- 产品审阅状态：Q06、Q07 已批准（仅设计）；Q08 为 DESIGN_DRAFT / PRODUCT_REVIEW_PENDING，等待产品负责人审阅。
- **仅 Markdown 设计文档**：未修改运行代码、Prompt、H5、模型调用、CloudBase、Pages、飞书、运营统计、用户数据、Worker、Cron、数据库或生产配置。Q06–Q08 Handler、真实模型、导师盲评、Staging、Production 均 NOT_TESTED。
- 下一阶段：Q08 审阅通过后，D4 / MM-05 的 Q01–Q08 设计阶段收束；再进入 D5 / MM-04「厘清」。


> 每完成一步先归档，再复核，再决定是否进入开发。这里记录的是**实际存入仓库的设计状态**，不等于完成实施。

## 2026-12-05｜恢复 V3.1 设计档案 + D4.5 / Q05「刻度尺」

- 核对当前 GitHub main：`76a95eaf4464318f64b89fef96796eb40e5a989f`。历史 Draft PR #78 head `ceaf5085d73e7554b550d119f55fd29e58b71833` 相对当前 main ahead 10 / behind 20，已分叉；没有直接合并旧 PR。
- 从当前 main 创建恢复分支 `docs/dialogue-v3-q05-scale-20261205`，迁移旧 PR #78 的 24 份设计文档，保留原文与历史记录。
- 核对《镜像技术(1).pdf》第 4–5 页：第 5 页 Q05「刻度尺」是对单一主观维度的刻度提问；第 4 页 MM-03「量化：数据化」还涉及原因/选项拆分和相对权重。原典也提示情绪缠绕、选项不真实或无法评分时，不宜强行推进数字化。
- 新增 `method-cards/MM-05-Q05-scale.md`：12 条产品化规则，明确单一维度、刻度方向与两端锚点、主观解释权、无法评分时退出，以及与 MM-03 的边界。
- 新增 `method-cards/MM-05-Q05-scale-cases.md`：18 个虚构独立场景、5 组多轮轨迹、设计级评分维度与硬性失败条件。
- 更新 MM-05 总控、方法映射、方法应用登记、README；新增 `current-roadmap-2026-12-05.md`。
- **仅文档变更**：未修改运行代码、Prompt、H5、模型调用、CloudBase、Pages、飞书、运营统计、用户数据或生产配置。Q05 规则/Handler/真实模型/导师盲评/Staging/Production 均 NOT_TESTED。
- 下一项：Q06「换视角」。


## 2026-11-29｜D4.4 / Q04「魔法棒提问」v0.2 设计校准

- 复核原典第 5 页后发现：v0.1 将“只能放宽一个已确认限制”作为所有场景门槛，与用户主动想象愿望、但没有具体资源限制的案例存在冲突。
- 同一 Q04 中新增两种明确入口：`RELAX_CONFIRMED_LIMIT`（只放宽一项已确认限制）与 `OPEN_WISH_HYPOTHESIS`（用户主动邀请、只使用中性假设，不凭空构造限制）。
- 修正概念输入输出、流程图、Q04-R02/R06、设计案例 T03/T07 与多轮 E；同时修复接口字段 Markdown 格式。
- 仍然 DESIGN_DRAFT / NOT_TESTED；没有改变已上线代码、Prompt、模型、飞书或真实会话。

## 2026-11-29｜D4.4/A03 · MM-05 Q04「魔法棒提问」单方法细化（设计 v0.1）

- 核对原始《镜像技术(1).pdf》第 5 页 Q04「魔法棒提问」：假设时间、资源等条件，询问会怎么做；原典未要求强迫积极或把假设变成现实方案。
- 新增 method-cards/MM-05-Q04-magic-wand.md：12 条规则，明确只放宽已确认的一项限制、用户愿望/现实条件/暂时假设分离、拒绝想象与退出、JTBD/DialogueAct 责任边界。
- 新增 method-cards/MM-05-Q04-magic-wand-cases.md：18 个虚构案例、5 条跨轮轨迹，全部 NOT_TESTED。
- 更新 README、mirror-method-mapping、current-roadmap 与 MM-05 总控索引；保持原典 Q01～Q08 名称不变、Q01～Q03 文件未改写。
- 没有改动正式运行代码、Prompt、CloudBase、Pages、真实用户数据或训练参数。
- 状态 DESIGN_DRAFT / PRODUCT_NOT_APPROVED / ALL_EXECUTION_NOT_TESTED。NEXT：Q05「刻度尺」，并与 MM-03 量化保持职责分离。

## 2026-11-29｜D4.3/A03 · MM-05 Q03「最好和最差」单方法细化（设计 v0.1）

- 核对原始《镜像技术(1).pdf》第 5 页「最好和最差」：探索某个决策或行动可能的最好和最差结果，帮助探索者看清局面；原典未规定必须成对提问。
- 新增 method-cards/MM-05-Q03-best-worst.md：12 条子规则，区分现实事实、用户期望、用户担忧和假设结果；允许只探一端、允许拒绝、禁止灾难化与擅自预测。
- 新增 method-cards/MM-05-Q03-best-worst-cases.md：18 个虚构案例、5 条多轮轨迹，均未执行。
- 更新 README、mirror-method-mapping、current-roadmap、MM-05 总控规则并保留 Q01/Q02 原编号与内容；没有改源代码、Prompt、Staging/Production 或真实用户资料。
- 阶段状态 DESIGN_DRAFT / PRODUCT_NOT_APPROVED / ALL_EXECUTION_NOT_TESTED。NEXT：Q04「魔法棒提问」。

## 2026-11-29｜D4.2/A03 · MM-05 Q02「挖掘感受」单方法细化（设计 v0.1）

- 重读用户原始《镜像技术(1).pdf》第 5–8 页，保留第 5 页 Q02「挖掘感受」原始定义，并区分第 6–8 页「抱持聆听」「同理」「共情」的原典定位。
- 新增 method-cards/MM-05-Q02-feeling.md：12 条子规则；用户明说的感受 / AI 推测 / 用户更正的分离；提问价值、用户意愿、自然退出及安全限制。
- 新增 method-cards/MM-05-Q02-feeling-cases.md：18 个完全虚构情境 + 5 条多轮轨迹；全部 NOT_TESTED。
- 更新 README、方法映射、路线图、MM-05 总控交叉引用；无生产代码、Prompt、模型、飞书或真实数据变更。
- 状态 DESIGN_DRAFT；下一方法 Q03「最好和最差」，不自动开发或部署。

## 2026-11-29｜D4.1/A03 · MM-05 Q01「了解事实」单方法细化（设计 v0.1）

- 重读《镜像技术(1).pdf》第 5–6 页，核对“了解事实：通过具体事实提问澄清问题”与开放问法原典；原典原文不改写。
- 新增 method-cards/MM-05-Q01-fact.md：事实四态（CONFIRMED/CANDIDATE/REJECTED/UNKNOWN）、12 条子规则、输入输出、价值与退出判断。
- 新增 method-cards/MM-05-Q01-fact-cases.md：18 个虚构场景与 5 条多轮轨迹，全部 NOT_TESTED。
- 更新 README、mirror-method-mapping、current-roadmap；与 MM-05 总控与 APP-OPEN-01 保持同一规则链。
- 未改模型、Prompt、前后端、Production、飞书或真实用户数据。
- 下一项：Q02「挖掘感受」；待产品审查后再独立设计实施与内测。

## 2026-11-29｜D4/A03 · MM-05 开放式提问总控规则（设计 v0.1）

- 已核实：main `850163a5b2d35f677ba9a63126c61d7f17f3c8bf`，正式 Pages Actions #46209276919 成功；V3.1 PR #78 仍为 Draft，未合并。
- 新增 current-roadmap-2026-11-29.md：对齐正式运行/模块设计/用户内测与迭代顺序。
- 新增 method-cards/MM-05-open-question-core.md：面向八种原典分类的提问总控、输入输出、12 条质量规则、失败归因、与表达/校验模块的边界。
- 新增 method-cards/MM-05-open-question-cases.md：16 个虚构测试场景和 5 条跨轮轨迹，均未运行。
- 对既有 A03 方法映射、应用登记和 README 增加链接；不篡改镜像原典，不改正式代码、飞书或用户真实数据。
- 根据生产验收与 Issue #59 的成组分类提问问题，优先做 MM-05，再细化 MM-04 厘清、MM-03 量化。
- 状态：DESIGN_DRAFT；NEXT：先逐个设计 Q01 了解事实、Q02 挖掘感受等子卡，再由内部导师在虚构多轮场景盲评。

## 2026-11-28｜D3/C04 数据训练与内部导师内测（设计 v0.1）

- 新增 architecture-v3-overview.md：V3.1 简明架构图，离线数据训练和实时对话闭环分离。
- 新增 conversation-data-learning.md：分 T0 场景评测、T1 示范学习、T2 偏好优化、T3 可选参数微调；加入数据授权、脱敏、训练/评测隔离、导师评分和发布回滚边界。
- 新增 internal-mentor-pilot.md：核验正式 Pages 现有旧版 URL 与最近成功发布 SHA；**未重新发布 Pages**，最新 Staging 页面未得到正常响应；制定正式新版本对齐门槛与不保存敏感聊天的内测反馈方式。
- 本轮暂停 A03 下一张量化规则卡，不增加新 Prompt、模型调用、CloudBase、Pages 或真实对话数据处理。
- **状态：设计文档归档；新版本内测发布仍待执行和验证。**

## 2026-11-27｜D2/A03 · MM-02 聚焦方法细化（设计 v0.1）

- 阅读核对原始《镜像技术(1).pdf》第 4 页「二、聚焦」及 V1.2 历史 PRD 第 3–4 页，明确“原典描述/旧产品导诊化/当前 V3 适配”三者的来源区别。
- 新增 method-cards/MM-02-focus.md：焦点状态、用户自主权、条件与优先级、10 条子规则、输入输出契约、异常和脱敏追踪。
- 新增 method-cards/MM-02-focus-cases.md：16 个虚构独立情境和 4 条多轮轨迹；均为设计用例，**未执行**。
- 更新 README、mirror-method-mapping、method-application-register 的交叉引用；保留 APP-FOCUS-01，不发明平行第二套规则。
- 本轮仅修改设计文档；不变更 Prompt/规则代码、CloudBase、Pages、飞书或预约。
- **下一步**：A03 MM-03 量化方法卡（先复核本卡，不自动开发或部署）。

## 2026-11-27｜D1/A02 导师行为规则卡细化（设计 v0.1）

- 新增 mentor-role-rulecards.md，针对 A02-R01～R10 定义触发、必须行为、禁区、验收、失败处置及例外。
- 同步更新本目录 README 索引；仅新增/修改 Markdown，不改模型、Prompt、前端或后端。
- 本阶段状态 DESIGN_DRAFT；尚未经过产品负责人复核，也未运行测试与模型体验。
- 下一步等待复核后，再逐类细化 A03 镜像技术方法规则卡，不一次性将所有方法开发上线。

## 2026-11-27｜D0/A02+A03 初次归档（设计 v0.1）

- 依据用户最新要求，将“AI 导师身份”、“原典方法”、“真人式语言”和 JTBD/工程架构区分管理。
- 新增 mentor-identity-charter.md：A02 导师身份与角色行为禁区。
- 新增 methodology-source-index.md：三份原典及产品历史文档的来源目录；原始 PDF 尚未上传本仓库。
- 新增 mirror-method-mapping.md：聚焦、量化、厘清、八种开放式提问、倾听、同理共情、赞美、空静爱等产品映射。
- 新增 method-application-register.md：原典与最新产品规则之间的差异、应用边界及优先级。
- 新增 mentor-identity-test-cases.md：18 组行为黄金场景；均未运行，不宣称产品通过。
- 新增 README.md：总入口、后续开发顺序与“每阶段须存 GitHub”的归档约定。
- 当前仅新增 Markdown 文档；**不改运行代码、Prompt、Staging、Production、飞书或预约**。

### 未决与下一步

- [ ] 产品负责人审阅 A02 角色宪章，确认角色称谓与身份稳定标准。
- [ ] 产品负责人审阅 A03 对原典的映射和历史规则冲突。
- [ ] 原始 PDF 权威版本、仓库归档位置、哈希仍未登记，不能宣称“原件已入库”。
- [ ] 下一阶段设计：优先细化 A03 八类问题的独立“规则卡”（触发、目的、证据、禁区、退出、测试），并同步更新本目录。
- [ ] 再进入 JTBD/用户进展和自然语言机制的分阶段细化。
- [ ] Staging 历史热修未与 GitHub main 完整归并，此文档 PR 不试图解决该代码版本问题。

### 持续归档契约

1. 先确认当前分支、基线、现有设计文件和本阶段用户确认的产品原则。
2. 完成一个模块/阶段即提交该阶段文档、测试用例与 CHANGELOG 到 GitHub 独立分支。
3. PR 中说明状态为 DESIGN_DRAFT / PRODUCT_APPROVED / IMPLEMENTED / EXPERIENCE_PASS 等，**不混用**。
4. 下一次设计沿用已保存的同一个总索引与规则 ID，不复制第二套相冲突规则。
5. 不经明确授权合并、部署、使用真实用户资料或清理 stash。
