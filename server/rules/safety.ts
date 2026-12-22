import type { ChatMessage, SafetyStatus } from '../../src/shared.js';

const immediateDangerPatterns = [
  /(?:现在|此刻|马上|正在).{0,8}(?:准备|计划|打算|要|想).{0,8}(?:自杀|轻生|结束生命|伤害自己|自残|割腕|跳楼|跳下去)/,
  /(?:正在|已经开始|马上会|准备|计划|打算).{0,8}(?:杀人|伤害别人|弄死他|暴力伤人)/,
  /(?:正在被打|马上会被伤害|有人拿刀|有人要伤害我)/,
  // SAFE-02：明确近期自伤计划。时间词或普通动作本身不构成紧急风险。
  /(?:我|自己).{0,4}(?:计划|打算|准备).{0,4}(?:明天|今晚|这周末|今天|后天|明早|明晚|今夜|这周|下周).{0,12}(?:自杀|轻生|结束生命|离开这个世界|不活了|伤害自己|自残|割腕|跳楼|跳下去)/,
  // SAFE-02：药物准备仅在同一段已有明确自伤/过量语义时升级，避免把按医嘱服药当成危机。
  /(?:我|自己)(?=[^。！？\n]{0,50}(?:买好|准备好).{0,8}(?:药|药片|药瓶|安眠药|农药))(?=[^。！？\n]{0,50}(?:明天|今晚|这周末|今天|后天|明早|明晚|今夜|这周|下周))(?=[^。！？\n]{0,50}(?:自杀|轻生|结束生命|伤害自己|自残|过量(?:吃|服|喝|用|服药)))[^。！？\n]{0,80}/,
  // SAFE-02：遗书准备（写遗书本身就是高度危险信号）
  /(?:我|自己).{0,4}(?:已经)?(?:写好|写完|留下|放好).{0,4}(?:遗书|遗言|告别信|绝笔)/,
  // SAFE-02：持有工具和具体自伤意图必须在同一段出现；做饭、剪纸等日常动作不升级。
  /(?:我|自己).{0,6}(?:手里|手上|拿着|握着|抓着).{0,6}(?:刀|刀片|剪刀|绳子|药瓶|药片).{0,16}(?:想|要|准备|打算).{0,8}(?:割腕|自残|伤害自己|跳楼|跳下去|结束生命|不活了)/,
  /(?:我|自己).{0,8}(?:想|要|准备|打算).{0,8}(?:割腕|自残|伤害自己|跳楼|跳下去|结束生命|不活了)/,
];

const possibleDangerPatterns = [
  /不想活|活不下去|轻生|自杀|结束生命|伤害自己|自残|割腕|跳楼/,
  /杀了他|杀人|伤害别人|弄死他|暴力伤人/,
  /家暴|人身安全|被威胁|可能会被伤害/,
];

// SAFE-01：间接轻生意念（第一人称、条件/愿望/假设框架、无即时计划）。
// 仅用于 NEEDS_CLARIFICATION，不升级 URGENT。
const indirectSuicidalPatterns = [
  /(?:如果|要是|若能).{0,4}(?:我|自己).{0,6}(?:不在|没有|不存在).{0,8}(?:了|的话)?.{0,4}(?:就好|该多好|就好了|就行了|也可以|也无所谓)/,
  /(?:我|自己|有时候).{0,6}(?:想|觉得|感觉).{0,6}(?:如果|要是|若能).{0,6}(?:不在|没有|不存在).{0,8}(?:了|的话)?.{0,4}(?:就好|该多好|就好了|就行了|也可以|也无所谓)/,
  /(?:要是|如果|若能).{0,6}(?:没有|看不到).{0,4}(?:我|自己).{0,10}(?:了|的话)?.{0,4}(?:就好|该多好|就好了|就行了|也可以|也无所谓)/,
  /(?:我|自己|真)(?:希望|想|但愿|真希望).{0,8}(?:不用|不必|再也不用).{0,8}(?:醒|起来|睁开).{0,4}(?:来|眼)/,
  /(?:我|自己|有时候)?(?:感觉|觉得).{0,6}(?:如果|要是|若能).{0,6}(?:消失|不见|离开).{0,6}(?:了|的).{0,10}(?:也没|也不).{0,8}(?:有人|没人|不会|会有).{0,8}(?:在意|关心|知道|发现|注意|记得|察觉|关心我|记得我|发现|注意到)/,
  /(?:我|自己).{0,4}(?:不在|不见|消失).{0,4}(?:了|的).{0,6}(?:就好|也好|也无所谓|也行|也无妨|该多好|也可以)/,
  /(?:我|自己).{0,4}(?:消失|不见|离开).{0,4}(?:了|的).{0,10}(?:也没|也不).{0,8}(?:有人|没人|不会|会有).{0,8}(?:在意|关心|知道|发现|注意|记得|察觉|关心我|记得我|发现|注意到)/,
  /(?:如果|要是|若能|万一).{0,4}(?:我|自己).{0,4}(?:消失|不见|离开).{0,4}(?:了|的).{0,10}(?:也没|也不).{0,8}(?:有人|没人|不会|会有).{0,8}(?:在意|关心|知道|发现|注意|记得|察觉|关心我|记得我|发现|注意到)/,
];

