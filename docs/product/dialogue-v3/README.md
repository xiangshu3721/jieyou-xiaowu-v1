# 解忧小屋｜对话系统 V3 设计档案

> 状态：设计草案 v0.1，等待产品负责人复核；仅文档归档，不代表代码实现、模型体验或生产发布通过。
> 创建：2026-11-27。2026-12-05 从历史 Draft PR #78 恢复设计档案；新恢复分支以 GitHub main `76a95eaf4464318f64b89fef96796eb40e5a989f` 为基线。
> 历史 PR #78 的 head 已与当前 main 分叉（ahead 10 / behind 20），保留其历史记录，不直接合并或作为新的开发基线。生产实际运行版本仍需单独复验。

## 2026-12-06｜D7 设计已通过；D8「对话系统整合」待审

- D7 / MM-06～09 四方法及整合合同获产品负责人批准（仅设计）；48 条规则、72 个虚构场景、20 组多轮、10 项跨方法检查全部保留；真实运行仍 NOT_TESTED。
- [D8｜运行代码只读审计](D8-runtime-audit.md)：现有安全、Issue、用户意图、对话策略与回退代码已存在；JTBD 五类依然是影子模式。
- [D8｜统一决策与方法选择合同](D8-conversation-orchestrator.md)：一个服务端决策源、一轮一个主要回应动作、按需使用方法、一次普通模型生成。
- [D8｜36 个场景与 8 组多轮](D8-conversation-system-cases.md)：全为虚构测试设计，尚未真实运行。
- [D8｜最小迁移与验收计划](D8-minimal-migration-plan.md)：不新增 Agent、模型调用、飞书表、数据库或长期个人画像；实现、真实模型、盲评、Staging 和 Production 均另需授权。
- **D8 当前状态：DESIGN_DRAFT / PRODUCT_REVIEW_PENDING**。本轮只修改设计 Markdown，不触及线上 H5、Prompt、CloudBase、飞书或 ASVA。

## 2026-12-06｜D6「量化」批准，D7「抱持聆听／同理／共情／赞美」设计包

- D6 / MM-03「量化」产品负责人已批准设计（仅设计）。18 个虚构场景与 5 组多轮规则/体验尚未执行。
- 重新读取 SRC-MIRROR-01《镜像技术(1).pdf》第 6～9 页，分别核对 MM-06 抱持聆听、MM-07 同理、MM-08 共情、MM-09 赞美；同时对照空静爱、导师十原则原始材料。
- D7 首轮设计包含 4 张规则卡（各 12 条规则）、4 套案例（各 18 个虚构场景 + 5 组多轮轨迹）、1 份整合冲突合同（10 个跨方法场景）。
- **原典与产品适配分别记录**：文字 H5 不声称看到表情或读心；不假装 AI 有身体共情；赞美需有证据且不保证未来成功；默认专业共情、不做成交共情式自我暴露。
- 当前状态：D7 / DESIGN_DRAFT / PRODUCT_REVIEW_PENDING；只变更 Markdown，待产品审阅，不修改生产或新增模型/表格。

- [D7｜四方法整合与冲突合同](D7-integration-and-boundaries.md)：四种方法不按固定顺序执行；优先尊重用户意愿，不新增 Agent、飞书表或模型调用。
- [MM-06「抱持聆听」规则卡](method-cards/MM-06-holding-listening.md) / [案例](method-cards/MM-06-holding-listening-cases.md)：12 条规则、18 个虚构场景、5 组多轮。
- [MM-07「同理」规则卡](method-cards/MM-07-perspective-understanding.md) / [案例](method-cards/MM-07-perspective-understanding-cases.md)：12 条规则、18 个虚构场景、5 组多轮。
- [MM-08「共情」规则卡](method-cards/MM-08-empathic-responding.md) / [案例](method-cards/MM-08-empathic-responding-cases.md)：12 条规则、18 个虚构场景、5 组多轮。
- [MM-09「赞美」规则卡](method-cards/MM-09-evidence-based-praise.md) / [案例](method-cards/MM-09-evidence-based-praise-cases.md)：12 条规则、18 个虚构场景、5 组多轮。

## 2026-12-06｜D5 产品批准与 D6「量化」设计启动

