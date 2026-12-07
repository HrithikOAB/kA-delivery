/** Typed admin API client. JWT is kept in memory + localStorage. */
import { config } from '@/config';
import type {
  ActiveDelivery,
  Analytics,
  AdminRoleName,
  AdminUser,
  Fleet,
  PartnerCreatePayload,
  AssignOrderPayload,
  CandidateRider,
  DeliveryIssue,
  ExternalDeliveryStatus,
  Me,
  Overview,
  OrderDetail,
  OrderSummary,
  Page,
  PartnerApplication,
  PartnerApplicationDetail,
  PartnerDetail,
  PartnerUpdatePayload,
  PartnerListItem,
  PartnerApiKey,
  PartnerApiKeySecret,
  PartnerLoginCode,
  RiderSlots,
  SalaryGenerateResult,
  SalaryInvoice,
  SalaryInvoiceUpdate,
  SalaryList,
  ShiftSlot,
  ShiftSlotPayload,
  StuckList,
  PartnerTrip,
  Token,
} from '@/api/types';

const TOKEN_KEY = 'digimess.admin.token';
let authToken: string | null = localStorage.getItem(TOKEN_KEY);

export function setToken(token: string | null): void {
  authToken = token;
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}
export function getToken(): string | null {
  return authToken;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'ApiError';
  }
}

