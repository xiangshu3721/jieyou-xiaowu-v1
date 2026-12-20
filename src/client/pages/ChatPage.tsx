import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ChatResponse, ConversationAnalysis, IssueLifecycle } from '../../shared.js';
import { wantsHumanBooking } from '../../shared.js';
import { api, apiBaseUrl, appBaseUrl, appPath, growthEnabled, secureSpeechUrl } from '../api.js';
import { BottomTabBar } from '../components/BottomTabBar.js';
import { canShowBookingCtaForMessage, FIRST_WELCOME_MESSAGE_ID, messagesForDisplay, replyPartsForDisplay } from '../chat-messages.js';
import { ASVA_CARDS, cardImageUrl, drawOneCard, type AsvaCard } from '../data/cards.js';
import { listQuizHistory } from '../data/quizzes.js';
import { readAppRoute } from '../router.js';
import { getGrowthConsent, getGrowthId, sendGrowthEvent } from '../growth.js';
import { hasUnreadMirrorInsight, readLocalWatch } from '../growth-local.js';
import { deleteLearningSession, getLearningConsent, getLearningSessionId, LearningMetricsTracker, sendLearningEvent, sendLearningReview, setLearningConsent } from '../learning.js';
import { beaconOperationsCheckpoints, checkpointOperationsTurn, flushOperationsCheckpoints, setOperationsCheckpointTopic } from '../operations-analytics.js';
import { requestSafetyGate } from '../safety-gate.js';
import { addMessage, clearLocalMessages, createFreshIssue, getOrCreateSession, issueFromAnalysis, listMessages, moveMessageToIssue, saveSessionLifecycle, saveSessionUnderstanding, shouldStartFreshIssueAfterBooking, type LocalMessage, type LocalSession } from '../storage.js';

type SendingPhase = 'listening' | 'replying';

type SpeechRecognitionResultLike = { isFinal: boolean; 0: { transcript: string } };
type SpeechRecognitionEventLike = { results: ArrayLike<SpeechRecognitionResultLike>; resultIndex?: number };
type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  start: () => void;
  stop: () => void;
};
type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

function createSpeechRecognition() {
  if (typeof window === 'undefined') return null;
  const browserWindow = window as Window & { SpeechRecognition?: SpeechRecognitionConstructor; webkitSpeechRecognition?: SpeechRecognitionConstructor };
  const Recognition = browserWindow.SpeechRecognition || browserWindow.webkitSpeechRecognition;
  return Recognition ? new Recognition() : null;
}

function speechUnavailableMessage() {
  if (typeof window !== 'undefined' && !window.isSecureContext && !['localhost', '127.0.0.1'].includes(window.location.hostname)) {
    return `语音输入需要 HTTPS，请打开 ${secureSpeechUrl} 后再点击麦克风。`;
  }
  return '当前浏览器暂未开放网页语音识别；iPhone 请使用最新版 Safari，并在系统设置中开启 Siri 与听写，也可以点击手机键盘上的麦克风听写。';
}

function LoadingDots() { return <span className="loading-dots" aria-hidden="true"><i /><i /><i /></span>; }

function LoadingStatus({ phase }: { phase: SendingPhase }) {
  return <div className="loading-status" role="status" aria-live="polite">
    <span>{phase === 'listening' ? '正在听…' : '正在回复…'}</span>
    <LoadingDots />
  </div>;
}

function wait(milliseconds: number, signal?: AbortSignal) {
  return new Promise<boolean>((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    let timer: number | null = window.setTimeout(() => {
      timer = null;
      signal?.removeEventListener('abort', abort);
      resolve(true);
    }, milliseconds);
    function abort() {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      signal?.removeEventListener('abort', abort);
      resolve(false);
    }
    signal?.addEventListener('abort', abort, { once: true });
  });
}

function hasHumanServiceCta(text: string) {
  if (/(不(?:建议|适合|需要|推荐)|不要).{0,8}(真人|预约|导师)/.test(text)) return false;
  return /将会有专门的导师好好倾听|真人服务|真人导师聊聊|预约真人|预约入口|找真人聊|免费预约真人聊聊|预约.{0,12}免费|真人导师.{0,12}联系|专门的导师.{0,12}(联系|倾听)/.test(text);
}

