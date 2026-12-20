import { useEffect, useMemo, useRef, useState } from 'react';
import type { GrowthEvent, GrowthSnapshot, GrowthWatchItem } from '../shared.js';
import { api, appPath } from './api.js';
import { cardImageUrl } from './data/cards.js';
import { clearQuizHistory, listQuizHistory, saveTriageDraft, type QuizHistoryEntry } from './data/quizzes.js';
import { clearGrowthIdentity, getGrowthConsent, getGrowthId, setGrowthConsent } from './growth.js';
import {
  clearLocalMirrorData,
  clearLocalWatch,
  computeLocalMirrorStats,
  markMirrorSeen,
  readCachedDeepInsight,
  readLocalWatch,
  readPatternFeedback,
  saveCachedDeepInsight,
  saveLocalWatch,
  savePatternFeedback,
  type DeepMirrorInsight,
  type EnergyPoint,
  type InsightPeriod,
  type LocalWatchItem,
} from './growth-local.js';
import { getOrCreateSession, listMessages, type LocalMessage } from './storage.js';

type GrowthAdminPayload = { events: GrowthEvent[]; snapshot: GrowthSnapshot | null; watch: GrowthWatchItem | null };

function formatShortDate(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

function EnergyWave({ points }: { points: EnergyPoint[] }) {
  if (points.length < 2) return null;
  const width = 280;
  const height = 74;
  const padX = 16;
  const padY = 14;
  const stepX = (width - padX * 2) / Math.max(1, points.length - 1);
  const coords = points.map((point, index) => {
    const x = padX + index * stepX;
    // Higher weight = heavier feeling (lower on chart); lower weight = lighter/relief (higher on chart)
    const normalized = Math.max(1, Math.min(5, point.weight));
    const y = padY + ((normalized - 1) / 4) * (height - padY * 2);
    return { x, y, point };
  });
  const pathD = coords.map((coord, index) => `${index === 0 ? 'M' : 'L'} ${coord.x.toFixed(1)} ${coord.y.toFixed(1)}`).join(' ');

  return <div className="mirror-wave-box">
    <div className="mirror-wave-head">
      <span>近期情绪轻重流动</span>
      <span className="mirror-wave-legend">上轻盈 · 下沉重</span>
    </div>
    <svg className="mirror-wave-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="近期情绪轻重流动趋势">
      <line x1={padX} y1={height / 2} x2={width - padX} y2={height / 2} className="mirror-wave-midline" />
      <path d={pathD} className="mirror-wave-line" fill="none" />
      {coords.map(({ x, y, point }) => <g key={point.index}>
        <circle cx={x} cy={y} r="4" className="mirror-wave-dot" />
        <title>{`${point.label}：${point.moodLabel}`}</title>
      </g>)}
    </svg>
    <div className="mirror-wave-labels">
      <span>{points[0].moodLabel}</span>
      <span>最近：{points[points.length - 1].moodLabel}</span>
    </div>
  </div>;
}

export function GrowthPage() {
  const [period, setPeriod] = useState<InsightPeriod>('30d');
  const [messages, setMessages] = useState<LocalMessage[]>([]);
  const [quizHistory, setQuizHistory] = useState<QuizHistoryEntry[]>([]);
  const [loadingLocal, setLoadingLocal] = useState(true);
  const [deepInsight, setDeepInsight] = useState<DeepMirrorInsight | null>(null);
  const [loadingDeep, setLoadingDeep] = useState(false);
  const [expandedWorry, setExpandedWorry] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, 'ACCURATE' | 'INACCURATE'>>(() => readPatternFeedback());
  const [watch, setWatch] = useState<LocalWatchItem | null>(() => readLocalWatch());
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');
  const lastFetchedSigRef = useRef('');

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const session = await getOrCreateSession();
        const stored = await listMessages(session.id);
        if (!active) return;
        setMessages(stored);
        setQuizHistory(listQuizHistory());
      } catch {
        if (active) setError('本地对话记录暂时无法读取，请检查浏览器存储权限。');
      } finally {
        if (active) setLoadingLocal(false);
      }
    })();
    return () => { active = false; };
  }, []);

  const stats = useMemo(
    () => computeLocalMirrorStats(messages, quizHistory, period),
    [messages, quizHistory, period],
  );

  useEffect(() => {
    if (!loadingLocal && stats.stage !== 'empty') {
      markMirrorSeen(stats.messageSignature);
    }
  }, [loadingLocal, stats.stage, stats.messageSignature]);

  async function requestDeepInsight(force = false) {
    if (stats.stage !== 'deep') {
      setDeepInsight(null);
      return;
    }
    const cached = readCachedDeepInsight(period);
    if (!force && cached && cached.messageSignature === stats.messageSignature) {
      setDeepInsight(cached);
      return;
    }
    if (!force && cached) {
      setDeepInsight(cached);
      if (lastFetchedSigRef.current === stats.messageSignature) return;
    }
    lastFetchedSigRef.current = stats.messageSignature;
    setLoadingDeep(true);
    setError('');
    try {
      const cutoff = period === '7d' ? Date.now() - 7 * 86400_000 : period === '30d' ? Date.now() - 30 * 86400_000 : 0;
      const scopedMessages = messages
        .filter((item) => {
          const ts = Date.parse(item.createdAt);
          return !cutoff || Number.isNaN(ts) || ts >= cutoff;
        })
        .map(({ id, role, content, issueId, createdAt }) => ({ id, role, content, issueId, createdAt }));
      const response = await api<{ ok: boolean; ready?: boolean; insight?: DeepMirrorInsight }>('/api/growth/local-insight', {
        method: 'POST',
        body: JSON.stringify({
          period,
          messageSignature: stats.messageSignature,
          topWorry: stats.worryDistribution[0]?.label || '',
          messages: scopedMessages,
          cards: stats.cardResonance.recentCards.map(({ category, title }) => ({ category, title })),
          quizzes: stats.quizzes.map(({ quizTitle, levelLabel }) => ({ quizTitle, levelLabel })),
          feedback,
        }),
      });
      if (response.insight) {
        saveCachedDeepInsight(response.insight);
        setDeepInsight(response.insight);
        if (force) setToast('已按最新对话更新了深度照见。');
      }
    } catch {
      if (!cached) setError('深度模式照见暂时生成失败，你可以先看看上方的烦恼与情绪分布。');
    } finally {
      setLoadingDeep(false);
    }
  }

  useEffect(() => {
    if (loadingLocal) return;
    if (stats.stage !== 'deep') {
      setDeepInsight(null);
      return;
    }
    const cached = readCachedDeepInsight(period);
    if (cached) {
      setDeepInsight(cached);
      if (cached.messageSignature === stats.messageSignature) return;
    }
    void requestDeepInsight(false);
  }, [loadingLocal, period, stats.stage, stats.messageSignature]);

  function openChatWithFocus(prompt: string) {
    const query = new URLSearchParams({ focus: prompt }).toString();
    location.href = appPath(`/chat?${query}`);
  }

  function handlePatternFeedback(patternId: string, value: 'ACCURATE' | 'INACCURATE') {
    savePatternFeedback(patternId, value);
    setFeedback((current) => ({ ...current, [patternId]: value }));
    setToast(value === 'ACCURATE' ? '收到，已记住这份照见对你有共鸣。' : '收到，下次更新照见时会换更贴近你的视角。');
  }

  function handleSaveWatch(text: string) {
    const saved = saveLocalWatch(text);
    setWatch(saved);
    setToast('好，这周我们一起轻轻留意它，不需要打卡。');
  }

  function handleClearWatch() {
    clearLocalWatch();
    setWatch(null);
    setToast('已结束这周的留意方向。');
  }

  function goToBookingWithMirror() {
    const topWorries = stats.worryDistribution.slice(0, 2).map((item) => item.label).join('、');
    const topPattern = deepInsight?.patterns[0]?.title || '';
    const summary = [
      deepInsight?.headline || stats.fallbackHeadline,
      topWorries ? `近期高频困扰：${topWorries}。` : '',
      topPattern ? `察觉到的反复模式：${topPattern}。` : '',
    ].filter(Boolean).join(' ');
    saveTriageDraft({
      source: 'growth',
      label: '来自「最近的我」脉络',
      summary,
      createdAt: new Date().toISOString(),
    });
    location.href = appPath('/booking');
  }

  async function clearMirrorMemory() {
    if (!confirm('确定清空「最近的我」洞察记录吗？这会清除本地洞察缓存、自测历史与本周留意方向，不会删除你的聊天记录。')) return;
    clearLocalMirrorData();
    clearQuizHistory();
    setDeepInsight(null);
    setFeedback({});
    setWatch(null);
    setQuizHistory([]);
    if (getGrowthConsent()) {
      try {
        await api('/api/growth/memory', { method: 'DELETE', body: JSON.stringify({ growthId: getGrowthId() }) });
      } catch { /* best effort cloud cleanup */ }
      clearGrowthIdentity();
      setGrowthConsent(false);
    }
    setToast('「最近的我」洞察数据已清空，聊天记录未受影响。');
  }

  const isInsightStale = Boolean(deepInsight && deepInsight.messageSignature !== stats.messageSignature);
  const headlineText = deepInsight?.headline || stats.fallbackHeadline;

  return <div className="app-shell growth-shell">
    <main className="growth-page mirror-page">
      <header className="growth-header">
        <a className="growth-back" href={appPath('/chat')}>← 回到解忧小屋</a>
        <span className="growth-brand"><span>解<br />忧</span><strong>最近的我</strong></span>
        <a className="growth-home" href={appPath('/')}>首页</a>
      </header>

      <section className="mirror-hero">
        <div className="mirror-hero-copy">
          <p className="eyebrow">一面不贴标签的内在镜子</p>
          <h1>最近的我，<em>慢慢看见。</em></h1>
          <p className="mirror-hero-sub">基于你在当前浏览器的倾诉、抽卡与自测，如实映照这段时间的烦恼分布、情绪流动与可能被忽视的内在模式。</p>
        </div>
        <div className="period-switch" role="group" aria-label="选择回看时间">
          <button type="button" className={period === '7d' ? 'is-active' : ''} onClick={() => setPeriod('7d')}>最近 7 天</button>
          <button type="button" className={period === '30d' ? 'is-active' : ''} onClick={() => setPeriod('30d')}>最近 30 天</button>
          <button type="button" className={period === 'all' ? 'is-active' : ''} onClick={() => setPeriod('all')}>全部</button>
        </div>
      </section>

      {loadingLocal && <section className="growth-loading" aria-live="polite"><span /><span /><span /></section>}

      {!loadingLocal && stats.stage === 'empty' && <section className="mirror-empty-stage">
        <div className="mirror-preview-card" aria-label="镜像示例预览">
          <div className="mirror-preview-top">
            <span className="mirror-badge-soft">示例预览</span>
            <span>聊过几句后，你会在这里看见：</span>
          </div>
          <p className="mirror-preview-quote">“这半个月你一直在替身边人兜底，嘴上说的是工作太忙，心里最累的其实是没有属于自己的喘息空间。”</p>
          <div className="mirror-preview-bars">
            <div><span>自我边界与承责</span><b>42%</b><i style={{ width: '42%' }} /></div>
            <div><span>工作与学业</span><b>33%</b><i style={{ width: '33%' }} /></div>
            <div><span>情绪内耗</span><b>25%</b><i style={{ width: '25%' }} /></div>
          </div>
          <div className="mirror-preview-pattern">
            <strong>背后被忽视的模式 · 示例</strong>
            <p>习惯先照顾别人的情绪，把自己的委屈往后放——也许让你累的不是事情本身，而是你很难放心地说一次“这次我帮不了”。</p>
          </div>
        </div>
        <div className="mirror-empty-actions">
          <a className="primary-button" href={appPath('/chat')}>先去聊几句 →</a>
          <a className="secondary-button" href={appPath('/chat?action=draw')}>抽一张解忧卡</a>
        </div>
      </section>}

      {!loadingLocal && stats.stage !== 'empty' && <>
        {/* 1. 当下照见一句话 */}
        <section className={`mirror-headline-card ${deepInsight?.safetyPaused ? 'is-safety' : ''}`}>
          <div className="mirror-headline-top">
            <span className="mirror-badge">{deepInsight?.safetyPaused ? '安全优先' : '当下照见'}</span>
            <div className="mirror-stat-chips">
              <span>倾诉 {stats.counts.userTurns} 次</span>
              {stats.counts.drawnCards > 0 && <span>解忧卡 {stats.counts.drawnCards} 张</span>}
              {stats.counts.quizzes > 0 && <span>自测 {stats.counts.quizzes} 次</span>}
            </div>
          </div>
          <blockquote className="mirror-headline-quote">“{headlineText}”</blockquote>
          {deepInsight?.safetyPaused && deepInsight.safetyMessage && <p className="mirror-safety-note">{deepInsight.safetyMessage}</p>}
          {stats.stage === 'deep' && !deepInsight?.safetyPaused && <div className="mirror-headline-actions">
            <button type="button" className="mirror-refresh-btn" disabled={loadingDeep} onClick={() => void requestDeepInsight(true)}>
              {loadingDeep ? '正在重新照见…' : isInsightStale ? '有新对话 · 更新深度照见' : '重新整理照见'}
            </button>
          </div>}
        </section>

        {/* 2 & 3. 烦恼分布图谱 + 情绪底色与流动 */}
        <section className="mirror-two-col">
          <article className="mirror-panel">
            <div className="mirror-panel-head">
              <h2>烦恼分布图谱</h2>
              <span>点击任一项可展开或继续聊</span>
            </div>
            {stats.worryDistribution.length === 0 ? (
              <p className="mirror-muted">聊几句近期的心事后，这里会自动帮你把模糊的烦恼拆成清晰比例。</p>
            ) : (
              <div className="mirror-worry-list">
                {stats.worryDistribution.map((bucket) => {
                  const expanded = expandedWorry === bucket.key;
                  return <div key={bucket.key} className={`mirror-worry-item ${expanded ? 'is-expanded' : ''}`}>
                    <button type="button" className="mirror-worry-trigger" onClick={() => setExpandedWorry(expanded ? null : bucket.key)}>
                      <div className="mirror-worry-meta">
                        <strong>{bucket.label}</strong>
                        <span>{bucket.percent}% · {bucket.count} 次</span>
                      </div>
                      <div className="mirror-bar-track"><i style={{ width: `${Math.max(8, bucket.percent)}%` }} /></div>
                    </button>
                    {expanded && <div className="mirror-worry-detail">
                      {bucket.snippets.length > 0 && <ul>{bucket.snippets.map((snippet, index) => <li key={index}>“{snippet}”</li>)}</ul>}
                      <button type="button" className="mirror-inline-link" onClick={() => openChatWithFocus(bucket.focusPrompt)}>围绕这个烦恼继续聊 →</button>
                    </div>}
                  </div>;
                })}
              </div>
            )}
          </article>

          <article className="mirror-panel">
            <div className="mirror-panel-head">
              <h2>情绪底色与流动</h2>
              <span>只做如实映照，不打病理分</span>
            </div>
            {stats.emotionLandscape.length === 0 ? (
              <p className="mirror-muted">继续聊聊感受，这里会呈现出情绪的底色与流动。</p>
            ) : (
              <>
                <div className="mirror-emotion-list">
                  {stats.emotionLandscape.map((item) => <div key={item.key} className={`mirror-emotion-pill tone-${item.tone}`}>
                    <span>{item.label}</span>
                    <b>{item.percent}%</b>
                  </div>)}
                </div>
                <EnergyWave points={stats.energyTrend} />
              </>
            )}
          </article>
        </section>

        {/* 4. 背后被忽视的模式（核心 Aha Moment） */}
        {!deepInsight?.safetyPaused && <section className="mirror-section">
          <div className="mirror-section-head">
            <div>
              <h2>背后被忽视的模式</h2>
              <p>从你的重复关键词、转折与情绪期待里，轻轻照见可能没注意到的暗线</p>
            </div>
          </div>

          {stats.stage === 'initial' ? (
            <div className="mirror-unlock-card">
              <div>
                <strong>再聊 {stats.turnsNeededForDeep} 次，解锁「背后被忽视的模式」深度照见</strong>
                <p>不需要刻意凑字数，平时心里发闷或抽到卡时随手聊两句，镜子就会越来越清晰。</p>
              </div>
              <a className="secondary-button" href={appPath('/chat')}>继续去聊两句 →</a>
            </div>
          ) : loadingDeep && !deepInsight ? (
            <div className="growth-loading" aria-live="polite"><span /><span /></div>
          ) : deepInsight && deepInsight.patterns.length > 0 ? (
            <div className="mirror-pattern-grid">
              {deepInsight.patterns.map((pattern) => <article key={pattern.id} className="mirror-pattern-card">
                <div className="mirror-pattern-top">
                  <h3>{pattern.title}</h3>
                  <span className="growth-confidence">{pattern.confidence === 'HIGH' ? '较清晰' : pattern.confidence === 'LOW' ? '初现端倪' : '可留意'}</span>
                </div>
                {pattern.clues.length > 0 && <div className="mirror-pattern-clues">
                  <span>照见的线索：</span>
                  {pattern.clues.map((clue, index) => <em key={index}>“{clue}”</em>)}
                </div>}
                <p className="mirror-pattern-need">{pattern.underlyingNeed}</p>
                <div className="mirror-pattern-actions">
                  <div className="growth-feedback">
                    <button type="button" className={feedback[pattern.id] === 'ACCURATE' ? 'is-selected' : ''} onClick={() => handlePatternFeedback(pattern.id, 'ACCURATE')}>照中了</button>
                    <button type="button" className={feedback[pattern.id] === 'INACCURATE' ? 'is-selected is-negative' : ''} onClick={() => handlePatternFeedback(pattern.id, 'INACCURATE')}>不太像</button>
                  </div>
                  <button type="button" className="mirror-explore-btn" onClick={() => openChatWithFocus(pattern.explorePrompt)}>带着这个发现去聊一聊 →</button>
                </div>
              </article>)}
            </div>
          ) : null}
        </section>}

        {/* 5. ASVA 卡牌与自测共时轨迹 */}
        <section className="mirror-two-col">
          <article className="mirror-panel">
            <div className="mirror-panel-head">
              <h2>ASVA 解忧卡共时轨迹</h2>
              <a className="mirror-head-link" href={appPath('/chat?action=draw')}>再抽一张 →</a>
            </div>
            {stats.cardResonance.total === 0 ? (
              <p className="mirror-muted">{stats.cardResonance.resonanceNote}</p>
            ) : (
              <>
                <div className="mirror-card-strip">
                  {stats.cardResonance.recentCards.map((card, index) => <div key={`${card.id}-${index}`} className="mirror-card-thumb" title={`${card.category} · ${card.title}`}>
                    {card.image ? <img src={cardImageUrl(card.image)} alt={card.title} loading="lazy" /> : <span>{card.title}</span>}
                    <small>{card.title}</small>
                  </div>)}
                </div>
                <div className="mirror-card-cats">
                  {stats.cardResonance.byCategory.map((item) => <span key={item.category}>{item.category} {item.count} 张</span>)}
                </div>
                <p className="mirror-resonance-note">{stats.cardResonance.resonanceNote}</p>
              </>
            )}
          </article>

          <article className="mirror-panel">
            <div className="mirror-panel-head">
              <h2>3 分钟自测脉络</h2>
              <a className="mirror-head-link" href={appPath('/quiz')}>去做自测 →</a>
            </div>
            {stats.quizzes.length === 0 ? (
              <p className="mirror-muted">还没有完成过轻自测。焦虑、情绪低落、睡眠三套匿名自测可以帮你快速看清当下消耗。</p>
            ) : (
              <div className="mirror-quiz-list">
                {stats.quizzes.map((entry, index) => <div key={`${entry.quizId}-${index}`} className="mirror-quiz-row">
                  <div>
                    <strong>{entry.quizTitle}</strong>
                    <small>{formatShortDate(entry.createdAt)}</small>
                  </div>
                  <span className={`mirror-quiz-badge level-${entry.level}`}>{entry.levelLabel}</span>
                </div>)}
              </div>
            )}
          </article>
        </section>

        {/* 6. 内在力量 & 本周轻轻留意 & 真人导师出口 */}
        {!deepInsight?.safetyPaused && <section className="mirror-bottom-stack">
          {deepInsight?.strength && <article className="mirror-strength-card">
            <span className="watch-label">你已经长出来的力量</span>
            <p>{deepInsight.strength}</p>
          </article>}

          <article className="growth-watch-card">
            {watch ? <>
              <div>
                <span className="watch-label">本周一起轻轻留意</span>
                <h2>{watch.text}</h2>
                <small>不需要每天打卡，聊天里遇到相关话题时 AI 会自然轻轻呼应。</small>
              </div>
              <button type="button" className="text-button" onClick={handleClearWatch}>结束留意</button>
            </> : <>
              <div>
                <span className="watch-label">给这一周留一个小方向</span>
                <h2>{deepInsight?.gentleFocus || '当心里再次发紧时，先停 3 秒感受一下自己此刻最需要什么。'}</h2>
                <p>如果这句话对你有帮助，点击右侧后，接下来的聊天里会偶尔温柔呼应它。</p>
              </div>
              <button type="button" className="secondary-button" onClick={() => handleSaveWatch(deepInsight?.gentleFocus || '当心里再次发紧时，先停 3 秒感受一下自己此刻最需要什么。')}>这周一起留意</button>
            </>}
          </article>

          <article className="mirror-human-card">
            <div>
              <span className="watch-label">需要更深一步陪伴时</span>
              <p>{deepInsight?.humanMentorNote || '如果有些消耗反复出现、想在更安全的空间里一对一理透，可以带着这份「最近的我」脉络，免费预约真人导师聊聊。'}</p>
            </div>
            <button type="button" className="secondary-button" onClick={goToBookingWithMirror}>带着脉络预约真人 →</button>
          </article>
        </section>}

        <section className="growth-footer">
          <button type="button" className="text-button danger-text" onClick={() => void clearMirrorMemory()}>清空「最近的我」洞察数据</button>
          <span>洞察基于当前浏览器本地记录实时整理，随时可清空</span>
        </section>
      </>}

      {toast && <div className="growth-toast" role="status">{toast}</div>}
      {error && <div className="inline-error" role="alert">{error}</div>}
    </main>
  </div>;
}

