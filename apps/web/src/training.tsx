import {useState} from 'react';
import {CalendarDays, Check, Dumbbell, Plus, Target, TrendingUp} from 'lucide-react';
import {Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis} from 'recharts';
import type {FitnessClass,Identity,Measurement,Workout} from '@formline/shared-types';
import {Metric} from './dashboards';
import {api} from './state';
import {dateText,Empty,ErrorState,Loading,PageHeader,Panel,Table,useData} from './ui';
import {MemberSelector,useAction} from './page-tools';
import type {Open,PageParams} from './page-tools';

type Context = {identity:Identity;params:PageParams;open:Open};

export function Progress({identity,params,open}:Context) {
  const own = !!identity.user.member_id;
  const [member,setMember] = useState(params.get('member') || '');
  const data = useData<{baseline_kg:number|null;joined_on:string;measurements:Measurement[]}>(
    own || member ? '/progress' + (own ? '' : '?member_id='+member) : null);
  const rows = data.data?.measurements ?? [];
  const weights = rows.filter(row => row.metric === 'weight').reverse();
  return <>
    <PageHeader title="Progress" caption="Review your measurements and joining baseline." actions={<>
      {!own && <MemberSelector member={member} onChange={setMember}/>}
      {(own || member) && <button className="button primary" onClick={() => open('measurement:'+member)}><Plus size={17}/>Add measurement</button>}</>}/>
    {data.error && <ErrorState error={data.error} retry={() => data.refetch()}/>}
    {!own && !member && <Panel title="Measurement history"><Empty title="Choose a member to view their progress"/></Panel>}
    {data.isLoading && <Loading/>}
    {data.data && <><div className="metric-grid">
      <Metric icon={Target} title="Joining weight" value={data.data.baseline_kg ? data.data.baseline_kg+' kg' : '—'} foot={'Joined '+dateText(data.data.joined_on)}/>
      <Metric icon={TrendingUp} tone="lilac" title="Latest logged weight" value={weights.length ? weights.at(-1)!.value+' kg' : '—'}
        foot={weights.length ? dateText(weights.at(-1)!.measured_at) : 'Awaiting first measurement'}/>
    </div>
    {weights.length > 0 && <Panel title="Weight history" caption="Recorded weight in kilograms"><div className="chart-box progress-chart">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}><AreaChart data={weights} margin={{left:4,right:22,top:12,bottom:15}}>
        <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="4 4"/>
        <XAxis dataKey="measured_at" tickFormatter={value => dateText(value)} tick={{fill:'var(--muted)',fontSize:11}}/>
        <YAxis domain={['dataMin - 1','dataMax + 1']} tick={{fill:'var(--muted)',fontSize:11}}/>
        <Tooltip labelFormatter={value => dateText(String(value))} contentStyle={{background:'var(--raised)',border:'1px solid var(--border)'}}/>
        <Area dataKey="value" name="Weight (kg)" type="monotone" isAnimationActive={false} dot stroke="#a8e64e" fill="#a8e64e35" strokeWidth={2}/>
      </AreaChart></ResponsiveContainer></div></Panel>}
    <Panel title="Measurement history">{rows.length ? <Table headers={['Measurement','Value','Source','Date']}>
      {rows.map(row => <tr key={row.id}><td className="capitalize">{row.metric.replaceAll('_',' ')}</td><td>{row.value} {row.unit}</td>
        <td>{row.source === 'measured' ? 'Measured' : 'Device estimate'}</td><td>{dateText(row.measured_at,identity.tenant?.timezone)}</td></tr>)}
    </Table> : <Empty title="No measurements yet"/>}</Panel></>}
  </>;
}

export function Workouts({identity,params,open}:Context) {
  const own = !!identity.user.member_id;
  const [member,setMember] = useState(params.get('member') || '');
  const data = useData<{sessions:Workout[];plans:Workout[]}>(own || member ? '/workouts' + (own ? '' : '?member_id='+member) : null);
  return <>
    <PageHeader title={own ? 'My workouts' : 'Workout plans'} caption="Plan training and record completed sessions." actions={<>
      {!own && <MemberSelector member={member} onChange={setMember}/>}
      {!own && member && <button className="button secondary" onClick={() => open('workout-plan:'+member)}><Plus size={16}/>Create plan</button>}
      {(own || member) && <button className="button primary" onClick={() => open('workout:'+member)}><Plus size={17}/>Log workout</button>}</>}/>
    {data.error && <ErrorState error={data.error}/>}
    {data.isLoading && <Loading/>}
    <Panel title="Training plans" caption="Programs assigned to the member">
      {data.data?.plans.length ? <div className="tile-grid">{data.data.plans.map(row => <article className="tile" key={row.id}>
        <span className="metric-icon mint"><Dumbbell size={19}/></span><h3>{row.title}</h3>
        <p>{row.sets} sets × {row.reps} reps · {row.minutes} min</p><p>{row.notes}</p></article>)}</div>
        : <Empty title={!own && !member ? 'Choose a member to view their training' : 'No workout plans assigned'}/>}
    </Panel>
    <Panel title="Workout log">{data.data?.sessions.length ? <Table headers={['Exercise','Sets × reps','Load','Duration','Logged']}>
      {data.data.sessions.map(row => <tr key={row.id}><td><strong>{row.title}</strong></td><td>{row.sets} × {row.reps}</td>
        <td>{row.load_kg} kg</td><td>{row.minutes} min</td><td>{dateText(row.created_at,identity.tenant?.timezone)}</td></tr>)}</Table>
      : <Empty title="No completed workouts"/>}</Panel>
  </>;
}

export function Classes({identity,open}:Pick<Context,'identity'|'open'>) {
  const data = useData<FitnessClass[]>('/classes');
  const action = useAction();
  const own = !!identity.user.member_id;
  return <>
    <PageHeader title="Group classes" caption="View upcoming sessions, availability, and bookings." actions={!own &&
      <button className="button primary" onClick={() => open('class')}><Plus size={17}/>Schedule class</button>}/>
    {action.feedback}{data.error && <ErrorState error={data.error}/>}
    <Panel title="Class schedule">
      {data.isLoading && <Loading/>}
      {data.data?.length ? <div className="tile-grid">{data.data.map(row => <article className="tile" key={row.id}>
        <span className="metric-icon lilac"><CalendarDays size={18}/></span><h3>{row.title}</h3>
        <p>{row.instructor} · {dateText(row.starts_at,identity.tenant?.timezone)}</p>
        <p>{row.capacity-row.booked_count} of {row.capacity} spaces available</p>
        {own && <button className={'button small '+(row.is_booked ? 'secondary' : 'primary')}
          disabled={action.waiting || (!row.is_booked && row.booked_count >= row.capacity) || Date.parse(row.starts_at)<=Date.now()}
          onClick={() => action.run(() => row.is_booked ? api.delete('/classes/'+row.id+'/booking') : api.post('/classes/'+row.id+'/booking'))}>
          {row.is_booked ? <><Check size={15}/>Cancel booking</> : 'Book class'}</button>}</article>)}</div> : data.data && <Empty title="No classes scheduled"/>}
    </Panel>
  </>;
}

