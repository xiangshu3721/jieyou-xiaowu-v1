import { useEffect, useRef, useState } from 'react';
import type { BookingCaseSnapshot } from '../../shared.js';
import {
  api,
  apiBaseUrl,
  appPath,
  guardedSummaryResult,
  hasRequiredBookingFields,
  newRequestId,
  readAppointmentStatus,
  submitAppointmentWithRecovery,
  type AppointmentResponse,
} from '../api.js';
import { clearBookingAttribution, clearTriageDraft, formatBookingConcernWithAttribution, readBookingAttribution, readTriageDraft, type BookingAttribution } from '../data/quizzes.js';
import { getLearningConsent, getLearningSessionId, LearningMetricsTracker, sendLearningEvent } from '../learning.js';
import { operationsIdentity, sendOperationsBooking } from '../operations-analytics.js';
import { requestSafetyGate } from '../safety-gate.js';
import { getOrCreateSession, listMessages, markIssueBookingSubmitted, readPendingBooking, savePendingBooking, saveSessionProfile, type LocalMessage, type LocalSession } from '../storage.js';

function Field({ label, value, onChange, onBlur, placeholder }: { label: string; value: string; onChange: (value: string) => void; onBlur?: () => void; placeholder: string }) {
  return <div className="field"><label>{label}</label><input value={value} onChange={(event) => onChange(event.target.value)} onBlur={onBlur} placeholder={placeholder} /></div>;
}

export function BookingPage() {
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
      const triageDraft = readTriageDraft();
      if (triageDraft && !summaryUserEditedRef.current) {
        summaryRequestedRef.current = true;
        setSummary(triageDraft.summary);
        generatedSummaryRef.current = triageDraft.summary;
        clearTriageDraft();
        return;
      }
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

      const lastCardMessage = [...messages].reverse().find((item) => item.card?.title);
      const baseAttribution = readBookingAttribution();
      const effectiveAttribution: BookingAttribution | null = baseAttribution || (lastCardMessage?.card?.title ? {
        source: '聊天直达',
        cardLabel: `${lastCardMessage.card.category}·${lastCardMessage.card.title}`,
        updatedAt: new Date().toISOString(),
      } : null);
      if (effectiveAttribution && !effectiveAttribution.cardLabel && lastCardMessage?.card?.title) {
        effectiveAttribution.cardLabel = `${lastCardMessage.card.category}·${lastCardMessage.card.title}`;
      }
      const attributedConcern = formatBookingConcernWithAttribution(summary, effectiveAttribution);
      const operationsAnalytics = operationsIdentity();
      const recovery = await submitAppointmentWithRecovery(
        () => api<AppointmentResponse>('/api/appointments', {
          method: 'POST',
          body: JSON.stringify({ requestId, nickname, contact, concern: attributedConcern, desiredHelp, consent, issueId: currentIssueId, bookingCaseId, messages: messages.map((message) => ({ id: message.id, role: message.role, content: message.content, issueId: message.issueId, createdAt: message.createdAt })), operationsAnalytics }),
        }),
        () => readAppointmentStatus(requestId),
        async (result) => {
          clearBookingAttribution();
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

  return <div className="app-shell">
    <main className="form-page">
      <div className="page-heading booking-heading">
        <div className="form-page-top"><button className="back-button" type="button" onClick={goBack}>返回上一页</button></div>
        <p className="eyebrow">真人导师预约</p>
        <h1>越详细，<br /><em>越容易被支持</em></h1>
        <p>别着急，慢慢写，我们会安排导师尽快来帮你的</p>
      </div>
      <section className="form-card">
        <div className="summary-block">
          <div className="field-head"><label htmlFor="concern">当前困扰描述</label><button className="text-button" onClick={() => void generateSummary()} disabled={loadingSummary}>{loadingSummary ? '整理中…' : '重新生成摘要'}</button></div>
          <textarea id="concern" value={summary} onChange={(event) => editSummary(event.target.value)} placeholder="请写下最近困扰你的事情、感受，以及你最想先解决的部分。" rows={7} />
          <p className="helper">AI 整理仅供参考，可随时修改；最终以你确认的内容为准。</p>
        </div>
        <Field label="昵称" value={nickname} onChange={setNickname} onBlur={rememberProfile} placeholder="怎么称呼你" />
        <Field label="微信 / 联系方式" value={contact} onChange={setContact} onBlur={rememberProfile} placeholder="方便联系你的方式" />
        <div className="field"><label htmlFor="desiredHelp">希望获得什么帮助（选填）</label><textarea id="desiredHelp" value={desiredHelp} onChange={(event) => setDesiredHelp(event.target.value)} placeholder="之前聊过的就不用重复；有额外期待可以补充" rows={2} /></div>
        <label className="consent"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} /><span>我确认以上信息可以用于本次预约联系和人工分配，不提交完整聊天记录。</span></label>
        {error && <div className="inline-error" role="alert">{error}</div>}
        <button className="primary-button large full" disabled={!hasRequiredBookingFields({ nickname, contact, summary, consent }) || submitting} onClick={() => void submit()}>{submitting ? '正在提交…' : '确认提交预约'}</button>
        <p className="form-footnote">提交后只显示真实写入结果；如果网络中断，可以用同一次请求继续重试。</p>
      </section>
    </main>
  </div>;
}