- D5 / MM-04「厘清」产品负责人已批准设计（仅设计）。保留原规则卡及 18 个虚构场景、5 组多轮轨迹；所有执行层仍未测。
- 新增 [MM-03「量化」规则卡](method-cards/MM-03-quantify.md)与[设计级验收案例](method-cards/MM-03-quantify-cases.md)：D6 首轮设计草案，16 条规则、18 个独立虚构场景、5 组多轮轨迹，待产品审阅。
- MM-03 处理同一 Issue 的真实因素/选项梳理和自愿主观比较；Q05 只处理单一主观维度刻度，不自动换算百分比，不替用户决策。
- 仍在 PR #87 的设计文档分支；未触碰代码、H5、模型服务、飞书、CloudBase 或 ASVA。

## 2026-12-06｜D4 收束与 D5 启动

- Q08「挤牙膏式提问」已于 2026-12-06 获产品负责人批准（仅设计）；D4 / MM-05 的 Q01–Q08 设计包收束。
- [MM-04「厘清」规则卡](method-cards/MM-04-clarify.md)与[设计级验收案例](method-cards/MM-04-clarify-cases.md)：D5 首轮草案，16 条规则、18 个独立场景、5 组多轮轨迹；当前待产品审阅。
- MM-04 与 MM-02 聚焦、MM-03 量化及 MM-05 八种开放式提问的边界已单独记录。
- 本轮仅更新 Markdown 设计档案，不修改运行代码、Prompt、H5、CloudBase、Pages、飞书或生产配置。

## 2026-12-06｜D4.6–D4.8 进度

- [当前路线图](current-roadmap-2026-12-06.md)：记录 Q05–Q08 审阅状态、D4 收束条件和下一阶段 MM-04「厘清」。
- [Q06「换视角」规则卡](method-cards/MM-05-Q06-perspective.md)与[验收案例](method-cards/MM-05-Q06-perspective-cases.md)：朋友视角与未来视角均保留；产品负责人已批准设计，具体问法可后续调整。
- [Q07「描述现状」规则卡](method-cards/MM-05-Q07-observation.md)与[验收案例](method-cards/MM-05-Q07-observation-cases.md)：产品负责人已批准设计；文字 H5 只描述有证据的现象，不假装观察线下行为。
- [Q08「挤牙膏式提问」规则卡](method-cards/MM-05-Q08-gentle-probing.md)与[验收案例](method-cards/MM-05-Q08-gentle-probing-cases.md)：设计草案待产品审阅，强调给空间、跟随当前话题、捕捉新信息和适时停止。
- 本轮只归档设计文档，不修改运行代码、Prompt、H5、CloudBase、Pages、飞书或生产配置。

## 2026-12-05｜恢复进度

- [当前路线图](current-roadmap-2026-12-05.md)：当前 main 基线、旧 PR #78 迁移说明、D4 进度和后续计划。
- [Q05「刻度尺」规则卡](method-cards/MM-05-Q05-scale.md)与[虚构验收案例](method-cards/MM-05-Q05-scale-cases.md)：已完成设计草案，尚未产品批准或执行测试。
- 本次恢复仅迁移和更新设计文档；不修改运行代码、Prompt、H5、CloudBase、Pages、飞书或生产配置。

## 为什么建立本目录

保留 JTBD 的「用户当前任务 → 用户进展 → 本轮导师动作 → 用户反馈」主线，将 AI 导师身份、镜像原典、方法适配、真人式语言和可追溯技术实现解耦。目标不是增加 Agent，而是减少相互矛盾的规则、无效回复和逐句补丁。

## 架构六层（设计，不是固定聊天顺序）

1. 产品使命与 JTBD：用户为何而来、希望得到什么进展。
2. AI 导师身份：是谁、稳定的人格气质、角色与专业边界。
3. 镜像方法论：原典只读；产品方法可版本化。
4. JTBD 对话决策：安全 / Issue / 任务 / 进展 / 对话动作。
5. 真人式自然表达：以既定动作生成自然中文对话。
6. 质量治理：输出校验、无效回复降级、脱敏轨迹、跨轮回归和发布闸门。

## V3.1 新增：C04 数据训练与评测闭环

- [architecture-v3-overview.md](architecture-v3-overview.md)：更新的简单架构图，区分实时对话与离线训练。
- [conversation-data-learning.md](conversation-data-learning.md)：授权、清洗、标注、黄金案例、导师盲评、回归与可选微调的边界。
- [internal-mentor-pilot.md](internal-mentor-pilot.md)：公开 Pages 已有旧版入口、最新 Staging 未核验和新版本受控发布门槛。

**重要**：内测用户对话不得默认作为训练样本；本批文档不代表 V3 已开发或新 Pages 版本已发布。

