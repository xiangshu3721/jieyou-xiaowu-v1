# D8.0｜V3.1 对话内核只读核对与差距登记（2026-12-06）

> 阶段：DESIGN_AUDIT / NOT_IMPLEMENTED / PRODUCT_REVIEW_PENDING。
> 代码检查基线：PR #87 head `eef8e484816f9109ecf0b8ce6e7c369da8ce2cec`，与该分支包含的运行代码一致；这是**仓库文件只读检查**，不是生产流量实测、服务端配置回读或真实模型验收。
> 仅为后续 D8 最小增量方案提供依据，不改代码、Prompt、H5、Worker、CloudBase、Pages、飞书或 ASVA。

## 1. 已存在的能力与真实文件

| 能力 | 源文件（现有） | 只读核对结论 | D8 不应做的事 |
| --- | --- | --- | --- |
| 安全信号、专业路由、主诉分析 | `server/rules.ts` 的 `detectSafety` / `analyzeConversation`、`src/shared.ts` 的 `SafetyStatus` / `TriageRouting` | 已有三类安全状态与四种分流类型 | 新建第二套风险路由替代原基线 |
| Issue 生命周期 | `server/issue.ts` 的 `resolveCurrentIssue`，`src/shared.ts` 的 `IssueLifecycle` | 已有 NEW/CONTINUE/RESUME，PAUSED/CLOSED/AWAITING_TOPIC/BOOKING_SUBMITTED 等状态 | 用模型生成的文字直接改变 Issue |
| 意图与进展 | `server/rules.ts` 的 `resolveConversationIntent`、`detectHelpProgress` | 已有用户意愿和 PROGRESS/NO_HELP/UNDETERMINED | 把模型主观满意度当用户已取得进展 |
| 当前任务（JTBD-01） | `server/current-job.ts` 的 `classifyCurrentJob` / `currentJobShadowFromAnalysis` | 当前是**影子分类**，五类 EXPRESS、UNDERSTAND、ACT、SETTLE、UNDETERMINED；安全、专业、真人需求在这五类之外。Worker 按请求 `currentJobShadow===true` 才附加，默认不改回复 | 把影子标签说成已在线上控制回复 |
| 本轮策略 | `server/rules.ts` 的 `selectDialogueStrategy`、`server/model-guidance.ts` | 已有 `primary_response_strategy`、`response_goal`、`ask_question`、`no_more_questions`；不是独立名叫 `DialogueAct` 的现行字段 | 再建一个并行决策中心和第二个模型 |
| 回复生成 | `worker/handler.ts` 的 `POST /api/chat`、`worker/prompts.ts`、`ai/*.md` | 分析基线→服务端指令→一次 DeepSeek 生成；安全/部分对话控制存在不调用模型的快速返回 | 无条件增加逐方法模型调用 |
| 解析/校验/回退 | `server/structured.ts` 的 `parseAssistantOutput`、`mergeAnalysis`、`normalizeUserReply`、`fallbackReply` | 已有部分去重、越界建议拦截、拒问和预约保护、回退 | 直接信任模型返回的安全/预约/Issue 字段 |
| 模型诊断 | `worker/handler.ts` 的 `diagnostics`、`ChatDiagnosticCode` | 已有模型空回复、解析失败、回复被拒、fallback 使用等故障分类 | 新增含敏感聊天正文的逐轮遥测 |
| 其他服务入口 | `server/http.ts` | 同名 HTTP 处理路径与 Worker 实现不完全相同；Worker 含更多真实路由和异常处理分支 | 只改一个入口却宣称所有路径一致 |
| 浏览器与运营统计 | `src/client/main.tsx`、`worker/handler.ts` | H5、预约与飞书运营统计已有独立流程 | D8 混入已完成的运营统计改造 |

## 2. 已看到的协议细节