export function GrowthAdminPage() {
  const [token, setToken] = useState('');
  const [growthId, setGrowthId] = useState('');
  const [payload, setPayload] = useState<GrowthAdminPayload | null>(null);
  const [error, setError] = useState('');
  async function load() {
    setError('');
    try { setPayload(await api<GrowthAdminPayload>(`/api/growth/admin?growthId=${encodeURIComponent(growthId)}`, { headers: { 'X-Dev-Token': token } })); }
    catch (err) { setError(err instanceof Error ? err.message : '成长调试数据暂时无法读取'); }
  }
  return <div className="app-shell growth-shell"><main className="growth-page"><header className="growth-header"><a className="growth-back" href={appPath('/dev')}>← 返回调试中心</a><span className="growth-brand"><span>解<br />忧</span><strong>成长记忆调试</strong></span><a className="growth-home" href={appPath('/')}>首页</a></header><section className="growth-intro"><p className="eyebrow">内部调试</p><h1>看见结构，<em>不看原话。</em></h1><p>仅用于核对 Growth Event、快照和观察项是否按规则保存。这里不展示完整聊天记录。</p></section><section className="dev-card growth-admin-card"><label>内部调试口令<input type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder="DEV_TOKEN" /></label><label>匿名成长标识<input value={growthId} onChange={(event) => setGrowthId(event.target.value)} placeholder="growth-…" /></label><button className="primary-button" type="button" disabled={!token.trim() || !growthId.trim()} onClick={() => void load()}>读取结构化记录</button>{payload && <div className="growth-admin-output"><p>事件：{payload.events.length} 条 · 当前观察项：{payload.watch ? '1 条' : '无'} · 快照：{payload.snapshot ? '已生成' : '无'}</p>{payload.events.map((event) => <article key={event.event_id}><strong>{event.title}</strong><span>{event.topic} · {event.category} · 出现 {event.seen_count} 次</span><p>{event.summary}</p></article>)}</div>}{error && <div className="inline-error" role="alert">{error}</div>}</section></main></div>;
}
