import { useState } from 'react';
import type { ChatResponse } from '../../shared.js';
import { api, appPath } from '../api.js';
import { Header } from '../components/Header.js';

export function DevPage() {
  const [token, setToken] = useState('');
  const [rules, setRules] = useState<{ promptMetadata?: { version: string; files: string[] }; promptTexts?: Record<string, string>; deepseekConfigured?: boolean; feishuConfigured?: boolean } | null>(null);
  const [caseText, setCaseText] = useState('最近工作压力很大，也不知道要不要继续这份工作。');
  const [testResult, setTestResult] = useState<ChatResponse | null>(null);
  const [error, setError] = useState('');

  async function loadRules() {
    setError('');
    try { setRules(await api('/api/dev/rules', { headers: { 'X-Dev-Token': token } })); }
    catch (err) { setError(err instanceof Error ? err.message : '调试接口不可用'); }
  }

  async function runCase() {
    setError('');
    try { setTestResult(await api<ChatResponse>('/api/chat', { method: 'POST', body: JSON.stringify({ sessionId: 'dev-case', messages: [{ role: 'user', content: caseText }] }) })); }
    catch (err) { setError(err instanceof Error ? err.message : '真实模型测试失败'); }
  }

  const analysis = testResult?.analysis;
  return <div className="app-shell">
    <Header onHome={() => { location.href = appPath('/'); }} />
    <main className="dev-page">
      <div className="page-heading"><p className="eyebrow">内部调试</p><h1>规则、真实模型与<br /><em>外部配置状态。</em></h1><p>此页面只提供服务端口令保护的调试数据，不对普通用户开放业务结果。</p></div>
      <section className="dev-card">
        <label>内部调试口令<input type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder="DEV_TOKEN" /></label>
        <button className="primary-button" onClick={() => void loadRules()}>读取调试配置</button>
        {rules && <div className="dev-grid"><div><span>Prompt 版本</span><strong>{rules.promptMetadata?.version}</strong></div><div><span>DeepSeek</span><strong>{rules.deepseekConfigured ? '已配置' : '未配置'}</strong></div><div><span>飞书</span><strong>{rules.feishuConfigured ? '已配置' : '未配置'}</strong></div></div>}
      </section>
      <section className="dev-card">
        <div className="field"><label htmlFor="case">真实模型固定案例</label><textarea id="case" value={caseText} onChange={(event) => setCaseText(event.target.value)} rows={4} /></div>
        <button className="secondary-button" onClick={() => void runCase()}>调用真实 DeepSeek 测试</button>
        {testResult && analysis && <div className="test-result"><p>{testResult.reply}</p><small>标签：{analysis.tags.join('、')} · 导诊：{analysis.route} · 模型：{testResult.model}</small><div className="triage-debug"><h3>V1.2 导诊内部结果</h3><div className="triage-debug-grid"><div><span>主诉</span><strong>{analysis.problem_map.main_issue || '未知'}</strong></div><div><span>问题类型</span><strong>{analysis.problem_map.issue_types.join('、')}</strong></div><div><span>复杂度</span><strong>{analysis.complexity}</strong></div><div><span>诊断充分度</span><strong>{analysis.diagnostic_sufficiency}</strong></div><div><span>服务路径</span><strong>{analysis.routing}</strong></div><div><span>深度层级</span><strong>{analysis.depth_level}</strong></div></div><p><b>场景摘要：</b>{analysis.problem_map.scene_summary || '未知'}</p><p><b>信息缺口：</b>{analysis.information_gaps.length ? analysis.information_gaps.join('、') : '暂无'}</p><p><b>测评：</b>{analysis.assessment.needed ? `${analysis.assessment.recommended_tool || '辅助测评'}（${analysis.assessment.reason || '用于降低不确定性'}）` : '当前不需要'}</p><p><b>分流依据：</b>{analysis.routing_reason}</p><p><b>下一问：</b>{analysis.next_question || '暂不追问'}</p></div></div>}
      </section>
      {error && <div className="inline-error" role="alert">{error}</div>}
    </main>
  </div>;
}