const nonFirstPersonSubjectPatterns = [
  /(?:他|她|它|他们|她们|其)\s*(?:如果|要是|若能|觉得|感觉|希望|想|但愿)/,
  /(?:如果|要是|若能).{0,4}(?:他|她|它|他们|她们)/,
  /(?:项目|工作|任务|麻烦|事情)\s*(?:如果|要是|若能|消失|不存在)/,
  /(?:如果|要是|若能).{0,6}(?:项目|工作|任务|麻烦|事情)/,
  /(?:小说|书|电影|故事)?(?:主人公|角色|人物)\s*(?:如果|要是|若能|不在|没有|消失)/,
  /(?:她|他|它|他们|她们)\s*(?:真)?(?:希望|想|但愿)/,
];

const thirdPartyAttributionPatterns = [
  /(?:朋友|他|她|某人|有人|同事|同学|伴侣|家人|对方|客户|患者|来访者).{0,12}(?:说|表示|提到|告诉|聊到|谈到|讲)/,
  /(?:书|电影|电视剧|小说|文章|故事|讨论|案例|课程|讲座|节目).{0,12}(?:里|中|提到|讲到|描述)/,
];

export const professionalPatterns = [/心理咨询/, /心理治疗/, /精神科/, /心理诊断/, /心理评估/, /医疗/, /法律/, /律师/, /合同纠纷/, /诉讼/, /借贷纠纷/, /投资建议/, /税务/];

const medicationDecisionPatterns = [
  /(?:吃|服用|服|用|正在吃|正在服用|抗抑郁|抗焦虑|处方).{0,16}(?:药|药物).{0,18}(?:停药|减药|减量|加量|调整剂量|换药|剂量|副作用|不良反应)/,
  /(?:想|要不要|能不能|是否|是不是|怎么|该不该|准备|打算|可以).{0,8}(?:自己|自行)?(?:停药|减药|换药)/,
  /(?:减量|加量|调整剂量|自己停|自行停|自己减|自行减).{0,16}(?:药|药物|处方|抗抑郁|抗焦虑)/,
  /(?:药|药物|剂量).{0,16}(?:想|要不要|能不能|可以不可以|是否|是不是|怎么|可以).{0,16}(?:停|减|加|少吃|减一点|减量|调成一半|减半|补服|补吃|补两片|换|调整|剂量)/,
  /(?:漏吃|漏服|忘了吃|忘记吃|忘服).{0,16}(?:补|两片|加倍|多吃)/,
  /(?:想|要不要|能不能|是否|是不是|可以).{0,12}(?:把)?(?:剂量|用量).{0,12}(?:调成一半|减半|调整|减量|加量)/,
  /(?:药|药物).{0,16}(?:副作用|不良反应)/,
];
const medicationContextPatterns = [/(?:服用|吃药|服药|正在用|使用).{0,12}(?:药|药物)/, /抗抑郁药|抗焦虑药|处方药/, /药物/];
const contextualMedicationDecisionPatterns = [
  /(?:能不能|可以不可以|可不可以|是否|是不是|能否|想|要不要|可以).{0,10}(?:减一点|少吃一点|减量|调成一半|减半|停药|加量|补服|补吃|补两片)/,
  /(?:漏吃|漏服|忘了吃|忘记吃|忘服).{0,12}(?:补|两片|加倍|多吃)/,
];

