import {useState} from 'react';
import type {LucideIcon} from 'lucide-react';
import {Activity, ArrowRight, ArrowUpRight, CalendarClock, CalendarDays,
  CircleDollarSign, Clock3, Dumbbell, Flame, MapPin, ScanLine, TrendingUp, UserMinus, UserPlus, UsersRound, Utensils, Wallet} from 'lucide-react';
import {Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis} from 'recharts';
import type {Attendance, GymDashboard, Identity, MemberDashboard, Membership, NutritionSchedule, WorkoutSchedule} from '@formline/shared-types';
import RequestInbox from './membership-requests';
import {daysBefore,route} from './page-tools';
import {Avatar, Empty, ErrorState, Loading, PageHeader, Panel, Status, Table, TextLink,
  clock, dateText, minutes, money, useData} from './ui';

export type OpenAction = (action: string) => void;

export function Metric({icon: Icon, title, value, foot, tone = 'mint', to}: {
  icon: LucideIcon; title: string; value: string | number; foot: string; tone?: string; to?: string;
}) {
  const content = <><div className="metric-first"><span className={'metric-icon '+tone}><Icon size={18}/></span>
    <span>{title}</span>{to && <ArrowUpRight className="card-arrow" size={16}/>}</div><strong>{value}</strong><p>{foot}</p></>;
  return to ? <a href={'#'+to} className="metric metric-link">{content}</a> : <section className="metric">{content}</section>;
}

function Hero({name, branch, mode, open, memberAccess}: {
  name: string; branch?: string; mode: 'owner' | 'member' | 'trainer'; open: OpenAction; memberAccess: boolean;
}) {
  const copy = {owner:'Manage your members, track gym activity, and keep your day moving.',
    member:'See your training plan, log a workout, and track your progress.',
    trainer:'Manage assigned members, training plans, and class schedules.'};
  return <section className="hero">
    <div className="hero-content">
      {branch && <span className="branch-pill"><MapPin size={13}/>{branch}</span>}
      <h2>{mode === 'member' ? 'Ready to train' : 'Welcome back'}, {name.split(' ')[0]}.</h2>
      <p>{copy[mode]}</p>
      {mode === 'owner' && memberAccess && <button className="button primary" onClick={() => open('member')}>
        <UserPlus size={17}/>Add member<ArrowRight size={16}/></button>}
      {mode === 'member' && memberAccess && <a href="#attendance" className="button primary"><ScanLine size={17}/>Gym check-in<ArrowRight size={16}/></a>}
      {mode === 'trainer' && memberAccess && <a href="#workouts" className="button primary"><Dumbbell size={17}/>Training plans<ArrowRight size={16}/></a>}
    </div>
  </section>;
}

function VisitChart({data, range, previous, setRange, branch}: {
  data: GymDashboard['trend']; range: number; previous:number; setRange: (value: number) => void; branch:string;
}) {
  const total = data.reduce((sum, row) => sum + row.attendance, 0);
  return <Panel title="Attendance trend" caption="Member check-ins over time" className="chart-panel" action={
    <div className="segments" aria-label="Attendance range">{[7, 14, 30].map(value => <button key={value}
      onClick={() => setRange(value)} aria-pressed={range === value}>{value}D</button>)}</div>}>
    <div className="chart-total"><strong>{total}</strong><span>check-ins{previous !== undefined && ' · '+previous+' in the prior '+range+' days'}</span></div>
    <div className="chart-box chart-interactive" aria-label={total + ' total visits in the last ' + range + ' days'}>
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <AreaChart data={data} margin={{top:12,right:11,left:-25,bottom:0}} onClick={point => {
          if (point?.activeLabel) window.location.hash = route('attendance',{branch,starts_on:point.activeLabel,ends_on:point.activeLabel});
        }}>
          <defs><linearGradient id="visit-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#a9e64c" stopOpacity={0.32}/><stop offset="100%" stopColor="#a9e64c" stopOpacity={0.015}/>
          </linearGradient></defs>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="4 4"/>
          <XAxis dataKey="date" tickFormatter={value => dateText(value)} tickLine={false} axisLine={false} tick={{fill:'var(--quiet)',fontSize:11}} minTickGap={22} tickMargin={10}/>
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{fill:'var(--quiet)',fontSize:11}} tickCount={5}/>
          <Tooltip labelFormatter={value => dateText(String(value))} contentStyle={{background:'var(--raised)',border:'1px solid var(--border)',borderRadius:10}}/>
          <Area type="monotone" dataKey="attendance" name="Check-ins" stroke="#a8e64e" strokeWidth={2.5}
            fill="url(#visit-fill)" activeDot={{r:5}} isAnimationActive={false}/>
        </AreaChart>
      </ResponsiveContainer>
    </div>
    <div className="panel-foot"><TextLink to={route('attendance',{branch,starts_on:data[0]?.date,ends_on:data.at(-1)?.date})}>View visits in this period</TextLink></div>
  </Panel>;
}

