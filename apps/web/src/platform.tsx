import {useState} from 'react';
import {ArrowRight, Building2, CalendarClock, CircleDollarSign, History, Layers3, Plus, SlidersHorizontal, UsersRound} from 'lucide-react';
import {featureNames} from '@formline/shared-types';
import type {Identity,PlatformTenant} from '@formline/shared-types';
import {api,downloadTable} from './state';
import {Metric} from './dashboards';
import {dateText,Dialog,DownloadButton,Empty,ErrorState,FormDialog,GymMark,Loading,money,PageHeader,Panel,Status,Table,useData} from './ui';
import {changeFilters,choices,options,route,useAction} from './page-tools';
import type {PageParams} from './page-tools';
import {PaginatedList} from './pagination';
import {ActivityLog,PortfolioModules,TenantBranding,TenantBranches,TenantCatalogue,TenantMembers,TenantModules,TenantOwners,TenantUsage} from './platform-controls';
import {AccountSetupForm} from './account-setup';
import type {LoginSetupResult} from './account-setup';

const timezones = [...new Set(['Asia/Kolkata','UTC',...(Intl.supportedValuesOf?.('timeZone') ?? [])])].sort();
const currencyNames = new Intl.DisplayNames(['en'],{type:'currency'});
const currencies = (Intl.supportedValuesOf?.('currency') ?? ['INR','USD','EUR','GBP']).map(code => ({value:code,label:code+' · '+currencyNames.of(code)}));

type Plan = {id:string;name:string;features:string[];price_minor:number;member_limit:number;branch_limit:number;retired:boolean;workspace_id?:string|null};

