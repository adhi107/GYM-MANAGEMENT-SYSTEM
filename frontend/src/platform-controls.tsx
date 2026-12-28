import {useEffect,useState} from 'react';
import {ArrowRight,ArrowUpRight,Building2,ImagePlus,Plus,SlidersHorizontal,Upload} from 'lucide-react';
import {featureNames} from '@formline/shared-types';
import type {PlatformTenant} from '@formline/shared-types';
import {planTerm} from '@formline/shared-types/plans';
import {choices,route,useAction} from './page-tools';
import type {List,Plan} from './page-tools';
import {PaginatedList,Pagination} from './pagination';
import {api} from './state';
import {dateText,Empty,ErrorState,FormDialog,GymMark,Loading,money,Panel,Status,Table,useData} from './ui';
import {AccountSetupForm,ResetMobileSignIn} from './account-setup';
import type {LoginSetupResult} from './account-setup';
import {publicMembershipHref} from './public-gym';
import {MembershipPlanImport} from './membership-plan-import';

const statusValues = ['active','trial','inactive','suspended','archived'];
const tenantPath = (id:string) => '/platform/tenants/'+encodeURIComponent(id);
const featureLabel = (key:string) => featureNames[key] || key;

export function TenantUsage({tenant}: {tenant:PlatformTenant}) {
  const usage = tenant.usage;
  if (!usage) return null;
  return <div className="tenant-usage">
    <dl>
      <div><dt>Registered members</dt><dd>{usage.total.toLocaleString()}</dd></div>
      <div><dt>Active</dt><dd>{usage.active.toLocaleString()}</dd></div>
      <div><dt>On trial</dt><dd>{usage.trial.toLocaleString()}</dd></div>
      <div><dt>Inactive</dt><dd>{usage.inactive.toLocaleString()}</dd></div>
      <div><dt>Suspended</dt><dd>{usage.suspended.toLocaleString()}</dd></div>
      <div><dt>Archived</dt><dd>{usage.archived.toLocaleString()}</dd></div>
    </dl>
    <div className="tenant-seat-meter">
      <span>Member seats</span><strong>{usage.seats_used.toLocaleString()}{tenant.member_limit ? ' / '+tenant.member_limit.toLocaleString() : ''}</strong>
      {tenant.member_limit && <progress value={Math.min(usage.seats_used,tenant.member_limit)} max={tenant.member_limit} aria-label="Member seats used"/>}
    </div>
  </div>;
}