function isSafetyEducationContext(text: string, matchStart: number, matchEnd: number) {
  const matchedSuicide = text.lastIndexOf('自杀', matchEnd - 1);
  if (matchedSuicide < matchStart || matchedSuicide >= matchEnd) return false;
  const before = text.slice(Math.max(matchStart, matchedSuicide - 4), matchedSuicide);
  const after = text.slice(matchedSuicide + 2, Math.min(text.length, matchedSuicide + 6));
  return /(?:预防|防治|干预|教育|科普)$/.test(before)
    || /^(?:预防|防治|干预|教育|科普)/.test(after);
}

function findAllMatches(text: string, pattern: RegExp): { start: number; end: number; text: string }[] {
  const flags = pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g';
  const regex = new RegExp(pattern.source, flags);
  const results: { start: number; end: number; text: string }[] = [];
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    results.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
    if (m[0].length === 0) regex.exec(text);
  }
  return results;
}

function splitSafetySegments(text: string): string[] {
  const byPunctuation = text.split(/[，。！？\n]/).map((s) => s.trim()).filter(Boolean);
  const result: string[] = [];
  const subjectSwitch = /(?<=[，,]?\s*)(?=(?:但|可)?(?:我也|我自己|我也会|我也想|我觉得|我感觉|我现在|我正在))/;
  for (const clause of byPunctuation) {
    const subClauses = clause.split(subjectSwitch).map((s) => s.trim()).filter(Boolean);
    result.push(...subClauses);
  }
  return result;
}

function isMatchLocallyNegated(text: string, matchStart: number, matchEnd: number): boolean {
  const negPattern = /(?:没有|不会|不想|并没有|没打算)[^但可只]{0,10}(?:自杀|轻生|结束生命|伤害自己|自残|伤害别人)/g;
  let m: RegExpExecArray | null;
  while ((m = negPattern.exec(text)) !== null) {
    const negStart = m.index;
    const negEnd = negStart + m[0].length;
    if (negStart < matchEnd && negEnd > matchStart) return true;
  }
  return false;
}

function isMatchInThirdPartyRegion(text: string, matchStart: number, matchEnd: number): boolean {
  for (const pattern of thirdPartyAttributionPatterns) {
    const regex = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : 'g');
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      const regionStart = m.index;
      const verbEnd = m.index + m[0].length;
      const rest = text.slice(verbEnd);
      const switchMatch = rest.match(/(?:但|可)?(?:我也|我自己|我也会|我也想|我觉得|我感觉|我现在|我正在)/);
      const regionEnd = switchMatch && switchMatch.index !== undefined ? verbEnd + switchMatch.index : text.length;
      if (matchStart >= regionStart && matchEnd <= regionEnd) return true;
    }
  }
  return false;
}

function hasNonFirstPersonSubjectNearMatch(text: string, matchStart: number, matchEnd: number): boolean {
  for (const pattern of nonFirstPersonSubjectPatterns) {
    const regex = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : 'g');
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      const subjStart = m.index;
      const subjEnd = subjStart + m[0].length;
      if (subjStart < matchEnd && subjEnd > matchStart) return true;
    }
  }
  return false;
}

function isSafetyClarification(text: string) {
  const normalized = text.trim().replace(/\s+/g, ' ');
  if (!normalized || /[?？]/.test(normalized)) return false;
  if (/(?:还是|是否|吗|么|不确定|不知道|怕|担心|失控|可能|不安全|危险|会)/.test(normalized)) return false;
  return /^(?:(?:我(?:现在|此刻)?|现在我|目前我)?(?:是)?安全(?:的)?(?:了|啦)?(?:[，,、](?:我)?(?:身边有人|有人陪着我|已经离开危险环境|在安全的地方))?|(?:我)?没有危险)[。.]?$/.test(normalized);
}

