export const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
export const appBaseUrl = (import.meta.env.BASE_URL || '/').replace(/\/$/, '') || '/';
export const growthEnabled = import.meta.env.VITE_ENABLE_GROWTH !== 'false';
export const secureSpeechUrl = 'https://root-journey-prod-d4d7pzd0a8f805-1304965105.tcloudbaseapp.com/';

export function appPath(path: string) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (appBaseUrl !== '/') return `${appBaseUrl}/#${normalizedPath}`;
  return normalizedPath;
}

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

export function api<T>(path: string, init?: RequestInit) {
  const headers = new Headers(init?.headers);
  // Keep cross-origin business POSTs as CORS-safelisted requests. The
  // CloudBase HTTP gateway currently rejects OPTIONS preflight with 500;
  // the API parses the body as JSON regardless of this content type.
  if (init?.body && !headers.has('Content-Type')) headers.set('Content-Type', 'text/plain;charset=UTF-8');
  return fetch(`${apiBaseUrl}${path}`, { ...init, headers }).then(async (response) => {
    const payload = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok) throw new ApiError(payload.error || '请求失败，请稍后重试', response.status);
    return payload as T;
  });
}

export interface AppointmentResponse {
  ok?: boolean;
  requestId?: string;
  recordId?: string;
  status?: string;
  bookingCaseId?: string;
  operationsBookingReceipt?: string;
}

export interface AppointmentStatusResponse {
  status: string;
  recordId?: string;
  assignedMentor?: string;
  result?: string;
  updatedAt?: string;
}

export function readAppointmentStatus(requestId: string) {
  return api<AppointmentStatusResponse>(`/api/appointments/${encodeURIComponent(requestId)}/status`);
}

export function isConfirmedAppointmentResponse(value: unknown): value is AppointmentResponse & { ok: true; status: 'submitted'; recordId: string } {
  const response = value as AppointmentResponse | null;
  return response?.ok === true && response.status === 'submitted' && typeof response.recordId === 'string' && response.recordId.trim().length > 0;
}

function isConfirmedAppointmentStatus(value: unknown): value is AppointmentResponse & { recordId: string } {
  const response = value as AppointmentResponse | null;
  return typeof response?.recordId === 'string' && response.recordId.trim().length > 0;
}

function httpStatus(error: unknown) {
  return error instanceof ApiError ? error.status : undefined;
}

export async function submitAppointmentWithRecovery(
  submit: () => Promise<unknown>,
  queryStatus: () => Promise<unknown>,
  onSubmitted: (response: AppointmentResponse) => Promise<void> | void,
): Promise<'submitted' | 'pending' | 'unknown'> {
  async function recover() {
    try {
      const recovered = await queryStatus();
      if (isConfirmedAppointmentStatus(recovered)) {
        await onSubmitted(recovered);
        return 'submitted' as const;
      }
      return 'unknown' as const;
    } catch (error) {
      return httpStatus(error) === 404 ? 'pending' as const : 'unknown' as const;
    }
  }

  let response: unknown;
  try {
    response = await submit();
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) throw error;
    return recover();
  }
  if (!isConfirmedAppointmentResponse(response)) return recover();
  await onSubmitted(response);
  return 'submitted';
}

export async function guardedSummaryResult(
  fetchSummary: () => Promise<{ summary?: string }>,
  canApply: () => boolean,
) {
  try {
    const result = await fetchSummary();
    const summary = result.summary?.trim();
    return summary && canApply() ? summary : null;
  } catch {
    return null;
  }
}

export function hasRequiredBookingFields(value: { nickname: string; contact: string; summary: string; consent: boolean }) {
  return Boolean(value.nickname.trim() && value.contact.trim() && value.summary.trim() && value.consent);
}

export function newRequestId() {
  return globalThis.crypto?.randomUUID?.() || `JY-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}
