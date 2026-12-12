import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { BookingCaseSnapshot, ChatResponse, ConversationAnalysis, IssueLifecycle } from '../shared.js';
import { wantsHumanBooking } from '../shared.js';
import { addMessage, clearLocalMessages, createFreshIssue, getOrCreateSession, issueFromAnalysis, listMessages, markIssueBookingSubmitted, moveMessageToIssue, readPendingBooking, savePendingBooking, saveSessionLifecycle, saveSessionProfile, saveSessionUnderstanding, shouldStartFreshIssueAfterBooking, type LocalMessage, type LocalSession } from './storage.js';
import { deleteLearningSession, getLearningConsent, getLearningSessionId, LearningMetricsTracker, setLearningConsent, sendLearningEvent, sendLearningReview } from './learning.js';
import { beaconOperationsCheckpoints, checkpointOperationsTurn, flushOperationsCheckpoints, operationsIdentity, sendOperationsBooking, setOperationsCheckpointTopic } from './operations-analytics.js';
import { getGrowthConsent, getGrowthId, sendGrowthEvent } from './growth.js';
import { GrowthAdminPage, GrowthPage } from './growth-page.js';
import { readAppRoute } from './router.js';
import { requestSafetyGate } from './safety-gate.js';
import { FIRST_WELCOME_MESSAGE_ID, messagesForDisplay, canShowBookingCtaForMessage, replyPartsForDisplay } from './chat-messages.js';
import './styles.css';

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
const appBaseUrl = (import.meta.env.BASE_URL || '/').replace(/\/$/, '') || '/';
const growthEnabled = import.meta.env.VITE_ENABLE_GROWTH !== 'false';
const secureSpeechUrl = 'https://root-journey-prod-d4d7pzd0a8f805-1304965105.tcloudbaseapp.com/';

function appPath(path: string) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (appBaseUrl !== '/') return `${appBaseUrl}/#${normalizedPath}`;
  return normalizedPath;
}

function api<T>(path: string, init?: RequestInit) {
  const headers = new Headers(init?.headers);
  // Keep cross-origin business POSTs as CORS-safelisted requests. The
  // CloudBase HTTP gateway currently rejects OPTIONS preflight with 500;
  // the API parses the body as JSON regardless of this content type.
  if (init?.body && !headers.has('Content-Type')) headers.set('Content-Type', 'text/plain;charset=UTF-8');
  return fetch(`${apiBaseUrl}${path}`, { ...init, headers }).then(async (response) => {
    const payload = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok) throw new ApiError(payload.error || '请求失败，请稍后重试', response.status);
    return payload as T;
  });
}

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface AppointmentResponse {
  ok?: boolean;
  requestId?: string;
  recordId?: string;
  status?: string;
  bookingCaseId?: string;
  operationsBookingReceipt?: string;
}

export interface AppointmentStatusResponse {
  status: string;
  recordId?: string;
  assignedMentor?: string;
  result?: string;
  updatedAt?: string;
}

export function readAppointmentStatus(requestId: string) {
  return api<AppointmentStatusResponse>(`/api/appointments/${encodeURIComponent(requestId)}/status`);
}

export function isConfirmedAppointmentResponse(value: unknown): value is AppointmentResponse & { ok: true; status: 'submitted'; recordId: string } {
  const response = value as AppointmentResponse | null;
  return response?.ok === true && response.status === 'submitted' && typeof response.recordId === 'string' && response.recordId.trim().length > 0;
}

function isConfirmedAppointmentStatus(value: unknown): value is AppointmentResponse & { recordId: string } {
  const response = value as AppointmentResponse | null;
  return typeof response?.recordId === 'string' && response.recordId.trim().length > 0;
}

function httpStatus(error: unknown) {
  return error instanceof ApiError ? error.status : undefined;
}

export async function submitAppointmentWithRecovery(
  submit: () => Promise<unknown>,
  queryStatus: () => Promise<unknown>,
  onSubmitted: (response: AppointmentResponse) => Promise<void> | void,
): Promise<'submitted' | 'pending' | 'unknown'> {
  async function recover() {
    try {
      const recovered = await queryStatus();
      if (isConfirmedAppointmentStatus(recovered)) {
        await onSubmitted(recovered);
        return 'submitted' as const;
      }
      return 'unknown' as const;
    } catch (error) {
      return httpStatus(error) === 404 ? 'pending' as const : 'unknown' as const;
    }
  }

  let response: unknown;
  try {
    response = await submit();
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) throw error;
    return recover();
  }
  if (!isConfirmedAppointmentResponse(response)) return recover();
  await onSubmitted(response);
  return 'submitted';
}