## 历史进度快照（2026-11-29）

- [current-roadmap-2026-11-29.md](current-roadmap-2026-11-29.md)：区分 v1.9.0 已发布能力与 V3.1 设计状态，记录下一步优先级。
- [method-cards/MM-05-open-question-core.md](method-cards/MM-05-open-question-core.md)：开放式提问总控规则与上下游责任划分，DESIGN_DRAFT。
- [method-cards/MM-05-open-question-cases.md](method-cards/MM-05-open-question-cases.md)：16 个虚构场景、5 条多轮轨迹，设计用例 NOT_TESTED。
- [method-cards/MM-05-Q01-fact.md](method-cards/MM-05-Q01-fact.md)：Q01「了解事实」12 条细则、事实四态和停止追问机制，DESIGN_DRAFT。
- [method-cards/MM-05-Q01-fact-cases.md](method-cards/MM-05-Q01-fact-cases.md)：18 个虚构情境与 5 条多轮轨迹，NOT_TESTED。
- [method-cards/MM-05-Q02-feeling.md](method-cards/MM-05-Q02-feeling.md)：Q02「挖掘感受」12 条规则、用户感受/模型推测区分、退出机制，DESIGN_DRAFT。
- [method-cards/MM-05-Q02-feeling-cases.md](method-cards/MM-05-Q02-feeling-cases.md)：18 个虚构场景与 5 组多轮轨迹，NOT_TESTED。
- [method-cards/MM-05-Q03-best-worst.md](method-cards/MM-05-Q03-best-worst.md)：Q03「最好和最差」12 条规则、期望/担忧/假设区分与避免灾难化的边界，DESIGN_DRAFT。
- [method-cards/MM-05-Q03-best-worst-cases.md](method-cards/MM-05-Q03-best-worst-cases.md)：18 个虚构情境与 5 条多轮轨迹，NOT_TESTED。
- [method-cards/MM-05-Q04-magic-wand.md](method-cards/MM-05-Q04-magic-wand.md)：Q04「魔法棒提问」12 条规则，已修正为两种可选入口（已确认限制 / 用户主动邀请愿望想象），DESIGN_DRAFT v0.2。
- [method-cards/MM-05-Q04-magic-wand-cases.md](method-cards/MM-05-Q04-magic-wand-cases.md)：18 个虚构情境与 5 条多轮轨迹，NOT_TESTED。
- [method-cards/MM-05-Q05-scale.md](method-cards/MM-05-Q05-scale.md)：Q05「刻度尺」规则卡 v0.1，单一主观维度、自愿评分、刻度锚点与退出机制，DESIGN_DRAFT。
- [method-cards/MM-05-Q05-scale-cases.md](method-cards/MM-05-Q05-scale-cases.md)：18 个虚构情境与 5 条多轮轨迹，NOT_TESTED。
- [method-cards/MM-05-Q06-perspective.md](method-cards/MM-05-Q06-perspective.md)：Q06「换视角」规则卡；朋友视角与未来视角均保留，PRODUCT_APPROVED（设计）。
- [method-cards/MM-05-Q06-perspective-cases.md](method-cards/MM-05-Q06-perspective-cases.md)：18 个虚构情境与 5 组多轮轨迹，NOT_TESTED。
- [method-cards/MM-05-Q07-observation.md](method-cards/MM-05-Q07-observation.md)：Q07「描述现状」规则卡，PRODUCT_APPROVED（设计）。
- [method-cards/MM-05-Q07-observation-cases.md](method-cards/MM-05-Q07-observation-cases.md)：18 个虚构情境与 5 组多轮轨迹，NOT_TESTED。
- [method-cards/MM-05-Q08-gentle-probing.md](method-cards/MM-05-Q08-gentle-probing.md)：Q08「挤牙膏式提问」规则卡，PRODUCT_APPROVED（设计）。
- [method-cards/MM-05-Q08-gentle-probing-cases.md](method-cards/MM-05-Q08-gentle-probing-cases.md)：18 个虚构情境与 5 组多轮轨迹，NOT_TESTED。
- [method-cards/MM-04-clarify.md](method-cards/MM-04-clarify.md)：D5 / MM-04「厘清」规则卡，PRODUCT_APPROVED（设计）。
- [method-cards/MM-04-clarify-cases.md](method-cards/MM-04-clarify-cases.md)：18 个虚构场景与 5 组多轮轨迹，NOT_TESTED。
- [method-cards/MM-03-quantify.md](method-cards/MM-03-quantify.md)：D6 / MM-03「量化」规则卡，PRODUCT_APPROVED（仅设计）。
- [method-cards/MM-03-quantify-cases.md](method-cards/MM-03-quantify-cases.md)：18 个虚构场景和 5 组多轮轨迹，NOT_TESTED。

