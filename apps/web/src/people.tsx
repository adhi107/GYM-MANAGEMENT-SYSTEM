import {useEffect, useState} from 'react';
import {ArrowRight, CalendarDays, LogIn, LogOut, Plus, ScanLine, Search, Upload} from 'lucide-react';
import type {Attendance, Identity, Member, Membership} from '@formline/shared-types';
import {AttendanceRows} from './dashboards';
import {api, download} from './state';
import {Avatar, dateText, Dialog, DownloadButton, Empty, ErrorState, Loading, money, PageHeader, Panel, Status, Table, useData} from './ui';
import {choices, useAction} from './page-tools';
import type {Branch,List,Open,PageParams,Plan} from './page-tools';
import {MemberProfile} from './member-profile';

type MemberPageProps = {params:PageParams;open:Open;identity:Identity};

export function Members(props: MemberPageProps) {
  const memberId = props.params.get('member');
  return memberId ? <MemberProfile key={memberId} id={memberId} identity={props.identity} open={props.open}/>
    : <MemberDirectory {...props}/>;
}

function MemberDirectory({params,open,identity}: MemberPageProps) {
  const [query,setQuery] = useState(params.get('q') || '');
  const [search,setSearch] = useState(query);
  const [status,setStatus] = useState('');
  const [offset,setOffset] = useState(0);
  const [importing,setImporting] = useState(false);
  const [file,setFile] = useState<File>();
  const [imported,setImported] = useState<{imported:number;rejected:{row:number;message:string}[]}>();
  const action = useAction();
  const coach = ['trainer','coach','nutrition'].includes(identity.user.role);
  useEffect(() => {setQuery(params.get('q') || '');},[params]);
  useEffect(() => {const timer = setTimeout(() => {setSearch(query);setOffset(0);},220);return () => clearTimeout(timer);},[query]);
  const data = useData<List<Member>>('/members?' + new URLSearchParams({q:search,offset:String(offset),limit:'15',...(status ? {status} : {})}));
  return <>
    <PageHeader title={coach ? 'Assigned members' : 'Members'} caption="Manage member profiles and training relationships." actions={<>
      {identity.features.includes('exports') && identity.permissions.includes('exports') && <DownloadButton onClick={() =>
        action.run(async () => download(await api.blob('/members/export'),'members.csv'),'')}>Export CSV</DownloadButton>}
      {!coach && <button className="button secondary" onClick={() => {setImporting(true);setFile(undefined);setImported(undefined);}}><Upload size={16}/>Import CSV</button>}
      {!coach && <button className="button primary" onClick={() => open('member')}><Plus size={17}/>Add member</button>}</>}/>
    {action.feedback}
    <Panel title="Member directory" caption={data.data ? data.data.total + ' members' : undefined} action={<div className="table-controls">
      <label className="search-input"><Search size={16}/><input aria-label="Search members" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search members…"/></label>
      <select aria-label="Member status" value={status} onChange={e => {setStatus(e.target.value);setOffset(0);}}><option value="">All statuses</option>
        {choices(['active','inactive','suspended','trial']).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
    </div>}>
      {data.isLoading && <Loading/>}{data.error && <ErrorState error={data.error} retry={() => data.refetch()}/>}
      {data.data?.items.length ? <Table headers={['Member','Contact','Joined','Status','']}>
        {data.data.items.map(row => <tr key={row.id}><td><a className="person profile-link" href={'#members?member='+encodeURIComponent(row.id)}>
          <Avatar name={row.name}/><strong>{row.name}</strong></a></td>
          <td>{row.email || row.phone || '—'}</td><td>{dateText(row.joined_on)}</td><td><Status>{row.status}</Status></td>
          <td><a className="button secondary small" href={'#members?member='+encodeURIComponent(row.id)} aria-label={'View profile for '+row.name}>View profile<ArrowRight size={14}/></a></td></tr>)}
      </Table> : data.data && <Empty title="No matching members">Change your filters or register a member.</Empty>}
      {data.data && data.data.total > 15 && <div className="pager"><span>{offset + 1}–{Math.min(offset + 15,data.data.total)} of {data.data.total}</span>
        <button className="button secondary small" disabled={!offset} onClick={() => setOffset(offset-15)}>Previous</button>
        <button className="button secondary small" disabled={offset+15 >= data.data.total} onClick={() => setOffset(offset+15)}>Next</button></div>}
    </Panel>
    {importing && <Dialog title="Import members" onClose={() => setImporting(false)}><div className="dialog-form">
      <p>Upload a CSV with a name column and optional email, phone, branch_id and joined_on columns. Use YYYY-MM-DD for dates.</p>
      <label>CSV file<input type="file" accept=".csv,text/csv" onChange={e => {setFile(e.target.files?.[0]);setImported(undefined);}}/></label>
      <button className="button primary" disabled={!file || action.waiting || !!imported} onClick={() => action.run(async () => {
        if (file!.size > 500000) throw new Error('Upload a CSV under 500 KB.');
        setImported(await api.post('/members/import',{csv_text:await file!.text()}));
      },'')}>Import members</button>
      {action.feedback}{imported && <div role="status"><strong>{imported.imported} imported · {imported.rejected.length} rejected</strong>
        {imported.rejected.map(row => <p key={row.row}>Row {row.row} · {row.message}</p>)}</div>}
    </div></Dialog>}
  </>;
}

export function Memberships({params,open,identity}: {params:PageParams;open:Open;identity:Identity}) {
  const own = !!identity.user.member_id;
  const profiles = identity.features.includes('members') && identity.permissions.includes('members');
  const member = params.get('member');
  const terms = useData<Membership[]>('/memberships' + (member ? '?member_id='+encodeURIComponent(member) : ''));
  const plans = useData<Plan[]>('/membership-plans');
  const [checkout,setCheckout] = useState<{order_id:string;provider:string;amount_minor:number} | null>(null);
  const action = useAction();
  return <>
    <PageHeader title={own ? 'My membership' : 'Memberships'} caption={own ? 'View your plan and membership history.' : 'Create plans, assign memberships, and manage renewals.'}
      actions={!own && <><button className="button secondary" onClick={() => open('plan')}><Plus size={16}/>Create plan</button>
        <button className="button primary" onClick={() => open('membership' + (member ? ':'+member : ''))}><Plus size={17}/>Assign membership</button></>}/>
    {action.feedback}{terms.error && <ErrorState error={terms.error}/>}
    <Panel title="Membership history" action={member && <a className="text-link" href="#memberships">Clear member filter</a>}>
      {terms.isLoading && <Loading/>}
      {terms.data?.length ? <Table headers={['Member','Plan','Start date','Expiry','Status',...(own ? [] : ['Actions'])]}>
        {terms.data.map(row => <tr key={row.id}><td>{profiles ? <a className="person profile-link" href={'#members?member='+encodeURIComponent(row.member_id)}>
          <Avatar name={row.member_name}/><strong>{row.member_name}</strong></a>
          : <div className="person"><Avatar name={row.member_name}/><strong>{row.member_name}</strong></div>}</td>
          <td>{row.plan_name}</td><td>{dateText(row.starts_on)}</td><td>{dateText(row.ends_on)}</td><td><Status>{row.status}</Status></td>
          {!own && <td>{row.status === 'active' ? <button className="button secondary small" onClick={() => open('freeze:'+row.member_id+':'+row.id)}>Freeze</button> : '—'}</td>}</tr>)}
      </Table> : terms.data && <Empty title="No membership records"/>}
    </Panel>
    <Panel title="Membership plans" caption="Available packages at your gym">
      {plans.error && <ErrorState error={plans.error}/>}
      {plans.data?.length ? <div className="tile-grid">{plans.data.map(plan => <article key={plan.id} className="tile">
        <span className="metric-icon mint"><CalendarDays size={18}/></span><h3>{plan.name}</h3>
        <strong>{money(plan.price_minor,identity.tenant?.currency)}</strong><p>{plan.duration_days} days · {plan.description || 'Membership access'}</p>
        {own && identity.features.includes('payments') && <button disabled={action.waiting} className="button secondary small" onClick={() =>
          action.run(async () => setCheckout(await api.post('/payments/orders',{plan_id:plan.id})),'')}>Start checkout</button>}
      </article>)}</div> : plans.data && <Empty title="No plans available"/>}
    </Panel>
    {checkout && <Dialog title="Membership checkout" onClose={() => setCheckout(null)}><div className="dialog-form">
      <p>{money(checkout.amount_minor,identity.tenant?.currency)} · {checkout.provider === 'mock' ? 'Local test payment' : 'Razorpay order'}</p>
      {checkout.provider === 'mock' ? <button className="button primary" disabled={action.waiting} onClick={() => action.run(async () => {
        await api.post('/payments/mock/'+checkout.order_id+'/capture');setCheckout(null);
      },'Payment recorded')}>Confirm test payment</button> : <p>Order reference {checkout.order_id}. Complete this order through the configured checkout integration.</p>}
      {action.feedback}</div></Dialog>}
  </>;
}

function Timer({started}: {started:string}) {
  const count = () => Math.max(0,Math.floor((Date.now()-Date.parse(started))/1000));
  const [seconds,setSeconds] = useState(count);
  useEffect(() => {const timer = setInterval(() => setSeconds(count()),1000);return () => clearInterval(timer);},[started]);
  return <strong className="timer">{[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n => String(n).padStart(2,'0')).join(':')}</strong>;
}

export function AttendancePage({identity,open}: {identity:Identity;open:Open}) {
  const own = !!identity.user.member_id;
  const data = useData<Attendance[]>('/attendance',10000);
  const branches = useData<Branch[]>(!own && identity.features.includes('qr') && identity.permissions.includes('qr') ? '/branches' : null);
  const [qr,setQr] = useState<string | null>(null);
  const action = useAction();
  useEffect(() => () => {if (qr) URL.revokeObjectURL(qr);},[qr]);
  const live = data.data?.find(row => !row.check_out && Date.now()-Date.parse(row.check_in)<18*3600000);
  const refreshQr = () => action.run(async () => setQr(URL.createObjectURL(await api.blob('/attendance/branches/'+branches.data![0].id+'/qr'))),'');
  return <>
    <PageHeader title={own ? 'Gym check-in' : 'Attendance'} caption={own ? 'Manage your gym session and see past visits.' : 'Track verified gym visits and current occupancy.'} actions={!own && <>
      {branches.data?.[0] && <button className="button secondary" onClick={refreshQr}><ScanLine size={17}/>Display QR</button>}
      <button className="button secondary" onClick={() => open('checkout')}><LogOut size={16}/>Check out</button>
      <button className="button primary" onClick={() => open('checkin')}><LogIn size={16}/>Check in</button></>}/>
    {action.feedback}
    {own && <Panel title={live ? 'Session in progress' : 'Start a gym session'} caption={live ? 'Live session timer' : 'Check in when you arrive at the gym.'}>
      <div className="feature-row"><span className="metric-icon mint"><ScanLine size={20}/></span>{live && <Timer started={live.check_in}/>}
        <button className="button primary" disabled={action.waiting || data.isLoading} onClick={() =>
          action.run(() => api.post('/attendance/'+(live ? 'check-out' : 'check-in'),{}),live ? 'Checked out' : 'Checked in')}>
          {live ? <LogOut size={16}/> : <LogIn size={16}/>} {live ? 'Check out' : 'Check in'}</button></div>
    </Panel>}
    <Panel title={own ? 'Your visit history' : 'Recent sessions'} caption={own ? 'Confirmed durations appear after checkout.' : 'The newest check-ins appear first.'}>
      {data.isLoading && <Loading/>}{data.error && <ErrorState error={data.error} retry={() => data.refetch()}/>}
      {data.data && <AttendanceRows items={data.data} timezone={identity.tenant?.timezone}
        memberProfiles={identity.features.includes('members') && identity.permissions.includes('members')}
        actions={!own && !['trainer','coach'].includes(identity.user.role) ?
        item => <button className="button secondary small" onClick={() => open('correct:'+item.member_id+':'+item.id)}>Correct</button> : undefined}/>}
    </Panel>
    {qr && <Dialog title="Branch attendance QR" onClose={() => setQr(null)}><div className="dialog-form qr"><img src={qr} alt="Attendance QR code"/>
      <p>Scan using the Formline mobile app. The code expires after 90 seconds.</p>
      <button className="button secondary" disabled={action.waiting} onClick={refreshQr}>Refresh code</button>{action.feedback}</div></Dialog>}
  </>;
}

