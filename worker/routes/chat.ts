import type { ChatMessage, ConversationAnalysis } from '../../src/shared.js';
import { currentJobShadowFromAnalysis } from '../../server/current-job.js';
import { annotateAnalysis, applyDeclinedHandoff, messagesForIssue, parseIssueContext, resolveCurrentIssue, userContextText, userMessagesForIssue } from '../../server/issue.js';
import { modelGuidanceFor } from '../../server/model-guidance.js';
import { analyzeConversation, buildConversationUnderstanding, deniedTopicsForText, emergencyReply, recentSafetyStatus, resetForAwaitingTopic, safetyClarificationReply } from '../../server/rules.js';
import { fallbackReply, mergeAnalysis, naturalReply, normalizeUserReply, parseAssistantOutput, replyPartsForDisplay } from '../../server/structured.js';
import { callDeepSeek, callDeepSeekCompletion } from '../clients/deepseek.js';
import { apiConfig, ExternalServiceError, type HandlerDeps, type WorkerEnv } from '../env.js';
import { conversationText, json, messagesValue, readBody } from '../http-utils.js';
import { growthStoreFor } from './growth.js';

type ChatDiagnosticCode =
  | 'MODEL_SUCCESS'
  | 'MODEL_EMPTY'
  | 'MODEL_PLAIN_TEXT_ACCEPTED'
  | 'MODEL_PARSE_FAILED'
  | 'MODEL_OUTPUT_TRUNCATED'
  | 'MODEL_REPLY_REJECTED'
  | 'FALLBACK_USED';

type MirrorTriageStage = 'EXPLORING' | 'INVITE_READY' | 'DIRECT_HANDOFF';

function detectMirrorConversionScenes(userTexts: string[], latestText: string): string[] {
  const joined = userTexts.join('\n');
  const scenes: string[] = [];
  if (/但是|又想|一方面.{0,18}另一方面|拉扯|矛盾|叛逆|反复|每次都|总是|循环|忍不住|控制不住|自我怀疑|内耗|卡住/.test(joined)) {
    scenes.push('深层内在冲突或反复循环');
  }
  if (/好几个月|半年|一年|好几年|很久|长期|一直|每天|睡不着|失眠|[789]分|10分|撑不住|崩溃|影响/.test(joined)) {
    scenes.push('持续高强度消耗');
  }
  if (/试过|看书|调节|硬忍|忍着|熬着|克制|转移注意力|还是不行|没用|走不出来|解不开/.test(joined)) {
    scenes.push('自行调整仍卡在原地');
  }
  if (/怎么.{0,8}(?:走出来|打破|改掉|破局|解决|松开)|彻底|深聊|理透|找人聊/.test(latestText)) {
    scenes.push('用户流露破局或深聊意愿');
  }
  return scenes;
}

function hasNaturalHumanInvitation(text: string): boolean {
  if (!text.trim()) return false;
  if (/(?:不|先不|暂不|不用|不必|无需).{0,6}(?:预约|找)(?:真人|导师)/.test(text) && !/预约真人聊聊/.test(text)) {
    return false;
  }
  return /预约真人聊聊|预约.{0,10}(?:真人|导师)|真人导师.{0,16}(?:一对一|陪伴|梳理|聊聊)|1v1.{0,8}(?:梳理|陪伴|空间)/.test(text);
}

export function safetyGateFor(body: Record<string, unknown>) {
  const messages = messagesValue(body.messages);
  const currentIssueId = typeof body.currentIssueId === 'string' && body.currentIssueId.trim() ? body.currentIssueId.trim() : '';
  const scopedMessages = currentIssueId ? messagesForIssue(messages, currentIssueId) : messages;
  const safetyStatus = recentSafetyStatus(scopedMessages);
  return {
    allowed: safetyStatus === 'NO_SIGNAL_DETECTED',
    safety_status: safetyStatus,
    reply: safetyStatus === 'URGENT' ? emergencyReply : safetyStatus === 'NEEDS_CLARIFICATION' ? safetyClarificationReply : null,
  };
}

