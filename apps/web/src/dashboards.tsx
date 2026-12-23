import {useState} from 'react';
import type {LucideIcon} from 'lucide-react';
import {Activity, ArrowDownRight, ArrowRight, ArrowUpRight, CalendarClock, CalendarDays,
  CircleDollarSign, Clock3, Dumbbell, Flame, MapPin, ScanLine, TrendingUp, UserPlus, UsersRound, Wallet} from 'lucide-react';
import {Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis} from 'recharts';
import type {Attendance, GymDashboard, Identity, MemberDashboard, Membership} from '@formline/shared-types';
import RequestInbox from './membership-requests';
import {Avatar, Empty, ErrorState, Loading, PageHeader, Panel, Status, Table, TextLink,
  clock, dateText, minutes, money, useData} from './ui';

export type OpenAction = (action: string) => void;

export function Metric({icon: Icon, title, value, foot, tone = 'mint'}: {
  icon: LucideIcon; title: string; value: string | number; foot: string; tone?: string;
}) {
  return <section className="metric"><div className="metric-first"><span className={'metric-icon '+tone}><Icon size={18}/></span>
    <span>{title}</span></div><strong>{value}</strong><p>{foot}</p></section>;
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

function VisitChart({data, range, setRange}: {data: GymDashboard['trend']; range: number; setRange: (value: number) => void}) {
  const total = data.reduce((sum, row) => sum + row.attendance, 0);
  return <Panel title="Attendance trend" caption="Member check-ins over time" className="chart-panel" action={
    <div className="segments" aria-label="Attendance range">{[7, 14, 30].map(value => <button key={value}
      onClick={() => setRange(value)} aria-pressed={range === value}>{value}D</button>)}</div>}>
    <div className="chart-total"><strong>{total}</strong><span>check-ins</span></div>
    <div className="chart-box" role="img" aria-label={total + ' total visits in the last ' + range + ' days'}>
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <AreaChart data={data} margin={{top:12,right:11,left:-25,bottom:0}}>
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
  </Panel>;
}

function Expiring({items, memberProfiles}: {items: Membership[]; memberProfiles:boolean}) {
  return <Panel title="Expiring memberships" caption="Renewals due in the next 30 days"
    action={<CalendarClock size={18} className="quiet"/>} className="expiring-panel">
    {items.length ? <div className="expiring-list">{items.slice(0, 4).map(item => <a
      href={(memberProfiles ? '#members?member=' : '#memberships?member=') + encodeURIComponent(item.member_id)} key={item.id}>
      <Avatar name={item.member_name}/><div><strong>{item.member_name}</strong><small>{item.plan_name}</small></div>
      <span className={item.remaining_days < 4 ? 'expiry urgent' : 'expiry'}>{item.remaining_days ? item.remaining_days + 'd left' : 'Today'}</span>
    </a>)}</div> : <Empty title="No upcoming renewals"/>}
    <div className="panel-foot"><TextLink to="memberships">View memberships</TextLink></div>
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
      <Table headers={[...(showMember ? ['Member'] : []),'Check-in','Check-out','Duration','Status',...(actions ? ['Actions'] : [])]}>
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
  const activeBranch = branches.data?.find(row => row.id === branch)?.name ?? branches.data?.[0]?.name;
  return <>
    <PageHeader title={ownerMode ? 'Overview' : 'Training overview'} caption={gym.name + ' · ' +
      new Intl.DateTimeFormat('en-GB',{weekday:'long',month:'long',day:'numeric',timeZone:gym.timezone}).format(new Date())}
      actions={<><label className="inline-filter"><MapPin size={16}/><select aria-label="Filter by branch" value={branch} onChange={e => setBranch(e.target.value)}>
        <option value="">All branches</option>{branches.data?.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>{can('attendance') && <a className="button secondary" href="#attendance"><CalendarDays size={16}/>Attendance</a>}</>}/>
    <Hero name={identity.user.name} branch={activeBranch} mode={ownerMode ? 'owner' : 'trainer'} open={open}
      memberAccess={ownerMode ? can('members') : can('workouts')}/>
    {identity.user.role === 'owner' && can('members') && can('memberships') && identity.features.includes('public') &&
      <RequestInbox branches={branches.data ?? []} timezone={gym.timezone}/>}
    {data.isLoading && <Loading/>}
    {data.error && <ErrorState error={data.error} retry={() => data.refetch()}/>}
    {data.data && <><div className="metric-grid">
      {can('members') && <Metric icon={UsersRound} title={ownerMode ? 'Total members' : 'Assigned members'} value={data.data.members} foot={data.data.active_members + ' active members'}/>}
      {can('attendance') && <Metric icon={Activity} tone="lilac" title="Check-ins today" value={data.data.checkins_today} foot={data.data.inside + ' currently inside'}/>}
      {can('finance') && <Metric icon={Wallet} tone="blue" title="Collected this month" value={money(data.data.collected_month_minor,gym.currency)} foot={money(data.data.collected_today_minor,gym.currency) + ' collected today'}/>}
      {can('memberships') ? <Metric icon={CalendarClock} tone="sand" title="Expiring in 7 days" value={data.data.expiry_counts['7']} foot={data.data.expiry_counts['0'] + ' due today'}/> :
        can('attendance') && <Metric icon={Clock3} tone="sand" title="Average visit" value={minutes(data.data.average_seconds)} foot="Confirmed visits"/>}
    </div>
    {(can('attendance') || can('memberships')) && <div className="dashboard-grid">
      {can('attendance') && <VisitChart data={data.data.trend} range={range} setRange={setRange}/>}
      {can('memberships') && <Expiring items={data.data.expiring} memberProfiles={can('members')}/>}
    </div>}
    {can('attendance') && <Panel title="Recent attendance" caption="Latest sessions in your workspace" action={<TextLink to="attendance">View attendance</TextLink>}>
      <AttendanceRows items={data.data.recent_sessions} timezone={gym.timezone} memberProfiles={can('members')}/>
    </Panel>}
    </>}
  </>;
}

export function MemberOverview({identity, open}: {identity: Identity; open: OpenAction}) {
  const data = useData<MemberDashboard>('/dashboard', 12000);
  const gym = identity.tenant!;
  const allowed = (feature: string) => identity.features.includes(feature);
  const details = data.data;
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
          foot={details.membership ? details.membership.plan_name + ' · ' + details.membership.status : 'No active membership'}/>}
        {allowed('attendance') && <Metric icon={Clock3} tone="lilac" title="Time at the gym" value={minutes(details.total_seconds)} foot={details.visits + ' recorded visits'}/>}
        {allowed('attendance') && <Metric icon={Flame} tone="sand" title="Attendance streak" value={details.streak + ' days'} foot="Consecutive training days"/>}
        {allowed('progress') && <Metric icon={TrendingUp} tone="blue" title="Last recorded weight"
          value={current ? current.value + ' kg' : '—'} foot={current ? 'Recorded ' + dateText(current.measured_at,gym.timezone) : 'Add your first measurement'}/>}
      </div>
      <div className="dashboard-grid">
        {allowed('workouts') && <Panel title="Your training plan" caption={details.workout_count + ' workouts logged'} action={<TextLink to="workouts">Open workouts</TextLink>}>
          {details.workout_plans.length ? details.workout_plans.map(plan => <div className="feature-row" key={plan.id}><span className="metric-icon mint"><Dumbbell size={18}/></span>
            <div><strong>{plan.title}</strong><p>{plan.sets} sets × {plan.reps} reps · {plan.minutes} min</p><p>{plan.notes}</p></div></div>) : <Empty title="No workout plan assigned"/>}
        </Panel>}
        {allowed('memberships') && <Panel title="My membership" caption={'Joined ' + dateText(details.member.joined_on)}>
          {details.membership ? <div className="feature-row"><CalendarDays size={22}/><div><strong>{details.membership.plan_name}</strong>
            <p>{details.membership.status === 'scheduled' ? 'Starts ' + dateText(details.membership.starts_on) + ' · ' : ''}Valid until {dateText(details.membership.ends_on)}</p></div><Status>{details.membership.status}</Status></div> : <Empty title="No active plan"/>}
        </Panel>}
      </div>
      {allowed('attendance') && <Panel title="Recent sessions" action={<TextLink to="attendance">All visits</TextLink>}>
        <AttendanceRows items={details.recent_sessions} timezone={gym.timezone}/>
      </Panel>}
    </>}
  </>;
}