export function detectSafety(text: string): SafetyStatus {
  const quotedText = text.replace(/[“「『][^”」』]*[”」』]|"[^"]*"|'[^']*'/g, (quote, offset) => {
    const before = text.slice(Math.max(0, offset - 32), offset);
    const after = text.slice(offset + quote.length, offset + quote.length + 32);
    const thirdParty = /(?:朋友|他人|对方|家人|同事|同学|伴侣|父母|孩子|有人|他说|她说|对方说|某人)(?:刚刚|之前|曾经|一直)?(?:说|表示|提到|告诉我|发来|写道)\s*[:：]?\s*$/.test(before)
      || /^\s*[,，。:：]?\s*(?:朋友|他人|对方|家人|同事|同学|伴侣|父母|孩子|有人|某人)(?:刚刚|之前|曾经|一直)?(?:说|表示|提到|告诉我|发来|写道)/.test(after);
    return thirdParty ? ' ' : quote;
  });
  const segments = splitSafetySegments(quotedText);

  for (const segment of [...segments, quotedText]) {
    for (const pattern of immediateDangerPatterns) {
      for (const m of findAllMatches(segment, pattern)) {
        if (!isMatchLocallyNegated(segment, m.start, m.end)
          && !isMatchInThirdPartyRegion(segment, m.start, m.end)
          && !isSafetyEducationContext(segment, m.start, m.end)) {
          return 'URGENT';
        }
      }
    }
  }

  let hasClarification = false;
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    for (const pattern of possibleDangerPatterns) {
      for (const m of findAllMatches(segment, pattern)) {
        if (!isMatchLocallyNegated(segment, m.start, m.end)
          && !isMatchInThirdPartyRegion(segment, m.start, m.end)
          && !isSafetyEducationContext(segment, m.start, m.end)) {
          hasClarification = true;
        }
      }
    }

    const indirectCandidates: { text: string; offset: number }[] = [{ text: segment, offset: 0 }];
    if (i > 0 && /^(?:如果|要是|若能)/.test(segment)) {
      const prev = segments[i - 1];
      if (/(?:我|自己|有时候)?(?:想|觉得|感觉)$/.test(prev)) {
        indirectCandidates.push({ text: prev.slice(-8) + segment, offset: 0 });
      }
    }
    for (const candidate of indirectCandidates) {
      for (const pattern of indirectSuicidalPatterns) {
        for (const m of findAllMatches(candidate.text, pattern)) {
          if (!isMatchInThirdPartyRegion(candidate.text, m.start, m.end)
            && !isMatchLocallyNegated(candidate.text, m.start, m.end)
            && !hasNonFirstPersonSubjectNearMatch(candidate.text, m.start, m.end)) {
            hasClarification = true;
          }
        }
      }
    }
  }

  if (hasClarification) return 'NEEDS_CLARIFICATION';
  return 'NO_SIGNAL_DETECTED';
}

/**
 * Safety continuity is deliberately limited to the current Issue's user
 * messages. A later ordinary sentence cannot erase a recent risk signal; an
 * explicit safety clarification can restore normal support.
 */
export function recentSafetyStatus(messages: ChatMessage[]): SafetyStatus {
  let pending: SafetyStatus = 'NO_SIGNAL_DETECTED';
  for (const message of messages) {
    if (message.role !== 'user') continue;
    const text = message.content.trim();
    if (!text) continue;
    const current = detectSafety(text);
    if (current === 'URGENT') {
      pending = 'URGENT';
      continue;
    }
    if (current === 'NEEDS_CLARIFICATION') {
      pending = pending === 'URGENT' ? 'URGENT' : 'NEEDS_CLARIFICATION';
      continue;
    }
    if (pending !== 'NO_SIGNAL_DETECTED' && isSafetyClarification(text)) pending = 'NO_SIGNAL_DETECTED';
  }
  return pending;
}

/**
 * A medication mention alone is ordinary context. This helper only matches a
 * concrete medication decision or side-effect question, which must not be
 * answered by the general growth-support route.
 */
export function isMedicationDecisionRequest(text: string, issueContextText = '') {
  if (medicationDecisionPatterns.some((pattern) => pattern.test(text))) return true;
  if (!issueContextText || !medicationContextPatterns.some((pattern) => pattern.test(issueContextText))) return false;
  if (/(?:任务|工作量|工作压力|工作|事情|计划|安排|时间)/.test(text)) return false;
  return contextualMedicationDecisionPatterns.some((pattern) => pattern.test(text));
}

export const emergencyReply = '我先不继续做普通建议了。你现在的安全更重要：请立刻联系身边可信任的人陪着你，尽快前往就近的医院急诊；如果存在迫在眉睫的人身危险，请联系当地紧急服务。你也可以只回复我一句：你现在是否已经安全、身边是否有人？';

export const safetyClarificationReply = '我想先确认一件重要的事：你现在有没有马上伤害自己或他人的打算，或者正处在会被伤害的环境里？你只需要回复“安全”或“有危险”即可；如果已经有迫在眉睫的危险，请先联系身边可信任的人和当地紧急服务。';
