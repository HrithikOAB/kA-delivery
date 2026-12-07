/** Types mirroring the backend admin API (see backend/app/schemas/admin.py). */

export type ApprovalStatus =
  | 'draft'
  | 'pending'
  | 'submitted'
  | 'under_review'
  | 'approved'
  | 'rejected'
  | 'needs_correction';

export interface Token {
  access_token: string;
  token_type: string;
  role: string;
  roles: string[];
}

export interface Me {
  id: number;
  email: string | null;
  full_name: string;
  phone: string | null;
  roles: string[];
  admin_role: string | null;
}

export interface PartnerApiKey {
  id: number;
  name: string;
  key_prefix: string;
  is_active: boolean;
  created_at: string;
  last_used_at: string | null;
  rotated_at: string | null;
  revoked_at: string | null;
}

/** Only returned by create/rotate; the secret can't be fetched again. */
export interface PartnerApiKeySecret extends PartnerApiKey {
  api_key: string;
}

export interface Page<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface AuditEvent {
  id: number;
  event_type: string;
  from_state: string | null;
  to_state: string | null;
  actor_user_id: number | null;
  target_type: string | null;
  target_id: number | null;
  reason: string | null;
  detail: string | null;
  created_at: string;
}

export interface RiderDocument {
  id: number;
  doc_type: string;
  original_name: string;
  content_type: string;
  size_bytes: number;
  status: string;
  uploaded_at: string;
}

export interface PartnerApplication {
  rider_id: number;
  full_name: string;
  email: string | null;
  phone: string | null;
  vehicle_type: string;
  vehicle_number: string;
  license_number: string;
  approval_status: ApprovalStatus;
  correction_reason: string | null;
  document_count: number;
  is_online: boolean;
  created_at: string;
}

export interface PartnerApplicationDetail extends PartnerApplication {
  documents: RiderDocument[];
  history: AuditEvent[];
}

export interface DeliveryIssue {
  id: number;
  delivery_id: number | null;
  order_id: number | null;
  rider_id: number;
  issue_type: string;
  note: string;
  status: string;
  admin_note: string | null;
  created_at: string;
}

export interface OverviewMetrics {
  pending_applications: number;
  approved_partners: number;
  online_partners: number;
  active_deliveries: number;
  unassigned_orders: number;
  delayed_or_issue_deliveries: number;
  orders_today: number;
  gmv_today_cents: number;
  live_kitchen: number;
  live_picked_up: number;
  live_en_route: number;
}

export interface FleetLeader {
  rider_id: number;
  full_name: string;
  total_deliveries: number;
  is_online: boolean;
}

export interface Overview {
  metrics: OverviewMetrics;
  recent_applications: PartnerApplication[];
  recent_issues: DeliveryIssue[];
  fleet_leaders: FleetLeader[];
}

export interface PartnerListItem {
  rider_id: number;
  full_name: string;
  email: string | null;
  phone: string | null;
  approval_status: ApprovalStatus;
  is_online: boolean;
  account_active: boolean;
  suspended_reason: string | null;
  current_batch_id: number | null;
  total_deliveries: number;
  partner_code: string | null;
  rating: number | null;
  vehicle_type: string;
  vehicle_model: string;
  vehicle_number: string;
  operating_hub: string;
  monthly_salary_cents: number | null;
  active_order_id: number | null;
  last_lat: number | null;
  last_lng: number | null;
  location_updated_at: string | null;
  location_is_stale: boolean;
  last_seen_at: string | null;
}

export interface AdminDeliveryRow {
  delivery_id: number;
  order_id: number;
  status: string;
  order_status: string;
  is_test: boolean;
  earning_cents: number;
  delivered_at: string | null;
  created_at: string;
}

export interface PartnerActiveOrder {
  order_id: number;
  status: string;
  pickup_label: string;
  dropoff_text: string;
  total_cents: number;
  eta_minutes: number | null;
  progress_step: number;
}

export interface PartnerDeliveryRow extends AdminDeliveryRow {
  mess_name: string | null;
  dropoff_text: string;
  distance_km: number | null;
  total_cents: number;
}

export interface PartnerKycItem { label: string; status: string; ok: boolean }
export interface PartnerAdminNote { id: number; text: string; author_id: number | null; created_at: string }

export interface PartnerDetail extends PartnerListItem {
  license_number: string;
  correction_reason: string | null;
  fleet_tier: string | null;
  bank_name: string;
  bank_account_masked: string;
  upi_linked: boolean;
  phone_verified: boolean;
  rc_status: string | null;
  documents_valid_until: string | null;
  emergency_contact: string;
  contact_email: string | null;
  vehicle_fuel_type: string | null;
  shift_preference: string | null;
  cancel_rate_pct: number;
  tenure_months: number;
  upi_id: string | null;
  ifsc_code: string;
  documents: RiderDocument[];
  kyc_items: PartnerKycItem[];
  active_order: PartnerActiveOrder | null;
  delivery_history: PartnerDeliveryRow[];
  admin_notes: PartnerAdminNote[];
  recent_deliveries: AdminDeliveryRow[];
  open_issues: DeliveryIssue[];
  history: AuditEvent[];
}

