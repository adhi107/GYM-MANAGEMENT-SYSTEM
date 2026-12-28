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
  logo_url?: string | null;
}

export interface PublicGymCatalogue {
  name: string;
  accent: string;
  logo_url?: string | null;
  currency: string;
  branches: {id: string; name: string}[];
  plans: {
    id: string; name: string; description: string; duration_days: number;
    price_minor: number; joining_fee_minor: number; collection?: string | null; term?: string | null;
    duration_months?: number | null; highlights?: string[]; offer?: string | null;
  }[];
  member_features?: string[];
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
  plan_id?: string;
  member_id: string;
  member_name: string;
  plan_name: string;
  starts_on: string;
  ends_on: string;
  price_minor: number;
  joining_fee_minor?: number;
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
  program_id?: string;
  exercises?: Exercise[];
  workout_on?: string;
  version?: number;
}

export type Exercise = Pick<Workout, 'title'|'sets'|'reps'|'load_kg'|'minutes'|'notes'> & {day?:number};

export interface WorkoutTemplate {
  id: string;
  title: string;
  focus: string;
  level: string;
  notes: string;
  cadence?: import('./form-options').WorkoutCadence;
  exercises: Exercise[];
  built_in?: boolean;
  created_by?: string;
  version?: number;
}

export interface WorkoutProgram extends WorkoutTemplate {
  member_id: string;
  template_id: string;
  assigned_at: string;
  starts_on?: string;
  ends_on?: string | null;
  pending_update_on?:string|null;
}

export interface WorkoutSchedule {
  today:string;
  completed:number;
  remaining:number;
  total:number;
  days:{date:string;workouts:{id:string;title:string;exercises:Exercise[];completed:boolean;minutes:number;checked_exercises:number[]}[]}[];
}

export type NutritionCadence = 'daily'|'weekly'|'monthly';
export type MealSlot = 'breakfast'|'morning_snack'|'lunch'|'afternoon_snack'|'dinner'|'evening_snack';
export type MealStatus = 'planned'|'completed'|'skipped';
export type MealFood = {name:string;portion:string;fdc_id?:number|null;grams?:number|null};
export type NutritionMeal = {day:number;slot:MealSlot;title:string;foods:MealFood[];notes:string;
  calories?:number|null;protein_g?:number|null;carbs_g?:number|null;fat_g?:number|null};
export type NutritionTemplate = {id:string;title:string;cadence:NutritionCadence;focus:string;notes:string;meals:NutritionMeal[];
  version:number;created_by?:string;built_in?:boolean;archived:boolean};
export type NutritionDraft = Pick<NutritionTemplate,'title'|'focus'|'notes'|'cadence'|'meals'>;
export type NutritionAssignment = {id:string;template_id:string;title:string;cadence:NutritionCadence;starts_on:string;
  ends_on:string|null;note:string;version:number;template_version:number;next_update_on:string|null;
  status:'scheduled'|'active'|'ended'|'cancelled'};
export type MealTracking = {status:MealStatus;note:string;updated_at:string};
export type NutritionDay = {date:string;plan:{
  id:string;title:string;cadence:NutritionCadence;cycle_day:number;notes:string;note:string;
  meals:(NutritionMeal & {tracking:MealTracking|null})[];
}|null};
export interface NutritionSchedule {
  today:string;days:NutritionDay[];tracked:boolean;completed:number;skipped:number;remaining:number;
}

export interface FitnessClass extends RecordBase {
  branch_id: string;
  title: string;
  instructor: string;
  starts_at: string;
  capacity: number;
  booked_count: number;
  is_booked: boolean;
  version: number;
  duration_minutes?: number;
  reminder_minutes?: number;
  private?: boolean;
  notified_members?: number;
  cancelled_at?: string;
  cancellation_reason?: string;
}

export interface GymDashboard {
  scope: 'gym';
  date: string;
  members: number;
  active_members: number;
  paused_members: number;
  members_without_visits: number;
  previous_visits: number;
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
  upcoming_classes: Pick<FitnessClass,'id'|'title'|'starts_at'|'instructor'|'capacity'|'booked_count'>[];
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
  workout_programs: WorkoutProgram[];
  workouts_week: number;
  upcoming_class_bookings: number;
  weights: Measurement[];
  recent_sessions: Attendance[];
}

export interface PlatformTenant extends Tenant {
  status: string;
  created_at: string;
  features?: string[];
  subscription?: {plan_id: string; expires_on: string | null; grace_days: number};
  branches?: {id:string;name:string;usage:TenantUsage}[];
  usage?:TenantUsage;
  member_limit?:number|null;
  branch_limit?:number|null;
  plan_name?:string|null;
  renewal_due?:boolean;
  included_features?:string[];
  overrides?:Record<string,{enabled:boolean;expires_on:string|null}>;
  module_dependencies?:Record<string,string>;
  access_available?:boolean;
  today?:string;
}

export type TenantUsage = {total:number;seats_used:number;active:number;trial:number;inactive:number;suspended:number;archived:number};

export const featureNames: Record<string, string> = {
  members: 'Members', memberships: 'Memberships', attendance: 'Attendance', progress: 'Progress',
  workouts: 'Workouts', nutrition:'Nutrition', classes: 'Classes', trainers: 'Training', finance: 'Finances',
  payments: 'Online payments', inventory: 'Inventory', equipment: 'Equipment', crm: 'Leads',
  lockers: 'Lockers', payroll: 'Payroll', notifications: 'Notifications', wellness: 'Wellness',
  analytics: 'Analytics', exports: 'CSV export', public: 'Public booking', qr: 'QR check-in',
};