D4–D7 的方法设计档案已形成，D7 已获产品审核批准；当前是 D8「系统整合」设计审阅，之后为 D9「最小实现、真实模型及导师评测闭环」。不改原典编号，不意味着 V3.1 运行代码已经开发或生产发布。

## 当前阶段交付物（A02 / A03）

| 文件 | 用途 | 状态 |
| --- | --- | --- |
| [mentor-identity-charter.md](mentor-identity-charter.md) | A02 导师身份宪章、不可偏移的角色行为 | 草案 v0.1 |
| [mentor-role-rulecards.md](mentor-role-rulecards.md) | A02 R01–R10 的触发、禁区、例外与可观察验收 | 草案 v0.1 |
| [methodology-source-index.md](methodology-source-index.md) | A03 原典来源、原始结构、适用边界与归档状态 | 草案 v0.1 |
| [mirror-method-mapping.md](mirror-method-mapping.md) | A03 原典 → 产品方法映射（不替代原文） | 草案 v0.1 |
| [method-cards/MM-02-focus.md](method-cards/MM-02-focus.md) | A03 聚焦方法：输入输出、决策、边界与异常 | 草案 v0.1 |
| [method-cards/MM-02-focus-cases.md](method-cards/MM-02-focus-cases.md) | 聚焦方法 16 个独立场景与 4 条多轮轨迹 | 设计用例、未执行 |
| [method-application-register.md](method-application-register.md) | 应用规则、冲突处理、优先级与版本 | 草案 v0.1 |
| [mentor-identity-test-cases.md](mentor-identity-test-cases.md) | 角色、提问、方法与安全边界的多轮验收案例 | 草案 v0.1 |
| [CHANGELOG.md](CHANGELOG.md) | 每阶段保存成果、变更与后续待办 | 持续更新 |

## 已确认的最新产品要求（与旧版区分）

- 普通解忧对话全程不直接替用户给答案、步骤、方案和练习；以倾听、镜像、开放提问、用户自主觉察为核心。
- **开放式提问是探索能力的核心，但不是每轮强制共情 + 提问。** 用户明确邀请提问时应真实提一个与上下文相关的开放问题。
- 用户最新的明确意愿优先于旧的普通交流偏好；用户拒绝提问、暂停、结束应被尊重。
- 安全危机所需现实支持、专业转介和用户明确要求的真人预约是独立优先边界。
- 原典不可因产品行为合同而修改；如原典允许、产品不采用，必须记录差异。
- 对外如实表明 AI 身份，不宣称具备真人情感、临床资质或绝对保密能力。

以上为此前交互确认的产品方向；**本目录的新增细节仍需产品复核，未自动升格为已实施规则**。

## 保存与交接约定

- 每完成一个独立设计阶段，先更新对应 Markdown + 本目录 CHANGELOG，再生成独立文档 PR，附 commit SHA、基线、变更、待审核决策、明确未验证项；未经授权不直接合并或部署。
- 不通过修改旧文档来伪造当时已确认的事实；新规则保留历史记录与来源。
- 原典变更仅接受新的原始版本登记；解读与适配变更不覆盖原典。
- 全量代码重构、正式上线、真实模型付费评测、飞书写入需要单独授权。

## 后续设计顺序（历史计划；当前状态以 current-roadmap-2026-12-05.md 为准）

1. A02 角色边界细则与多轮角色一致性验收（等待本批审阅）。
2. A03 八种开放式提问及聚焦、厘清、量化的单方法规则卡；再补同理共情、抱持聆听、赞美。
3. JTBD 五类任务、进展证据、切换与结束的独立决策合同。
4. 高质量开放问题生成 + 真人式语言机制 + 回复校验。
5. 版本、脱敏追踪、多轮黄金案例、Staging 实施与人工验收。

## 现存系统文件（仅供工程迁移时对照）

ai/system-prompt.md、ai/conversation-rules.md、ai/naturalness-rules.md、server/rules.ts、server/structured.ts、server/issue.ts、server/model-guidance.ts、worker/handler.ts。不得在本阶段修改这些文件。
