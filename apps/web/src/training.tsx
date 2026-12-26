import {useEffect,useState} from 'react';
import {CalendarDays, Check, Plus, Target, TrendingUp} from 'lucide-react';
import {Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis} from 'recharts';
import type {FitnessClass,Identity,Measurement} from '@formline/shared-types';
import {Metric} from './dashboards';
import {api,downloadTable} from './state';
import {clock,dateText,Dialog,DownloadButton,Empty,ErrorState,FormDialog,Loading,PageHeader,Panel,Status,Table,TextLink,useData} from './ui';
import {BranchFilter,changeFilters,daysBefore,localDate,MemberSelector,route,useAction} from './page-tools';
import type {Open,PageParams} from './page-tools';
import {ClassCountdown,classWindow} from './class-tools';
import {PaginatedList} from './pagination';

type Context = {identity:Identity;params:PageParams;open:Open};

export function Progress({identity,params,open}:Context) {
  const own = !!identity.user.member_id;
  const member = params.get('member') || '';
  const metric = params.get('metric') || '';
  const windowDays = Number(params.get('days') ?? 0);
  const data = useData<{baseline_kg:number|null;joined_on:string;measurements:Measurement[]}>(
    own || member ? '/progress' + (own ? '' : '?member_id='+member) : null);
  useEffect(() => {
    if (params.get('show') === 'history' && data.data) document.getElementById('measurement-history')?.scrollIntoView({block:'start'});
  },[params,data.data]);
  const rows = data.data?.measurements ?? [];
  const cutoff = windowDays > 0 ? daysBefore(localDate(identity.tenant?.timezone),windowDays-1) : '';
  const inPeriod = (row:Measurement) => !cutoff || localDate(identity.tenant?.timezone,new Date(row.measured_at)) >= cutoff;
  const filtered = rows.filter(row => (!metric || row.metric === metric) && inPeriod(row));
  const weights = rows.filter(row => row.metric === 'weight').reverse();
  const weightSeries = weights.filter(inPeriod);
  const difference = weights.length > 1 ? +(weights.at(-1)!.value-(data.data?.baseline_kg ?? weights[0].value)).toFixed(2) : null;
  const history = route('progress',{member,metric:'weight',days:windowDays || undefined,show:'history'});
  return <>
    <PageHeader title="Progress" caption="Review your measurements and joining baseline." actions={<>
      {!own && <MemberSelector member={member} onChange={value => changeFilters('progress',params,{member:value})}/>}
      {(own || member) && <button className="button primary" onClick={() => open('measurement:'+member)}><Plus size={17}/>Add measurement</button>}</>}/>
    {data.error && <ErrorState error={data.error} retry={() => data.refetch()}/>}
    {!own && !member && <Panel title="Measurement history"><Empty title="Choose a member to view their progress"/></Panel>}
    {data.isLoading && <Loading/>}
    {data.data && <><div className="metric-grid">
      <Metric icon={Target} title="Joining weight" value={data.data.baseline_kg ? data.data.baseline_kg+' kg' : '—'} foot={'Joined '+dateText(data.data.joined_on)} to={history}/>
      <Metric icon={TrendingUp} tone="lilac" title="Latest logged weight" value={weights.length ? weights.at(-1)!.value+' kg' : '—'}
        foot={weights.length ? dateText(weights.at(-1)!.measured_at) : 'Awaiting first measurement'} to={history}/>
      <Metric icon={TrendingUp} tone="blue" title="Weight change" value={difference === null ? '—' : (difference > 0 ? '+' : '')+difference+' kg'}
        foot={data.data.baseline_kg ? 'Since joining weight' : 'Since first measurement'} to={history}/>
    </div>
    {weightSeries.length > 0 && <Panel title="Weight history" caption="Recorded weight in kilograms" action={<TextLink to={history}>Weight records</TextLink>}>
      <div className="chart-box progress-chart">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}><AreaChart data={weightSeries} margin={{left:4,right:22,top:12,bottom:15}}>
        <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="4 4"/>
        <XAxis dataKey="measured_at" tickFormatter={value => dateText(value)} tick={{fill:'var(--muted)',fontSize:11}}/>
        <YAxis domain={['dataMin - 1','dataMax + 1']} tick={{fill:'var(--muted)',fontSize:11}}/>
        <Tooltip labelFormatter={value => dateText(String(value))} contentStyle={{background:'var(--raised)',border:'1px solid var(--border)'}}/>
        <Area dataKey="value" name="Weight (kg)" type="monotone" isAnimationActive={false} dot stroke="#a8e64e" fill="#a8e64e35" strokeWidth={2}/>
      </AreaChart></ResponsiveContainer></div></Panel>}
    <div id="measurement-history" className="scroll-target"><Panel title="Measurement history"
      action={!!filtered.length && (own || identity.features.includes('exports') && identity.permissions.includes('exports')) &&
        <DownloadButton onClick={() => downloadTable('measurements.csv',['Measurement','Value','Unit','Source','Measured at'],
          filtered.map(row => [row.metric,row.value,row.unit,row.source,row.measured_at]))}>Export measurements</DownloadButton>}>
      <div className="filter-bar">
        <label>Measurement<select value={metric} onChange={event => changeFilters('progress',params,{metric:event.target.value})}>
          <option value="">All measurements</option>{[...new Set(['weight',...rows.map(row => row.metric)])].sort().map(value =>
            <option key={value} value={value}>{value.replaceAll('_',' ')}</option>)}</select></label>
        <label>Period<select value={windowDays} onChange={event => changeFilters('progress',params,{days:event.target.value})}>
          <option value={0}>All time</option>{[7,30,90].map(days => <option key={days} value={days}>Last {days} days</option>)}</select></label>
      </div>
      {filtered.length ? <Table label="Measurement history" pageKey={JSON.stringify([member,metric,windowDays])} headers={['Measurement','Value','Source','Date']}>
      {filtered.map(row => <tr key={row.id}><td className="capitalize">{row.metric.replaceAll('_',' ')}</td><td>{row.value} {row.unit}</td>
        <td>{row.source === 'measured' ? 'Measured' : 'Device estimate'}</td><td>{dateText(row.measured_at,identity.tenant?.timezone)}</td></tr>)}
    </Table> : <Empty title="No measurements in this view"/>}</Panel></div></>}
  </>;
}