export function PlatformPage({view,identity,params}: {view:string;identity:Identity;params:PageParams}) {
  const [create,setCreate] = useState(false);
  const selected = params.get('gym') || '';
  const section = params.get('section') || 'modules';
  const setSelected = (key:string) => changeFilters(view,params,{gym:key,section:null,module:null});
  const [search,setSearch] = useState('');
  const status = params.get('status') || '';
  const [edit,setEdit] = useState('');
  const [planEdit,setPlanEdit] = useState<Plan | 'new' | null>(null);
  const [selectedFeatures,setFeatures] = useState<string[]>([]);
  const action = useAction();
  const admin = identity.permissions.includes('platform');
  const summary = useData<{tenants:number;active:number;trial:number;suspended:number;members:number;active_subscriptions:number;contracted_mrr_minor:number;renewals:number}>(view === 'overview' ? '/platform/summary' : null,30_000);
  const tenants = useData<PlatformTenant[]>(view !== 'platform-modules' ? '/platform/tenants' : null,30_000);
  const plans = useData<Plan[]>(['overview','tenants','platform-plans'].includes(view) ? '/platform/plans' : null);
  const detail = useData<PlatformTenant>(selected ? '/platform/tenants/'+selected : null);
  const counts = summary.data;
  const current = detail.data;
  const currentPlan = planEdit && planEdit !== 'new' ? planEdit : undefined;
  const directoryView = view === 'overview' || view === 'tenants';
  const planFilter = params.get('plan') ?? '';
  const renewal = params.get('renewal') ?? '';
  const sort = params.get('sort') ?? '';
  const directory = tenants.data?.filter(tenant => (!status || tenant.status === status) &&
    (!renewal || tenant.renewal_due) && (!planFilter || planFilter === tenant.subscription?.plan_id) &&
    (tenant.name+' '+tenant.slug).toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a,b) => sort === 'members' ? (b.usage?.seats_used ?? 0)-(a.usage?.seats_used ?? 0) :
      sort === 'newest' ? b.created_at.localeCompare(a.created_at) : a.name.localeCompare(b.name));
  const visiblePlans = plans.data?.filter(plan => (!status || (status === 'retired') === plan.retired) &&
    (plan.name+' '+plan.id).toLowerCase().includes(search.trim().toLowerCase()));
  return <>
    <PageHeader title={view === 'platform-plans' ? 'Subscription plans' : view === 'platform-modules' ? 'Module access' :
      view === 'platform-activity' ? 'Platform activity' : view === 'tenants' ? 'Gyms' : 'Platform overview'}
      caption={view === 'platform-plans' ? 'Manage shared tiers and plans reserved for individual gyms.' :
        view === 'platform-modules' ? 'Compare which modules each gym can use.' :
        view === 'platform-activity' ? 'Review changes made by platform administrators.' : 'Manage gym workspaces, members, and subscriptions.'}
      actions={admin && (directoryView || view === 'platform-plans') && <button className="button primary" disabled={view !== 'platform-plans' && plans.isPending} onClick={() => {
        if (view === 'platform-plans') {setPlanEdit('new');setFeatures([]);} else setCreate(true);
      }}><Plus size={17}/>{view === 'platform-plans' ? 'Create plan' : 'Create gym'}</button>}/>
    {action.feedback}{summary.error && <ErrorState error={summary.error}/>}
    {view === 'platform-modules' && <PortfolioModules/>}
    {view === 'platform-activity' && <Panel title="Administration log"><ActivityLog tenants={tenants.data}/></Panel>}
    {view === 'overview' && <><div className="platform-hero"><Building2 size={25}/><h2>Gym workspaces</h2>
      <div className="row-actions"><a className="button secondary" href="#platform-modules"><SlidersHorizontal size={17}/>Module access</a>
        <a className="button secondary" href="#platform-activity"><History size={17}/>Platform activity</a></div></div>
      {counts && <div className="metric-grid">
        <Metric icon={Building2} title="Registered gyms" value={counts.tenants} foot={counts.trial+' on trial'} to="tenants"/>
        <Metric icon={Layers3} title="Active gyms" value={counts.active} foot={counts.suspended+' suspended'} tone="lilac" to="tenants?status=active"/>
        <Metric icon={UsersRound} title="Member seats used" value={counts.members} foot="Across all gyms" tone="sand" to="tenants?sort=members"/>
        <Metric icon={CircleDollarSign} title="Contracted MRR" value={money(counts.contracted_mrr_minor)} foot={counts.active_subscriptions+' active subscriptions'}
          tone="blue" to="platform-plans?status=available"/>
        <Metric icon={CalendarClock} title="Renewals due" value={counts.renewals} foot="Next 30 days" tone="sand" to="tenants?renewal=soon"/>
      </div>}</>}
    {directoryView && <Panel title="Gym directory" caption={directory ? directory.length+' matching workspaces' : undefined}
      action={!!directory?.length && <DownloadButton onClick={() => downloadTable('gym-usage.csv',
        ['Gym','Workspace','Status','Subscription','Subscription expires','Seats used','Seat limit','Registered','Active','Trial','Inactive','Suspended','Archived'],
        directory.map(row => [row.name,row.slug,row.status,row.plan_name,row.subscription?.expires_on,row.usage?.seats_used,row.member_limit,
          row.usage?.total,row.usage?.active,row.usage?.trial,row.usage?.inactive,row.usage?.suspended,row.usage?.archived]))}>Export gym usage</DownloadButton>}>
      <div className="filter-bar"><label>Search gyms<input value={search} onChange={event => setSearch(event.target.value)}/></label>
        <label>Status<select value={status} onChange={event => changeFilters(view,params,{status:event.target.value})}>
          <option value="">All gyms</option>{choices(['active','trial','suspended']).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select></label>
        <label>Subscription<select value={planFilter} onChange={event => changeFilters(view,params,{plan:event.target.value})}>
          <option value="">All subscriptions</option>{plans.data?.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
        <label>Renewals<select value={renewal} onChange={event => changeFilters(view,params,{renewal:event.target.value})}>
          <option value="">All renewal dates</option><option value="soon">Due in 30 days</option></select></label>
        <label>Sort by<select value={sort} onChange={event => changeFilters(view,params,{sort:event.target.value})}>
          <option value="">Gym name</option><option value="members">Most member seats used</option><option value="newest">Newest gym first</option></select></label>
      </div>
      {tenants.isLoading && <Loading/>}{tenants.error && <ErrorState error={tenants.error}/>}
      {directory?.length ? <Table label="Gyms" pageKey={JSON.stringify([search,status,planFilter,renewal,sort])} headers={['Gym','Member seats','Active members','Subscription','Status','']}>
        {directory.map(tenant => <tr key={tenant.id}><td><a className="person profile-link" href={'#'+route(view,{gym:tenant.id,status,section:'members'})}>
          <GymMark gym={tenant} size={34}/><div><strong>{tenant.name}</strong><div className="quiet">{tenant.slug}</div></div></a></td>
          <td><a className="text-link" href={'#'+route('tenants',{gym:tenant.id,section:'members'})}>
            {tenant.usage?.seats_used ?? 0}{tenant.member_limit ? ' / '+tenant.member_limit.toLocaleString() : ''}</a></td>
          <td>{tenant.usage?.active ?? 0}</td><td>{tenant.plan_name ?? '—'}
            {tenant.subscription?.expires_on && <div className="quiet">Expires {dateText(tenant.subscription.expires_on)}</div>}</td>
          <td><Status>{tenant.status}</Status></td>
          <td><button className="button secondary small" onClick={() => setSelected(tenant.id)}>Manage<ArrowRight size={14}/></button></td></tr>)}</Table>
        : tenants.data && <Empty title="No matching gyms"/>}</Panel>}
    {view === 'platform-plans' && <Panel title="Plan catalogue">
      <div className="filter-bar"><label>Search plans<input value={search} onChange={event => setSearch(event.target.value)}/></label>
        <label>Status<select value={status} onChange={event => changeFilters(view,params,{status:event.target.value})}>
          <option value="">All plans</option><option value="available">Available</option><option value="retired">Retired</option>
        </select></label></div>
      {plans.error && <ErrorState error={plans.error}/>}
      {visiblePlans?.length ? <PaginatedList key={JSON.stringify([search,status])} items={visiblePlans} label="Subscription plans" pageSize={9}>
        {items => <div className="tile-grid">{items.map(plan => <article className="tile" key={plan.id}><h3>{plan.name}</h3>
        <strong>{money(plan.price_minor)} / month</strong><p>{plan.member_limit} members · {plan.branch_limit} branches</p>
        <p>{plan.features.length} modules · {plan.retired ? 'Retired' : 'Available'}</p>
        <p>{plan.workspace_id ? tenants.data?.find(row => row.id === plan.workspace_id)?.name ?? plan.workspace_id : 'Shared plan'}</p>
        {admin && <button className="button secondary small" onClick={() => {
          setPlanEdit(plan);setFeatures(plan.features);
        }}>Edit plan</button>}</article>)}</div>}</PaginatedList> : plans.data && <Empty title="No matching plans"/>}</Panel>}
    {create && <AccountSetupForm title="Create gym workspace" onClose={() => setCreate(false)} submit="Create gym" fields={[
      {name:'name',label:'Gym name'},{name:'slug',label:'Workspace code',hint:'Lowercase words separated by hyphens.'},
      {name:'owner_name',label:'Owner full name'},{name:'owner_phone',label:'Owner mobile number',type:'tel'},
      {name:'plan_id',label:'Subscription plan',options:options(plans.data?.filter(plan => !plan.retired && !plan.workspace_id)),initial:'professional'},
      {name:'branch_name',label:'First branch name',initial:'Main branch'},{name:'timezone',label:'Timezone',initial:'Asia/Kolkata',options:choices(timezones)},
      {name:'currency',label:'Currency code',initial:'INR',options:currencies},{name:'accent',label:'Brand accent',type:'color',initial:'#c7f861'},
    ]} onSave={values => api.post<LoginSetupResult>('/platform/tenants',values)}/>}
    {selected && !edit && <Dialog title={current?.name || 'Gym workspace'} className="tenant-management-dialog" onClose={() => setSelected('')}>
      <div className="dialog-form">{detail.isLoading && <Loading/>}{detail.error && <ErrorState error={detail.error}/>}
        {current && <><div className="tenant-identity"><GymMark gym={current} size={48}/><div><strong>{current.slug}</strong>
          <p>{current.plan_name ?? 'No subscription'} · {current.timezone}{current.subscription?.expires_on && ' · Expires '+dateText(current.subscription.expires_on)}</p></div><Status>{current.status}</Status></div>
          <div className="row-actions">{admin && <button className="button secondary" onClick={() => setEdit('tenant')}>Edit gym</button>}
          {(admin || identity.permissions.includes('platform_billing')) && <button className="button secondary" onClick={() => setEdit('subscription')}>Edit subscription</button>}</div>
          <TenantUsage tenant={current}/>
          <nav className="tenant-tabs module-nav" aria-label="Gym management">
            {[['modules','Modules'],['members','Members'],['catalogue','Membership catalogue'],['branding','Branding'],
              ['branches','Branches'],...(admin ? [['owners','Owners']] : []),['activity','Activity']].map(([id,label]) =>
              <button key={id} type="button" className="button secondary small" aria-current={section === id ? 'page' : undefined}
                onClick={() => changeFilters(view,params,{section:id,module:null})}>{label}</button>)}
          </nav>
          {section === 'modules' && <TenantModules key={selected+':'+(params.get('module') ?? '')}
            tenant={current} admin={admin} initialQuery={params.get('module') ?? ''}/>}
          {section === 'members' && <TenantMembers key={selected} tenant={current} admin={admin}/>}
          {section === 'catalogue' && <TenantCatalogue key={selected} tenant={current} admin={admin}/>}
          {section === 'branding' && <TenantBranding key={selected} tenant={current} admin={admin}/>}
          {section === 'branches' && <TenantBranches key={selected} tenant={current} admin={admin}/>}
          {section === 'owners' && admin && <TenantOwners key={selected} tenant={current}/>}
          {section === 'activity' && <ActivityLog key={selected} tenant={selected}/>}
        </>}</div></Dialog>}
    {edit === 'tenant' && current && <FormDialog title="Edit gym workspace" onClose={() => setEdit('')} fields={[
      {name:'name',label:'Gym name',initial:current.name},{name:'status',label:'Status',initial:current.status,options:choices(['active','trial','suspended'])},
      {name:'accent',label:'Brand accent',type:'color',initial:current.accent},
    ]} onSave={values => api.patch('/platform/tenants/'+selected,values)}/>}
    {edit === 'subscription' && current && <FormDialog title="Edit subscription" onClose={() => setEdit('')} fields={[
      {name:'plan_id',label:'Subscription plan',options:options(plans.data?.filter(plan => !plan.retired &&
        (!plan.workspace_id || plan.workspace_id === selected))),initial:current.subscription?.plan_id},
      {name:'expires_on',label:'Expiry date',type:'date',optional:true,initial:current.subscription?.expires_on || ''},
      {name:'grace_days',label:'Grace period (days)',type:'number',min:0,max:90,initial:current.subscription?.grace_days || 0},
    ]} onSave={values => api.put('/platform/tenants/'+selected+'/subscription',values)}/>}
    {planEdit && <Dialog title={currentPlan ? 'Edit subscription plan' : 'Create subscription plan'} onClose={() => setPlanEdit(null)}>
      <form className="dialog-form" onSubmit={event => {
        event.preventDefault();const data = new FormData(event.currentTarget);
        void action.run(async () => {
          await api.put('/platform/plans/'+data.get('key'),{name:data.get('name'),price_minor:Math.round(Number(data.get('price'))*100),
            member_limit:Number(data.get('members')),branch_limit:Number(data.get('branches')),retired:data.get('retired') === 'on',
            workspace_id:currentPlan ? currentPlan.workspace_id ?? null : data.get('workspace') || null,features:selectedFeatures});
          setPlanEdit(null);
        });
      }}><div className="form-grid">
        <label>Plan code<input name="key" required readOnly={!!currentPlan} defaultValue={currentPlan?.id}/></label>
        <label>Name<input name="name" required defaultValue={currentPlan?.name}/></label>
        <label>Available to<select name="workspace" defaultValue={currentPlan?.workspace_id ?? ''} disabled={!!currentPlan}>
          <option value="">All gyms</option>{tenants.data?.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select></label>
        <label>Monthly price (INR)<input name="price" type="number" min="0" step=".01" required defaultValue={(currentPlan?.price_minor ?? 0)/100}/></label>
        <label>Member limit<input name="members" type="number" min="1" required defaultValue={currentPlan?.member_limit || 250}/></label>
        <label>Branch limit<input name="branches" type="number" min="1" required defaultValue={currentPlan?.branch_limit || 1}/></label>
        <label className="checkbox"><input type="checkbox" name="retired" defaultChecked={currentPlan?.retired}/>Retired</label>
      </div><div className="feature-flags">{Object.entries(featureNames).map(([id,label]) => <label key={id} className="checkbox">
        <input type="checkbox" checked={selectedFeatures.includes(id)} onChange={e => setFeatures(e.target.checked ? [...selectedFeatures,id] : selectedFeatures.filter(item => item !== id))}/>{label}</label>)}</div>
      {action.feedback}<div className="dialog-actions"><button className="button primary" disabled={action.waiting}>Save plan</button></div></form>
    </Dialog>}
  </>;
}

