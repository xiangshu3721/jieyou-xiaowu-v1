import { useEffect, useState } from 'react';
import { appBaseUrl, appPath, readAppointmentStatus, type AppointmentStatusResponse } from '../api.js';
import { readAppRoute } from '../router.js';

export function ResultPage() {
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

  return <div className="app-shell">
    <main className="result-page">
      <div className={`result-icon ${submitted ? 'ok' : 'pending'}`}>{submitted ? '✓' : '…'}</div>
      <p className="eyebrow">预约状态</p>
      <h1>{submitted ? '预约信息已真实提交。' : '正在确认提交状态。'}</h1>
      <p className="result-copy">{submitted ? '后续由运营人员在飞书中人工分配导师并联系你。这里不会自动匹配，也不会要求你重复描述。' : '系统正在确认飞书写入结果，请保留下面的预约编号。'}</p>
      {requestId && <div className="request-number"><span>预约编号</span><strong>{requestId}</strong></div>}
      {status?.assignedMentor && <p className="status-detail">已分配导师：{status.assignedMentor}</p>}
      {status?.result && <p className="status-detail">接待信息：{status.result}</p>}
      {error && <div className="inline-error" role="alert">{error}</div>}
      <div className="result-actions">
        <button className="secondary-button" type="button" disabled={!requestId || checkingStatus} onClick={() => void refreshStatus()}>{checkingStatus ? '查询中…' : '重新查询状态'}</button>
        <button className="primary-button" type="button" onClick={() => { location.href = appPath('/chat'); }}>回到解忧小屋</button>
      </div>
    </main>
  </div>;
}