/**
 * JTBD-01 影子模式：集中、无副作用地按需为 HTTP 200 /api/chat 响应附加 current_job。
 * 仅在 enabled 时写入 analysis.current_job，绝不触碰 reply / reply_parts / routing /
 * CTA / safety / Fallback；默认（未开启开关）原样返回，JSON 契约完全不变。
 */
function attachCurrentJobShadow(
  responseBody: Record<string, unknown>,
  analysis: ConversationAnalysis,
  enabled: boolean,
  analysisMessages: ChatMessage[],
  latestUserMessage: string,
): Record<string, unknown> {
  if (!enabled) return responseBody;
  analysis.current_job = currentJobShadowFromAnalysis(
    analysis,
    latestUserMessage,
    analysisMessages.filter((message) => message.role === 'user').map((message) => message.content),
  );
  return responseBody;
}

export async function handleChatRoutes(request: Request, url: URL, env: WorkerEnv, deps: HandlerDeps): Promise<Response | null> {
  const allowAll = Boolean(deps.allowAllOrigins);
  const invokeCompletion = deps.callDeepSeekCompletion || ((messages, temperature, options) => callDeepSeekCompletion(env, messages, temperature, options));
  const invokeDeepSeek = deps.callDeepSeek || ((messages, temperature) => callDeepSeek(env, messages, temperature));

  if (request.method === 'POST' && url.pathname === '/api/safety-gate') {
    const body = await readBody(request);
    return json(200, safetyGateFor(body), request, allowAll);
  }

  if (request.method === 'POST' && url.pathname === '/api/chat') {
    try {
      const body = await readBody(request);
      const messages = messagesValue(body.messages, true);
      const latestText = messages.filter((item) => item.role === 'user').at(-1)?.content || '';
      if (!messages.length || !latestText) return json(400, { error: '请先输入你想聊的内容' }, request, allowAll);
      const requestedIssueId = typeof body.currentIssueId === 'string' && body.currentIssueId.trim() ? body.currentIssueId.trim() : undefined;
      const issueContext = parseIssueContext(body.issue, requestedIssueId || 'issue-current');
      const knownIssues = Array.isArray(body.issues)
        ? body.issues.filter((item: unknown) => item && typeof item === 'object' && typeof (item as Record<string, unknown>).issue_id === 'string')
          .slice(0, 50).map((item: unknown) => parseIssueContext(item))
        : [];
      const issueMessages = messagesForIssue(messages, issueContext.issue_id);
      const safetyStatus = recentSafetyStatus(issueMessages);
      const currentUserMessages = userMessagesForIssue(messages, issueContext.issue_id);
      const previousUserMessages = issueContext.status === 'AWAITING_TOPIC' ? [] : currentUserMessages.slice(0, -1);
      const resolution = resolveCurrentIssue({
        message: latestText,
        currentIssueId: issueContext.issue_id,
        currentIssue: issueContext,
        previousMessages: previousUserMessages,
        allPreviousMessages: messages.slice(0, -1),
        knownIssues,
        previousTopics: issueContext.topic_tags,
        safetyDetected: safetyStatus !== 'NO_SIGNAL_DETECTED',
      });
      const resuming = resolution.issue_action === 'RESUME_PREVIOUS';
      const targetIssue = resuming
        ? knownIssues.find((issue) => issue.issue_id === resolution.current_issue_id)
          || parseIssueContext({ issue_id: resolution.current_issue_id })
        : issueContext;
      const analysisMessages = resuming
        ? [...messagesForIssue(messages.slice(0, -1), resolution.current_issue_id),
          { role: 'user' as const, content: latestText, issueId: resolution.current_issue_id }]
        : resolution.issue_action === 'CREATE_NEW'
          ? (resolution.awaiting_topic ? [] : [{ role: 'user' as const, content: latestText }])
          : issueContext.status === 'AWAITING_TOPIC'
            ? [{ role: 'user' as const, content: latestText }]
            : issueMessages;
      const contextText = userContextText(analysisMessages.slice(0, -1));
      const precedingTurn = analysisMessages.at(-2);
      const precedingAssistantReply = precedingTurn?.role === 'assistant' ? precedingTurn.content : null;
      const activeSafetyStatus = resuming ? recentSafetyStatus(analysisMessages) : safetyStatus;
      const userTurnCount = resuming
        ? Math.max(targetIssue.user_turn_count ?? 0, analysisMessages.filter((message) => message.role === 'user').length - 1) + 1
        : resolution.awaiting_topic
          ? 0
          : resolution.issue_action === 'CREATE_NEW' || issueContext.status === 'AWAITING_TOPIC'
            ? 1
            : Math.max(1, currentUserMessages.length);
      const issueTopicTags = resolution.issue_action === 'CREATE_NEW' ? [] : targetIssue.topic_tags;
      const understanding = buildConversationUnderstanding(analysisMessages, issueTopicTags);
      const rawBaseline = analyzeConversation(latestText, contextText, {
        issueId: resolution.current_issue_id,
        issueStatus: resolution.awaiting_topic ? 'AWAITING_TOPIC' : resolution.issue_action === 'CREATE_NEW' || targetIssue.status === 'AWAITING_TOPIC' ? 'ACTIVE' : (resuming || (resolution.issue_action === 'CONTINUE_CURRENT' && targetIssue.status === 'PAUSED') || (resolution.issue_action === 'CONTINUE_CURRENT' && targetIssue.status === 'CLOSED' && (resolution.control_intent === 'CONTINUE_CURRENT_TOPIC' || resolution.control_intent === 'ACCEPT_HANDOFF'))) ? 'ACTIVE' : targetIssue.status,
        userTurnCount,
        handoffOffered: resolution.issue_action === 'CREATE_NEW' ? false : targetIssue.handoff_state === 'DECLINED' ? false : targetIssue.handoff_offered,
        previousTopics: targetIssue.topic_tags,
        issueTopicTags,
        newIssueDetected: resolution.new_issue_detected,
        newIssueConfidence: resolution.new_issue_confidence,
        controlIntent: resolution.control_intent,
        understanding,
        safetyStatus: activeSafetyStatus,
        precedingAssistantReply,
      });
      let baseline = resolution.awaiting_topic ? resetForAwaitingTopic(rawBaseline, resolution.previous_issue_id) : annotateAnalysis(rawBaseline, resolution);
      if (resolution.control_intent === 'DECLINE_HANDOFF' || (resolution.issue_action !== 'CREATE_NEW' && targetIssue.handoff_state === 'DECLINED' && resolution.control_intent !== 'ACCEPT_HANDOFF')) baseline = applyDeclinedHandoff(baseline);
      const currentJobShadowEnabled = body.currentJobShadow === true;
      const withCurrentJobShadow = (responseBody: Record<string, unknown>, analysis: ConversationAnalysis) =>
        attachCurrentJobShadow(responseBody, analysis, currentJobShadowEnabled, analysisMessages, latestText);
      const promptVersion = env.PROMPT_VERSION || 'v1.9.0';

      if (baseline.safety_status === 'URGENT') return json(200, withCurrentJobShadow({ reply: emergencyReply, reply_parts: replyPartsForDisplay(emergencyReply, baseline), analysis: baseline, promptVersion, model: 'safety-rule' }, baseline), request, allowAll);
      if (baseline.safety_status === 'NEEDS_CLARIFICATION') return json(200, withCurrentJobShadow({ reply: safetyClarificationReply, reply_parts: replyPartsForDisplay(safetyClarificationReply, baseline), analysis: baseline, promptVersion, model: 'safety-rule' }, baseline), request, allowAll);
      if (resolution.return_lookup) {
        const lookupReply = resolution.return_lookup === 'AMBIGUOUS'
          ? '我们前面聊过不止一件事。你想回到哪一件？说说那个主题，我就接着之前的内容聊。'
          : '我在这次聊天记录里没找到那个旧话题。你可以简单提醒我之前聊到了哪儿。';
        return json(200, withCurrentJobShadow({ reply: lookupReply, reply_parts: replyPartsForDisplay(lookupReply, baseline), analysis: baseline, promptVersion, model: 'control-rule' }, baseline), request, allowAll);
      }
      if (resolution.awaiting_topic) return json(200, withCurrentJobShadow({ reply: '可以呀，换个话题。你想聊什么？', reply_parts: ['可以呀，换个话题。你想聊什么？'], analysis: baseline, promptVersion, model: 'control-rule' }, baseline), request, allowAll);
      if (resolution.control_intent === 'DECLINE_HANDOFF') return json(200, withCurrentJobShadow({ reply: '可以，我们继续按你舒服的节奏聊。', reply_parts: ['可以，我们继续按你舒服的节奏聊。'], analysis: baseline, promptVersion, model: 'control-rule' }, baseline), request, allowAll);
      if (resolution.control_intent === 'PAUSE_TOPIC') return json(200, withCurrentJobShadow({ reply: '好的，需要的时候随时回来。', reply_parts: ['好的，需要的时候随时回来。'], analysis: baseline, promptVersion, model: 'control-rule' }, baseline), request, allowAll);
      if (resolution.control_intent === 'RESOLVE_TOPIC') return json(200, withCurrentJobShadow({ reply: '那就好，需要的时候随时回来。', reply_parts: ['那就好，需要的时候随时回来。'], analysis: baseline, promptVersion, model: 'control-rule' }, baseline), request, allowAll);

      let watchGuidance = '';
      if (typeof body.localWatchText === 'string' && body.localWatchText.trim()) {
        const localWatchText = body.localWatchText.trim().slice(0, 120);
        const relevant = localWatchText.split(/[，。；、：\s,.;:!?！？“”「」]+/).map((item) => item.trim()).filter((item) => item.length >= 2).some((item) => latestText.includes(item)) || (localWatchText.includes('焦虑') && /焦虑|紧张|担心/.test(latestText)) || (localWatchText.includes('睡') && /睡|失眠|熬夜/.test(latestText)) || (localWatchText.includes('拒绝') && /拒绝|边界|不好意思|答应/.test(latestText));
        if (relevant) watchGuidance = `\n用户本周在「最近的我」里选了一个轻轻留意的方向：“${localWatchText}”。只有在当前内容确实相关时，才自然地轻轻呼应，不要提“后台记录”或强行引导。`;
      } else if (body.growthConsent === true && typeof body.growthId === 'string') {
        const growthStore = growthStoreFor(env, deps);
        const watch = growthStore ? await growthStore.getActiveWatch(body.growthId.trim()) : null;
        if (watch) {
          const source = `${watch.title}${watch.description}`;
          const relevant = source.split(/[，。；、：\s,.;:!?！？]+/).map((item) => item.trim()).filter((item) => item.length >= 2).some((item) => latestText.includes(item)) || (source.includes('焦虑') && /焦虑|紧张|担心/.test(latestText)) || (source.includes('睡') && /睡|失眠|熬夜/.test(latestText));
          if (relevant) watchGuidance = `\n用户曾选择本周一起留意“${watch.title}”。只有在当前内容确实相关时，才自然地轻轻带到这个观察方向，不要提“观察项”或后台记忆，也不要强行引导。`;
        }
      }
      const deniedTopics = deniedTopicsForText(analysisMessages.filter((message) => message.role === 'user').map((message) => message.content).join('\n'));
      const guidance = modelGuidanceFor(baseline, latestText) as Record<string, unknown>;
      if (deniedTopics.includes('MONEY')) guidance.do_not_assume = ['MONEY: 用户已明确否认当前经济压力、收入或欠钱问题，后续不要把旧提及当作现实事实'];
      let flashCardGuidance = '';
      let isFlashCardMode = false;
      let mirrorStage: MirrorTriageStage = 'EXPLORING';
      if (body.mode === 'flash_card' && body.flashCard && typeof body.flashCard === 'object') {
        isFlashCardMode = true;
        const card = body.flashCard as Record<string, unknown>;
        const category = typeof card.category === 'string' ? card.category.trim().slice(0, 20) : '';
        const title = typeof card.title === 'string' ? card.title.trim().slice(0, 40) : '';
        const keyword = typeof card.keyword === 'string' ? card.keyword.trim().slice(0, 40) : '';
        const cardMessage = typeof card.message === 'string' ? card.message.trim().slice(0, 160) : '';
        const meaning = typeof card.meaning === 'string' ? card.meaning.trim().slice(0, 1200) : '';
        const cardMeta = [category, title ? `「${title}」` : '', keyword ? `关键词：${keyword}` : '', cardMessage ? `寄语：${cardMessage}` : ''].filter(Boolean).join(' · ');
        const meaningBlock = meaning ? `\n【ASVA 官方牌义参考（仅供你内部理解，严禁照搬讲课或堆砌术语，要化成贴合用户处境的自然人话）】\n${meaning}\n` : '\n';
        const mirrorRules = deps.prompts.mirrorCard ? `\n${deps.prompts.mirrorCard}\n` : '';

        const issueUserTexts = analysisMessages.filter((message) => message.role === 'user').map((message) => message.content);
        const recentAssistantTexts = analysisMessages.filter((message) => message.role === 'assistant').slice(-2).map((message) => message.content);
        const recentlyInvited = recentAssistantTexts.some((text) => hasNaturalHumanInvitation(text));
        const hasInvitedBefore = analysisMessages.some((message) => message.role === 'assistant' && hasNaturalHumanInvitation(message.content));
        const matchedScenes = detectMirrorConversionScenes(issueUserTexts, latestText);
        const explicitBreakthrough = matchedScenes.includes('用户流露破局或深聊意愿');

        if (baseline.handoff_mode === 'DIRECT_HANDOFF' || baseline.user_intent === 'WANTS_HUMAN') {
          mirrorStage = 'DIRECT_HANDOFF';
        } else if (
          baseline.safety_status === 'NO_SIGNAL_DETECTED'
          && baseline.handoff_state !== 'DECLINED'
          && !recentlyInvited
          && (
            (userTurnCount >= 4 && (matchedScenes.length >= 1 || baseline.minimum_sufficient_judgment || baseline.handoff_ready))
            || userTurnCount >= 5
            || (userTurnCount >= 3 && explicitBreakthrough)
          )
        ) {
          mirrorStage = 'INVITE_READY';
        } else {
          mirrorStage = 'EXPLORING';
        }

        if (mirrorStage === 'INVITE_READY' || mirrorStage === 'DIRECT_HANDOFF') {
          guidance.show_booking_button = true;
          guidance.booking_button_text = '预约真人聊聊';
        } else {
          guidance.show_booking_button = false;
        }

        const sceneNote = matchedScenes.length ? `已识别的高价值转化场景：${matchedScenes.join('、')}。` : '';
        const echoNote = hasInvitedBefore ? '（注：此前曾温和提过一次真人预约，如本轮确实聊出了更深一层的新突破，可换个贴合本轮新发现的角度轻轻二次呼应，切忌生硬催促。）' : '';
        const stageDirective = mirrorStage === 'DIRECT_HANDOFF'
          ? '【当前阶段：DIRECT_HANDOFF · 直接承接真人意愿】用户已明确希望找真人聊聊：请先用 1-2 句温暖具体的共情接住对方，再自然告诉对方直接点击下方的「预约真人聊聊」，由真人导师一对一陪伴（注意：真人预约不是免费的，切勿承诺或提及“免费”“公益”）。'
          : mirrorStage === 'INVITE_READY'
            ? `【当前阶段：INVITE_READY · 从容择机丝滑引导真人】${sceneNote}${echoNote}当前已聊满足够轮次，允许你在本轮按「深度看见 → 点破一层 → 托出真人场域价值 → 零压迫留白邀请」四步真人导师口吻，自然引导用户点击下方的「预约真人聊聊」（注意：真人服务不是免费的，绝不要提及“免费”或“公益”；同时说明想继续在这里多聊两句也随时欢迎）。如果用户本轮刚刚抛出一个全新的关键冲突、你判断还需要先共情厘清 1 轮才更丝滑，也可以本轮先不提预约、只做深度共情与 1 个高质量开放式提问。`
            : '【当前阶段：EXPLORING · 镜像共情与开放式厘清】从容陪伴，严禁提前提及真人、导师或预约！请像温暖有洞察力的真人镜像导师一样，先用 1-2 句真诚共情接住用户眼前的拉扯与感受（绝不机械复述原话），结合当前卡牌的牌面或牌义，用 1 个自然有温度的开放式问题（了解事实/挖掘感受/0-10 分量化/换视角等）陪用户把核心卡点看清。';

        flashCardGuidance = `\n\n【当前探索卡牌（ASVA 镜像神通卡 · 卡牌+问诊模式，第 ${userTurnCount} 轮）】\n用户当前抽到的卡牌：${cardMeta}${meaningBlock}${mirrorRules}\n${stageDirective}`;
      }
      const serverGuidance = `\n\n服务端对话控制（不要原样展示给用户）：\n${JSON.stringify(guidance)}${watchGuidance}${flashCardGuidance}`;
      const completion = await invokeCompletion(
        [{ role: 'system', content: deps.prompts.chat + serverGuidance }, ...analysisMessages.map(({ role, content }) => ({ role, content }))],
        0.4,
        { maxTokens: 1_600 },
      );
      const diagnostics: { codes: ChatDiagnosticCode[]; model: string; finish_reason: string | null; fallback_used: boolean } = {
        codes: ['MODEL_SUCCESS'],
        model: completion.model || apiConfig(env).deepseek.model,
        finish_reason: completion.finishReason,
        fallback_used: false,
      };
      const parsed = completion.content && completion.finishReason !== 'length' ? parseAssistantOutput(completion.content) : null;
      const analysis = mergeAnalysis(baseline, parsed);
      if (isFlashCardMode && analysis.safety_status === 'NO_SIGNAL_DETECTED' && analysis.handoff_state !== 'DECLINED') {
        if (mirrorStage === 'INVITE_READY' || mirrorStage === 'DIRECT_HANDOFF') {
          analysis.show_booking_button = true;
          analysis.booking_button_text = '预约真人聊聊';
        } else {
          analysis.show_booking_button = false;
        }
      }
      if (analysis.safety_status === 'URGENT') return json(200, withCurrentJobShadow({ reply: emergencyReply, reply_parts: replyPartsForDisplay(emergencyReply, analysis), analysis, promptVersion, model: 'safety-rule', diagnostics }, analysis), request, allowAll);
      if (analysis.safety_status === 'NEEDS_CLARIFICATION') return json(200, withCurrentJobShadow({ reply: safetyClarificationReply, reply_parts: replyPartsForDisplay(safetyClarificationReply, analysis), analysis, promptVersion, model: 'safety-rule', diagnostics }, analysis), request, allowAll);
      const replyContext = {
        latestUserMessage: latestText,
        issueUserContext: userContextText(analysisMessages.slice(0, -1)),
        recentUserMessages: analysisMessages.filter((message) => message.role === 'user').slice(-2).map((message) => message.content),
        recentAssistantReplies: analysisMessages.filter((message) => message.role === 'assistant').slice(-2).map((message) => message.content),
        flashCardMode: isFlashCardMode,
      };
      const fallback = () => {
        diagnostics.codes.push('FALLBACK_USED');
        diagnostics.fallback_used = true;
        return fallbackReply(analysis, replyContext);
      };
      let reply: string;
      if (!completion.content) {
        diagnostics.codes.push('MODEL_EMPTY');
        return json(502, { error: 'AI 暂时没有有效回应，请稍后再试', code: 'DEEPSEEK_EMPTY_RESPONSE', diagnostics }, request, allowAll);
      } else if (completion.finishReason === 'length') {
        diagnostics.codes.push('MODEL_OUTPUT_TRUNCATED');
        return json(502, { error: 'AI 回复未完成，请稍后再试', code: 'DEEPSEEK_OUTPUT_TRUNCATED', diagnostics }, request, allowAll);
      } else if (!parsed) {
        const safeNaturalReply = naturalReply(completion.content);
        if (safeNaturalReply) {
          diagnostics.codes.push('MODEL_PLAIN_TEXT_ACCEPTED');
          const normalized = normalizeUserReply(safeNaturalReply, analysis, replyContext);
          const controlledFallback = fallbackReply(analysis, replyContext);
          if (normalized === controlledFallback && safeNaturalReply !== normalized) {
            diagnostics.codes.push('MODEL_REPLY_REJECTED');
            reply = fallback();
          } else {
            reply = normalized;
          }
        } else {
          diagnostics.codes.push('MODEL_PARSE_FAILED');
          reply = fallback();
        }
      } else {
        const normalized = normalizeUserReply(parsed.reply, analysis, replyContext);
        const controlledFallback = fallbackReply(analysis, replyContext);
        if (normalized === controlledFallback && parsed.reply !== normalized) {
          diagnostics.codes.push('MODEL_REPLY_REJECTED');
          reply = fallback();
        } else {
          reply = normalized;
        }
      }
      if (isFlashCardMode && analysis.safety_status === 'NO_SIGNAL_DETECTED') {
        if (diagnostics.fallback_used) {
          analysis.show_booking_button = mirrorStage === 'DIRECT_HANDOFF';
        } else if (mirrorStage === 'INVITE_READY') {
          analysis.show_booking_button = hasNaturalHumanInvitation(reply);
        }
      }
      return json(200, withCurrentJobShadow({ reply, reply_parts: replyPartsForDisplay(reply, analysis), analysis, promptVersion, model: diagnostics.model, diagnostics }, analysis), request, allowAll);
    } catch {
      return json(502, { error: 'AI 暂时无法回应，请稍后再试。', code: 'DEEPSEEK_UNAVAILABLE' }, request, allowAll);
    }
  }

  if (request.method === 'POST' && url.pathname === '/api/booking-summary') {
    try {
      const body = await readBody(request);
      const messages = messagesValue(body.messages);
      const currentIssueId = typeof body.currentIssueId === 'string' && body.currentIssueId.trim() ? body.currentIssueId.trim() : '';
      const scopedMessages = currentIssueId ? messagesForIssue(messages, currentIssueId) : messages;
      if (!scopedMessages.some((item) => item.role === 'user')) return json(400, { error: '没有可整理的聊天内容' }, request, allowAll);
      const summary = await invokeDeepSeek([{ role: 'system', content: deps.prompts.summary }, { role: 'user', content: conversationText(scopedMessages.filter((item) => item.role === 'user')) }], 0.2);
      return json(200, { summary, currentIssueId: currentIssueId || undefined, promptVersion: env.PROMPT_VERSION || 'v1.9.0' }, request, allowAll);
    } catch (error) {
      const message = error instanceof ExternalServiceError ? error.message : '摘要暂时生成失败';
      return json(502, { error: message, code: 'SUMMARY_UNAVAILABLE' }, request, allowAll);
    }
  }

  return null;
}