export function Classes({identity,open,params}:Context) {
  const data = useData<FitnessClass[]>('/classes');
  const action = useAction();
  const own = !!identity.user.member_id;
  const [search,setSearch] = useState('');
  const [now,setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()),1_000);
    return () => clearInterval(timer);
  },[]);
  const [scheduleChange,setScheduleChange] = useState<{row:FitnessClass;kind:'edit'|'cancel'}>();
  const branch = params.get('branch') || '';
  const status = params.get('status') || 'upcoming';
  const selected = data.data?.find(row => row.id === params.get('class'));
  const roster = useData<{id:string;name:string;invited:boolean;booked:boolean}[]>(selected && !own ? '/classes/'+selected.id+'/roster' : null);
  const timezone = identity.tenant?.timezone;
  const isPast = (row:FitnessClass) => classWindow(row).end <= now;
  const isUpcoming = (row:FitnessClass) => !row.cancelled_at && classWindow(row).start > now;
  const isLive = (row:FitnessClass) => !row.cancelled_at && !isUpcoming(row) && !isPast(row);
  const details = (row:FitnessClass) => row.cancelled_at ? 'Cancelled' :
    (row.is_booked ? 'Booked · ' : '')+(row.capacity-row.booked_count)+' of '+row.capacity+' spaces available';
  const filtered = data.data?.filter(row => (!branch || row.branch_id === branch) &&
    (row.title+' '+row.instructor).toLowerCase().includes(search.trim().toLowerCase()) &&
    (status === 'all' || status === 'mine' && row.is_booked || status === 'cancelled' && !!row.cancelled_at ||
      status === 'past' && !row.cancelled_at && isPast(row) || status === 'live' && isLive(row) ||
      status === 'upcoming' && (isUpcoming(row) || isLive(row)) ||
      status === 'available' && isUpcoming(row) && row.booked_count < row.capacity));
  function booking(row:FitnessClass) {
    return <button className={'button small '+(row.is_booked ? 'secondary' : 'primary')}
      disabled={action.waiting || (!row.is_booked && row.booked_count >= row.capacity) || !isUpcoming(row)}
      onClick={() => action.run(() => row.is_booked ? api.delete('/classes/'+row.id+'/booking') : api.post('/classes/'+row.id+'/booking'),
        row.is_booked ? 'Booking cancelled' : 'Class booked')}>
      {row.is_booked ? <><Check size={15}/>Cancel booking</> : 'Book class'}</button>;
  }
  return <>
    <PageHeader title="Group classes" caption="View upcoming sessions, availability, and bookings." actions={!own &&
      <button className="button primary" onClick={() => open('class')}><Plus size={17}/>Schedule class</button>}/>
    {!selected && action.feedback}{data.error && <ErrorState error={data.error}/>}
    <Panel title="Class schedule">
      <div className="filter-bar">
        <label>Search classes<input value={search} placeholder="Class or instructor" onChange={event => setSearch(event.target.value)}/></label>
        <BranchFilter value={branch} onChange={value => changeFilters('classes',params,{branch:value,class:null})}/>
        <label>Availability<select value={status} onChange={event => changeFilters('classes',params,{status:event.target.value,class:null})}>
          <option value="upcoming">Upcoming and live</option><option value="live">Happening now</option>
          <option value="available">Spaces available</option>{own && <option value="mine">My bookings</option>}
          <option value="past">Past classes</option><option value="cancelled">Cancelled</option><option value="all">All classes</option>
        </select></label>
      </div>
      {data.isLoading && <Loading/>}
      {filtered?.length ? <PaginatedList key={JSON.stringify([branch,status,search])} items={filtered} label="Classes" pageSize={9}>
        {items => <div className="tile-grid">{items.map(row => <article className="tile workout-tile" key={row.id}>
        <a className="workout-card-link" href={'#'+route('classes',{branch,status,class:row.id})}>
          <span className="metric-icon lilac"><CalendarDays size={18}/></span><h3>{row.title}</h3>
          <p>{row.instructor} · {dateText(row.starts_at,timezone)} · {clock(row.starts_at,timezone)}</p>
          <p>{details(row)}{row.private ? ' · Invite only' : ''}</p>
        </a><div className="row-actions"><ClassCountdown row={row} current={now}/>{own && isUpcoming(row) && booking(row)}</div>
        </article>)}</div>}</PaginatedList> : data.data && <Empty title="No matching classes"/>}
    </Panel>
    {selected && !scheduleChange && <Dialog title={selected.title} onClose={() => changeFilters('classes',params,{class:null})}>
      <div className="dialog-form"><p>{selected.instructor} · {dateText(selected.starts_at,timezone,true)} · {clock(selected.starts_at,timezone)}</p>
        <p>{details(selected)}</p>
        <div className="row-actions"><ClassCountdown row={selected} current={now}/><Status>{selected.duration_minutes ?? 60} min</Status>
          {selected.private && <Status>Invite only</Status>}</div>
        {!own && <details className="class-roster"><summary>Member roster</summary>
          {roster.isLoading && <Loading/>}{roster.error && <ErrorState error={roster.error}/>}
          {roster.data?.length ? <PaginatedList key={selected.id} items={roster.data} label="Class roster">
            {items => <ul className="exercise-log">{items.map(member => <li key={member.id}>
              {member.name} · {member.booked ? member.invited ? 'Reserved' : 'Booked' : 'Released seat'}</li>)}</ul>}</PaginatedList> :
            roster.data && <p className="quiet">No members in your roster.</p>}
        </details>}
        {selected.cancellation_reason && <p>{selected.cancellation_reason}</p>}{action.feedback}
        {isUpcoming(selected) && <div className="dialog-actions">{own ? booking(selected) : <>
          <button className="button secondary" onClick={() => setScheduleChange({row:selected,kind:'edit'})}>Edit schedule</button>
          <button className="button danger" onClick={() => setScheduleChange({row:selected,kind:'cancel'})}>Cancel class</button>
        </>}</div>}
      </div>
    </Dialog>}
    {scheduleChange && <ClassScheduleForm {...scheduleChange} close={() => setScheduleChange(undefined)}/>}
  </>;
}