- `SafetyStatus` = `NO_SIGNAL_DETECTED | NEEDS_CLARIFICATION | URGENT`。
- `TriageRouting` = `AI_SUPPORT | HUMAN_MENTOR | PROFESSIONAL_REFERRAL | SAFETY_SUPPORT`。
- `DialogueStrategy` 现有枚举为 `LISTEN | MIRROR | EMPATHIZE | CLARIFY_FACT | QUANTIFY | CLARIFY_GOAL | REFRAME | PROVIDE_HELP | NORMALIZE | ASSESSMENT | SUMMARIZE | HANDOFF | CONTINUE`。
- `ConversationMode` = `LISTEN | CLARIFY | MIRROR | ASSESS | HELP | ASSESSMENT | HANDOFF`。
- `no_more_questions=true` 是禁止普通追问的硬边界；`ask_question=false` **不是**一律禁问，当前 `modelGuidanceFor` 明确允许在非禁止状态下产生一个有价值的自然开放问题。
- `current_job` 分类仍为影子模式，不能成为未经验证的生产动作决定者。
- Worker 对模型无正文回复及 token 截断存在 HTTP 502 返回；解析失败可能尝试抽取自然文本并校验，再回退。不能对外声称模型失败时总能回复成功。
- `server/http.ts` 与 Worker 的回复处理不完全一致，属于未来实现阶段需要盘点/对齐的代码面，不自动判为生产故障。

## 3. 需要补齐、但本轮尚未实际实现的部分

| GAP | 现状依据 | 最小设计方向 | 验证类型 |
| --- | --- | --- | --- |
| D8-G01 策略→方法选择合同 | 已有对话策略，MM-02～09 是纯文档 | 不新建 Agent；将“主策略 + 单个方法偏好 + 证据”作为非破坏性约束 | Handler Mock + 真模型 |
| D8-G02 输出完成质量 | 现有部分检查依赖问号/词组，不能证明问题自然且有效 | 增加有意义开放提问、修正旧理解、尊重用户边界的评测断言；必要时分层校验 | 离线案例 + 导师盲评 |
| D8-G03 method 切换与跨轮进展 | 当前事实、Issue 和帮助进展字段存在，但无统一方法策略验收合同 | 不加长期记忆表；复用当前 Issue 事实/纠正和用户当前意愿 | 跨轮回归 |
| D8-G04 回退质量 | 现有 fallback 有些固定语句，可能在自然度/近期事实贴合上不充分 | 不额外模型调用；按本轮已选动作/风险边界生成简洁安全回退，避免循环重问 | 合成异常测试 |
| D8-G05 双服务入口差异 | `server/http.ts` 与 `worker/handler.ts` 均存在 | 先确认真正发布入口，再选最小共享逻辑或契约一致性测试 | 构建/HTTP 对比 |
| D8-G06 Prompt 冲突治理 | `ai/conversation-rules.md` 和 `ai/naturalness-rules.md` 有历史“轻量帮助”的表达；`ai/routing-rules.md` 仍写“建议、练习”，而 `ai/system-prompt.md` 明确普通对话不直接给方案 | 以后实现时在单一权威产品合同下对齐，禁止只靠关键词 patch；本轮不修改 Prompt | 静态扫描 + 模型体验 |
| D8-G07 安全/预约双路径保护 | 当前已有安全和飞书提交逻辑 | 保留原保障和返回兼容，不让方法选择影响预约写入结果 | 既有回归 + E2E |

## 4. 本阶段不可声明的结果

- 未运行真实 DeepSeek 多轮、导师盲评、staging 或生产 UI。
- 未核实线上 CloudBase 当前运行 SHA/环境变量；只读仓库不等于生产验收。
- D8 文档产生并不能证明 `primary_response_strategy` 已真实映射 D7 方法，也不能证明现在每次回复自然、无幻觉或无重复问题。
- 与业务有关的新增模型调用数、耗时、成本和稳定性必须等实现且测量后才可确认。

## 5. 交付链接

- [D8 统一运行与输出合同](D8-conversation-orchestrator.md)
- [D8 设计级验收案例](D8-conversation-system-cases.md)
- [D8 最小迁移与验收计划](D8-minimal-migration-plan.md)