export async function guardedSummaryResult(
  fetchSummary: () => Promise<{ summary?: string }>,
  canApply: () => boolean,
) {
  try {
    const result = await fetchSummary();
    const summary = result.summary?.trim();
    return summary && canApply() ? summary : null;
  } catch {
    return null;
  }
}

export function hasRequiredBookingFields(value: { nickname: string; contact: string; summary: string; consent: boolean }) {
  return Boolean(value.nickname.trim() && value.contact.trim() && value.summary.trim() && value.consent);
}

function newRequestId() {
  return globalThis.crypto?.randomUUID?.() || `JY-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

function Header({ onHome }: { onHome?: () => void }) {
  return <header className="topbar">
    <span className="menu-mark" aria-hidden="true"><i /><i /><i /></span>
    <button className="brand brand-centered" onClick={onHome}>解忧小屋<span>先说说心事</span></button>
    <span className="mini-program-mark" aria-hidden="true"><b>•••</b><i /></span>
  </header>;
}

function HomePage() {
  function openChat() {
    location.href = appPath('/chat');
  }

  return <div className="app-shell home-shell">
    <main className="home-page">
      <header className="home-nav">
        <div className="home-brand">
          <span className="home-brand-mark" aria-hidden="true">解<br />忧</span>
          <span className="home-brand-copy"><strong>解忧小屋</strong><small>先说说心事</small></span>
        </div>
        <span className="home-nav-note">AI 倾听 · 温和陪伴</span>
      </header>

      <section className="home-hero">
        <div className="home-copy">
          <p className="home-eyebrow"><span aria-hidden="true" /> 一个可以安心倾诉的匿名树洞</p>
          <h1><span className="home-heading-line">有些心事，</span><br /><em>来这里慢慢说。</em></h1>
          <div className="home-intro"><p>有些话，不想对熟人说；有些委屈，也不知从何说起。</p><p>没关系。在这里，你可以匿名倾诉，不必坚强，也不必想好怎么说。</p><p>我会认真听，陪你慢慢聊。</p></div>
          <button className="home-cta" type="button" onClick={openChat}>匿名说说心事 <span aria-hidden="true">→</span></button>
          <p className="home-note">无需注册 · 不用实名 · 你决定说多少</p>
          {growthEnabled && <a className="home-growth-link" href={appPath('/growth')}>看看最近的我 <span aria-hidden="true">→</span></a>}
        </div>

        <div className="home-scene" aria-hidden="true">
          <div className="home-scene-halo" />
          <div className="home-scene-card">
            <div className="home-scene-badge">解<br />忧</div>
            <p className="home-scene-kicker">先说说心事</p>
            <p className="home-scene-quote">“最近，有点累。”<br /><span>从这一句开始，也很好。</span></p>
            <div className="home-scene-tags"><span>AI 倾听</span><span>温和陪伴</span></div>
          </div>
          <span className="home-float-note home-float-note-one">给自己一点空间</span>
          <span className="home-float-note home-float-note-two">慢慢来，也没关系</span>
        </div>
      </section>

      <footer className="home-footer"><span>情绪 · 情感 · 工作 · 家庭</span><span>随时回来，继续说</span></footer>
    </main>
  </div>;
}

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

const quickPrompts = ['最近总是焦虑怎么办', '工作压力很大怎么办', '我想找真人聊聊'];

function hasHumanServiceCta(text: string) {
  if (/(不(?:建议|适合|需要|推荐)|不要).{0,8}(真人|预约|导师)/.test(text)) return false;
  return /将会有专门的导师好好倾听|真人服务|真人导师聊聊|预约真人|预约入口|找真人聊|免费预约真人聊聊|预约.{0,12}免费|真人导师.{0,12}联系|专门的导师.{0,12}(联系|倾听)/.test(text);
}

function ChatPage() {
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
    // Refresh the whole session: its previous Issue may also have been sealed
    // from a remotely confirmed pending booking.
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
    history.replaceState(null, '', appPath('/chat'));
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
    })().catch(() => { if (mountedRef.current) setError('本地记录暂时无法打开，请检查浏览器存储权限。'); });
  }, []);

  // Follow new turns and each newly rendered bubble, not the DOM height from
  // before React has committed it. A deliberate upward scroll pauses following.
  // Sending a new message re-enables following, even from the middle of history.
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

  useEffect(() => () => {
    voiceRequestedRef.current = false;
    clearVoiceRestartTimer();
    try { recognitionRef.current?.stop(); } catch { /* The browser may already have ended recognition. */ }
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

  async function send() {
    const content = input.trim();
    if (!content || !session || sending) return;
    // A new user turn always starts at the latest messages. Subsequent
    // assistant bubbles follow unless the user intentionally scrolls upward.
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
      // Booking success closes the previous Issue even if the user stayed on this chat page.
      // Use the newly persisted Issue for the current turn; never send new text under the old booking.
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
      const result = await api<ChatResponse>('/api/chat', { method: 'POST', signal: requestController.signal, body: JSON.stringify({ sessionId: activeSession.id, currentIssueId: requestIssueId, issue: issuePayload(activeSession), issues: issueContexts, messages: messagesRef.current.map(messagePayload), growthId: growthIdRef.current, growthConsent: growthConsentRef.current }) });
      setOperationsCheckpointTopic(operationsCheckpoint.sessionId, result.analysis.primary_topic);
      void flushOperationsCheckpoints(apiBaseUrl);
      const remainingReplyingTime = 900 - (performance.now() - replyingStartedAt);
      if (remainingReplyingTime > 0 && !await wait(remainingReplyingTime, requestController.signal)) return;
      if (!mountedRef.current) return;
      // Fail closed if a mismatched/older backend ever attempts to write into
      // a sealed booking. Keep the user's local message, but never mutate that Issue.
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

  function useQuickPrompt(prompt: string) { setInput(prompt); }

  const visibleMessages = session ? messagesForDisplay(session, messages) : messages;

  return <div className="app-shell">
    <main className={`chat-page ${scrolled ? 'is-scrolled' : ''}`}>
      <div ref={chatScrollRef} className={`chat-scroll ${visibleMessages.length ? 'has-messages' : ''}`} onScroll={(event) => {
        const element = event.currentTarget;
        setScrolled(element.scrollTop > 48);
        followReplyRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 96;
      }}>
        <div className="compact-header" aria-hidden={!scrolled}>
          {growthEnabled && <a className="compact-resource-link compact-resource-left" href={appPath('/growth')} tabIndex={scrolled ? 0 : -1}>最近的我</a>}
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
                <div className="message-bubble">{part}{index === 0 && canShowBookingCtaForMessage(message, session) && (message.bookingCta ?? hasHumanServiceCta(message.content)) && <button className="message-cta" type="button" onClick={() => void moveToBooking()}>免费预约真人聊聊</button>}</div>
              </div>)}
              {revealingAssistantId === message.id && <div className="message-row assistant assistant-replying-indicator" role="status" aria-label="正在继续回复"><span className="message-avatar-spacer" aria-hidden="true" /><div className="reply-typing-cue"><LoadingDots /></div></div>}
            </div>
          ) : <div key={message.id} className="message-row user"><div className="message-bubble">{message.content}</div></div>)}
          {sending && !revealingAssistantId && <div className="message-row assistant"><span className="message-avatar" aria-hidden="true">解<br />忧</span><div className="message-bubble loading-bubble"><LoadingStatus phase={sendingPhase} /></div></div>}
        </section>}
        {error && <div className="inline-error" role="alert">{error}</div>}
      </div>
      <div className="chat-dock">
        <div className="chat-options">
          <div className="quick-prompts-heading"><p>大家都在问 <span>→</span></p><button className="human-entry" onClick={() => void moveToBooking()}>免费预约真人聊聊 →</button></div>
          <div className="quick-prompt-list">{quickPrompts.map((prompt) => <button key={prompt} onClick={() => useQuickPrompt(prompt)}>{prompt}</button>)}</div>
        </div>
        <section className="composer-card">
          <textarea id="chat-input" value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(); } }} placeholder="自由表达你的困惑，别有压力" rows={3} />
          <div className="composer-bottom"><span className="composer-plus" aria-hidden="true">+</span><div className="composer-actions"><button type="button" className={`voice-button ${recording ? 'is-recording' : ''}`} disabled={sending} onClick={toggleVoiceInput} aria-label={recording ? '停止语音输入' : '开始语音输入'} title={recording ? '停止语音输入' : '语音转文字'}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 14a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0M12 19v3M8 22h8" /></svg></button><button type="button" className="send-circle" disabled={!input.trim() || sending} onClick={() => void send()} aria-label="发送">↑</button></div></div>
        </section>
        <div className="chat-footer"><button disabled={sending} onClick={() => void clearCurrentConversation()}>清空本次对话</button><div className="chat-footer-meta"><span>对话仅保存在当前浏览器</span></div></div>
        {(learningConsent || learningDeleteRetry) && <button className="learning-delete" type="button" disabled={learningDeleteBusy} onClick={() => void revokeLearningConsent()}>{learningDeleteBusy ? '正在删除学习数据…' : learningDeleteRetry ? '重试删除学习数据' : '撤回授权并删除本次学习数据'}</button>}
      </div>
    </main>
  </div>;
}

function BookingPage() {
  const [session, setSession] = useState<LocalSession | null>(null);
  const [messages, setMessages] = useState<LocalMessage[]>([]);
  const [summary, setSummary] = useState('');
  const [nickname, setNickname] = useState('');
  const [contact, setContact] = useState('');
  const [desiredHelp, setDesiredHelp] = useState('');
  const [consent, setConsent] = useState(false);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [requestId, setRequestId] = useState<string>(newRequestId);
  const summaryRequestedRef = useRef(false);
  const summaryRequestRef = useRef(0);
  const summaryUserEditedRef = useRef(false);
  const summaryIssueIdRef = useRef<string | null>(null);
  const generatedSummaryRef = useRef('');
  const bookingLearningTrackerRef = useRef(new LearningMetricsTracker());

  function emitBookingLearning(eventType: 'summary_generated' | 'summary_edited', ratio: number | null = null) {
    if (!getLearningConsent()) return;
    if (ratio !== null) bookingLearningTrackerRef.current.markSummaryEdited(ratio);
    void sendLearningEvent({ baseUrl: apiBaseUrl, eventType, sessionId: getLearningSessionId(), metrics: bookingLearningTrackerRef.current.snapshot(), metadata: ratio === null ? undefined : { summary_modified_ratio: ratio } });
  }

  function summaryPayload(currentSession: LocalSession | null, currentMessages: LocalMessage[]) {
    return JSON.stringify({ sessionId: currentSession?.id, currentIssueId: currentSession?.currentIssueId, messages: currentMessages.map((message) => ({ id: message.id, role: message.role, content: message.content, issueId: message.issueId, createdAt: message.createdAt })) });
  }

  async function requestSummary(currentSession: LocalSession, currentMessages: LocalMessage[], allowOverwrite = false) {
    const requestNumber = ++summaryRequestRef.current;
    const issueId = currentSession.currentIssueId;
    summaryIssueIdRef.current = issueId;
    if (allowOverwrite) summaryUserEditedRef.current = false;
    setError('');
    setLoadingSummary(true);
    const generated = await guardedSummaryResult(
      () => api<{ summary: string }>('/api/booking-summary', { method: 'POST', body: summaryPayload(currentSession, currentMessages) }),
      () => requestNumber === summaryRequestRef.current && !summaryUserEditedRef.current && summaryIssueIdRef.current === issueId,
    );
    if (generated) {
      setSummary(generated);
      generatedSummaryRef.current = generated;
      emitBookingLearning('summary_generated');
    } else if (requestNumber === summaryRequestRef.current && !summaryUserEditedRef.current) {
      setError('摘要暂时无法生成，你仍然可以手动填写。');
    }
    if (requestNumber === summaryRequestRef.current) setLoadingSummary(false);
  }

  useEffect(() => {
    void getOrCreateSession().then(async (mainSession) => {
      setSession(mainSession);
      summaryIssueIdRef.current = mainSession.currentIssueId;
      const pendingBooking = readPendingBooking(mainSession.currentIssueId);
      if (pendingBooking) {
        setRequestId(pendingBooking.requestId);
        if (pendingBooking.status === 'submitted') location.href = appPath(`/booking/result?requestId=${encodeURIComponent(pendingBooking.requestId)}`);
      }
      setNickname(mainSession.profile?.nickname || '');
      setContact(mainSession.profile?.contact || '');
      const storedMessages = await listMessages(mainSession.id);
      setMessages(storedMessages);
      if (storedMessages.length && !summaryRequestedRef.current) {
        summaryRequestedRef.current = true;
        await requestSummary(mainSession, storedMessages);
      }
    }).catch(() => setError('本地对话暂时无法打开。'));
  }, []);
  function rememberProfile() {
    if (session) void saveSessionProfile(session.id, { nickname: nickname.trim(), contact: contact.trim() });
  }
  async function generateSummary() {
    if (!messages.length) return setError('当前对话还没有可整理的内容。');
    const hasCustomSummary = summaryUserEditedRef.current || (summary.trim() && summary.trim() !== generatedSummaryRef.current.trim());
    if (hasCustomSummary && !globalThis.confirm('重新生成会替换当前摘要，确定继续吗？')) return;
    if (session) await requestSummary(session, messages, true);
  }
  function editSummary(value: string) { summaryUserEditedRef.current = true; setSummary(value); }
  async function submit() {
    if (!hasRequiredBookingFields({ nickname, contact, summary, consent }) || submitting) return;
    setError(''); setSubmitting(true);
    try {
      const currentIssueId = session?.currentIssueId;
      const gate = await requestSafetyGate(apiBaseUrl, messages.map((message) => ({ id: message.id, role: message.role, content: message.content, issueId: message.issueId, createdAt: message.createdAt })), currentIssueId);
      if (!gate.allowed) {
        setError(gate.reply || '我想先确认你的安全，再继续预约。');
        setSubmitting(false);
        return;
      }
      if (session) await saveSessionProfile(session.id, { nickname: nickname.trim(), contact: contact.trim() });
      const original = generatedSummaryRef.current.trim();
      const edited = original && original !== summary.trim();
      const changed = original.split('').reduce((count, character, index) => count + (character !== summary.trim()[index] ? 1 : 0), 0) + Math.max(0, summary.trim().length - original.length);
      const ratio = edited ? Math.min(1, changed / Math.max(original.length, summary.trim().length, 1)) : 0;
      if (edited) emitBookingLearning('summary_edited', ratio);
      const bookingCaseId = `booking_${requestId}`;
      const booking = { requestId, issueId: currentIssueId || '', bookingCaseId };
      savePendingBooking({ issueId: booking.issueId, requestId, status: 'pending' });

      const finalizeRemoteSubmission = async (result: { recordId?: string; bookingCaseId?: string }) => {
        savePendingBooking({ issueId: booking.issueId, requestId, status: 'submitted' });
        if (session) {
          const submittedAt = new Date().toISOString();
          const snapshot: BookingCaseSnapshot = { booking_case_id: result.bookingCaseId || bookingCaseId, issue_id: session.currentIssueId, booking_summary: summary.trim(), nickname: nickname.trim(), contact: contact.trim(), help_wanted: desiredHelp.trim(), submitted_at: submittedAt, feishu_record_id: result.recordId || null };
          try { await markIssueBookingSubmitted(session.id, session.currentIssueId, snapshot); } catch { /* remote success must not be reported as local/Feishu failure */ }
        }
        location.href = appPath(`/booking/result?requestId=${encodeURIComponent(requestId)}`);
      };

      const operationsAnalytics = operationsIdentity();
      const recovery = await submitAppointmentWithRecovery(
        () => api<AppointmentResponse>('/api/appointments', {
          method: 'POST',
          body: JSON.stringify({ requestId, nickname, contact, concern: summary, desiredHelp, consent, issueId: currentIssueId, bookingCaseId, messages: messages.map((message) => ({ id: message.id, role: message.role, content: message.content, issueId: message.issueId, createdAt: message.createdAt })), operationsAnalytics }),
        }),
        () => readAppointmentStatus(requestId),
        async (result) => {
          await finalizeRemoteSubmission(result);
          if (typeof result.operationsBookingReceipt === 'string') void sendOperationsBooking(apiBaseUrl, operationsAnalytics, requestId, result.operationsBookingReceipt);
        },
      );
      if (recovery === 'pending') {
        savePendingBooking({ issueId: booking.issueId, requestId, status: 'pending' });
        setError('暂时没有查到这次预约记录，可以使用同一个预约编号手动重试。');
        setSubmitting(false);
        return;
      }
      if (recovery === 'unknown') {
        savePendingBooking({ issueId: booking.issueId, requestId, status: 'unknown' });
        setError('尚无法确认预约是否写入，请不要反复提交；稍后可使用同一个预约编号手动重试。');
        setSubmitting(false);
        return;
      }
    }
    catch (err) { setError(err instanceof Error ? err.message : '预约提交失败，请稍后重试。'); setSubmitting(false); }
  }
  function goBack() { location.href = appPath('/chat'); }

  return <div className="app-shell"><main className="form-page"><div className="page-heading booking-heading"><div className="form-page-top"><button className="back-button" type="button" onClick={goBack}>返回上一页</button></div><p className="eyebrow">免费真人预约</p><h1>越详细，<br /><em>越容易被支持</em></h1><p>别着急，慢慢写，我们会安排导师尽快来帮你的</p></div><section className="form-card"><div className="summary-block"><div className="field-head"><label htmlFor="concern">当前困扰描述</label><button className="text-button" onClick={() => void generateSummary()} disabled={loadingSummary}>{loadingSummary ? '整理中…' : '重新生成摘要'}</button></div><textarea id="concern" value={summary} onChange={(event) => editSummary(event.target.value)} placeholder="请写下最近困扰你的事情、感受，以及你最想先解决的部分。" rows={7} /><p className="helper">AI 整理仅供参考，可随时修改；最终以你确认的内容为准。</p></div><Field label="昵称" value={nickname} onChange={setNickname} onBlur={rememberProfile} placeholder="怎么称呼你" /><Field label="微信 / 联系方式" value={contact} onChange={setContact} onBlur={rememberProfile} placeholder="方便联系你的方式" /><div className="field"><label htmlFor="desiredHelp">希望获得什么帮助（选填）</label><textarea id="desiredHelp" value={desiredHelp} onChange={(event) => setDesiredHelp(event.target.value)} placeholder="之前聊过的就不用重复；有额外期待可以补充" rows={2} /></div><label className="consent"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} /><span>我确认以上信息可以用于本次预约联系和人工分配，不提交完整聊天记录。</span></label>{error && <div className="inline-error" role="alert">{error}</div>}<button className="primary-button large full" disabled={!hasRequiredBookingFields({ nickname, contact, summary, consent }) || submitting} onClick={() => void submit()}>{submitting ? '正在提交…' : '确认提交预约'}</button><p className="form-footnote">提交后只显示真实写入结果；如果网络中断，可以用同一次请求继续重试。</p></section></main></div>;
}

function Field({ label, value, onChange, onBlur, placeholder }: { label: string; value: string; onChange: (value: string) => void; onBlur?: () => void; placeholder: string }) { return <div className="field"><label>{label}</label><input value={value} onChange={(event) => onChange(event.target.value)} onBlur={onBlur} placeholder={placeholder} /></div>; }

function ResultPage() {
  const requestId = new URLSearchParams(readAppRoute(location, appBaseUrl).search).get('requestId') || '';
  const [status, setStatus] = useState<AppointmentStatusResponse | null>(null);
  const [error, setError] = useState('');
  const [checkingStatus, setCheckingStatus] = useState(false);
  async function refreshStatus() {
    if (!requestId) return;
    setError('');
    setCheckingStatus(true);
    try { setStatus(await readAppointmentStatus(requestId)); }
    catch (err) { setError(err instanceof Error ? err.message : '暂时无法查询状态'); }
    finally { setCheckingStatus(false); }
  }
  useEffect(() => { void refreshStatus(); }, [requestId]);
  const submitted = status?.status === 'submitted' || status?.status === '待分配' || status?.status === 'assigned' || status?.status === 'contacted' || status?.status === 'received';
  return <div className="app-shell"><main className="result-page"><div className={`result-icon ${submitted ? 'ok' : 'pending'}`}>{submitted ? '✓' : '…'}</div><p className="eyebrow">预约状态</p><h1>{submitted ? '预约信息已真实提交。' : '正在确认提交状态。'}</h1><p className="result-copy">{submitted ? '后续由运营人员在飞书中人工分配导师并联系你。这里不会自动匹配，也不会要求你重复描述。' : '系统正在确认飞书写入结果，请保留下面的预约编号。'}</p>{requestId && <div className="request-number"><span>预约编号</span><strong>{requestId}</strong></div>}{status?.assignedMentor && <p className="status-detail">已分配导师：{status.assignedMentor}</p>}{status?.result && <p className="status-detail">接待信息：{status.result}</p>}{error && <div className="inline-error" role="alert">{error}</div>}<div className="result-actions"><button className="secondary-button" type="button" disabled={!requestId || checkingStatus} onClick={() => void refreshStatus()}>{checkingStatus ? '查询中…' : '重新查询状态'}</button><button className="primary-button" type="button" onClick={() => { location.href = appPath('/chat'); }}>回到解忧小屋</button></div></main></div>;
}

function DevPage() {
  const [token, setToken] = useState(''); const [rules, setRules] = useState<{ promptMetadata?: { version: string; files: string[] }; promptTexts?: Record<string, string>; deepseekConfigured?: boolean; feishuConfigured?: boolean } | null>(null); const [caseText, setCaseText] = useState('最近工作压力很大，也不知道要不要继续这份工作。'); const [testResult, setTestResult] = useState<ChatResponse | null>(null); const [error, setError] = useState('');
  async function loadRules() { setError(''); try { setRules(await api('/api/dev/rules', { headers: { 'X-Dev-Token': token } })); } catch (err) { setError(err instanceof Error ? err.message : '调试接口不可用'); } }
  async function runCase() { setError(''); try { setTestResult(await api<ChatResponse>('/api/chat', { method: 'POST', body: JSON.stringify({ sessionId: 'dev-case', messages: [{ role: 'user', content: caseText }] }) })); } catch (err) { setError(err instanceof Error ? err.message : '真实模型测试失败'); } }
  const analysis = testResult?.analysis;
  return <div className="app-shell"><Header onHome={() => { location.href = appPath('/'); }} /><main className="dev-page"><div className="page-heading"><p className="eyebrow">内部调试</p><h1>规则、真实模型与<br /><em>外部配置状态。</em></h1><p>此页面只提供服务端口令保护的调试数据，不对普通用户开放业务结果。</p></div><section className="dev-card"><label>内部调试口令<input type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder="DEV_TOKEN" /></label><button className="primary-button" onClick={() => void loadRules()}>读取调试配置</button>{rules && <div className="dev-grid"><div><span>Prompt 版本</span><strong>{rules.promptMetadata?.version}</strong></div><div><span>DeepSeek</span><strong>{rules.deepseekConfigured ? '已配置' : '未配置'}</strong></div><div><span>飞书</span><strong>{rules.feishuConfigured ? '已配置' : '未配置'}</strong></div></div>}</section><section className="dev-card"><div className="field"><label htmlFor="case">真实模型固定案例</label><textarea id="case" value={caseText} onChange={(event) => setCaseText(event.target.value)} rows={4} /></div><button className="secondary-button" onClick={() => void runCase()}>调用真实 DeepSeek 测试</button>{testResult && analysis && <div className="test-result"><p>{testResult.reply}</p><small>标签：{analysis.tags.join('、')} · 导诊：{analysis.route} · 模型：{testResult.model}</small><div className="triage-debug"><h3>V1.2 导诊内部结果</h3><div className="triage-debug-grid"><div><span>主诉</span><strong>{analysis.problem_map.main_issue || '未知'}</strong></div><div><span>问题类型</span><strong>{analysis.problem_map.issue_types.join('、')}</strong></div><div><span>复杂度</span><strong>{analysis.complexity}</strong></div><div><span>诊断充分度</span><strong>{analysis.diagnostic_sufficiency}</strong></div><div><span>服务路径</span><strong>{analysis.routing}</strong></div><div><span>深度层级</span><strong>{analysis.depth_level}</strong></div></div><p><b>场景摘要：</b>{analysis.problem_map.scene_summary || '未知'}</p><p><b>信息缺口：</b>{analysis.information_gaps.length ? analysis.information_gaps.join('、') : '暂无'}</p><p><b>测评：</b>{analysis.assessment.needed ? `${analysis.assessment.recommended_tool || '辅助测评'}（${analysis.assessment.reason || '用于降低不确定性'}）` : '当前不需要'}</p><p><b>分流依据：</b>{analysis.routing_reason}</p><p><b>下一问：</b>{analysis.next_question || '暂不追问'}</p></div></div>}</section>{error && <div className="inline-error" role="alert">{error}</div>}</main></div>;
}

type LearningDashboardPayload = {
  generated_at: string;
  data_mode: string;
  prompt_version: string;
  totals: Record<string, number>;
  recent_insights: Array<{ insight_id: string; observation: string; candidate_action: string; sample_size: number }>;
  candidate_rules: Array<{ candidate_id: string; observed_problem: string; proposed_change: string; status: string; required_tests: string[] }>;
};

function LearningPage() {
  const [token, setToken] = useState('');
  const [dashboard, setDashboard] = useState<LearningDashboardPayload | null>(null);
  const [requestId, setRequestId] = useState('');
  const [feedback, setFeedback] = useState({ judgment_accuracy: 'ACCURATE', summary_helpfulness: 'HELPFUL', handoff_timing: 'APPROPRIATE', missed_core_problem: false, ai_could_continue: 'NO', tags: '', note: '' });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function loadDashboard() {
    setError('');
    try { setDashboard(await api<LearningDashboardPayload>('/api/learning/dashboard', { headers: { 'X-Dev-Token': token } })); }
    catch (err) { setError(err instanceof Error ? err.message : '学习看板暂时无法打开'); }
  }

  async function runInsights() {
    setError(''); setMessage('');
    try { await api('/api/learning/insights/run', { method: 'POST', headers: { 'X-Dev-Token': token }, body: '{}' }); await loadDashboard(); setMessage('已按当前样本运行洞察；只有证据充分时才会生成候选规则。'); }
    catch (err) { setError(err instanceof Error ? err.message : '洞察运行失败'); }
  }

  async function saveFeedback() {
    setError(''); setMessage('');
    try {
      await api('/api/learning/mentor-feedback', { method: 'POST', headers: { 'X-Dev-Token': token }, body: JSON.stringify({ request_id: requestId, ...feedback, tags: feedback.tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean) }) });
      setMessage('导师反馈已记录，不会直接修改线上 Prompt。');
      setRequestId('');
    } catch (err) { setError(err instanceof Error ? err.message : '导师反馈记录失败'); }
  }

  return <div className="app-shell"><Header onHome={() => { location.href = appPath('/'); }} /><main className="dev-page learning-page"><div className="page-heading"><p className="eyebrow">V1.5A 学习数据中心</p><h1>从真实反馈里，<br /><em>慢慢变得更好。</em></h1><p>这里仅查看匿名结构化指标、用户授权后的脱敏复盘和导师反馈。候选规则必须人工审核，不会自动改线上规则。</p></div><section className="dev-card"><label>后台口令<input type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder="DEV_TOKEN" /></label><div className="learning-actions"><button className="primary-button" onClick={() => void loadDashboard()}>读取学习看板</button><button className="secondary-button" onClick={() => void runInsights()} disabled={!dashboard}>运行近期洞察</button></div>{dashboard && <><div className="learning-meta">数据模式：{dashboard.data_mode} · Prompt：{dashboard.prompt_version} · 生成于：{new Date(dashboard.generated_at).toLocaleString()}</div><div className="dev-grid learning-grid">{Object.entries(dashboard.totals).map(([key, value]) => <div key={key}><span>{({ sessions: '会话数', average_turn_count: '平均轮数', average_question_count: '平均提问数', repeated_question_rate: '重复提问率', user_abandon_rate: '中途离开率', handoff_rate: '交接率', booking_click_rate: '预约点击率', summary_edit_rate: '摘要修改率', assessment_completion_rate: '测评完成率', reviewer_count: '复盘数', mentor_feedback_count: '导师反馈数' } as Record<string, string>)[key] || key}</span><strong>{typeof value === 'number' && key.endsWith('rate') ? `${Math.round(value * 100)}%` : value}</strong></div>)}</div></>}</section>{dashboard && <section className="dev-card learning-list"><h2>近期洞察</h2>{dashboard.recent_insights.length ? dashboard.recent_insights.map((insight) => <article key={insight.insight_id}><strong>{insight.observation}</strong><p>样本 {insight.sample_size} · 建议：{insight.candidate_action}</p></article>) : <p className="learning-empty">目前样本不足，暂不生成洞察。</p>}<h2>候选规则</h2>{dashboard.candidate_rules.length ? dashboard.candidate_rules.map((rule) => <article key={rule.candidate_id}><strong>{rule.status}</strong><p>{rule.observed_problem}</p><p>拟议：{rule.proposed_change}</p><small>回归：{rule.required_tests.join('、')}</small></article>) : <p className="learning-empty">还没有待人工审核的候选规则。</p>}</section>}<section className="dev-card"><h2>导师反馈</h2><div className="learning-form-grid"><label>预约编号<input value={requestId} onChange={(event) => setRequestId(event.target.value)} placeholder="例如预约编号" /></label><label>AI 判断<select value={feedback.judgment_accuracy} onChange={(event) => setFeedback({ ...feedback, judgment_accuracy: event.target.value })}><option value="ACCURATE">准确</option><option value="PARTIAL">部分准确</option><option value="INACCURATE">不准确</option></select></label><label>摘要是否有帮助<select value={feedback.summary_helpfulness} onChange={(event) => setFeedback({ ...feedback, summary_helpfulness: event.target.value })}><option value="HELPFUL">有帮助</option><option value="NEUTRAL">一般</option><option value="NOT_HELPFUL">没帮助</option></select></label><label>交接时机<select value={feedback.handoff_timing} onChange={(event) => setFeedback({ ...feedback, handoff_timing: event.target.value })}><option value="APPROPRIATE">合适</option><option value="TOO_EARLY">太早</option><option value="TOO_LATE">太晚</option></select></label><label>AI 是否还能继续<select value={feedback.ai_could_continue} onChange={(event) => setFeedback({ ...feedback, ai_could_continue: event.target.value })}><option value="NO">不能</option><option value="YES">可以</option><option value="UNCERTAIN">不确定</option></select></label></div><label className="learning-check"><input type="checkbox" checked={feedback.missed_core_problem} onChange={(event) => setFeedback({ ...feedback, missed_core_problem: event.target.checked })} />AI 是否漏掉了核心问题</label><label>标签（用逗号分隔）<input value={feedback.tags} onChange={(event) => setFeedback({ ...feedback, tags: event.target.value })} placeholder="例如：摘要准确、交接太早" /></label><label>备注<textarea value={feedback.note} onChange={(event) => setFeedback({ ...feedback, note: event.target.value })} rows={3} placeholder="只记录必要的复盘信息" /></label><button className="primary-button" disabled={!requestId.trim()} onClick={() => void saveFeedback()}>保存导师反馈</button></section>{message && <div className="test-result">{message}</div>}{error && <div className="inline-error" role="alert">{error}</div>}</main></div>;
}

function App() {
  const [route, setRoute] = useState(() => readAppRoute(location, appBaseUrl));

  useEffect(() => {
    const updateRoute = () => setRoute(readAppRoute(location, appBaseUrl));
    window.addEventListener('hashchange', updateRoute);
    window.addEventListener('popstate', updateRoute);
    return () => {
      window.removeEventListener('hashchange', updateRoute);
      window.removeEventListener('popstate', updateRoute);
    };
  }, []);

  if (route.path === '/booking') return <BookingPage />;
  if (route.path === '/booking/result') return <ResultPage />;
  if (route.path === '/dev') return <DevPage />;
  if (route.path === '/admin/learning') return <LearningPage />;
  if (route.path === '/admin/growth' && growthEnabled) return <GrowthAdminPage />;
  if (route.path === '/growth' && growthEnabled) return <GrowthPage />;
  if (route.path === '/chat') return <ChatPage />;
  return <HomePage />;
}

if (typeof document !== 'undefined') createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