async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean } = {}
): Promise<T> {
  const { method = 'GET', body, auth = true } = options;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (auth && authToken) headers.Authorization = `Bearer ${authToken}`;
  let resp: Response;
  try {
    resp = await fetch(`${config.apiUrl}/api/v1${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Network error — is the backend reachable?');
  }
  if (resp.status === 401) {
    setToken(null);
  }
  if (resp.status === 204) {
    return undefined as T;
  }
  const text = await resp.text();
  const data = text ? safeJson(text) : null;
  if (!resp.ok) {
    throw new ApiError(resp.status, extractDetail(data) ?? `Request failed (${resp.status})`);
  }
  return data as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
function extractDetail(data: unknown): string | null {
  if (data && typeof data === 'object' && 'detail' in data) {
    const d = (data as { detail: unknown }).detail;
    if (typeof d === 'string') return d;
    if (Array.isArray(d) && d.length) return (d[0] as { msg?: string })?.msg ?? 'Validation error';
  }
  return null;
}

function qs(params: Record<string, unknown>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Authenticated document URL (opened in a new tab / <img>). */
export function documentUrl(docId: number): string {
  return `${config.apiUrl}/api/v1/admin/documents/${docId}`;
}

export const api = {
  adminLogin: (email: string, password: string) =>
    request<Token>('/auth/admin/login', { method: 'POST', body: { email, password }, auth: false }),
  me: () => request<Me>('/auth/me'),

  overview: () => request<Overview>('/admin/overview'),

  // Verification
  applications: (status?: string) =>
    request<Page<PartnerApplication>>(`/admin/applications${qs({ status, limit: 200 })}`),
  application: (riderId: number) =>
    request<PartnerApplicationDetail>(`/admin/applications/${riderId}`),
  review: (riderId: number) =>
    request<PartnerApplicationDetail>(`/admin/applications/${riderId}/review`, { method: 'POST' }),
  approve: (riderId: number) =>
    request<PartnerApplicationDetail>(`/admin/applications/${riderId}/approve`, { method: 'POST' }),
  reject: (riderId: number, reason: string) =>
    request<PartnerApplicationDetail>(`/admin/applications/${riderId}/reject`, { method: 'POST', body: { reason } }),
  requestCorrection: (riderId: number, reason: string) =>
    request<PartnerApplicationDetail>(`/admin/applications/${riderId}/request-correction`, { method: 'POST', body: { reason } }),

  // Partners
  partners: (params: { q?: string; status?: string; online?: boolean } = {}) =>
    request<Page<PartnerListItem>>(`/admin/partners${qs({ ...params, limit: 200 })}`),
  partner: (riderId: number) => request<PartnerDetail>(`/admin/partners/${riderId}`),
  updatePartner: (riderId: number, body: PartnerUpdatePayload) =>
    request<PartnerDetail>(`/admin/partners/${riderId}`, { method: 'PATCH', body }),
  addPartnerNote: (riderId: number, note: string) =>
    request<PartnerDetail>(`/admin/partners/${riderId}/notes`, { method: 'POST', body: { reason: note } }),
  suspend: (riderId: number, reason: string) =>
    request<PartnerDetail>(`/admin/partners/${riderId}/suspend`, { method: 'POST', body: { reason } }),
  reactivate: (riderId: number, reason: string) =>
    request<PartnerDetail>(`/admin/partners/${riderId}/reactivate`, { method: 'POST', body: { reason } }),

  // Orders & issues
  orders: (params: { q?: string; status?: string; fulfillment?: string; limit?: number; offset?: number } = {}) =>
    request<Page<OrderSummary>>(`/admin/orders${qs({ limit: 200, ...params })}`),
  analytics: (days = 14) => request<Analytics>(`/admin/analytics${qs({ days })}`),
  order: (orderId: number) => request<OrderDetail>(`/admin/orders/${orderId}`),
  orderCandidates: (orderId: number) =>
    request<CandidateRider[]>(`/admin/orders/${orderId}/candidate-riders`),
  assignOrder: (orderId: number, body: AssignOrderPayload) =>
    request<OrderDetail>(`/admin/orders/${orderId}/assign`, { method: 'POST', body }),
  unassignOrder: (orderId: number) =>
    request<OrderDetail>(`/admin/orders/${orderId}/unassign`, { method: 'POST' }),
  setOrderExternalStatus: (orderId: number, status: ExternalDeliveryStatus) =>
    request<OrderDetail>(`/admin/orders/${orderId}/external-status`, { method: 'POST', body: { status } }),
  issues: (status?: string) => request<Page<DeliveryIssue>>(`/admin/issues${qs({ status, limit: 200 })}`),
  addIssueNote: (issueId: number, note: string) =>
    request<DeliveryIssue>(`/admin/issues/${issueId}/note`, { method: 'POST', body: { note } }),
  resolveIssue: (issueId: number) =>
    request<DeliveryIssue>(`/admin/issues/${issueId}/resolve`, { method: 'POST' }),

  // Operations
  // Salary invoices
  salaryInvoices: (params: { period?: string; status?: string } = {}) =>
    request<SalaryList>(`/admin/salary/invoices${qs(params)}`),
  salaryInvoice: (id: number) => request<SalaryInvoice>(`/admin/salary/invoices/${id}`),
  generateSalary: (period: string, riderId?: number) =>
    request<SalaryGenerateResult>('/admin/salary/invoices/generate', { method: 'POST', body: { period, rider_id: riderId } }),
  updateSalaryInvoice: (id: number, body: SalaryInvoiceUpdate) =>
    request<SalaryInvoice>(`/admin/salary/invoices/${id}`, { method: 'PATCH', body }),
  approveSalaryInvoice: (id: number) =>
    request<SalaryInvoice>(`/admin/salary/invoices/${id}/approve`, { method: 'POST' }),
  paySalaryInvoice: (id: number, payment_reference: string) =>
    request<SalaryInvoice>(`/admin/salary/invoices/${id}/paid`, { method: 'POST', body: { payment_reference } }),
  cancelSalaryInvoice: (id: number, reason: string) =>
    request<SalaryInvoice>(`/admin/salary/invoices/${id}/cancel`, { method: 'POST', body: { reason } }),
  deleteSalaryInvoice: (id: number) =>
    request<void>(`/admin/salary/invoices/${id}`, { method: 'DELETE' }),

  directions: (origin: { lat: number; lng: number }, dest: { lat: number; lng: number }) =>
    request<{
      points: { lat: number; lng: number }[];
      distance_meters: number | null;
      duration_seconds: number | null;
      source: string;
    }>(`/admin/maps/directions${qs({ origin_lat: origin.lat, origin_lng: origin.lng, dest_lat: dest.lat, dest_lng: dest.lng })}`),

  orderTracking: (orderId: number) =>
    request<{
      status: string;
      rider_name: string | null;
      rider_location: { lat: number; lng: number; is_stale: boolean; age_seconds: number } | null;
    }>(`/admin/orders/${orderId}/tracking`),
  fleet: (includeOffline = false) => request<Fleet>(`/admin/fleet/live${qs({ include_offline: includeOffline || undefined })}`),

  // Partner lifecycle
  createPartner: (body: PartnerCreatePayload) =>
    request<{ rider_id: number; full_name: string; phone: string | null; partner_code: string | null }>('/admin/partners', { method: 'POST', body }),
  signOutPartner: (riderId: number) =>
    request<{ sessions_revoked: number }>(`/admin/partners/${riderId}/sign-out`, { method: 'POST' }),
  deletePartner: (riderId: number, reason: string) =>
    request<void>(`/admin/partners/${riderId}/delete`, { method: 'POST', body: { reason } }),

  // Stuck deliveries (partner went silent mid-trip)
  stuckDeliveries: () => request<StuckList>('/admin/deliveries/stuck'),
  forceDeliver: (orderId: number, reason: string, creditPartner = true) =>
    request<OrderDetail>(`/admin/orders/${orderId}/force-deliver`, { method: 'POST', body: { reason, credit_partner: creditPartner } }),
  releaseOrder: (orderId: number, reason: string) =>
    request<OrderDetail>(`/admin/orders/${orderId}/release`, { method: 'POST', body: { reason } }),
  partnerActiveTrips: (riderId: number) => request<PartnerTrip[]>(`/admin/partners/${riderId}/active-trips`),
  clearPartnerTrips: (riderId: number, reason: string) =>
    request<{ released_order_ids: number[] }>(`/admin/partners/${riderId}/clear-active`, { method: 'POST', body: { reason } }),

  // Order lifecycle
  cancelOrder: (orderId: number, reason: string) =>
    request<{ order_id: number; status: string }>(`/admin/orders/${orderId}/cancel`, { method: 'POST', body: { reason } }),
  deleteOrder: (orderId: number, reason: string) =>
    request<void>(`/admin/orders/${orderId}/delete`, { method: 'POST', body: { reason } }),

  // Admin accounts (super admin)
  admins: () => request<AdminUser[]>('/admin/admins'),
  createAdmin: (body: { email: string; full_name: string; password: string; admin_role: AdminRoleName }) =>
    request<AdminUser>('/admin/admins', { method: 'POST', body }),
  updateAdmin: (id: number, body: { full_name?: string; admin_role?: AdminRoleName; is_active?: boolean }) =>
    request<AdminUser>(`/admin/admins/${id}`, { method: 'PATCH', body }),
  resetAdminPassword: (id: number, password: string) =>
    request<void>(`/admin/admins/${id}/password`, { method: 'POST', body: { password } }),
  deleteAdmin: (id: number) => request<void>(`/admin/admins/${id}/delete`, { method: 'POST' }),

  activeDeliveries: () => request<ActiveDelivery[]>('/admin/deliveries/active'),

  // Shift slots
  shiftSlots: () => request<ShiftSlot[]>('/admin/shift-slots'),
  createShiftSlot: (body: ShiftSlotPayload) =>
    request<ShiftSlot>('/admin/shift-slots', { method: 'POST', body }),
  updateShiftSlot: (id: number, body: ShiftSlotPayload) =>
    request<ShiftSlot>(`/admin/shift-slots/${id}`, { method: 'PATCH', body }),
  deleteShiftSlot: (id: number) =>
    request<void>(`/admin/shift-slots/${id}`, { method: 'DELETE' }),
  partnerLoginCode: (riderId: number) =>
    request<PartnerLoginCode>(`/admin/partners/${riderId}/login-code`, { method: 'POST' }),
  partnerSlots: (riderId: number) => request<RiderSlots>(`/admin/partners/${riderId}/slots`),
  setPartnerSlots: (riderId: number, slotIds: number[]) =>
    request<RiderSlots>(`/admin/partners/${riderId}/slots`, { method: 'PUT', body: { slot_ids: slotIds } }),

  // Partner API keys (super admin)
  apiKeys: () => request<PartnerApiKey[]>('/admin/api-keys'),
  createApiKey: (name: string) =>
    request<PartnerApiKeySecret>('/admin/api-keys', { method: 'POST', body: { name } }),
  rotateApiKey: (id: number) =>
    request<PartnerApiKeySecret>(`/admin/api-keys/${id}/rotate`, { method: 'POST' }),
  revokeApiKey: (id: number) =>
    request<PartnerApiKey>(`/admin/api-keys/${id}/revoke`, { method: 'POST' }),
};