export interface PartnerUpdatePayload {
  /** 0 clears it. */
  monthly_salary_cents?: number | null;
  full_name?: string;
  phone?: string;
  email?: string;
  emergency_contact?: string;
  operating_hub?: string;
  fleet_tier?: string;
  bank_name?: string;
  bank_account_masked?: string;
  upi_linked?: boolean;
  ifsc_code?: string;
  upi_id?: string;
  vehicle_model?: string;
  vehicle_number?: string;
  license_number?: string;
  vehicle_type?: string;
}

export interface OrderSummary {
  order_id: number;
  external_order_ref: string | null;
  external_order_status: string | null;
  is_test: boolean;
  status: string;
  mess_name: string | null;
  customer_name: string | null;
  rider_name: string | null;
  delivery_status: string | null;
  total_cents: number;
  created_at: string;
  fulfillment_type: string;
  external_provider: string | null;
}

export interface OrderMessInfo {
  mess_id: number | null;
  name: string;
  address_text: string;
  lat: number | null;
  lng: number | null;
  contact_phone: string;
}

export interface OrderCustomerInfo {
  name: string;
  phone: string | null;
  dropoff_text: string;
  dropoff_lat: number | null;
  dropoff_lng: number | null;
  note: string;
}

export interface OrderItemLine {
  name: string;
  unit_price_cents: number;
  quantity: number;
  line_total_cents: number;
  food_type: string | null;
}

export interface OrderAssignment {
  rider_id: number | null;
  rider_name: string | null;
  rider_phone: string | null;
  delivery_status: string | null;
  batch_status: string | null;
  offer_pending: boolean;
  offered_rider_id: number | null;
  /** Partner presence while on the job. */
  partner_last_seen_at?: string | null;
  partner_silent_minutes?: number | null;
  /** Picked up, then taken off a silent partner and held for ops. */
  on_hold?: boolean;
  held_from_rider_name?: string | null;
}

export interface StuckDelivery {
  order_id: number;
  order_ref: string;
  delivery_id: number;
  delivery_status: string;
  picked_up: boolean;
  on_hold: boolean;
  rider_id: number | null;
  rider_name: string | null;
  rider_phone: string | null;
  partner_last_seen_at: string | null;
  partner_silent_minutes: number | null;
}

export interface StuckList {
  thresholds: { release_unpicked_minutes: number; alert_picked_minutes: number; hard_limit_hours: number };
  items: StuckDelivery[];
}

export interface PartnerTrip {
  order_id: number;
  order_ref: string;
  delivery_status: string;
  partner_silent_minutes: number;
}

export interface OrderDetail extends OrderSummary {
  dropoff_text: string | null;
  external_error: string | null;
  placed_at: string | null;
  subtotal_cents: number;
  delivery_fee_cents: number;
  tax_cents: number;
  amount_to_collect_cents: number | null;
  currency: string;
  payment_status: string;
  payment_method: string;
  external_reference: string | null;
  external_note: string | null;
  external_status: string | null;
  external_rider: ExternalRiderInfo | null;
  source: string;
  mess: OrderMessInfo | null;
  customer: OrderCustomerInfo | null;
  items: OrderItemLine[];
  assignment: OrderAssignment | null;
  timeline: AuditEvent[];
  issues: DeliveryIssue[];
}

export interface CandidateRider {
  rider_id: number;
  full_name: string;
  phone: string | null;
  is_online: boolean;
  rating: number | null;
  vehicle_type: string;
  distance_km: number | null;
  location_is_stale: boolean;
  active_order_id: number | null;
  active_mess_id: number | null;
  available: boolean;
  unavailable_reason: string | null;
}

export type ExternalProvider = 'porter' | 'rapido' | 'uber' | 'zomato' | 'swiggy' | 'other';
export type ExternalDeliveryStatus = 'assigned' | 'picked_up' | 'delivered' | 'cancelled';

export interface AssignOrderPayload {
  mode: 'internal' | 'external';
  rider_id?: number;
  provider?: ExternalProvider;
  reference?: string;
  note?: string;
  // Courier details when booked on an external portal (shown in the consumer app).
  rider_name?: string;
  rider_phone?: string;
  vehicle_type?: string;
  vehicle_number?: string;
  tracking_url?: string;
}

export interface ExternalRiderInfo {
  name: string | null;
  phone: string | null;
  vehicle_type: string | null;
  vehicle_number: string | null;
  tracking_url: string | null;
}

export interface ShiftSlot {
  id: number;
  name: string;
  start_time: string;
  end_time: string;
  label: string;
  is_active: boolean;
  max_riders: number | null;
  sort_order: number;
  rider_count: number;
}

export type ShiftSlotPayload = Partial<Pick<ShiftSlot, 'name' | 'start_time' | 'end_time' | 'is_active' | 'max_riders' | 'sort_order'>>;

export interface RiderSlot {
  id: number;
  name: string;
  start_time: string;
  end_time: string;
  label: string;
  selected: boolean;
  is_running: boolean;
  next_start_at: string;
  next_end_at: string;
  is_full: boolean;
}

