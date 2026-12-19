import { useEffect, useRef, useState } from 'react';
import type { ChatResponse } from '../../shared.js';
import { api, appPath } from '../api.js';
import { Header } from '../components/Header.js';
import { drawOneCard, type HealingCard } from '../data/cards.js';
import { clearTriageDraft, readTriageDraft, saveTriageDraft } from '../data/quizzes.js';

interface FlashMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  showBooking?: boolean;
}

const MAX_FLASH_ROUNDS = 4;

export function CardPage() {
  const [intention, setIntention] = useState('');
  const [card, setCard] = useState<HealingCard | null>(null);
  const [inSession, setInSession] = useState(false);
  const [messages, setMessages] = useState<FlashMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [userRounds, setUserRounds] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const draft = readTriageDraft();
    if (draft?.source === 'quiz' && draft.summary) {
      setIntention(draft.summary);
      clearTriageDraft();
    }
  }, []);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages.length, sending]);

  function handleDraw() {
    setError('');
    setCard(drawOneCard(card?.id));
    setInSession(false);
    setMessages([]);
    setUserRounds(0);
  }

  function startFlashSession() {
    if (!card) return;
    setInSession(true);
    setError('');
    const opening = intention.trim()
      ? `你带着“${intention.trim().slice(0, 60)}”抽到了「${card.title}」。${card.message}\n\n${card.openingQuestion}`
      : `你抽到了「${card.title}」——${card.message}\n\n${card.openingQuestion}`;
    setMessages([{ id: `card-open-${Date.now()}`, role: 'assistant', content: opening }]);
    setUserRounds(0);
  }

  async function sendFlashTurn() {
    const text = input.trim();
    if (!text || !card || sending || userRounds >= MAX_FLASH_ROUNDS) return;
    const nextRound = userRounds + 1;
    const userMessage: FlashMessage = { id: `u-${Date.now()}`, role: 'user', content: text };
    const nextMessages = [...messages, userMessage];
    setMessages(nextMessages);
    setInput('');
    setError('');
    setSending(true);
    try {
      const result = await api<ChatResponse>('/api/chat', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: `flash-card-${card.id}`,
          currentIssueId: `flash-${card.id}`,
          mode: 'flash_card',
          flashCard: {
            id: card.id,
            title: card.title,
            keyword: card.keyword,
            message: card.message,
            round: nextRound,
            maxRounds: MAX_FLASH_ROUNDS,
          },
          messages: nextMessages.map((item) => ({
            id: item.id,
            role: item.role,
            content: item.content,
            issueId: `flash-${card.id}`,
          })),
        }),
      });
      setUserRounds(nextRound);
      setMessages([
        ...nextMessages,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: result.reply,
          showBooking: result.analysis.show_booking_button || nextRound >= MAX_FLASH_ROUNDS,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI 暂时没有回应，请稍后重试');
    } finally {
      setSending(false);
    }
  }

  function goToBookingFromCard() {
    if (!card) {
      location.href = appPath('/booking');
      return;
    }
    const userNotes = messages
      .filter((item) => item.role === 'user')
      .map((item) => item.content.trim())
      .filter(Boolean)
      .join('；')
      .slice(0, 400);
    const concernPart = userNotes || intention.trim() || '想围绕当下的情绪和困惑进一步梳理';
    saveTriageDraft({
      source: 'card',
      label: `单卡闪电个案 · ${card.title}`,
      summary: `【单张解忧卡参考：「${card.title}」（${card.keyword}）】\n${concernPart}`,
      createdAt: new Date().toISOString(),
    });
    location.href = appPath('/booking');
  }

  const finished = userRounds >= MAX_FLASH_ROUNDS;

  return <div className="app-shell">
    <Header onHome={() => { location.href = appPath('/'); }} />
    <main className="form-page triage-page">
      {!inSession && <>
        <div className="page-heading">
          <div className="form-page-top">
            <button className="back-button" type="button" onClick={() => { location.href = appPath('/'); }}>返回首页</button>
          </div>
          <p className="eyebrow">单张解忧卡 · 闪电个案</p>
          <h1>抽一张属于此刻的牌，<br /><em>给心事一个入口。</em></h1>
          <p>只抽一张牌，先获得一句温润启发；如果愿意，可以顺着这张牌做 4 轮轻量闪电梳理。</p>
        </div>

        {!card ? <section className="form-card card-draw-box">
          <div className="field">
            <label htmlFor="card-intention">此刻心头最在意的事（选填，不写也可以直接抽）</label>
            <textarea
              id="card-intention"
              rows={3}
              value={intention}
              onChange={(event) => setIntention(event.target.value)}
              placeholder="例如：最近总觉得很累、工作有点迷茫、和伴侣沟通不顺……"
            />
          </div>
          <button className="primary-button large full" type="button" onClick={handleDraw}>静心抽一张解忧卡</button>
        </section> : <section className="form-card card-reveal-box">
          <div
            className="healing-card-visual"
            style={{ background: `linear-gradient(145deg, ${card.palette[0]}, ${card.palette[1]})` }}
          >
            {card.imageUrl && <img src={card.imageUrl} alt={card.title} className="healing-card-image" />}
            <span className="healing-card-keyword">{card.keyword}</span>
            <h2>{card.title}</h2>
            <p className="healing-card-imagery">{card.imagery}</p>
            <blockquote className="healing-card-quote">“{card.message}”</blockquote>
          </div>

          <div className="card-reveal-question">
            <span>牌面轻提问</span>
            <p>{card.openingQuestion}</p>
          </div>

          <div className="card-reveal-actions">
            <button className="primary-button large full" type="button" onClick={startFlashSession}>就这张牌做 5 分钟闪电梳理</button>
            <button className="secondary-button full" type="button" onClick={goToBookingFromCard}>直接免费预约公益真人导师 1v1</button>
            <button className="text-button" type="button" onClick={handleDraw}>换一张牌</button>
          </div>
        </section>}
      </>}

      {inSession && card && <>
        <div className="page-heading">
          <div className="form-page-top">
            <button className="back-button" type="button" onClick={() => setInSession(false)}>查看牌面</button>
            <span className="triage-progress-label">闪电个案 · {Math.min(userRounds, MAX_FLASH_ROUNDS)} / {MAX_FLASH_ROUNDS} 轮</span>
          </div>
          <div className="flash-card-banner" style={{ background: `linear-gradient(135deg, ${card.palette[0]}, ${card.palette[1]})` }}>
            <strong>「{card.title}」</strong>
            <span>{card.keyword} · {card.message}</span>
          </div>
        </div>

        <section className="form-card flash-chat-shell">
          <div ref={scrollRef} className="flash-chat-stream" aria-live="polite">
            {messages.map((item) => <div key={item.id} className={`message-row ${item.role}`}>
              {item.role === 'assistant' && <span className="message-avatar" aria-hidden="true">解<br />忧</span>}
              <div className="message-bubble">
                {item.content}
                {item.showBooking && <button className="message-cta" type="button" onClick={goToBookingFromCard}>免费预约公益真人导师 1v1</button>}
              </div>
            </div>)}
            {sending && <div className="message-row assistant">
              <span className="message-avatar" aria-hidden="true">解<br />忧</span>
              <div className="message-bubble loading-bubble">正在认真回应…</div>
            </div>}
          </div>

          {error && <div className="inline-error" role="alert">{error}</div>}

          {!finished ? <div className="flash-composer">
            <textarea
              rows={2}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void sendFlashTurn(); } }}
              placeholder="说说你看到这张牌的第一感受或想到的那件事…"
            />
            <button className="primary-button" type="button" disabled={!input.trim() || sending} onClick={() => void sendFlashTurn()}>
              {sending ? '回应中…' : '发送'}
            </button>
          </div> : <div className="flash-complete-card">
            <p>这次 5 分钟单卡闪电个案已告一段落。如果想把刚才照见的部分继续深入聊透，真人导师可以一对一陪你走下去。</p>
            <button className="primary-button large full" type="button" onClick={goToBookingFromCard}>免费预约公益真人导师 1v1（带入本次梳理）</button>
            <button className="secondary-button full" type="button" onClick={handleDraw}>改天再抽一张新牌</button>
          </div>}
        </section>
      </>}
    </main>
  </div>;
}