function Expiring({items, memberProfiles, branch}: {items: Membership[]; memberProfiles:boolean;branch:string}) {
  return <Panel title="Expiring memberships" caption="Renewals due in the next 30 days"
    action={<CalendarClock size={18} className="quiet"/>} className="expiring-panel">
    {items.length ? <div className="expiring-list">{items.slice(0, 4).map(item => <a
      href={(memberProfiles ? '#members?member=' : '#memberships?member=') + encodeURIComponent(item.member_id)} key={item.id}>
      <Avatar name={item.member_name}/><div><strong>{item.member_name}</strong><small>{item.plan_name}</small></div>
      <span className={item.remaining_days < 4 ? 'expiry urgent' : 'expiry'}>{item.remaining_days ? item.remaining_days + 'd left' : 'Today'}</span>
    </a>)}</div> : <Empty title="No upcoming renewals"/>}
    <div className="panel-foot"><TextLink to={route('memberships',{branch,expiry:30})}>View all upcoming renewals</TextLink></div>
  </Panel>;
}

export function AttendanceRows({items, timezone, actions, showMember = true, memberProfiles = false}: {
  items: Attendance[]; timezone?: string; actions?: (item: Attendance) => React.ReactNode;
  showMember?: boolean; memberProfiles?: boolean;
}) {
  if (!items.length) return <Empty title="No attendance recorded"/>;
  const visits = items.map(item => ({
    item,
    date: dateText(item.check_in,timezone,!showMember),
    start: clock(item.check_in,timezone),
    end: item.check_out ? clock(item.check_out,timezone) : '—',
    duration: item.duration_seconds === null ? '—' : minutes(item.duration_seconds),
    status: item.check_out ? 'Complete' : Date.now() - Date.parse(item.check_in) > 18 * 3600000 ? 'Incomplete' : 'Inside',
  }));
  const person = (item:Attendance) => memberProfiles
    ? <a className="person profile-link" href={'#members?member='+encodeURIComponent(item.member_id)}>
      <Avatar name={item.member_name}/><strong>{item.member_name}</strong></a>
    : <div className="person"><Avatar name={item.member_name}/><strong>{item.member_name}</strong></div>;
  return <>
    <div className="attendance-table">
      <Table paginate={false} headers={[...(showMember ? ['Member'] : []),'Check-in','Check-out','Duration','Status',...(actions ? ['Actions'] : [])]}>
        {visits.map(({item,date,start,end,duration,status}) => <tr key={item.id}>
          {showMember && <td>{person(item)}</td>}
          <td>{date} <span className="cell-muted">{start}</span></td><td>{end}</td><td>{duration}</td>
          <td><Status>{status}</Status></td>{actions && <td>{actions(item)}</td>}
        </tr>)}
      </Table>
    </div>
    <div className="attendance-cards">
      {visits.map(({item,date,start,end,duration,status}) => <article className="attendance-card" key={item.id}>
        <div className="attendance-card-head">
          {showMember ? person(item) : <strong>{date}</strong>}
          <Status>{status}</Status>
        </div>
        <dl>
          <div><dt>Check-in</dt><dd>{showMember ? date + ' · ' : ''}{start}</dd></div>
          <div><dt>Check-out</dt><dd>{end}</dd></div>
          <div><dt>Duration</dt><dd>{duration}</dd></div>
        </dl>
        {actions && <div className="attendance-card-action">{actions(item)}</div>}
      </article>)}
    </div>
  </>;
}