export interface RiderSlots {
  enforced: boolean;
  timezone: string;
  slots: RiderSlot[];
  current_slot_id: number | null;
  current_slot_ends_at: string | null;
  next_slot_id: number | null;
  next_slot_starts_at: string | null;
  can_go_online_now: boolean;
}

export interface RiderMarker {
  lat: number;
  lng: number;
  heading: number | null;
  speed: number | null;
  server_timestamp: string;
  is_stale: boolean;
  age_seconds: number;
}

export interface ActiveDelivery {
  order_id: number;
  delivery_id: number | null;
  is_test: boolean;
  order_status: string;
  delivery_status: string | null;
  rider_id: number | null;
  rider_name: string | null;
  pickup_lat: number | null;
  pickup_lng: number | null;
  pickup_label: string | null;
  dropoff_lat: number | null;
  dropoff_lng: number | null;
  dropoff_text: string | null;
  rider_marker: RiderMarker | null;
  eta_minutes: number | null;
  distance_km: number | null;
}


export interface PartnerLoginCode {
  code: string;
  phone: string;
  expires_at: string;
  valid_minutes: number;
}

export type SalaryStatus = 'draft' | 'approved' | 'paid' | 'cancelled';

export interface SalaryInvoice {
  id: number;
  invoice_number: string;
  rider_id: number;
  rider_name: string;
  rider_phone: string | null;
  partner_code: string | null;
  bank_name: string;
  bank_account_masked: string;
  ifsc_code: string;
  upi_id: string | null;
  period: string;
  period_label: string;
  base_salary_cents: number;
  additions_cents: number;
  deductions_cents: number;
  net_cents: number;
  deliveries_count: number;
  days_active: number;
  status: SalaryStatus;
  notes: string;
  payment_reference: string | null;
  approved_by: string | null;
  approved_at: string | null;
  paid_at: string | null;
  cancelled_reason: string | null;
  created_at: string;
}

export interface SalaryList {
  period: string | null;
  items: SalaryInvoice[];
  totals: Partial<Record<SalaryStatus, { count: number; net_cents: number }>>;
}

export interface SalaryGenerateResult {
  created: SalaryInvoice[];
  skipped: { rider_id: number; name: string; reason: string }[];
}

export interface SalaryInvoiceUpdate {
  base_salary_cents?: number;
  additions_cents?: number;
  deductions_cents?: number;
  notes?: string;
  refresh_activity?: boolean;
}

// --- Live fleet ------------------------------------------------------------
export interface FleetOrder {
  order_id: number;
  order_ref: string;
  order_status: string;
  /** offered | accepted | en_route_to_mess | picked_up | delivering */
  delivery_status: string;
  sequence: number;
  picked_up: boolean;
  pickup: { name: string; address: string; phone: string | null; lat: number | null; lng: number | null };
  dropoff: { customer_name: string; phone: string | null; address: string; note: string; lat: number | null; lng: number | null };
}

export interface FleetPartner {
  rider_id: number;
  full_name: string;
  phone: string | null;
  partner_code: string | null;
  vehicle_type: string;
  vehicle_number: string;
  is_online: boolean;
  state: 'on_delivery' | 'idle' | 'offline';
  shift_label: string | null;
  location: {
    lat: number; lng: number; heading: number | null; speed: number | null; accuracy: number | null;
    updated_at: string; is_stale: boolean; age_seconds: number;
  } | null;
  orders: FleetOrder[];
}

export interface Fleet {
  partners: FleetPartner[];
  counts: { online: number; on_delivery: number; idle: number; offline: number };
}

// --- Admin accounts / lifecycle -------------------------------------------
export type AdminRoleName = 'super_admin' | 'partner_verification' | 'operations' | 'support';

export interface AdminUser {
  id: number;
  email: string | null;
  full_name: string;
  admin_role: AdminRoleName;
  is_active: boolean;
  created_at: string;
}

export interface PartnerCreatePayload {
  full_name: string;
  phone: string;
  email?: string;
  vehicle_type: string;
  vehicle_number: string;
  license_number?: string;
  emergency_contact?: string;
  operating_hub?: string;
  monthly_salary_cents?: number | null;
  approve: boolean;
}

// --- Dashboard analytics ----------------------------------------------------
export interface AnalyticsTotals {
  orders: number;
  delivered: number;
  cancelled: number;
  gmv_cents: number;
  avg_order_cents: number;
  completion_rate: number | null;
  avg_delivery_minutes?: number | null;
}

export interface Analytics {
  days: number;
  timezone: string;
  totals: AnalyticsTotals;
  previous: AnalyticsTotals;
  series: {
    date: string;
    orders: number;
    delivered: number;
    cancelled: number;
    gmv_cents: number;
    avg_delivery_minutes: number | null;
  }[];
  hourly: number[];
  status_mix: { status: string; count: number }[];
  fulfillment: { type: string; count: number }[];
  top_partners: { rider_id: number; full_name: string; deliveries: number }[];
  top_messes: { mess_id: number; name: string; orders: number }[];
}
