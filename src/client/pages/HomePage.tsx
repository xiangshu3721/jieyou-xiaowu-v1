import { appPath, growthEnabled } from '../api.js';

export function HomePage() {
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