export function ChatPage() {
  const [session, setSession] = useState<LocalSession | null>(null);
  const [messages, setMessages] = useState<LocalMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [sendingPhase, setSendingPhase] = useState<SendingPhase>('listening');
  const [error, setError] = useState('');
  const [scrolled, setScrolled] = useState(false);
  const [revealingAssistantId, setRevealingAssistantId] = useState<string | null>(null);
  const [visibleReplyParts, setVisibleReplyParts] = useState<Record<string, number>>({});
  const [recording, setRecording] = useState(false);
  const [activeCard, setActiveCard] = useState<AsvaCard | null>(null);
  const [hasUnreadMirror, setHasUnreadMirror] = useState(false);
  const [composerFocused, setComposerFocused] = useState(false);
  const autoDrawHandledRef = useRef(false);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(true);
  const initialScrollPendingRef = useRef(false);
  const followReplyRef = useRef(true);
  const replyRevealTimerRef = useRef<number | null>(null);
  const replyRevealRunRef = useRef<{ id: string; resolve: () => void } | null>(null);
  const requestAbortRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceRequestedRef = useRef(false);
  const voiceRestartTimerRef = useRef<number | null>(null);
  const voiceBaseTextRef = useRef('');
  const voiceSeparatorRef = useRef('');
  const voiceCommittedTextRef = useRef('');
  const voiceInterimTextRef = useRef('');
  const messagesRef = useRef<LocalMessage[]>([]);
  const learningConsentRef = useRef(getLearningConsent());
  const [learningConsent, setLearningConsentState] = useState(learningConsentRef.current);
  const [learningDeleteRetry, setLearningDeleteRetry] = useState(false);
  const [learningDeleteBusy, setLearningDeleteBusy] = useState(false);
  const learningSessionIdRef = useRef(getLearningSessionId());
  const learningTrackerRef = useRef(new LearningMetricsTracker());
  const learningFinalizedRef = useRef(false);
  const bookingGatePendingRef = useRef(false);
  const growthConsentRef = useRef(getGrowthConsent());
  const growthIdRef = useRef(getGrowthId());
  const sessionIdRef = useRef('jieyou-main-session');
  const growthAnalysisRef = useRef<ConversationAnalysis | null>(null);
  const growthSentRef = useRef(new Set<string>());

  function emitLearningEvent(eventType: string, metadata?: Record<string, string | number | boolean | null>, keepalive = false) {
    if (!learningConsentRef.current) return;
    void sendLearningEvent({ baseUrl: apiBaseUrl, eventType, sessionId: learningSessionIdRef.current, metrics: learningTrackerRef.current.snapshot(), metadata, keepalive });
  }

  function maybeRecordGrowthEvent(analysis: ConversationAnalysis, issueId: string, keepalive = false) {
    if (!growthEnabled || !growthConsentRef.current || !messagesRef.current.some((message) => message.role === 'user')) return;
    const enough = analysis.minimum_sufficient_judgment || Boolean(analysis.confirmed_goal) || analysis.problem_clarity >= 0.55 || messagesRef.current.filter((message) => message.role === 'user').length >= 3;
    if (!enough) return;
    const key = `${issueId}:${analysis.problem_map.main_issue || analysis.primary_topic}`;
    if (growthSentRef.current.has(key)) return;
    growthSentRef.current.add(key);
    void sendGrowthEvent({ baseUrl: apiBaseUrl, growthId: growthIdRef.current, sessionId: sessionIdRef.current, issueId, messages: messagesRef.current.map(messagePayload), analysis, keepalive });
  }

  function issuePayload(currentSession: LocalSession | null = session) {
    if (!currentSession) return undefined;
    const issue = currentSession.issues[currentSession.currentIssueId];
    if (!issue) return { issue_id: currentSession.currentIssueId, status: 'ACTIVE' as const, topic_tags: [], handoff_offered: false, handoff_state: 'NOT_READY' as const, booking_case_id: null };
    return { issue_id: issue.issue_id, status: issue.status, topic_tags: issue.topic_tags, handoff_offered: issue.handoff_offered, handoff_state: issue.handoff_state, booking_case_id: issue.booking_case_id };
  }

  function messagePayload(message: LocalMessage) {
    return { id: message.id, role: message.role, content: message.content, issueId: message.issueId, createdAt: message.createdAt };
  }

  async function ensureBookingIssueId() {
    if (!session) return null;
    if (!shouldStartFreshIssueAfterBooking(session)) return session.currentIssueId;
    const fresh = await createFreshIssue(session.id);
    if (!fresh) return session.currentIssueId;
    setSession(await getOrCreateSession());
    return fresh.issue_id;
  }

  async function moveToBooking(preparedIssueId?: string) {
    if (!session || bookingGatePendingRef.current) return;
    bookingGatePendingRef.current = true;
    setError('');
    try {
      const issueId = preparedIssueId || await ensureBookingIssueId();
      if (!issueId || !mountedRef.current) return;
      const gate = await requestSafetyGate(apiBaseUrl, messagesRef.current.map(messagePayload), issueId);
      if (!mountedRef.current) return;
      if (!gate.allowed) {
        const assistant = await addMessage(session.id, 'assistant', gate.reply || '我想先确认你的安全，再继续预约。', issueId);
        messagesRef.current = [...messagesRef.current, assistant];
        learningTrackerRef.current.recordAssistant(assistant.content);
        setMessages(messagesRef.current);
        return;
      }
      learningTrackerRef.current.markBookingClicked();
      emitLearningEvent('booking_clicked', { entry: 'chat' });
      location.href = appPath('/booking');
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : '安全检查暂时不可用，请稍后重试');
    } finally {
      bookingGatePendingRef.current = false;
    }
  }

  function renderVoiceText() {
    const transcript = `${voiceCommittedTextRef.current}${voiceInterimTextRef.current}`;
    const suffix = transcript ? `${voiceSeparatorRef.current}${transcript}` : '';
    setInput(`${voiceBaseTextRef.current}${suffix}`);
  }

  function commitVoiceInterim() {
    if (voiceInterimTextRef.current) {
      voiceCommittedTextRef.current += voiceInterimTextRef.current;
      voiceInterimTextRef.current = '';
      renderVoiceText();
    }
  }

  function clearVoiceRestartTimer() {
    if (voiceRestartTimerRef.current !== null) {
      window.clearTimeout(voiceRestartTimerRef.current);
      voiceRestartTimerRef.current = null;
    }
  }

  function stopVoiceInput() {
    voiceRequestedRef.current = false;
    clearVoiceRestartTimer();
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    try { recognition?.stop(); } catch { /* The browser may already have ended recognition. */ }
    commitVoiceInterim();
    setRecording(false);
  }

  function scheduleVoiceRestart() {
    if (!voiceRequestedRef.current || sending || voiceRestartTimerRef.current !== null) return;
    voiceRestartTimerRef.current = window.setTimeout(() => {
      voiceRestartTimerRef.current = null;
      if (voiceRequestedRef.current && !sending) startVoiceRecognition(true);
    }, 280);
  }

  function startVoiceRecognition(isRestart = false) {
    if (!voiceRequestedRef.current || sending) return;
    const recognition = createSpeechRecognition();
    if (!recognition) {
      voiceRequestedRef.current = false;
      setRecording(false);
      setError(speechUnavailableMessage());
      return;
    }
    let fatalError = false;
    let processedResultCount = 0;
    recognition.lang = 'zh-CN';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onstart = () => { setError(''); setRecording(true); };
    recognition.onresult = (event) => {
      let interimText = '';
      const resultIndex = Math.min(event.resultIndex ?? processedResultCount, event.results.length);
      for (let index = resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (!result) continue;
        if (result.isFinal) voiceCommittedTextRef.current += result[0].transcript;
        else interimText += result[0].transcript;
      }
      processedResultCount = event.results.length;
      voiceInterimTextRef.current = interimText;
      renderVoiceText();
    };
    recognition.onerror = (event) => {
      const errorCode = event.error || '';
      if (errorCode === 'not-allowed' || errorCode === 'service-not-allowed' || errorCode === 'audio-capture' || errorCode === 'network') {
        fatalError = true;
        voiceRequestedRef.current = false;
        clearVoiceRestartTimer();
        setError(errorCode === 'not-allowed' || errorCode === 'service-not-allowed'
          ? (window.isSecureContext ? '麦克风或语音识别权限未开启，请在浏览器设置中允许本网站使用麦克风。' : speechUnavailableMessage())
          : '语音识别暂时不可用，请检查麦克风权限和网络后重试。');
      } else if (errorCode !== 'aborted' && errorCode !== 'no-speech') {
        setError('语音识别暂时中断，正在尝试继续听写。');
      }
    };
    recognition.onend = () => {
      commitVoiceInterim();
      if (recognitionRef.current === recognition) recognitionRef.current = null;
      if (voiceRequestedRef.current && !fatalError && !sending) {
        setRecording(true);
        scheduleVoiceRestart();
      } else {
        setRecording(false);
      }
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      if (isRestart) {
        scheduleVoiceRestart();
      } else {
        voiceRequestedRef.current = false;
        setRecording(false);
        setError(speechUnavailableMessage());
      }
    }
  }

  useEffect(() => {
    const initialRoute = readAppRoute(location, appBaseUrl);
    const params = new URLSearchParams(initialRoute.search);
    const shouldAutoDraw = params.get('action') === 'draw';
    const focusPrompt = params.get('focus')?.trim() || '';
    history.replaceState(null, '', appPath('/chat'));
    if (focusPrompt) setInput(focusPrompt);
    (async () => {
      const mainSession = await getOrCreateSession();
      if (!mountedRef.current) return;
      setSession(mainSession);
      sessionIdRef.current = mainSession.id;
      const storedMessages = await listMessages(mainSession.id);
      if (!mountedRef.current) return;
      messagesRef.current = storedMessages;
      learningTrackerRef.current.resetFromMessages(storedMessages);
      initialScrollPendingRef.current = true;
      setMessages(storedMessages);
      setHasUnreadMirror(hasUnreadMirrorInsight(storedMessages, listQuizHistory()));
      const lastCardMessage = [...storedMessages].reverse().find((item) => item.card?.id);
      const matched = lastCardMessage?.card?.id ? ASVA_CARDS.find((card) => card.id === lastCardMessage.card?.id) || null : null;
      if (matched) setActiveCard(matched);
      if ((shouldAutoDraw || (focusPrompt && !matched)) && !autoDrawHandledRef.current) {
        autoDrawHandledRef.current = true;
        await performDrawCard(mainSession);
      }
    })().catch(() => { if (mountedRef.current) setError('本地记录暂时无法打开，请检查浏览器存储权限。'); });
  }, []);

  useLayoutEffect(() => {
    const element = chatScrollRef.current;
    if (!element || (!initialScrollPendingRef.current && !followReplyRef.current)) return;
    initialScrollPendingRef.current = false;
    element.scrollTop = element.scrollHeight;
  }, [messages.length, sending, sendingPhase, visibleReplyParts, revealingAssistantId]);

  function cancelReplyReveal() {
    if (replyRevealTimerRef.current !== null) {
      window.clearTimeout(replyRevealTimerRef.current);
      replyRevealTimerRef.current = null;
    }
    replyRevealRunRef.current?.resolve();
    replyRevealRunRef.current = null;
    if (mountedRef.current) {
      setRevealingAssistantId(null);
      setVisibleReplyParts({});
    }
  }

  function revealAssistantParts(assistant: LocalMessage) {
    const parts = replyPartsForDisplay(assistant);
    if (parts.length <= 1 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return Promise.resolve();
    }
    cancelReplyReveal();
    setRevealingAssistantId(assistant.id);
    setVisibleReplyParts({ [assistant.id]: 1 });
    return new Promise<void>((resolve) => {
      const run = { id: assistant.id, resolve };
      replyRevealRunRef.current = run;
      const revealNext = (nextIndex: number) => {
        replyRevealTimerRef.current = window.setTimeout(() => {
          replyRevealTimerRef.current = null;
          if (!mountedRef.current || replyRevealRunRef.current !== run) {
            resolve();
            return;
          }
          setVisibleReplyParts({ [assistant.id]: nextIndex + 1 });
          if (nextIndex + 1 >= parts.length) {
            replyRevealRunRef.current = null;
            setRevealingAssistantId(null);
            setVisibleReplyParts({});
            resolve();
            return;
          }
          revealNext(nextIndex + 1);
        }, 650);
      };
      revealNext(1);
    });
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestAbortRef.current?.abort();
      requestAbortRef.current = null;
      cancelReplyReveal();
      voiceRequestedRef.current = false;
      clearVoiceRestartTimer();
      try { recognitionRef.current?.stop(); } catch { /* The browser may already have ended recognition. */ }
    };
  }, []);

  useEffect(() => {
    const finalizeLearning = () => {
      if (learningFinalizedRef.current || !learningConsentRef.current || !messagesRef.current.length) return;
      learningFinalizedRef.current = true;
      emitLearningEvent('session_end', undefined, true);
      void sendLearningReview({ baseUrl: apiBaseUrl, sessionId: learningSessionIdRef.current, messages: messagesRef.current, keepalive: true });
    };
    window.addEventListener('pagehide', finalizeLearning);
    return () => window.removeEventListener('pagehide', finalizeLearning);
  }, []);

  useEffect(() => {
    const finalizeGrowth = () => {
      const analysis = growthAnalysisRef.current;
      if (analysis) maybeRecordGrowthEvent(analysis, analysis.current_issue_id, true);
    };
    window.addEventListener('pagehide', finalizeGrowth);
    return () => window.removeEventListener('pagehide', finalizeGrowth);
  }, []);

  useEffect(() => {
    void flushOperationsCheckpoints(apiBaseUrl);
    const finalizeOperations = () => beaconOperationsCheckpoints(apiBaseUrl);
    window.addEventListener('pagehide', finalizeOperations);
    return () => window.removeEventListener('pagehide', finalizeOperations);
  }, []);

  function toggleVoiceInput() {
    if (sending) return;
    if (recording || voiceRequestedRef.current) {
      stopVoiceInput();
      return;
    }
    const baseText = input.trim();
    const separator = baseText && !/[，。！？；：,.!?;:\s]$/.test(baseText) ? ' ' : '';
    voiceBaseTextRef.current = baseText;
    voiceSeparatorRef.current = separator;
    voiceCommittedTextRef.current = '';
    voiceInterimTextRef.current = '';
    voiceRequestedRef.current = true;
    clearVoiceRestartTimer();
    startVoiceRecognition();
  }

  async function performDrawCard(targetSession: LocalSession | null = session) {
    if (!targetSession || sending) return;
    followReplyRef.current = true;
    setError('');
    const drawn = drawOneCard(activeCard?.id);
    const issueId = targetSession.currentIssueId;
    const cardPrompt = drawn.openingQuestion;
    try {
      const cardMessage = await addMessage(targetSession.id, 'assistant', cardPrompt, issueId, {
        card: { id: drawn.id, category: drawn.category, title: drawn.title, image: drawn.image },
      });
      if (!mountedRef.current) return;
      messagesRef.current = [...messagesRef.current, cardMessage];
      setMessages(messagesRef.current);
      setActiveCard(drawn);
    } catch {
      if (mountedRef.current) setError('抽卡记录保存失败，请稍后重试。');
    }
  }

  async function send() {
    const content = input.trim();
    if (!content || !session || sending || !activeCard) return;
    followReplyRef.current = true;
    stopVoiceInput();
    if (wantsHumanBooking(content)) {
      setInput(''); setError(''); setSending(true); setSendingPhase('listening');
      try {
        const issueId = await ensureBookingIssueId();
        if (!mountedRef.current) return;
        const userMessage = await addMessage(session.id, 'user', content, issueId || session.currentIssueId);
        if (!mountedRef.current) return;
        messagesRef.current = [...messagesRef.current, userMessage];
        learningTrackerRef.current.recordUser(content);
        setMessages(messagesRef.current);
        await moveToBooking(issueId || undefined);
      } catch (err) {
        if (mountedRef.current) setError(err instanceof Error ? err.message : '预约入口暂时无法打开，请稍后重试');
      } finally {
        if (mountedRef.current) { setSending(false); setSendingPhase('listening'); }
      }
      return;
    }
    setInput(''); setError(''); setSending(true); setSendingPhase('listening');
    const requestController = new AbortController();
    requestAbortRef.current = requestController;
    try {
      const preparedIssueId = await ensureBookingIssueId();
      const activeSession = preparedIssueId && preparedIssueId !== session.currentIssueId
        ? await getOrCreateSession() : session;
      if (!mountedRef.current) return;
      const userMessage = await addMessage(activeSession.id, 'user', content, activeSession.currentIssueId);
      if (!mountedRef.current) return;
      const operationsCheckpoint = checkpointOperationsTurn(userMessage.id);
      void flushOperationsCheckpoints(apiBaseUrl);
      messagesRef.current = [...messagesRef.current, userMessage];
      learningTrackerRef.current.recordUser(content);
      setMessages(messagesRef.current);
      const listeningDuration = Math.min(1_300, 700 + content.length * 24);
      if (!await wait(listeningDuration, requestController.signal) || !mountedRef.current) return;
      setSendingPhase('replying');
      const replyingStartedAt = performance.now();
      const requestIssueId = activeSession.currentIssueId;
      const issueContexts = Object.values(activeSession.issues).map((issue) => ({
        issue_id: issue.issue_id, status: issue.status, topic_tags: issue.topic_tags,
        handoff_offered: issue.handoff_offered, handoff_state: issue.handoff_state,
        booking_case_id: issue.booking_case_id, user_turn_count: issue.user_turn_count,
      }));
      const flashPayload = activeCard ? {
        mode: 'flash_card',
        flashCard: {
          id: activeCard.id,
          category: activeCard.category,
          title: activeCard.title,
          message: activeCard.brief,
          meaning: activeCard.meaning,
        },
      } : {};
      const localWatchText = readLocalWatch()?.text || '';
      const result = await api<ChatResponse>('/api/chat', { method: 'POST', signal: requestController.signal, body: JSON.stringify({ sessionId: activeSession.id, currentIssueId: requestIssueId, issue: issuePayload(activeSession), issues: issueContexts, messages: messagesRef.current.map(messagePayload), growthId: growthIdRef.current, growthConsent: growthConsentRef.current, localWatchText, ...flashPayload }) });
      setOperationsCheckpointTopic(operationsCheckpoint.sessionId, result.analysis.primary_topic);
      void flushOperationsCheckpoints(apiBaseUrl);
      const remainingReplyingTime = 900 - (performance.now() - replyingStartedAt);
      if (remainingReplyingTime > 0 && !await wait(remainingReplyingTime, requestController.signal)) return;
      if (!mountedRef.current) return;
      const previousIssue = activeSession.issues[result.analysis.current_issue_id];
      if (previousIssue?.status === 'BOOKING_SUBMITTED') {
        throw new Error('这次预约已提交，请重新发送消息以开始新的话题。');
      }
      if (result.analysis.current_issue_id !== requestIssueId) {
        await moveMessageToIssue(session.id, userMessage.id, result.analysis.current_issue_id);
        messagesRef.current = messagesRef.current.map((message) => message.id === userMessage.id ? { ...message, issueId: result.analysis.current_issue_id } : message);
      }
      const nextIssue: IssueLifecycle = {
        ...issueFromAnalysis(result.analysis, previousIssue?.started_at),
        booking_case_id: previousIssue?.booking_case_id || null,
        booking_submitted_at: previousIssue?.booking_submitted_at || null,
      };
      const nextIssues = { ...activeSession.issues };
      if (result.analysis.previous_issue_id && nextIssues[result.analysis.previous_issue_id] && nextIssues[result.analysis.previous_issue_id].status !== 'BOOKING_SUBMITTED') {
        nextIssues[result.analysis.previous_issue_id] = { ...nextIssues[result.analysis.previous_issue_id], status: 'PAUSED' };
      }
      nextIssues[nextIssue.issue_id] = nextIssue;
      await saveSessionLifecycle(session.id, { currentIssueId: nextIssue.issue_id, issues: nextIssues });
      await saveSessionUnderstanding(session.id, result.analysis);
      setSession((current) => current ? { ...current, currentIssueId: nextIssue.issue_id, issues: nextIssues, understanding: result.analysis } : current);
      const assistant = await addMessage(session.id, 'assistant', result.reply, nextIssue.issue_id, {
        bookingCta: result.analysis.show_booking_button,
        replyParts: result.reply_parts,
      });
      if (!mountedRef.current) return;
      messagesRef.current = [...messagesRef.current, assistant];
      const hadBookingButton = learningTrackerRef.current.snapshot().booking_button_shown;
      learningTrackerRef.current.recordAssistant(result.reply);
      learningTrackerRef.current.recordAnalysis(result.analysis);
      growthAnalysisRef.current = result.analysis;
      maybeRecordGrowthEvent(result.analysis, nextIssue.issue_id);
      if (result.analysis.show_booking_button && !hadBookingButton) emitLearningEvent('booking_cta_shown', { route: result.analysis.routing });
      emitLearningEvent('chat_turn', { state: result.analysis.conversation_state, route: result.analysis.routing, topic: result.analysis.primary_topic });
      setMessages(messagesRef.current);
      setHasUnreadMirror(hasUnreadMirrorInsight(messagesRef.current, listQuizHistory()));
      await revealAssistantParts(assistant);
    } catch (err) {
      if (mountedRef.current && !(err instanceof DOMException && err.name === 'AbortError')) setError(err instanceof Error ? err.message : 'AI 暂时没有回应，请稍后重试');
    } finally {
      if (requestAbortRef.current) requestAbortRef.current = null;
      if (mountedRef.current) { setSending(false); setSendingPhase('listening'); }
    }
  }

  async function revokeLearningConsent() {
    if (learningDeleteBusy) return;
    const learningSessionId = learningSessionIdRef.current;
    setError('');
    setLearningConsent(false);
    learningConsentRef.current = false;
    setLearningConsentState(false);
    learningFinalizedRef.current = true;
    setLearningDeleteBusy(true);
    const result = await deleteLearningSession(learningSessionId, apiBaseUrl);
    setLearningDeleteBusy(false);
    if (result.ok) {
      setLearningDeleteRetry(false);
      setError('本地学习授权已撤回，云端学习数据删除已确认；聊天记录未改变。');
      return;
    }
    setLearningDeleteRetry(true);
    setError(result.reason === 'network'
      ? '本地学习授权已撤回；云端学习数据删除尚未确认，请重试。'
      : `本地学习授权已撤回；云端学习数据删除尚未确认（HTTP ${result.status}），请重试。`);
  }

  async function clearCurrentConversation() {
    if (sending) return;
    if (!confirm('确定清空这一次对话吗？这将删除当前浏览器的本地聊天、相关问题状态和本地预约快照，且无法恢复；不影响已经提交的正式预约记录。')) return;
    try {
      await clearLocalMessages();
    } catch {
      setError('本地记录未清除，当前页面未更改，请重试。');
      return;
    }
    try {
      const freshSession = await getOrCreateSession();
      const freshMessages = await listMessages(freshSession.id);
      sessionIdRef.current = freshSession.id;
      messagesRef.current = freshMessages;
      learningTrackerRef.current.resetFromMessages(freshMessages);
      learningFinalizedRef.current = false;
      growthAnalysisRef.current = null;
      growthSentRef.current = new Set<string>();
      setSession(freshSession);
      setMessages(freshMessages);
      setActiveCard(null);
      setError('');
    } catch {
      messagesRef.current = [];
      learningTrackerRef.current.resetFromMessages([]);
      learningFinalizedRef.current = false;
      growthAnalysisRef.current = null;
      growthSentRef.current = new Set<string>();
      setSession(null);
      setMessages([]);
      setError('本地记录已清除，但页面重新读取失败，请刷新页面重试。');
    }
  }

  const visibleMessages = session ? messagesForDisplay(session, messages) : messages;

  return <div className="app-shell">
    <main className={`chat-page ${scrolled ? 'is-scrolled' : ''}`}>
      <div ref={chatScrollRef} className={`chat-scroll ${visibleMessages.length ? 'has-messages' : ''}`} onScroll={(event) => {
        const element = event.currentTarget;
        setScrolled(element.scrollTop > 48);
        followReplyRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 96;
      }}>
        <div className="compact-header" aria-hidden={!scrolled}>
          <div className="compact-header-brand"><div className="compact-avatar"><span>解<br />忧</span></div><div><strong>解忧小屋</strong><small>AI 倾听 · 温和陪伴</small></div></div>
          <a className="chat-about-link compact-about-link" href="https://xiangshu3721.github.io/asva-official/" target="_blank" rel="noreferrer" tabIndex={scrolled ? 0 : -1}>关于我们</a>
        </div>
        <header className="chat-topbar">
          <div className="chat-topbar-brand"><div className="chat-topbar-avatar"><span>解<br />忧</span></div><div><strong>解忧小屋</strong><span>AI 倾听 · 温和陪伴</span></div></div>
          <a className="chat-about-link" href="https://xiangshu3721.github.io/asva-official/" target="_blank" rel="noreferrer">关于我们</a>
        </header>
        {visibleMessages.length > 0 && <section className="message-stream" aria-live="polite">
          {visibleMessages.map((message) => message.role === 'assistant' ? (
            <div key={message.id} className={`assistant-turn ${message.id === FIRST_WELCOME_MESSAGE_ID ? 'welcome-message' : ''}`}>
              {replyPartsForDisplay(message).slice(0, visibleReplyParts[message.id] ?? replyPartsForDisplay(message).length).map((part, index) => <div key={`${message.id}-${index}`} className={`message-row assistant ${index > 0 ? 'assistant-followup' : ''} bubble-fade-in`}>
                {index === 0 ? <span className="message-avatar" aria-hidden="true">解<br />忧</span> : <span className="message-avatar-spacer" aria-hidden="true" />}
                <div className="message-bubble">
                  {index === 0 && message.card?.image && <div className="chat-drawn-card">
                    <img src={cardImageUrl(message.card.image)} alt={message.card.title} className="chat-drawn-card-img" loading="lazy" />
                  </div>}
                  {part}
                  {index === 0 && canShowBookingCtaForMessage(message, session) && (message.bookingCta ?? hasHumanServiceCta(message.content)) && <button className="message-cta" type="button" onClick={() => void moveToBooking()}>免费预约真人聊聊</button>}
                </div>
              </div>)}
              {revealingAssistantId === message.id && <div className="message-row assistant assistant-replying-indicator" role="status" aria-label="正在继续回复"><span className="message-avatar-spacer" aria-hidden="true" /><div className="reply-typing-cue"><LoadingDots /></div></div>}
            </div>
          ) : <div key={message.id} className="message-row user"><div className="message-bubble">{message.content}</div></div>)}
          {sending && !revealingAssistantId && <div className="message-row assistant"><span className="message-avatar" aria-hidden="true">解<br />忧</span><div className="message-bubble loading-bubble"><LoadingStatus phase={sendingPhase} /></div></div>}
        </section>}
        {error && <div className="inline-error" role="alert">{error}</div>}
      </div>
      <div className="chat-dock">
        {!activeCard ? <section className="card-gate-box" aria-label="先抽一张解忧卡">
          <div className="card-gate-copy">
            <strong>先抽一张解忧卡，再开始倾诉</strong>
            <p>静下心感受此刻的状态，抽一张与你共振的 ASVA 解忧卡，我们围绕这张牌慢慢聊透。</p>
          </div>
          <div className="card-gate-actions">
            <button type="button" className="draw-card-pill card-gate-btn" disabled={sending || !session} onClick={() => void performDrawCard()}>抽一张解忧卡</button>
            <button type="button" className="human-entry" onClick={() => void moveToBooking()}>免费预约真人聊聊 →</button>
          </div>
        </section> : <>
          <div className="chat-options">
            <div className="quick-prompts-heading">
              <div className="chat-action-pills">
                <button type="button" className="draw-card-pill" disabled={sending} onClick={() => void performDrawCard()}>换一张解忧卡</button>
              </div>
              <button className="human-entry" onClick={() => void moveToBooking()}>免费预约真人聊聊 →</button>
            </div>
          </div>
          <section className="composer-card">
            <textarea id="chat-input" value={input} onFocus={() => setComposerFocused(true)} onBlur={() => setComposerFocused(false)} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(); } }} placeholder={`围绕「${activeCard.title}」说说你此刻的感受或烦恼…`} rows={3} />
            <div className="composer-bottom"><span className="composer-plus" aria-hidden="true">+</span><div className="composer-actions"><button type="button" className={`voice-button ${recording ? 'is-recording' : ''}`} disabled={sending} onClick={toggleVoiceInput} aria-label={recording ? '停止语音输入' : '开始语音输入'} title={recording ? '停止语音输入' : '语音转文字'}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 14a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0M12 19v3M8 22h8" /></svg></button><button type="button" className="send-circle" disabled={!input.trim() || sending} onClick={() => void send()} aria-label="发送">↑</button></div></div>
          </section>
        </>}
        <div className="chat-footer"><button disabled={sending} onClick={() => void clearCurrentConversation()}>清空本次对话</button><div className="chat-footer-meta"><span>对话仅保存在当前浏览器</span></div></div>
        {(learningConsent || learningDeleteRetry) && <button className="learning-delete" type="button" disabled={learningDeleteBusy} onClick={() => void revokeLearningConsent()}>{learningDeleteBusy ? '正在删除学习数据…' : learningDeleteRetry ? '重试删除学习数据' : '撤回授权并删除本次学习数据'}</button>}
        <BottomTabBar active="chat" hasUnreadMirror={hasUnreadMirror} inline hidden={composerFocused} />
      </div>
    </main>
  </div>;
}
