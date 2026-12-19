import type { AppointmentInput } from '../../src/shared.js';
import type { BitablePage, BitableRecord } from '../feishu-operations-store.js';
import { apiConfig, ExternalServiceError, type WorkerEnv } from '../env.js';
import { timeoutSignal } from '../http-utils.js';

let feishuTokenCache: { token: string; expiresAt: number } | null = null;

export function assertFeishuConfigured(env: WorkerEnv) {
  const config = apiConfig(env).feishu;
  if (!config.appId || !config.appSecret || !config.appToken || !config.tableId) {
    throw new ExternalServiceError('飞书多维表格尚未配置', 'FEISHU_UNAVAILABLE');
  }
  return config;
}

export async function getTenantToken(env: WorkerEnv) {
  const config = assertFeishuConfigured(env);
  if (feishuTokenCache && feishuTokenCache.expiresAt > Date.now() + 60_000) return feishuTokenCache.token;
  const timeout = timeoutSignal(20_000);
  try {
    const response = await fetch(`${config.baseUrl}/open-apis/auth/v3/tenant_access_token/internal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app_id: config.appId, app_secret: config.appSecret }),
      signal: timeout.signal,
    });
    const payload = await response.json().catch(() => null) as { code?: number; msg?: string; tenant_access_token?: string; expire?: number } | null;
    if (!response.ok || payload?.code || !payload?.tenant_access_token) throw new ExternalServiceError(payload?.msg || `飞书鉴权失败 HTTP ${response.status}`, 'FEISHU_UNAVAILABLE');
    feishuTokenCache = { token: payload.tenant_access_token, expiresAt: Date.now() + (payload.expire || 7_200) * 1000 };
    return feishuTokenCache.token;
  } catch (error) {
    if (error instanceof ExternalServiceError) throw error;
    throw new ExternalServiceError(error instanceof Error ? error.message : '飞书鉴权失败', 'FEISHU_UNAVAILABLE');
  } finally {
    timeout.clear();
  }
}

export async function listFeishuRecords(env: WorkerEnv, tableId: string, input: { filter: string; pageToken?: string; pageSize: number }): Promise<BitablePage> {
  const config = assertFeishuConfigured(env); const token = await getTenantToken(env);
  const query = new URLSearchParams({ filter: input.filter, page_size: String(input.pageSize) });
  if (input.pageToken) query.set('page_token', input.pageToken);
  const timeout = timeoutSignal(20_000);
  try {
    const response = await fetch(`${config.baseUrl}/open-apis/bitable/v1/apps/${config.appToken}/tables/${tableId}/records?${query}`, { headers: { Authorization: `Bearer ${token}` }, signal: timeout.signal });
    const payload = await response.json().catch(() => null) as { code?: number; msg?: string; data?: { items?: Array<{ record_id?: string; id?: string; fields?: Record<string, unknown> }>; has_more?: boolean; page_token?: string } } | null;
    if (!response.ok || payload?.code) throw new ExternalServiceError(payload?.msg || `飞书查询失败 HTTP ${response.status}`, 'FEISHU_UNAVAILABLE', payload?.code);
    return {
      items: (payload?.data?.items || []).flatMap((item): BitableRecord[] => {
        const recordId = item.record_id || item.id;
        return recordId ? [{ recordId, fields: item.fields || {} }] : [];
      }),
      hasMore: payload?.data?.has_more === true,
      pageToken: payload?.data?.page_token,
    };
  } catch (error) {
    if (error instanceof ExternalServiceError) throw error;
    throw new ExternalServiceError(error instanceof Error ? error.message : '飞书查询失败', 'FEISHU_UNAVAILABLE');
  } finally { timeout.clear(); }
}

export async function createFeishuRecord(env: WorkerEnv, tableId: string, fields: Record<string, unknown>, clientToken: string): Promise<BitableRecord> {
  const config = assertFeishuConfigured(env); const token = await getTenantToken(env);
  const run = async () => {
    const timeout = timeoutSignal(20_000);
    try {
      const response = await fetch(`${config.baseUrl}/open-apis/bitable/v1/apps/${config.appToken}/tables/${tableId}/records?client_token=${encodeURIComponent(clientToken)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ fields }), signal: timeout.signal,
      });
      const payload = await response.json().catch(() => null) as { code?: number; msg?: string; data?: { record?: { record_id?: string; id?: string; fields?: Record<string, unknown> } } } | null;
      const record = payload?.data?.record; const recordId = record?.record_id || record?.id;
      if (!response.ok || payload?.code || !recordId) throw new ExternalServiceError(payload?.msg || `飞书写入失败 HTTP ${response.status}`, 'FEISHU_UNAVAILABLE', payload?.code);
      return { recordId, fields: record?.fields || fields };
    } finally { timeout.clear(); }
  };
  try { return await run(); }
  catch (error) {
    if (error instanceof ExternalServiceError && error.remoteCode === 1254291) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      return run();
    }
    throw error;
  }
}