function ClassScheduleForm({row,kind,close}: {row:FitnessClass;kind:'edit'|'cancel';close:()=>void}) {
  const time = new Date(row.starts_at);
  const timeInput = new Date(time.getTime()-time.getTimezoneOffset()*60_000).toISOString().slice(0,16);
  const cancelling = kind === 'cancel';
  return <FormDialog title={cancelling ? 'Cancel '+row.title : 'Edit class schedule'} submit={cancelling ? 'Cancel class' : 'Save schedule'}
    onClose={close} fields={cancelling ? [
      {name:'reason',label:'Reason for cancellation',type:'textarea',hint:'Members with bookings can see this reason in their class history.'},
    ] : [
      {name:'title',label:'Class name',initial:row.title},
      {name:'instructor',label:'Instructor',initial:row.instructor},
      {name:'starts_at',label:'Start time in your local timezone',type:'datetime-local',initial:timeInput},
      {name:'capacity',label:'Capacity',type:'number',min:Math.max(1,row.booked_count),max:500,initial:row.capacity},
      {name:'duration_minutes',label:'Duration (minutes)',type:'number',min:5,max:480,initial:row.duration_minutes ?? 60},
      {name:'reminder_minutes',label:'Reminder (minutes before)',type:'number',min:0,max:1440,initial:row.reminder_minutes ?? 30,
        hint:'Enter 0 to turn off the scheduled inbox reminder.'},
    ]} onSave={values => cancelling ? api.post('/classes/'+row.id+'/cancel',{...values,version:row.version}) :
      api.patch('/classes/'+row.id,{...values,version:row.version})}/>;
}

