export type Role = string;

export interface User {
  id: string;
  name: string;
  username: string;
  role: Role;
  member_id: string | null;
  tenant_id: string;
  branch_ids: string[];
  must_change_password: boolean;
}

export interface Tenant {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  currency: string;
  accent: string;
}

export interface PublicGymCatalogue {
  name: string;
  accent: string;
  currency: string;
  branches: {id: string; name: string}[];
  plans: {
    id: string; name: string; description: string; duration_days: number;
    price_minor: number; joining_fee_minor: number; collection?: string | null; term?: string | null;
  }[];
  trial_booking: boolean;
  checkout_available: boolean;
}

export type PublicGymPlan = PublicGymCatalogue['plans'][number];

export interface PublicCheckoutInput {
  plan_id: string;
  branch_id: string;
  name: string;
  contact: string;
  quote_minor: number;
  request_id: string;
}

export interface MembershipRequest {
  id: string;
  name: string;
  contact: string;
  branch_id: string;
  plan_name: string;
  term: string | null;
  duration_days: number;
  price_minor: number;
  currency: string;
  created_at: string;
  checkout_status: 'pending' | 'approving' | 'approved' | 'rejected';
  approval?: {member_id: string; starts_on: string};
  decision_reason?: string;
  membership?: Membership | null;
}

export interface MembershipRequests {
  today: string;
  items: MembershipRequest[];
}

export interface Identity {
  user: User;
  tenant: Tenant | null;
  features: string[];
  permissions: string[];
}

export interface Session extends Identity {
  access_token: string;
  refresh_token?: string;
}

export type Credentials = import('./api.generated').Credentials;

export interface RecordBase {
  id: string;
  tenant_id: string;
  created_at: string;
}

export interface Member extends RecordBase {
  name: string;
  email: string;
  phone: string;
  status: string;
  branch_id: string;
  trainer_id: string | null;
  joined_on: string;
  baseline_kg?: number | null;
  goal?: string;
  progress_consent?: boolean;
}

export interface Membership extends RecordBase {
  member_id: string;
  member_name: string;
  plan_name: string;
  starts_on: string;
  ends_on: string;
  price_minor: number;
  status: string;
  remaining_days: number;
}

export interface Attendance extends RecordBase {
  member_id: string;
  member_name: string;
  branch_id: string;
  check_in: string;
  check_out: string | null;
  duration_seconds: number | null;
  source: string;
}

export interface Payment extends RecordBase {
  member_id: string;
  member_name: string;
  description: string;
  amount_minor: number;
  currency: string;
  method: string;
  reference: string;
}

export interface MemberProfile {
  member: Member;
  branch_name: string | null;
  trainer_name: string | null;
  memberships?: Membership[];
  attendance?: {
    items: Attendance[];
    total: number;
    days_visited: number;
    confirmed_seconds: number;
    last_visit: string | null;
  };
  fees?: {payments: Payment[]; totals: Record<string, number>};
}

export interface Measurement extends RecordBase {
  member_id: string;
  metric: string;
  value: number;
  unit: string;
  source: 'measured' | 'device_estimate';
  measured_at: string;
}

export interface Workout extends RecordBase {
  title: string;
  sets: number;
  reps: number;
  load_kg: number;
  minutes: number;
  notes: string;
}

export interface FitnessClass extends RecordBase {
  title: string;
  instructor: string;
  starts_at: string;
  capacity: number;
  booked_count: number;
  is_booked: boolean;
}

export interface GymDashboard {
  scope: 'gym';
  date: string;
  members: number;
  active_members: number;
  new_members_month: number;
  new_members_today: number;
  checkins_today: number;
  checkouts_today: number;
  inside: number;
  average_seconds: number;
  collected_month_minor: number;
  costs_month_minor: number;
  collected_today_minor: number;
  expiring: Membership[];
  expiry_counts: Record<string, number>;
  trend: {date: string; attendance: number; collected_minor: number}[];
  recent_sessions: Attendance[];
  upcoming_classes: FitnessClass[];
}

export interface MemberDashboard {
  scope: 'member';
  member: Member;
  membership: Membership | null;
  days_since_joining: number;
  live_session: Attendance | null;
  total_seconds: number;
  average_seconds: number;
  visits: number;
  streak: number;
  workout_count: number;
  workout_plans: Workout[];
  weights: Measurement[];
  recent_sessions: Attendance[];
}

export interface PlatformTenant extends Tenant {
  status: string;
  created_at: string;
  features?: string[];
  subscription?: {plan_id: string; expires_on: string | null; grace_days: number};
  branches?: {id: string; name: string}[];
}

export const featureNames: Record<string, string> = {
  members: 'Members', memberships: 'Memberships', attendance: 'Attendance', progress: 'Progress',
  workouts: 'Workouts', classes: 'Classes', trainers: 'Training', finance: 'Finances',
  payments: 'Online payments', inventory: 'Inventory', equipment: 'Equipment', crm: 'Leads',
  lockers: 'Lockers', payroll: 'Payroll', notifications: 'Notifications', wellness: 'Wellness',
  analytics: 'Analytics', exports: 'CSV export', public: 'Public booking', qr: 'QR check-in',
};

