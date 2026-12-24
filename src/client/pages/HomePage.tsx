import { useEffect, useState } from 'react';
import { apiBaseUrl, appPath, growthEnabled } from '../api.js';
import { listQuizHistory, saveBookingAttribution } from '../data/quizzes.js';
import { hasUnreadMirrorInsight } from '../growth-local.js';
import { trackOperationsFunnelEvent } from '../operations-analytics.js';
import { getOrCreateSession, listMessages } from '../storage.js';

export function HomePage() {
  const [hasUnreadMirror, setHasUnreadMirror] = useState(false);

  useEffect(() => {
    if (!growthEnabled) return;
    let active = true;
    (async () => {
      try {
        const session = await getOrCreateSession();
        const messages = await listMessages(session.id);
        if (active) setHasUnreadMirror(hasUnreadMirrorInsight(messages, listQuizHistory()));
      } catch { /* best effort */ }
    })();
    return () => { active = false; };
  }, []);

  function openPath(path: string) {
    location.href = appPath(path);
  }

  return <div className="app-shell home-shell">
    <main className="home-page">
      <header className="home-nav">
        <div className="home-brand">
          <span className="home-brand-mark" aria-hidden="true">解<br />忧</span>
          <span className="home-brand-copy"><strong>解忧小屋</strong><small>先说说心事</small></span>
        </div>
        <div className="home-nav-right">
          <span className="home-nav-note">轻量导诊 · 温和陪伴</span>
          <a className="home-about-link" href="https://xiangshu3721.github.io/asva-official/" target="_blank" rel="noreferrer">关于我们</a>
        </div>
      </header>

      <section className="home-hero">
        <div className="home-copy">
          <p className="home-eyebrow"><span aria-hidden="true" /> 一个可以安心倾诉的匿名树洞</p>
          <h1><span className="home-heading-line">有些心事，</span><br /><em>来这里慢慢说。</em></h1>
          <div className="home-intro"><p>有些话，不想对熟人说；有些委屈，也不知从何说起。</p><p>没关系。在这里，你可以先抽一张解忧卡、做 3 分钟自测，或者匿名聊聊，需要时直接预约真人导师。</p></div>
          <div className="home-cta-group">
            <button className="home-cta" type="button" onClick={() => openPath('/chat')}>匿名说说心事 <span aria-hidden="true">→</span></button>
            <button className="home-cta-secondary" type="button" onClick={() => openPath('/chat?action=draw')}>抽一张解忧卡</button>
          </div>
          <p className="home-note">无需注册 · 不用实名 · 真人导师 1v1 预约</p>
          {growthEnabled && <a className="home-growth-link" href={appPath('/growth')}>看看最近的我 <span aria-hidden="true">→</span></a>}
        </div>

        <div className="home-scene" aria-hidden="true">
          <div className="home-scene-halo" />
          <div className="home-scene-card">
            <div className="home-scene-badge">解<br />忧</div>
            <p className="home-scene-kicker">先说说心事</p>
            <p className="home-scene-quote">“最近，有点累。”<br /><span>从这一句开始，也很好。</span></p>
            <div className="home-scene-tags"><span>单卡闪电个案</span><span>3 分钟自测</span></div>
          </div>
          <span className="home-float-note home-float-note-one">给自己一点空间</span>
          <span className="home-float-note home-float-note-two">慢慢来，也没关系</span>
        </div>
      </section>

      <section className="home-triage-grid" aria-label="轻量导诊入口">
        <button type="button" className="home-triage-card" onClick={() => openPath('/chat?action=draw')}>
          <span className="triage-pill">轻度破冰</span>
          <strong>抽一张解忧卡</strong>
          <p>只抽一张牌，获得一句温润启发，还可顺着牌面做 5 分钟闪电梳理。</p>
          <span className="triage-entry-cta">去抽牌 →</span>
        </button>
        <button type="button" className="home-triage-card" onClick={() => openPath('/quiz')}>
          <span className="triage-pill">自我觉察</span>
          <strong>3 分钟情绪自测</strong>
          <p>焦虑、情绪低落、睡眠三套轻自测，匿名出结果，帮你看清当下消耗。</p>
          <span className="triage-entry-cta">开始自测 →</span>
        </button>
        <button type="button" className="home-triage-card home-triage-card-human" onClick={() => {
          saveBookingAttribution({ source: '首页直约' });
          trackOperationsFunnelEvent(apiBaseUrl, 'BOOKING_CTA_CLICKED');
          openPath('/booking');
        }}>
          <span className="triage-pill">深度梳理</span>
          <strong>预约真人导师</strong>
          <p>事情比较复杂或想深入聊透时，直接预约真人导师 1v1 倾听与陪伴。</p>
          <span className="triage-entry-cta">去预约 →</span>
        </button>
      </section>

      {growthEnabled && <a className="home-mirror-banner" href={appPath('/growth')}>
        <div>
          <strong>最近的我 {hasUnreadMirror && <span className="mirror-unread-dot" aria-label="有新的照见" />}</strong>
          <p>一面不贴标签的内在镜子：看看最近的烦恼分布、情绪流动，以及可能被忽视的内在模式。</p>
        </div>
        <span className="home-mirror-cta">{hasUnreadMirror ? '有新照见 · 去看看 →' : '打开内在镜子 →'}</span>
      </a>}

      <footer className="home-footer"><span>情绪 · 情感 · 工作 · 家庭</span><span>随时回来，继续说</span></footer>
    </main>
  </div>;
}
