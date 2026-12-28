import {useEffect, useState} from 'react';
import {ArrowRight, ArrowUpRight, CalendarDays, History, LogIn, LogOut, Plus, ScanLine, Search, Upload} from 'lucide-react';
import type {Attendance, Identity, Member, Membership} from '@formline/shared-types';
import {planTerm} from '@formline/shared-types/plans';
import {AttendanceRows} from './dashboards';
import {api, download} from './state';
import {Avatar, dateText, Dialog, DownloadButton, Empty, ErrorState, Loading, money, PageHeader, Panel, Status, Table, useData} from './ui';
import {BranchFilter, changeFilters, choices, route, useAction} from './page-tools';
import type {Branch,List,Open,PageParams,Plan} from './page-tools';
import {MemberProfile} from './member-profile';
import {PaginatedList, Pagination} from './pagination';
import {publicMembershipHref} from './public-gym';
import {MembershipPlanImport} from './membership-plan-import';

type MemberPageProps = {params:PageParams;open:Open;identity:Identity};

export function Members(props: MemberPageProps) {
  const memberId = props.params.get('member');
  return memberId ? <MemberProfile key={memberId} id={memberId} identity={props.identity} open={props.open}/>
    : <MemberDirectory {...props}/>;
}

function MemberDirectory({params,open,identity}: MemberPageProps) {
  const [query,setQuery] = useState(params.get('q') || '');
  const [search,setSearch] = useState(query);
  const status = params.get('status') ?? '';
  const branch = params.get('branch') ?? '';
  const [page,setPage] = useState(0);
  const [size,setSize] = useState(10);
  const [importing,setImporting] = useState(false);
  const [file,setFile] = useState<File>();
  const [imported,setImported] = useState<{imported:number;rejected:{row:number;message:string}[]}>();
  const action = useAction();
  const coach = ['trainer','coach','nutrition'].includes(identity.user.role);
  useEffect(() => {setQuery(params.get('q') || '');},[params.get('q')]);
  useEffect(() => {setPage(0);},[params]);
  useEffect(() => {const timer = setTimeout(() => {setSearch(query);setPage(0);},220);return () => clearTimeout(timer);},[query]);
  const filters = {q:search, branch, status, joined_from:params.get('joined_from'), joined_through:params.get('joined_through'), engagement:params.get('engagement')};
  const data = useData<List<Member>>(route('/members',{...filters,offset:page*size,limit:size}),undefined,true);
  const total = data.isPlaceholderData ? undefined : data.data?.total;
  useEffect(() => {
    if (total != null && page*size >= total && page > 0) setPage(Math.max(0,Math.ceil(total/size)-1));
  },[total,page,size]);
  const setFilter = (values:Record<string,string>) => changeFilters('members',params,values);
  return <>
    <PageHeader title={coach ? 'Assigned members' : 'Members'} caption="Manage member profiles and training relationships." actions={<>
      {identity.features.includes('exports') && identity.permissions.includes('exports') && <DownloadButton onClick={() =>
        action.run(async () => download(await api.blob(route('/members/export',filters)),'members.csv'),'')}>Export CSV</DownloadButton>}
      {!coach && <button className="button secondary" onClick={() => {setImporting(true);setFile(undefined);setImported(undefined);}}><Upload size={16}/>Import CSV</button>}
      {!coach && <button className="button primary" onClick={() => open('member')}><Plus size={17}/>Add member</button>}</>}/>
    {action.feedback}
    <Panel title={status === 'archived' ? 'Archived members' : 'Member directory'} caption={data.data ? data.data.total + ' members' : undefined}>
      <div className="filter-bar">
        <label>Search<span className="search-input"><Search size={16}/><input aria-label="Search members" value={query} maxLength={100}
          onChange={e => setQuery(e.target.value)} placeholder="Name, email, or phone"/></span></label>
        <BranchFilter value={branch} onChange={value => setFilter({branch:value})}/>
        <label>Status<select aria-label="Member status" value={status} onChange={e => setFilter({status:e.target.value})}><option value="">All statuses</option>
          {choices(['active','inactive','suspended','trial','paused',...(!coach ? ['archived'] : [])]).map(o =>
            <option key={o.value} value={o.value}>{o.value === 'paused' ? 'Inactive or suspended' : o.label}</option>)}</select></label>
        {identity.permissions.includes('attendance') && identity.features.includes('attendance') && <label>Engagement
          <select value={filters.engagement || ''} onChange={event => setFilter({engagement:event.target.value})}>
            <option value="">All members</option><option value="no-visit-14">No visits in 14 days</option>
          </select></label>}
        <label>Joined from<input type="date" value={filters.joined_from || ''} onChange={event => setFilter({joined_from:event.target.value})}/></label>
        <label>Joined through<input type="date" value={filters.joined_through || ''} onChange={event => setFilter({joined_through:event.target.value})}/></label>
        <button className="button secondary" onClick={() => {setQuery('');window.location.hash = 'members';}}>Clear filters</button>
      </div>
      {data.isLoading && <Loading/>}{data.error && <ErrorState error={data.error} retry={() => data.refetch()}/>}
      {data.data?.items.length ? <Table paginate={false} headers={['Member','Contact','Joined','Status','']}>
        {data.data.items.map(row => <tr key={row.id}><td><a className="person profile-link" href={'#members?member='+encodeURIComponent(row.id)}>
          <Avatar name={row.name}/><strong>{row.name}</strong></a></td>
          <td>{row.email || row.phone || '—'}</td><td>{dateText(row.joined_on)}</td><td><Status>{row.status}</Status></td>
          <td><a className="button secondary small" href={'#members?member='+encodeURIComponent(row.id)} aria-label={'View profile for '+row.name}>View profile<ArrowRight size={14}/></a></td></tr>)}
      </Table> : data.data && <Empty title="No matching members">Change your filters or register a member.</Empty>}
      {data.data && <Pagination label="Members" total={data.data.total} page={page} size={size} busy={data.isPlaceholderData}
        onPage={setPage} onSize={value => {setSize(value);setPage(0);}}/>}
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
  const managePricing = !own && identity.permissions.includes('finance') && !['trainer','coach','nutrition'].includes(identity.user.role);
  const profiles = identity.features.includes('members') && identity.permissions.includes('members');
  const member = params.get('member');
  const branch = params.get('branch') || '';
  const status = params.get('status') || '';
  const expiry = params.get('expiry') || '';
  const planFilter = params.get('plan') || '';
  const terms = useData<Membership[]>(route('/memberships',{member_id:member,branch}));
  const plans = useData<Plan[]>('/membership-plans');
  const [planSearch,setPlanSearch] = useState('');
  const [importPlans,setImportPlans] = useState(false);
  const [availability,setAvailability] = useState('');
  const [history,setHistory] = useState<Plan>();
  const [checkout,setCheckout] = useState<{order_id:string;provider:string;amount_minor:number} | null>(null);
  const action = useAction();
  const visible = terms.data?.filter(row => (!status || row.status === status) && (!planFilter || row.plan_id === planFilter)
    && (!expiry || row.status === 'active' && row.remaining_days <= Number(expiry)))
    .sort((a,b) => expiry ? a.ends_on.localeCompare(b.ends_on) : b.starts_on.localeCompare(a.starts_on));
  const setFilter = (values:Record<string,string|null>) => changeFilters('memberships',params,values);
  const shownPlans = plans.data?.filter(plan => (!availability || !!plan.retired === (availability === 'retired')) &&
    [plan.name,plan.collection,plan.description,plan.offer].join(' ').toLowerCase().includes(planSearch.trim().toLowerCase()));
  return <>
    <PageHeader title={own ? 'My membership' : 'Memberships'} caption={own ? 'View your plan and membership history.' : 'Create plans, assign memberships, and manage renewals.'}
      actions={!own && <><button className="button secondary" onClick={() => document.getElementById('membership-catalogue')?.scrollIntoView({block:'start'})}>
        <CalendarDays size={16}/>Plans &amp; pricing</button><button className="button secondary" onClick={() => open('plan')}><Plus size={16}/>Create plan</button>
        <button className="button primary" onClick={() => open('membership' + (member ? ':'+member : ''))}><Plus size={17}/>Assign membership</button></>}/>
    {action.feedback}{terms.error && <ErrorState error={terms.error}/>}
    <Panel title="Membership history" caption={visible ? visible.length+' memberships' : undefined} action={member && !own &&
      <button className="text-link" onClick={() => setFilter({member:null})}>Clear member filter</button>}>
      <div className="filter-bar">
        {!own && !member && <BranchFilter value={branch} onChange={value => setFilter({branch:value})}/>}
        <label>Status<select aria-label="Membership status" value={status} onChange={event => setFilter({status:event.target.value})}>
          <option value="">All statuses</option>{choices(['active','frozen','scheduled','expired','cancelled']).map(option =>
            <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
        <label>Renewal window<select value={expiry} onChange={event => setFilter({expiry:event.target.value,status:null})}>
          <option value="">Any expiry date</option><option value="0">Due today</option>{[7,15,30].map(days =>
            <option key={days} value={days}>Next {days} days</option>)}</select></label>
        <label>Plan<select value={planFilter} onChange={event => setFilter({plan:event.target.value})}>
          <option value="">All plans</option>{plans.data?.map(plan => <option key={plan.id} value={plan.id}>{plan.name}</option>)}</select></label>
      </div>
      {terms.isLoading && <Loading/>}
      {visible?.length ? <Table label="Membership history" pageKey={params.toString()} headers={['Member','Plan','Start date','Expiry','Status',...(own ? [] : ['Actions'])]}>
        {visible.map(row => <tr key={row.id}><td>{profiles ? <a className="person profile-link" href={'#members?member='+encodeURIComponent(row.member_id)}>
          <Avatar name={row.member_name}/><strong>{row.member_name}</strong></a>
          : <div className="person"><Avatar name={row.member_name}/><strong>{row.member_name}</strong></div>}</td>
          <td>{row.plan_name}</td><td>{dateText(row.starts_on)}</td><td>{dateText(row.ends_on)}</td><td><Status>{row.status}</Status></td>
          {!own && <td><div className="row-actions">
            {['active','expired','frozen'].includes(row.status) && <button className="button secondary small"
              onClick={() => open('membership:'+row.member_id+':'+(row.plan_id ?? ''))}>Renew</button>}
            {row.status === 'active' && <button className="button secondary small" onClick={() => open('freeze:'+row.member_id+':'+row.id)}>Freeze</button>}
          </div></td>}</tr>)}
      </Table> : terms.data && <Empty title="No matching memberships"/>}
    </Panel>
    <div id="membership-catalogue" className="scroll-target"><Panel title="Membership plans" caption={own ? 'Available packages at your gym' :
      shownPlans ? shownPlans.length+' matching plans' : 'Manage catalogue prices and availability'}
      action={<div className="row-actions">
        {identity.user.role === 'owner' && <button type="button" className="button secondary small" onClick={() => setImportPlans(true)}>
          <Upload size={15} aria-hidden="true"/>Import membership plans
        </button>}
        {identity.tenant && identity.features.includes('public') && <a className="button secondary small" href={publicMembershipHref(identity.tenant.slug)} target="_blank" rel="noreferrer">
          View public membership page<ArrowUpRight size={15} aria-hidden="true"/>
        </a>}
      </div>}>
      {!own && <div className="filter-bar">
        <label>Find a plan<input placeholder="Name or plan family" value={planSearch} onChange={event => setPlanSearch(event.target.value)}/></label>
        <label>Availability<select value={availability} onChange={event => setAvailability(event.target.value)}>
          <option value="">All plans</option><option value="available">Available</option><option value="retired">Retired</option>
        </select></label>
      </div>}
      {plans.error && <ErrorState error={plans.error} retry={() => plans.refetch()}/>}
      {shownPlans?.length ? <PaginatedList key={JSON.stringify([planSearch,availability])} items={shownPlans} label="Membership plans" pageSize={9}>
        {items => <div className="tile-grid">{items.map(plan => <article key={plan.id} className="tile">
        <span className="metric-icon mint"><CalendarDays size={18}/></span><h3><a href={'#'+route('memberships',{member,plan:plan.id})}>{plan.name}</a></h3>
        {plan.retired && <Status>Retired</Status>}
        <strong>{money(plan.price_minor,identity.tenant?.currency)}</strong>
        {!!plan.joining_fee_minor && <p>+ {money(plan.joining_fee_minor,identity.tenant?.currency)} joining fee</p>}
        <p>{planTerm(plan)} · {plan.description || 'Membership access'}</p>
        {plan.offer && <p className="membership-plan-offer">{plan.offer}</p>}
        {!own && <div className="row-actions">
          <button className="button secondary small" aria-label={(managePricing ? 'Edit plan & pricing for ' : 'Edit public details for ')+plan.name}
            onClick={() => open((managePricing ? 'edit-plan:' : 'plan-presentation:')+plan.id)}>
            {managePricing ? 'Edit plan & pricing' : 'Edit public details'}
          </button>
          {managePricing && <button className="button secondary small" aria-label={'Price history for '+plan.name}
            onClick={() => setHistory(plan)}><History size={15}/>Price history</button>}
        </div>}
        {own && identity.features.includes('payments') && <button disabled={action.waiting} className="button secondary small" onClick={() =>
          action.run(async () => {
            try {
              setCheckout(await api.post('/payments/orders',{plan_id:plan.id,quote_minor:plan.price_minor+(plan.joining_fee_minor ?? 0)}));
            } catch (cause) {
              await plans.refetch();
              throw cause;
            }
          },'')}>Start checkout</button>}
      </article>)}</div>}</PaginatedList> : plans.data && <Empty title="No matching plans"/>}
    </Panel></div>
    {importPlans && identity.tenant && <MembershipPlanImport endpoint="/membership-plans" gym={identity.tenant.name}
      currency={identity.tenant.currency} isPublic={identity.features.includes('public')} close={() => setImportPlans(false)}/>}
    {history && <PlanRateHistory plan={history} identity={identity} close={() => setHistory(undefined)}/>}
    {checkout && <Dialog title="Membership checkout" onClose={() => setCheckout(null)}><div className="dialog-form">
      <p>{money(checkout.amount_minor,identity.tenant?.currency)} · {checkout.provider === 'mock' ? 'Local test payment' : 'Razorpay order'}</p>
      {checkout.provider === 'mock' ? <button className="button primary" disabled={action.waiting} onClick={() => action.run(async () => {
        await api.post('/payments/mock/'+checkout.order_id+'/capture');setCheckout(null);
      },'Payment recorded')}>Confirm test payment</button> : <p>Order reference {checkout.order_id}. Complete this order through the configured checkout integration.</p>}
      {action.feedback}</div></Dialog>}
  </>;
}

function PlanRateHistory({plan,identity,close}: {plan:Plan;identity:Identity;close:()=>void}) {
  type Rate = {price_minor:number;joining_fee_minor:number};
  const history = useData<{before:Rate;after:Rate;changed_at:string}[]>('/membership-plans/'+encodeURIComponent(plan.id)+'/rate-history');
  const currency = identity.tenant?.currency;
  return <Dialog title="Plan price history" onClose={close}><div className="dialog-form">
    <strong>{plan.name}</strong>
    {history.error && <ErrorState error={history.error} retry={() => history.refetch()}/>}
    {history.isLoading && <Loading/>}
    {history.data?.length ? <Table headers={['Date','Membership price','Joining fee']}>{history.data.map((entry,index) =>
      <tr key={entry.changed_at+index}><td>{dateText(entry.changed_at,identity.tenant?.timezone,true)}</td>
        <td>{money(entry.before.price_minor,currency)} → {money(entry.after.price_minor,currency)}</td>
        <td>{money(entry.before.joining_fee_minor,currency)} → {money(entry.after.joining_fee_minor,currency)}</td></tr>
    )}</Table> : history.data && <Empty title="No price changes recorded"/>}
  </div></Dialog>;
}

function Timer({started}: {started:string}) {
  const count = () => Math.max(0,Math.floor((Date.now()-Date.parse(started))/1000));
  const [seconds,setSeconds] = useState(count);
  useEffect(() => {const timer = setInterval(() => setSeconds(count()),1000);return () => clearInterval(timer);},[started]);
  return <strong className="timer">{[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n => String(n).padStart(2,'0')).join(':')}</strong>;
}

export function AttendancePage({identity,open,params}: MemberPageProps) {
  const own = !!identity.user.member_id;
  const [page,setPage] = useState(0);
  const [size,setSize] = useState(10);
  useEffect(() => {setPage(0);},[params]);
  const branch = params.get('branch') || '';
  const member = params.get('member');
  const start = params.get('starts_on') || '';
  const end = params.get('ends_on') || '';
  const status = params.get('status') || '';
  const hour = params.get('hour');
  const weekday = params.get('weekday');
  const visitFilters = {member_id:member,branch,starts_on:start,ends_on:end,status,hour,weekday};
  const data = useData<List<Attendance>>(route('/attendance/page',{...visitFilters,limit:size,offset:page*size}),10000,true);
  const total = data.isPlaceholderData ? undefined : data.data?.total;
  useEffect(() => {
    if (total != null && page*size >= total && page > 0) setPage(Math.max(0,Math.ceil(total/size)-1));
  },[total,page,size]);
  const ownLive = useData<Attendance[]>(own ? '/attendance?status=inside&limit=1' : null,10000);
  const branches = useData<Branch[]>(!own && identity.features.includes('qr') && identity.permissions.includes('qr') ? '/branches' : null);
  const [qr,setQr] = useState<string | null>(null);
  const action = useAction();
  useEffect(() => () => {if (qr) URL.revokeObjectURL(qr);},[qr]);
  const live = ownLive.data?.[0];
  const qrBranch = branch || branches.data?.[0]?.id;
  const refreshQr = () => action.run(async () => setQr(URL.createObjectURL(await api.blob('/attendance/branches/'+qrBranch+'/qr'))),'');
  const setFilter = (values:Record<string,string|null>) => changeFilters('attendance',params,values);
  return <>
    <PageHeader title={own ? 'Gym check-in' : 'Attendance'} caption={own ? 'Manage your gym session and see past visits.' : 'Track verified gym visits and current occupancy.'} actions={!own && <>
      {branches.data?.some(row => row.id === qrBranch) && <button className="button secondary" onClick={refreshQr}><ScanLine size={17}/>Display QR</button>}
      <button className="button secondary" onClick={() => open('checkout')}><LogOut size={16}/>Check out</button>
      <button className="button primary" onClick={() => open('checkin')}><LogIn size={16}/>Check in</button></>}/>
    {action.feedback}
    {own && <Panel title={live ? 'Session in progress' : 'Start a gym session'} caption={live ? 'Live session timer' : 'Check in when you arrive at the gym.'}>
      <div className="feature-row"><span className="metric-icon mint"><ScanLine size={20}/></span>{live && <Timer started={live.check_in}/>}
        <button className="button primary" disabled={action.waiting || ownLive.isLoading || !!ownLive.error} onClick={() =>
          action.run(() => api.post('/attendance/'+(live ? 'check-out' : 'check-in'),{}),live ? 'Checked out' : 'Checked in')}>
          {live ? <LogOut size={16}/> : <LogIn size={16}/>} {live ? 'Check out' : 'Check in'}</button></div>
    </Panel>}
    {ownLive.error && <ErrorState error={ownLive.error} retry={() => ownLive.refetch()}/>}
    <Panel title={own ? 'Your visit history' : 'Recent sessions'} caption={own ? 'Confirmed durations appear after checkout.' : 'The newest check-ins appear first.'}
      action={identity.features.includes('exports') && identity.permissions.includes('exports') && !!data.data?.total &&
        <DownloadButton onClick={() => action.run(async () =>
          download(await api.blob(route('/attendance/export',visitFilters)),'attendance.csv'),'')}>Export visits</DownloadButton>}>
      <div className="filter-bar">
        {!own && <BranchFilter value={branch} onChange={value => setFilter({branch:value})}/>}
        <label>From<input type="date" value={start} max={end || undefined} onChange={event => setFilter({starts_on:event.target.value})}/></label>
        <label>Through<input type="date" value={end} min={start || undefined} onChange={event => setFilter({ends_on:event.target.value})}/></label>
        <label>Status<select aria-label="Visit status" value={status} onChange={event => setFilter({status:event.target.value})}>
          <option value="">All visits</option>{choices(['inside','complete','incomplete']).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select></label>
        {hour !== null && <button className="button secondary" onClick={() => setFilter({hour:null})}>Clear {hour}:00 filter</button>}
        {weekday !== null && <button className="button secondary" onClick={() => setFilter({weekday:null})}>Clear {
          ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'][Number(weekday)]} filter</button>}
        {member && !own && <button className="button secondary" onClick={() => setFilter({member:null})}>Clear member filter</button>}
        {params.size > 0 && <a className="button secondary" href="#attendance">Clear filters</a>}
      </div>
      {data.isLoading && <Loading/>}{data.error && <ErrorState error={data.error} retry={() => data.refetch()}/>}
      {data.data && <AttendanceRows items={data.data.items} timezone={identity.tenant?.timezone} showMember={!own}
        memberProfiles={identity.features.includes('members') && identity.permissions.includes('members')}
        actions={!own && !['trainer','coach'].includes(identity.user.role) ?
        item => <button className="button secondary small" onClick={() => open('correct:'+item.member_id+':'+item.id)}>Correct</button> : undefined}/>}
      {data.data && <Pagination label="Attendance history" page={page} size={size} total={data.data.total} busy={data.isPlaceholderData}
        onPage={setPage} onSize={value => {setSize(value);setPage(0);}}/>}
    </Panel>
    {qr && <Dialog title="Branch attendance QR" onClose={() => setQr(null)}><div className="dialog-form qr"><img src={qr} alt="Attendance QR code"/>
      <p>Scan using the Formline mobile app. The code expires after 90 seconds.</p>
      <button className="button secondary" disabled={action.waiting} onClick={refreshQr}>Refresh code</button>{action.feedback}</div></Dialog>}
  </>;
}

