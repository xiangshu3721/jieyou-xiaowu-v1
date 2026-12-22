import { useState } from 'react';
import { api, appPath } from '../api.js';
import { Header } from '../components/Header.js';

type LearningDashboardPayload = {
  generated_at: string;
  data_mode: string;
  prompt_version: string;
  totals: Record<string, number>;
  recent_insights: Array<{ insight_id: string; observation: string; candidate_action: string; sample_size: number }>;
  candidate_rules: Array<{ candidate_id: string; observed_problem: string; proposed_change: string; status: string; required_tests: string[] }>;
};

export function LearningPage() {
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

  return <div className="app-shell">
    <Header onHome={() => { location.href = appPath('/'); }} />
    <main className="dev-page learning-page">
      <div className="page-heading"><p className="eyebrow">V1.5A 学习数据中心</p><h1>从真实反馈里，<br /><em>慢慢变得更好。</em></h1><p>这里仅查看匿名结构化指标、用户授权后的脱敏复盘和导师反馈。候选规则必须人工审核，不会自动改线上规则。</p></div>
      <section className="dev-card">
        <label>后台口令<input type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder="DEV_TOKEN" /></label>
        <div className="learning-actions">
          <button className="primary-button" onClick={() => void loadDashboard()}>读取学习看板</button>
          <button className="secondary-button" onClick={() => void runInsights()} disabled={!dashboard}>运行近期洞察</button>
        </div>
        {dashboard && <><div className="learning-meta">数据模式：{dashboard.data_mode} · Prompt：{dashboard.prompt_version} · 生成于：{new Date(dashboard.generated_at).toLocaleString()}</div><div className="dev-grid learning-grid">{Object.entries(dashboard.totals).map(([key, value]) => <div key={key}><span>{({ sessions: '会话数', average_turn_count: '平均轮数', average_question_count: '平均提问数', repeated_question_rate: '重复提问率', user_abandon_rate: '中途离开率', handoff_rate: '交接率', booking_click_rate: '预约点击率', summary_edit_rate: '摘要修改率', assessment_completion_rate: '测评完成率', reviewer_count: '复盘数', mentor_feedback_count: '导师反馈数' } as Record<string, string>)[key] || key}</span><strong>{typeof value === 'number' && key.endsWith('rate') ? `${Math.round(value * 100)}%` : value}</strong></div>)}</div></>}
      </section>
      {dashboard && <section className="dev-card learning-list"><h2>近期洞察</h2>{dashboard.recent_insights.length ? dashboard.recent_insights.map((insight) => <article key={insight.insight_id}><strong>{insight.observation}</strong><p>样本 {insight.sample_size} · 建议：{insight.candidate_action}</p></article>) : <p className="learning-empty">目前样本不足，暂不生成洞察。</p>}<h2>候选规则</h2>{dashboard.candidate_rules.length ? dashboard.candidate_rules.map((rule) => <article key={rule.candidate_id}><strong>{rule.status}</strong><p>{rule.observed_problem}</p><p>拟议：{rule.proposed_change}</p><small>回归：{rule.required_tests.join('、')}</small></article>) : <p className="learning-empty">还没有待人工审核的候选规则。</p>}</section>}
      <section className="dev-card">
        <h2>导师反馈</h2>
        <div className="learning-form-grid">
          <label>预约编号<input value={requestId} onChange={(event) => setRequestId(event.target.value)} placeholder="例如预约编号" /></label>
          <label>AI 判断<select value={feedback.judgment_accuracy} onChange={(event) => setFeedback({ ...feedback, judgment_accuracy: event.target.value })}><option value="ACCURATE">准确</option><option value="PARTIAL">部分准确</option><option value="INACCURATE">不准确</option></select></label>
          <label>摘要是否有帮助<select value={feedback.summary_helpfulness} onChange={(event) => setFeedback({ ...feedback, summary_helpfulness: event.target.value })}><option value="HELPFUL">有帮助</option><option value="NEUTRAL">一般</option><option value="NOT_HELPFUL">没帮助</option></select></label>
          <label>交接时机<select value={feedback.handoff_timing} onChange={(event) => setFeedback({ ...feedback, handoff_timing: event.target.value })}><option value="APPROPRIATE">合适</option><option value="TOO_EARLY">太早</option><option value="TOO_LATE">太晚</option></select></label>
          <label>AI 是否还能继续<select value={feedback.ai_could_continue} onChange={(event) => setFeedback({ ...feedback, ai_could_continue: event.target.value })}><option value="NO">不能</option><option value="YES">可以</option><option value="UNCERTAIN">不确定</option></select></label>
        </div>
        <label className="learning-check"><input type="checkbox" checked={feedback.missed_core_problem} onChange={(event) => setFeedback({ ...feedback, missed_core_problem: event.target.checked })} />AI 是否漏掉了核心问题</label>
        <label>标签（用逗号分隔）<input value={feedback.tags} onChange={(event) => setFeedback({ ...feedback, tags: event.target.value })} placeholder="例如：摘要准确、交接太早" /></label>
        <label>备注<textarea value={feedback.note} onChange={(event) => setFeedback({ ...feedback, note: event.target.value })} rows={3} placeholder="只记录必要的复盘信息" /></label>
        <button className="primary-button" disabled={!requestId.trim()} onClick={() => void saveFeedback()}>保存导师反馈</button>
      </section>
      {message && <div className="test-result">{message}</div>}
      {error && <div className="inline-error" role="alert">{error}</div>}
    </main>
  </div>;
}