export async function updateFeishuRecord(env: WorkerEnv, tableId: string, recordId: string, fields: Record<string, unknown>) {
  const config = assertFeishuConfigured(env); const token = await getTenantToken(env);
  const run = async () => {
    const timeout = timeoutSignal(20_000);
    try {
      const response = await fetch(`${config.baseUrl}/open-apis/bitable/v1/apps/${config.appToken}/tables/${tableId}/records/${encodeURIComponent(recordId)}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ fields }), signal: timeout.signal,
      });
      const payload = await response.json().catch(() => null) as { code?: number; msg?: string } | null;
      if (!response.ok || payload?.code) throw new ExternalServiceError(payload?.msg || `飞书更新失败 HTTP ${response.status}`, 'FEISHU_UNAVAILABLE', payload?.code);
    } finally { timeout.clear(); }
  };
  try { await run(); }
  catch (error) {
    if (error instanceof ExternalServiceError && error.remoteCode === 1254291) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      await run();
      return;
    }
    throw error;
  }
}

function fieldsFor(input: AppointmentInput) {
  const fields: Record<string, string> = {
    预约ID: input.requestId,
    客户昵称: input.nickname,
    联系方式: input.contact,
    当前困扰: input.concern,
    预约时间: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' '),
    处理状态: '待分配',
  };
  if (input.desiredHelp) fields['希望获得什么帮助'] = input.desiredHelp;
  return fields;
}

export async function createFeishuAppointment(env: WorkerEnv, input: AppointmentInput) {
  const config = assertFeishuConfigured(env);
  const token = await getTenantToken(env);
  const timeout = timeoutSignal(20_000);
  try {
    const response = await fetch(`${config.baseUrl}/open-apis/bitable/v1/apps/${config.appToken}/tables/${config.tableId}/records`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ fields: fieldsFor(input) }),
      signal: timeout.signal,
    });
    const payload = await response.json().catch(() => null) as { code?: number; msg?: string; data?: { record?: { record_id?: string } } } | null;
    if (!response.ok || payload?.code || !payload?.data?.record?.record_id) throw new ExternalServiceError(payload?.msg || `飞书写入失败 HTTP ${response.status}`, 'FEISHU_UNAVAILABLE');
    return payload.data.record.record_id;
  } catch (error) {
    if (error instanceof ExternalServiceError) throw error;
    throw new ExternalServiceError(error instanceof Error ? error.message : '飞书写入失败', 'FEISHU_UNAVAILABLE');
  } finally {
    timeout.clear();
  }
}

function recordRequestId(record: { record_id?: string; id?: string; fields?: Record<string, unknown> }) {
  const value = record.fields?.['预约ID'];
  if (typeof value === 'string') return value.trim();
  if (!Array.isArray(value)) return '';
  return value.map((part) => {
    if (typeof part === 'string') return part;
    if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') return (part as { text: string }).text;
    return '';
  }).join('').trim();
}

export async function findFeishuAppointmentByRequestId(env: WorkerEnv, requestId: string) {
  const config = assertFeishuConfigured(env);
  const token = await getTenantToken(env);
  const escapedRequestId = requestId.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const filter = `CurrentValue.[预约ID]="${escapedRequestId}"`;
  const timeout = timeoutSignal(20_000);
  try {
    const response = await fetch(`${config.baseUrl}/open-apis/bitable/v1/apps/${config.appToken}/tables/${config.tableId}/records?filter=${encodeURIComponent(filter)}&page_size=10`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: timeout.signal,
    });
    const payload = await response.json().catch(() => null) as {
      code?: number;
      msg?: string;
      data?: { items?: Array<{ record_id?: string; id?: string; fields?: Record<string, unknown> }> };
    } | null;
    if (!response.ok || payload?.code) throw new ExternalServiceError(payload?.msg || `飞书查询失败 HTTP ${response.status}`, 'FEISHU_UNAVAILABLE');
    const record = (payload?.data?.items || []).find((item) => recordRequestId(item) === requestId);
    if (!record) return null;
    const recordId = record.record_id || record.id;
    return recordId ? { recordId } : null;
  } catch (error) {
    if (error instanceof ExternalServiceError) throw error;
    throw new ExternalServiceError(error instanceof Error ? error.message : '飞书查询失败', 'FEISHU_UNAVAILABLE');
  } finally {
    timeout.clear();
  }
}

export async function getFeishuAppointment(env: WorkerEnv, recordId: string) {
  const config = assertFeishuConfigured(env);
  const token = await getTenantToken(env);
  const timeout = timeoutSignal(20_000);
  try {
    const response = await fetch(`${config.baseUrl}/open-apis/bitable/v1/apps/${config.appToken}/tables/${config.tableId}/records/${encodeURIComponent(recordId)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: timeout.signal,
    });
    const payload = await response.json().catch(() => null) as { code?: number; msg?: string; data?: { record?: { fields?: Record<string, unknown> } } } | null;
    if (!response.ok || payload?.code || !payload?.data?.record) throw new ExternalServiceError(payload?.msg || `飞书查询失败 HTTP ${response.status}`, 'FEISHU_UNAVAILABLE');
    const fields = payload.data.record.fields || {};
    const text = (key: string) => typeof fields[key] === 'string' ? fields[key] as string : undefined;
    return { status: text('处理状态'), assignedMentor: text('当前导师'), result: text('接待结果、最近跟进时间、备注') };
  } finally {
    timeout.clear();
  }
}
