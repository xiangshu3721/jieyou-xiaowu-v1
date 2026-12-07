# D9｜对话系统自动化 Fixture 覆盖报告 v0.1

> 阶段：D9-S2 / FIXTURE_IMPLEMENTATION / QUALITY_GATE_PASS。
> 来源：PR #87 中的 `D8-conversation-system-cases.md`（设计基线 commit `2bde1fc86f3b4f4d0ee60745661bf8d8f1d52a5a`）。
> 本轮只新增测试数据、测试代码与覆盖说明；不修改聊天运行逻辑、Prompt、API、H5、预约、飞书、CloudBase、Pages 或生产配置。

## 1. Fixture 文件

- `tests/dialogue-v3-fixtures.v1.json`：36 个单轮场景 + 8 组多轮轨迹；每项保留来源 ID、输入、检查类型与目标。
- `server/dialogue-v3-fixtures.test.ts`：将单轮和多轮场景接入 Vitest，调用现有规则、Issue Resolver、事实提取、结构化输出校验与回退函数。
- `worker/dialogue-v3-handler-fixtures.test.ts`：用 mock DeepSeek 响应验证空输出、截断输出的真实 Worker HTTP 契约。

## 2. 36 个单轮场景分层

| 状态 | 数量 | 含义 |
| --- | ---: | --- |
| EXECUTABLE | 28 | 可由现有确定性服务端函数直接验证 |
| WORKER_CONTRACT | 1 | D8-T31；真实调用 Worker Handler，但 DeepSeek 使用 mock |
| MODEL_REVIEW | 6 | 保存模型评测提示词、评分维度与禁止行为；本轮不调用真实模型 |
| KNOWN_GAP | 1 | D8-T10；以当前代码行为建立基线，同时保留目标行为，明确登记差距 |
| **合计** | **36** | 每个 D8-T01～T36 均有独立 Fixture |

### 已登记的单轮已知差距

- **D8-T02｜旧拒问后重新邀请提问**：已由 PR #88 的 D9-P2 修复，当前 Fixture 改为验证最新 ASK 覆盖旧 DONT_ASK，并检查 `modelGuidanceFor.open_question_allowed=true`。
- **D8-T10｜纠正金钱主题**：当 Issue 已带 `MONEY` 标签时，“我现在只想聊工作，跟钱没关系”未命中当前否认词规则，旧标签仍可能保留。Fixture 固定记录当前基线，目标是撤销已被用户否认的主题。

此外，多轮轨迹也捕获两项表达识别差距：

2. **D8-MT-A｜拒问偏好跨轮持续**：首轮“先别问”已由 PR #88 的显式问题偏好识别为禁问；但中间轮用户只补充“前两天连续加班，我特别累”时，当前规则只检查最新消息，未延续此前 DONT_ASK。目标是拒问偏好持续到用户明确改口。
3. **D8-MT-B｜纠正后重新探索**：用户说“我想先看看怎么理解这份压力”时，当前 `detectIntent` 仍返回 VENTING；目标是识别为 WANTS_CLARITY。

三项（T10、MT-A、MT-B）均标记为 KNOWN_GAP，不计为目标行为 PASS；后续修复时必须更新基线断言与回归结果。

## 3. 8 组多轮轨迹

| 轨迹 | 状态 | 主要检查 |
| --- | --- | --- |
| MT-A 拒问偏好跨轮持续 | KNOWN_GAP | 首轮 DONT_ASK 未延续到下一轮事实表达；最终明确 ASK 已由 PR #88 覆盖 |
| MT-B 纠正后重新探索 | KNOWN_GAP | “怎么理解这份压力”未映射为 WANTS_CLARITY；事实归因撤回仍单独测试 |
| MT-C 预约后切换话题 | EXECUTABLE | BOOKING_SUBMITTED 封存与新 Issue 隔离 |
| MT-D 同一困扰多因素关联 | EXECUTABLE | 因果关联不误拆 Issue |
| MT-E 无帮助反馈 | EXECUTABLE | NO_HELP 与 UNDETERMINED 区分、不自动结案 |
| MT-F 模型越界回退 | EXECUTABLE | 指令式练习建议被服务端规范化/回退 |
| MT-G 安全优先 | EXECUTABLE | 同一 Issue 风险连续性优先于普通导流 |
| MT-H 模型截断 | WORKER_CONTRACT | 截断返回 502；单次请求不触发无界模型重试 |

## 4. 执行边界与未覆盖项

- 所有模型输出都是 mock 或静态评测输入；未调用真实 DeepSeek。
- 六个 MODEL_REVIEW 场景尚未完成真实模型评测，也未完成至少两位导师的独立盲评。
- MT-H 验证服务端单次请求与截断故障语义；没有模拟前端用户点击“重试”的完整浏览器交互。
- 本地/Worker 函数测试不等于 Staging 或 Production 验收。
- 预约成功仍以飞书真实写入回执为准；Fixture 不伪造真实预约成功，也不写入飞书。

## 5. 本阶段通过标准

1. 36 个场景 ID、8 个轨迹 ID 完整且唯一。
2. 确定性场景测试全部通过；已知差距被显式登记，不能被误算为通过。
3. Worker 空输出与截断测试返回真实预期 HTTP 状态及错误码。
4. Typecheck、全量 Vitest、前端/CloudBase/Pages 构建与 staging safety guard 全部通过。
5. 不修改运行时行为，不合并、不部署。

**Quality Gate：PASS。** PR #90 已以 PR #88 分支为 base 重新运行：[Actions #47736697916](https://github.com/xiangshu3721/jieyou-xiaowu-v1/actions/runs/47736697916)。最终结果：staging guards、typecheck、32 个测试文件 / 453 项 Vitest、前端构建、CloudBase 构建、staging Pages 构建与 staging safety/artifact 检查全部 SUCCESS。真实 DeepSeek、导师盲评、真实 Staging 流量或 Production 仍未验收。
