import { hasRequiredAppointmentFields, type AppointmentInput } from '../../src/shared.js';
import { createFeishuAppointment, findFeishuAppointmentByRequestId, getFeishuAppointment } from '../clients/feishu.js';
import { ExternalServiceError, type HandlerDeps, type WorkerEnv } from '../env.js';
import { json, messagesValue, readBody, stringValue } from '../http-utils.js';
import { safetyGateFor } from './chat.js';
import { bookingReceipt } from './operations.js';

async function confirmedAppointmentBody(env: WorkerEnv, body: Record<string, unknown>, input: AppointmentInput, recordId: string, idempotent = false, deps?: HandlerDeps) {
  const receipt = await bookingReceipt(env, body, input.requestId, deps);
  return {
    ok: true,
    requestId: input.requestId,
    recordId,
    bookingCaseId: input.bookingCaseId || input.requestId,
    status: 'submitted',
    ...(idempotent ? { idempotent: true } : {}),
    ...(receipt ? { operationsBookingReceipt: receipt } : {}),
  };
}

export async function handleAppointmentRoutes(request: Request, url: URL, env: WorkerEnv, deps: HandlerDeps): Promise<Response | null> {
  const allowAll = Boolean(deps.allowAllOrigins);

  if (request.method === 'POST' && url.pathname === '/api/appointments') {
    try {
      const body = await readBody(request);
      const input: AppointmentInput = {
        requestId: stringValue(body.requestId, 80),
        nickname: stringValue(body.nickname, 80),
        contact: stringValue(body.contact, 160),
        concern: stringValue(body.concern, 1_000),
        desiredHelp: stringValue(body.desiredHelp, 500),
        consent: body.consent === true,
        issueId: stringValue(body.issueId, 120) || undefined,
        bookingCaseId: stringValue(body.bookingCaseId, 120) || undefined,
        sourceEnvironment: env.APPOINTMENT_SOURCE_ENVIRONMENT || 'production',
      };
      if (!hasRequiredAppointmentFields(input)) return json(400, { error: '请完整填写预约信息并确认信息使用说明' }, request, allowAll);
      const safetyGate = safetyGateFor({
        ...body,
        messages: [
          ...messagesValue(body.messages),
          { role: 'user', content: input.concern, issueId: input.issueId },
        ],
      });
      if (!safetyGate.allowed) return json(409, { error: safetyGate.reply, code: 'SAFETY_GATE_BLOCKED', safety_status: safetyGate.safety_status }, request, allowAll);

      const existing = await findFeishuAppointmentByRequestId(env, input.requestId);
      if (existing) return json(200, await confirmedAppointmentBody(env, body, input, existing.recordId, true, deps), request, allowAll);
      try {
        const recordId = await createFeishuAppointment(env, input);
        return json(200, await confirmedAppointmentBody(env, body, input, recordId, false, deps), request, allowAll);
      } catch (error) {
        // 网络超时后先回查，避免用户重试时再次创建同一预约。
        try {
          const recovered = await findFeishuAppointmentByRequestId(env, input.requestId);
          if (recovered) return json(200, await confirmedAppointmentBody(env, body, input, recovered.recordId, true, deps), request, allowAll);
        } catch { /* 回查失败时返回原始写入错误 */ }
        const message = error instanceof ExternalServiceError ? error.message : '预约写入失败，请稍后重试';
        return json(502, { error: message, code: 'FEISHU_UNAVAILABLE', requestId: input.requestId }, request, allowAll);
      }
    } catch (error) {
      return json(500, { error: error instanceof Error ? error.message : '预约提交失败' }, request, allowAll);
    }
  }

  const statusMatch = url.pathname.match(/^\/api\/appointments\/([^/]+)\/status$/);
  if (request.method === 'GET' && statusMatch) {
    const requestId = decodeURIComponent(statusMatch[1]);
    const found = await findFeishuAppointmentByRequestId(env, requestId);
    if (!found) return json(404, { error: '找不到这次预约请求' }, request, allowAll);
    let remote: { status?: string; assignedMentor?: string; result?: string } | undefined;
    try { remote = await getFeishuAppointment(env, found.recordId); } catch { /* 查询失败时仍保留已找到的提交状态 */ }
    return json(200, {
      requestId,
      status: remote?.status || 'submitted',
      recordId: found.recordId,
      assignedMentor: remote?.assignedMentor,
      result: remote?.result,
      updatedAt: new Date().toISOString(),
    }, request, allowAll);
  }

  return null;
}
