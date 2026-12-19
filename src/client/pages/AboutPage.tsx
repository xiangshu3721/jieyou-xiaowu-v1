import { appPath } from '../api.js';
import { Header } from '../components/Header.js';

export function AboutPage() {
  return <div className="app-shell">
    <Header onHome={() => { location.href = appPath('/'); }} />
    <main className="form-page about-page">
      <div className="page-heading">
        <div className="form-page-top">
          <button className="back-button" type="button" onClick={() => { location.href = appPath('/'); }}>返回首页</button>
        </div>
        <p className="eyebrow">关于解忧小屋</p>
        <h1>先被轻轻接住，<br /><em>再决定往哪走。</em></h1>
        <p>解忧小屋由阿斯瓦（ASVA）成长陪伴团队发起，是一个面向日常情绪与人生困惑的匿名轻量导诊入口。</p>
      </div>

      <section className="form-card about-card">
        <div className="about-section">
          <h2>这里可以做什么？</h2>
          <ul>
            <li><strong>3 分钟轻测评</strong>：匿名自测焦虑、情绪低落或睡眠状态，帮你在没有心理负担的情况下看清当下状态。</li>
            <li><strong>单张解忧卡闪电个案</strong>：抽一张解忧卡获取温润启发，也可就这张牌做 3–5 轮轻量梳理。</li>
            <li><strong>匿名导诊对话</strong>：随时随地倾诉心事，快速理清最核心的卡点。</li>
            <li><strong>公益免费真人导师 1v1</strong>：当事情比较复杂、需要真正的人陪你深入聊透时，可直接提交免费预约，由团队人工安排合适导师联系你。</li>
          </ul>
        </div>

        <div className="about-section">
          <h2>隐私与安全边界</h2>
          <p>日常自测、抽卡与聊天记录默认仅保存在你当前浏览器中，无需注册或实名。只有在你主动填写并确认预约表单时，才会提交四项预约信息用于人工联系，绝不上传完整聊天记录。</p>
          <p className="about-note">解忧小屋提供成长陪伴与导诊支持，不替代精神科诊疗、心理治疗、医疗用药或法律专业意见。</p>
        </div>

        <div className="about-actions">
          <button className="primary-button large full" type="button" onClick={() => { location.href = appPath('/booking'); }}>免费预约真人导师聊聊</button>
          <a className="secondary-button full about-external-link" href="https://xiangshu3721.github.io/asva-official/" target="_blank" rel="noreferrer">访问阿斯瓦（ASVA）完整介绍 →</a>
        </div>
      </section>
    </main>
  </div>;
}