export function TenantModules({tenant,admin,initialQuery = ''}: {tenant:PlatformTenant;admin:boolean;initialQuery?:string}) {
  const [search,setSearch] = useState(initialQuery);
  const [mode,setMode] = useState('');
  const [editing,setEditing] = useState('');
  const action = useAction();
  const override = tenant.overrides?.[editing];
  const endpoint = tenantPath(tenant.id)+'/features/';
  const active = new Set(tenant.features);
  const matching = Object.entries(featureNames).filter(([key,label]) =>
    (key+' '+label).toLowerCase().includes(search.toLowerCase().trim()) &&
    (!mode || (mode === 'overrides' ? !!tenant.overrides?.[key] : active.has(key) === (mode === 'enabled'))));
  return <section className="tenant-section" aria-label="Module configuration">
    <div className="filter-bar"><label>Search modules<input value={search} onChange={event => setSearch(event.target.value)}/></label>
      <label>Module status<select value={mode} onChange={event => setMode(event.target.value)}>
        <option value="">All modules</option><option value="enabled">Enabled</option><option value="disabled">Disabled</option><option value="overrides">Overrides</option>
      </select></label></div>
    {!tenant.access_available && <p className="quiet">Module access is paused by this workspace’s status or subscription.</p>}
    {action.feedback}
    {matching.length ? <div className="tenant-module-grid">{matching.map(([key,label]) => {
      const saved = tenant.overrides?.[key];
      const expired = !!saved?.expires_on && saved.expires_on < (tenant.today ?? '');
      const dependency = tenant.module_dependencies?.[key];
      return <div className="tenant-module-card" key={key}>
        <label className="checkbox"><input type="checkbox" checked={active.has(key)} disabled={!admin || action.waiting || !tenant.access_available}
          onChange={event => {
            const enabled = event.target.checked;
            void action.run(() => api.put(endpoint+key,{enabled,expires_on:expired ? null : saved?.expires_on ?? null}),'Module access updated');
          }}/>{label}</label>
        <span className="quiet">{saved ? (expired ? 'Expired override' : saved.enabled ? 'Enabled override' : 'Disabled override') :
          tenant.included_features?.includes(key) ? 'Included in plan' : 'Outside plan'}
          {saved?.expires_on && ' · '+dateText(saved.expires_on)}</span>
        {dependency && !active.has(dependency) && <span className="quiet">Requires {featureLabel(dependency)}</span>}
        {admin && <button className="icon-button module-policy" type="button" aria-label={'Configure '+label} title={'Configure '+label}
          onClick={() => setEditing(key)}><SlidersHorizontal size={16}/></button>}
      </div>;
    })}</div> : <Empty title="No modules match these filters"/>}
    {editing && <FormDialog title={featureLabel(editing)+' access'} onClose={() => setEditing('')} submit="Save access" fields={[
      {name:'policy',label:'Access policy',initial:override ? override.enabled ? 'enabled' : 'disabled' : 'inherit',
        options:[{value:'inherit',label:'Follow subscription plan'},{value:'enabled',label:'Force enabled'},{value:'disabled',label:'Force disabled'}]},
      {name:'expires_on',label:'Override expires on',type:'date',optional:true,initial:override?.expires_on && override.expires_on >= (tenant.today ?? '') ? override.expires_on : '',
        hint:'Leave blank for an ongoing override. Expired overrides return to the subscription plan.'},
    ]} onSave={values => values.policy === 'inherit' ? api.delete(endpoint+editing) :
      api.put(endpoint+editing,{enabled:values.policy === 'enabled',expires_on:values.expires_on || null})}/>}
  </section>;
}

export function TenantBranding({tenant,admin}: {tenant:PlatformTenant;admin:boolean}) {
  const [file,setFile] = useState<File>();
  const [preview,setPreview] = useState<string>();
  const [removing,setRemoving] = useState(false);
  const action = useAction();
  const endpoint = tenantPath(tenant.id)+'/logo';
  useEffect(() => {
    if (!file) {setPreview(undefined);return;}
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  },[file]);
  return <section className="tenant-section tenant-branding">
    <div className="tenant-brand-preview">
      {preview ? <img className="gym-mark" src={preview} width={84} height={84} alt="New logo preview"/> : <GymMark gym={tenant} size={84}/>}
      <div><h3>{tenant.name}</h3><p className="quiet">Preview for sign-in, the public catalogue, and the gym workspace.</p></div>
    </div>
    {admin && <><label className="tenant-upload">Choose logo<input key={tenant.logo_url ?? ''} type="file" accept="image/png,image/jpeg,image/webp"
      onChange={event => setFile(event.target.files?.[0])}/><small>PNG, JPEG, or WebP up to 2 MB. A square image fits best.</small></label>
      <div className="row-actions">
        <button className="button primary" disabled={!file || action.waiting} onClick={async () => {
          if (!file) return;
          const saved = await action.run(async () => {
            if (file.size > 2*1024*1024) throw new Error('Choose an image up to 2 MB.');
            await api.upload(endpoint,file);
          },'Gym logo updated');
          if (saved) setFile(undefined);
        }}><ImagePlus size={17}/>Upload logo</button>
        {tenant.logo_url && <button className="button secondary" disabled={action.waiting} onClick={() => setRemoving(true)}>Remove logo</button>}
      </div>
      {removing && <div className="feature-row"><p>Use the default gym mark on the catalogue and workspace?</p>
        <button className="button secondary small" onClick={() => setRemoving(false)}>Cancel</button>
        <button className="button danger small" disabled={action.waiting} onClick={async () => {
          if (await action.run(() => api.delete(endpoint),'Gym logo removed')) {setRemoving(false);setFile(undefined);}
        }}>Confirm removal</button></div>}
      {action.feedback}
    </>}
    {tenant.features?.includes('public') && <a className="text-link" href={'/?gym='+encodeURIComponent(tenant.slug)} target="_blank" rel="noreferrer">Preview public catalogue<ArrowRight size={15}/></a>}
    <a className="text-link" href={'/?workspace='+encodeURIComponent(tenant.slug)} target="_blank" rel="noreferrer">Preview gym sign-in<ArrowRight size={15}/></a>
  </section>;
}