export function GymOverview({identity, open}: {identity: Identity; open: OpenAction}) {
  const [range,setRange] = useState(7);
  const [branch,setBranch] = useState('');
  const data = useData<GymDashboard>('/dashboard?days=' + range + (branch ? '&branch=' + branch : ''), 12000);
  const branches = useData<{id: string; name: string}[]>('/branches');
  const can = (feature: string) => identity.features.includes(feature) && identity.permissions.includes(feature);
  const ownerMode = !['trainer','coach','nutrition'].includes(identity.user.role);
  const gym = identity.tenant!;
  const activeBranch = branch ? branches.data?.find(row => row.id === branch)?.name : branches.data?.length === 1 ? branches.data[0].name : undefined;
  const totals = data.data;
  const date = totals?.date;
  const currentMonth = date ? date.slice(0,7)+'-01' : undefined;
  const finance = (tab:string) => route('finance',{branch,tab,starts_on:currentMonth,ends_on:date});
  return <>
    <PageHeader title={ownerMode ? 'Overview' : 'Training overview'} caption={gym.name + ' · ' +
      new Intl.DateTimeFormat('en-GB',{weekday:'long',month:'long',day:'numeric',timeZone:gym.timezone}).format(new Date())}
      actions={<><label className="inline-filter"><MapPin size={16}/><select aria-label="Filter by branch" value={branch} onChange={e => setBranch(e.target.value)}>
        <option value="">All branches</option>{branches.data?.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>{can('attendance') && <a className="button secondary" href={'#'+route('attendance',{branch})}><CalendarDays size={16}/>Attendance</a>}</>}/>
    <Hero name={identity.user.name} branch={activeBranch} mode={ownerMode ? 'owner' : 'trainer'} open={open}
      memberAccess={ownerMode ? can('members') : can('workouts')}/>
    {data.isLoading && <Loading/>}
    {data.error && <ErrorState error={data.error} retry={() => data.refetch()}/>}
    {totals && <><div className="metric-grid">
      {can('members') && <Metric icon={UsersRound} title={ownerMode ? 'Total members' : 'Assigned members'} value={totals.members} foot={totals.active_members + ' active members'}
        to={route('members',{branch})}/>}
      {can('attendance') && <Metric icon={Activity} tone="lilac" title="Check-ins today" value={totals.checkins_today} foot={totals.inside + ' currently inside'}
        to={route('attendance',{branch,starts_on:date,ends_on:date})}/>}
      {can('finance') && <Metric icon={Wallet} tone="blue" title="Collected this month" value={money(totals.collected_month_minor,gym.currency)} foot={money(totals.collected_today_minor,gym.currency) + ' collected today'}
        to={finance('payments')}/>}
      {can('memberships') ? <Metric icon={CalendarClock} tone="sand" title="Expiring in 7 days" value={totals.expiry_counts['7']} foot={totals.expiry_counts['0'] + ' due today'}
        to={route('memberships',{branch,expiry:7})}/> :
        can('attendance') && <Metric icon={Clock3} tone="sand" title="Average visit" value={minutes(totals.average_seconds)} foot="Confirmed visits"
          to={route('attendance',{branch,status:'complete'})}/>}
      {can('members') && <Metric icon={UserPlus} title="Joined this month" value={totals.new_members_month} foot={totals.new_members_today+' joined today'}
        to={route('members',{branch,joined_from:currentMonth,joined_through:date})}/>}
      {can('members') && can('attendance') && <Metric icon={UserMinus} tone="sand" title="Members to follow up" value={totals.members_without_visits ?? '—'}
        foot="Active or trial · no visits in 14 days" to={route('members',{branch,engagement:'no-visit-14'})}/>}
      {can('attendance') && !can('finance') && <Metric icon={ScanLine} tone="blue" title="Currently inside" value={totals.inside} foot="Open gym sessions"
        to={route('attendance',{branch,status:'inside'})}/>}
      {can('finance') && <Metric icon={CircleDollarSign} tone="lilac" title="Expenses this month" value={money(totals.costs_month_minor,gym.currency)}
        foot="Recorded operating costs" to={finance('expenses')}/>}
      {can('finance') && <Metric icon={TrendingUp} tone="blue" title="Cash surplus this month" value={money(totals.collected_month_minor-totals.costs_month_minor,gym.currency)}
        foot="Collections less expenses" to={finance('summary')}/>}
    </div>
    </>}
    {identity.user.role === 'owner' && can('members') && can('memberships') && identity.features.includes('public') &&
      <RequestInbox branches={branches.data ?? []} timezone={gym.timezone}/>}
    {totals && <>
    {(can('attendance') || can('memberships')) && <div className="dashboard-grid">
      {can('attendance') && <VisitChart data={totals.trend} range={range} previous={totals.previous_visits} setRange={setRange} branch={branch}/>}
      {can('memberships') && <Expiring items={totals.expiring} memberProfiles={can('members')} branch={branch}/>}
    </div>}
    {can('classes') && <Panel title="Upcoming classes" action={<TextLink to={route('classes',{branch})}>Class schedule</TextLink>}>
      {totals.upcoming_classes.length ? <div className="expiring-list">{totals.upcoming_classes.map(item =>
        <a key={item.id} href={'#'+route('classes',{branch,class:item.id})}>
          <span className="metric-icon lilac"><CalendarDays size={17}/></span><div><strong>{item.title}</strong>
            <small>{dateText(item.starts_at,gym.timezone)} · {clock(item.starts_at,gym.timezone)} · {item.instructor}</small></div>
          <span>{item.booked_count}/{item.capacity} booked</span>
        </a>)}</div> : <Empty title="No upcoming classes"/>}
    </Panel>}
    {can('attendance') && <Panel title="Recent attendance" caption="Latest sessions in your workspace" action={<TextLink to={route('attendance',{branch})}>View attendance</TextLink>}>
      <AttendanceRows items={totals.recent_sessions} timezone={gym.timezone} memberProfiles={can('members')}/>
    </Panel>}
    </>}
  </>;
}

export function MemberOverview({identity, open}: {identity: Identity; open: OpenAction}) {
  const data = useData<MemberDashboard>('/dashboard', 12000);
  const gym = identity.tenant!;
  const allowed = (feature: string) => identity.features.includes(feature) && identity.permissions.includes(feature);
  const details = data.data;
  const meals = useData<NutritionSchedule>(allowed('nutrition') ? '/nutrition/schedule?days=1' : null);
  const training = useData<WorkoutSchedule>(allowed('workouts') ? '/workouts/schedule?days=1' : null);
  const programs = details?.workout_programs ?? [];
  const current = details?.weights.at(-1);
  return <>
    <PageHeader title="My fitness" caption={gym.name + ' · Member workspace'}/>
    <Hero name={identity.user.name} branch={gym.name} mode="member" open={open} memberAccess={allowed('attendance')}/>
    {data.isLoading && <Loading/>}{data.error && <ErrorState error={data.error} retry={() => data.refetch()}/>}
    {details && <>
      <div className="metric-grid">
        {allowed('memberships') && <Metric icon={CalendarClock} title="Membership remaining"
          value={details.membership?.status === 'scheduled' ? 'Starts ' + dateText(details.membership.starts_on) :
            details.membership ? details.membership.remaining_days + ' days' : '—'}
          foot={details.membership ? details.membership.plan_name + ' · ' + details.membership.status : 'No active membership'} to="memberships"/>}
        {allowed('attendance') && <Metric icon={Clock3} tone="lilac" title="Time at the gym" value={minutes(details.total_seconds)} foot={details.visits + ' recorded visits'}
          to={route('attendance',{status:'complete'})}/>}
        {allowed('attendance') && <Metric icon={Flame} tone="sand" title="Attendance streak" value={details.streak + ' days'} foot="Consecutive training days" to="attendance"/>}
        {allowed('progress') && <Metric icon={TrendingUp} tone="blue" title="Last recorded weight"
          value={current ? current.value + ' kg' : '—'} foot={current ? 'Recorded ' + dateText(current.measured_at,gym.timezone) : 'Add your first measurement'} to="progress?metric=weight"/>}
        {allowed('workouts') && <Metric icon={Dumbbell} title="Workouts in 7 days" value={details.workouts_week ?? '—'} foot={details.workout_count + ' logged in total'} to="workouts?tab=history"/>}
        {allowed('workouts') && <Metric icon={Dumbbell} title="Today’s workouts" value={training.data ? training.data.completed+' / '+training.data.total : '—'}
          foot={training.data ? training.data.remaining+' remaining today' : 'View your schedule'} to="workouts?tab=schedule"/>}
        {allowed('nutrition') && <Metric icon={Utensils} title="Today’s meals" value={meals.data?.days[0]?.plan?.meals.length ?? '—'}
          foot={meals.data?.days[0]?.plan ? meals.data.completed+' completed · '+meals.data.remaining+' remaining' : 'Open nutrition schedule'} to="nutrition"/>}
        {allowed('classes') && <Metric icon={CalendarDays} tone="lilac" title="Upcoming class bookings" value={details.upcoming_class_bookings ?? '—'}
          foot="Review or cancel bookings" to="classes?status=mine"/>}
      </div>
      <div className="dashboard-grid">
        {allowed('workouts') && <Panel title="Your training plan" caption={details.workout_count + ' workouts logged'} action={<TextLink to="workouts">Open workouts</TextLink>}>
          {programs.map(plan => <a className="feature-row record-link" href={'#'+route('workouts',{tab:'member',program:plan.id})} key={plan.id}>
            <span className="metric-icon mint"><Dumbbell size={18}/></span><div><strong>{plan.title}</strong>
              <p>{plan.focus} · {plan.exercises.length} exercises</p></div><ArrowRight size={16}/></a>)}
          {details.workout_plans.map(plan => <a className="feature-row record-link" href="#workouts" key={plan.id}><span className="metric-icon mint"><Dumbbell size={18}/></span>
            <div><strong>{plan.title}</strong><p>{plan.sets} sets × {plan.reps} reps · {plan.minutes} min</p></div><ArrowRight size={16}/></a>)}
          {!programs.length && !details.workout_plans.length && <Empty title="No workout plan assigned"/>}
        </Panel>}
        {allowed('memberships') && <Panel title="My membership" caption={'Joined ' + dateText(details.member.joined_on)} action={<TextLink to="memberships">Membership history</TextLink>}>
          {details.membership ? <a className="feature-row record-link" href="#memberships"><CalendarDays size={22}/><div><strong>{details.membership.plan_name}</strong>
            <p>{details.membership.status === 'scheduled' ? 'Starts ' + dateText(details.membership.starts_on) + ' · ' : ''}Valid until {dateText(details.membership.ends_on)}</p></div><Status>{details.membership.status}</Status></a> : <Empty title="No active plan"/>}
        </Panel>}
      </div>
      {allowed('attendance') && <Panel title="Recent sessions" action={<TextLink to="attendance">All visits</TextLink>}>
        <AttendanceRows items={details.recent_sessions} timezone={gym.timezone}/>
      </Panel>}
    </>}
  </>;
}