export function TenantCatalogue({tenant,admin}: {tenant:PlatformTenant;admin:boolean}) {
  const endpoint = tenantPath(tenant.id)+'/membership-plans';
  const data = useData<Plan[]>(endpoint);
  const [edit,setEdit] = useState<Plan|'new'>();
  const [retired,setRetired] = useState(false);
  const [search,setSearch] = useState('');
  const [importPlans,setImportPlans] = useState(false);
  const row = edit === 'new' ? undefined : edit;
  const isPublic = Boolean(tenant.features?.includes('public') && tenant.features.includes('memberships'));
  const items = data.data?.filter(plan => !!plan.retired === retired &&
    [plan.name,plan.collection,plan.offer].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="tenant-section" aria-label="Membership catalogue">
    <div className="filter-bar"><label>Find membership plans<input value={search} onChange={event => setSearch(event.target.value)}/></label>
      <label>Availability<select value={String(retired)} onChange={event => setRetired(event.target.value === 'true')}>
        <option value="false">Available</option><option value="true">Retired</option></select></label>
      {admin && <button className="button primary" onClick={() => setEdit('new')}><Plus size={17}/>Create membership plan</button>}
      {admin && <button type="button" className="button secondary" onClick={() => setImportPlans(true)}>
        <Upload size={16} aria-hidden="true"/>Import membership plans
      </button>}
      {isPublic &&
        <a className="button secondary" href={publicMembershipHref(tenant.slug)} target="_blank" rel="noreferrer">
          View public membership page<ArrowUpRight size={15} aria-hidden="true"/>
        </a>}
    </div>
    {!tenant.features?.includes('memberships') && <p className="quiet">Memberships are disabled for this gym.</p>}
    {data.isLoading && <Loading/>}{data.error && <ErrorState error={data.error}/>}
    {items?.length ? <Table label="Membership plans" pageKey={JSON.stringify([search,retired])} headers={['Plan','Duration','Price','Joining fee',...(admin ? ['Actions'] : [])]}>
      {items.map(item => <tr key={item.id}><td><strong>{item.name}</strong>{item.collection && <div className="quiet">{item.collection}</div>}</td>
        <td>{planTerm(item)}</td><td>{money(item.price_minor,tenant.currency)}{item.offer && <div className="membership-plan-offer">{item.offer}</div>}</td>
        <td>{money(item.joining_fee_minor ?? 0,tenant.currency)}</td>{admin && <td><button className="button secondary small"
          aria-label={'Edit membership plan '+item.name} onClick={() => setEdit(item)}>Edit plan</button></td>}</tr>)}</Table> :
      items && <Empty title="No membership plans match"/>}
    {importPlans && <MembershipPlanImport endpoint={endpoint} gym={tenant.name} currency={tenant.currency}
      isPublic={isPublic} close={() => setImportPlans(false)}/>}
    {edit && <FormDialog title={row ? 'Edit gym membership plan' : 'Create gym membership plan'} onClose={() => setEdit(undefined)} submit="Save plan" fields={[
      {name:'name',label:'Plan name',initial:row?.name},
      ...(!row ? [{name:'duration_days',label:'Duration (days)',type:'number',initial:30,min:1,max:36525}] : []),
      {name:'price',label:'Price ('+tenant.currency+')',type:'number',initial:(row?.price_minor ?? 0)/100,min:0,step:'.01'},
      {name:'joining_fee',label:'Joining fee ('+tenant.currency+')',type:'number',initial:(row?.joining_fee_minor ?? 0)/100,min:0,step:'.01'},
      {name:'collection',label:'Public plan family',initial:row?.collection ?? '',optional:true},
      {name:'description',label:'Description',type:'textarea',initial:row?.description,optional:true},
      {name:'offer',label:'Public offer',initial:row?.offer ?? '',optional:true},
      {name:'highlights',label:'Included features',type:'textarea',initial:row?.highlights?.join('\n'),optional:true,hint:'Up to six features, one per line.'},
      ...(row ? [{name:'retired',label:'Retire plan for new sales',type:'checkbox',initial:row.retired}] : []),
    ]} onSave={values => {
      const payload = {name:values.name,price_minor:Math.round(values.price*100),joining_fee_minor:Math.round(values.joining_fee*100),
        collection:values.collection || null,description:values.description || '',offer:values.offer || null,
        highlights:(values.highlights ?? '').split('\n').map((item:string) => item.trim()).filter(Boolean)};
      return row ? api.patch(endpoint+'/'+row.id,{...payload,retired:values.retired,version:row.version}) :
        api.post(endpoint,{...payload,duration_days:values.duration_days});
    }}/>}
  </section>;
}

type TenantMember = {id:string;name:string;status:string;branch_id:string;joined_on:string;version:number};
export function TenantMembers({tenant,admin}: {tenant:PlatformTenant;admin:boolean}) {
  const [search,setSearch] = useState('');
  const [status,setStatus] = useState('');
  const [branch,setBranch] = useState('');
  const [page,setPage] = useState(0);
  const [size,setSize] = useState(10);
  const [editing,setEditing] = useState<TenantMember>();
  const data = useData<List<TenantMember>>(route(
    tenantPath(tenant.id)+'/members',{q:search,status,branch,offset:page*size,limit:size}),undefined,true);
  return <section className="tenant-section" aria-label="Gym members">
    <div className="filter-bar">
      <label>Search members<input maxLength={100} value={search} onChange={event => {setSearch(event.target.value);setPage(0);}}/></label>
      <label>Member status<select value={status} onChange={event => {setStatus(event.target.value);setPage(0);}}>
        <option value="">All statuses</option>{choices(statusValues).map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
      </select></label>
      <label>Branch<select value={branch} onChange={event => {setBranch(event.target.value);setPage(0);}}>
        <option value="">All branches</option>{tenant.branches?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
    </div>
    {data.isLoading && <Loading/>}{data.error && <ErrorState error={data.error}/>}
    {data.data?.items.length ? <Table paginate={false} headers={['Member','Branch','Joined','Status',...(admin ? ['Actions'] : [])]}>
      {data.data.items.map(row => <tr key={row.id}><td>{row.name}</td><td>{tenant.branches?.find(item => item.id === row.branch_id)?.name ?? row.branch_id}</td>
        <td>{dateText(row.joined_on,undefined,true)}</td><td><Status>{row.status}</Status></td>
        {admin && <td><button className="button secondary small" onClick={() => setEditing(row)}>Manage access</button></td>}</tr>)}</Table> :
      data.data && <Empty title="No matching members"/>}
    {data.data && <Pagination page={page} size={size} total={data.data.total} label="Gym members" busy={data.isPlaceholderData}
      onPage={setPage} onSize={value => {setSize(value);setPage(0);}}/>}
    {editing && <FormDialog title={'Manage access for '+editing.name} onClose={() => setEditing(undefined)} submit="Update member access" fields={[
      {name:'action',label:'Access change',options:choices(editing.status === 'archived' ? ['restore'] :
        ['active','trial'].includes(editing.status) ? ['deactivate','suspend','archive'] : ['reactivate','archive'])},
      {name:'reason',label:'Reason for change',hint:'This change is recorded in the platform activity log.'},
    ]} onSave={values => api.patch(tenantPath(tenant.id)+'/members/'+editing.id+'/access',{...values,version:editing.version})}/>}
  </section>;
}

export function TenantBranches({tenant,admin}: {tenant:PlatformTenant;admin:boolean}) {
  const [edit,setEdit] = useState<NonNullable<PlatformTenant['branches']>[number]|'new'>();
  const endpoint = tenantPath(tenant.id)+'/branches';
  return <section className="tenant-section" aria-label="Branches">
    <div className="tenant-tab-heading"><span>{tenant.branches?.length ?? 0} / {tenant.branch_limit ?? '—'} branches</span>
      {admin && <button className="button primary" onClick={() => setEdit('new')} disabled={!!tenant.branch_limit &&
        (tenant.branches?.length ?? 0) >= tenant.branch_limit}><Plus size={16}/>Add branch</button>}</div>
    {tenant.branches?.length ? <Table label="Branches" headers={['Branch','Member seats','Active','Trial',...(admin ? ['Actions'] : [])]}>
      {tenant.branches.map(row => <tr key={row.id}><td><Building2 size={15} aria-hidden="true"/> {row.name}</td>
        <td>{row.usage.seats_used}</td><td>{row.usage.active}</td><td>{row.usage.trial}</td>
        {admin && <td><button className="button secondary small" onClick={() => setEdit(row)}>Rename</button></td>}</tr>)}
    </Table> : <Empty title="No branches"/>}
    {edit && <FormDialog title={edit === 'new' ? 'Add gym branch' : 'Rename gym branch'} onClose={() => setEdit(undefined)} fields={[
      {name:'name',label:'Branch name',initial:edit === 'new' ? '' : edit.name},
    ]} onSave={values => edit === 'new' ? api.post(endpoint,values) : api.patch(endpoint+'/'+edit.id,values)}/>}
  </section>;
}

type OwnerAccount = {id:string;name:string;username:string;must_change_password:boolean;phone?:string|null;phone_setup_available:boolean};

export function TenantOwners({tenant}: {tenant:PlatformTenant}) {
  const endpoint = tenantPath(tenant.id)+'/owners';
  const [adding,setAdding] = useState(false);
  const [setup,setSetup] = useState<OwnerAccount>();
  const data = useData<OwnerAccount[]>(endpoint);
  return <section className="tenant-section" aria-label="Gym owners">
    <div className="tenant-tab-heading"><span>Gym owners</span><button className="button primary" onClick={() => setAdding(true)}><Plus size={16}/>Add owner</button></div>
    {data.isLoading && <Loading/>}{data.error && <ErrorState error={data.error}/>}
    {data.data?.length ? <Table label="Gym owners" headers={['Name','Username','Access','Sign-in']}>
      {data.data.map(row => <tr key={row.id}><td>{row.name}</td><td>{row.username}</td>
        <td><Status>{row.must_change_password ? 'Password change required' : 'Owner'}</Status></td>
        <td>{row.phone_setup_available && <button className="button secondary small" onClick={() => setSetup(row)}>Set up mobile sign-in</button>}</td>
      </tr>)}</Table> :
      data.data && <Empty title="No owners found"/>}
    {adding && <AccountSetupForm title="Add gym owner" onClose={() => setAdding(false)} submit="Create owner account" fields={[
      {name:'name',label:'Owner name'},{name:'phone',label:'Mobile number',type:'tel'},
    ]} onSave={values => api.post<LoginSetupResult>(endpoint,values)}/>}
    {setup && <ResetMobileSignIn endpoint={endpoint+'/'+encodeURIComponent(setup.id)+'/phone-setup'}
      phone={setup.phone} close={() => setSetup(undefined)}/>}
  </section>;
}

type ModuleWorkspace = {id:string;name:string;status:string;included:string[];features:string[];overrides:Record<string,boolean>};
export function PortfolioModules() {
  const data = useData<ModuleWorkspace[]>('/platform/modules',30_000);
  const [feature,setFeature] = useState('members');
  const [search,setSearch] = useState('');
  const [filter,setFilter] = useState('');
  const match = data.data?.filter(row => (row.name+' '+row.id).toLowerCase().includes(search.trim().toLowerCase()) &&
    (!filter || (filter === 'overrides' ? feature in row.overrides : row.features.includes(feature) === (filter === 'enabled'))));
  const count = data.data?.filter(row => row.features.includes(feature)).length ?? 0;
  return <Panel title="Access by gym" caption={data.data ? count+' of '+data.data.length+' gyms have '+featureLabel(feature)+' enabled' : undefined}>
    <div className="filter-bar"><label>Module<select value={feature} onChange={event => setFeature(event.target.value)}>
      {Object.entries(featureNames).map(([id,label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      <label>Search gyms<input value={search} onChange={event => setSearch(event.target.value)}/></label>
      <label>Filter access<select value={filter} onChange={event => setFilter(event.target.value)}>
        <option value="">All gyms</option><option value="enabled">Enabled</option><option value="disabled">Disabled</option><option value="overrides">Overrides</option></select></label>
    </div>
    {data.isLoading && <Loading/>}{data.error && <ErrorState error={data.error}/>}
    {match?.length ? <Table label="Module access" pageKey={JSON.stringify([feature,filter,search])} headers={['Gym','Plan inclusion','Override','Access','']}>
      {match.map(row => <tr key={row.id}><td><strong>{row.name}</strong></td><td>{row.included.includes(feature) ? 'Included' : 'Outside plan'}</td>
        <td>{feature in row.overrides ? row.overrides[feature] ? 'Force enabled' : 'Force disabled' : 'Follow plan'}</td>
        <td><Status>{row.features.includes(feature) ? 'Active' : 'Disabled'}</Status></td>
        <td><a className="button secondary small" href={'#'+route('tenants',{gym:row.id,section:'modules',module:feature})}>Open controls<ArrowRight size={15}/></a></td></tr>)}
    </Table> : match && <Empty title="No matching gyms"/>}
  </Panel>;
}

type Event = {id:string;workspace_id:string;actor_id:string;action:string;subject_id:string;created_at:string;reason?:string|null};
export function ActivityLog({tenant,tenants}: {tenant?:string;tenants?:PlatformTenant[]}) {
  const [workspace,setWorkspace] = useState(tenant ?? '');
  const [query,setQuery] = useState('');
  const [page,setPage] = useState(0);
  const [size,setSize] = useState(10);
  const data = useData<List<Event>>(route('/platform/activity',{workspace,q:query,offset:page*size,limit:size}),30_000,true);
  return <section className="tenant-section" aria-label="Administration activity">
    <div className="filter-bar"><label>Search activity<input placeholder="Action, account or record" maxLength={100} value={query}
      onChange={event => {setQuery(event.target.value);setPage(0);}}/></label>
      {!tenant && <label>Workspace<select value={workspace} onChange={event => {setWorkspace(event.target.value);setPage(0);}}>
        <option value="">All workspaces</option><option value="_platform">Platform subscription plans</option>
        {tenants?.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
    </div>
    {data.isLoading && <Loading/>}{data.error && <ErrorState error={data.error}/>}
    {data.data?.items.length ? <Table paginate={false} headers={[...(!tenant ? ['Workspace'] : []),'Action','Record','Admin','Time']}>
      {data.data.items.map(row => <tr key={row.id}>{!tenant && <td>{row.workspace_id === '_platform' ? 'Platform' :
        <a className="profile-link" href={'#'+route('tenants',{gym:row.workspace_id,section:'activity'})}>
          {tenants?.find(item => item.id === row.workspace_id)?.name ?? row.workspace_id}</a>}</td>}
        <td><span className="capitalize">{row.action.replaceAll(/[._]/g,' ')}</span>
          {row.reason && <div className="quiet">{row.reason}</div>}</td><td>{row.subject_id}</td><td>{row.actor_id}</td>
        <td>{dateText(row.created_at,undefined,true)} · {new Date(row.created_at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}</td></tr>)}
    </Table> : data.data && <Empty title="No matching administration events"/>}
    {data.data && <Pagination label="Activity" page={page} size={size} total={data.data.total}
      busy={data.isPlaceholderData} onPage={setPage} onSize={value => {setSize(value);setPage(0);}}/>}
  </section>;
}
