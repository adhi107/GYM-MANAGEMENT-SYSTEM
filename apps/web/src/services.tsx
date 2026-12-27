import {useState} from 'react';
import {Activity,Box,Building2,CalendarClock,Clock3,Dumbbell,HeartPulse,KeyRound,Plus,TrendingUp,UsersRound,Wallet} from 'lucide-react';
import type {Identity,Member} from '@formline/shared-types';
import {api,downloadTable} from './state';
import {clock,dateText,Dialog,DownloadButton,Empty,ErrorState,FormDialog,Loading,money,PageHeader,Panel,Status,Table,TextLink,useData} from './ui';
import type {Field} from './ui';
import {BranchFilter,changeFilters,choices,localDate,MemberSelector,options,route,useAction} from './page-tools';
import type {Branch,List,PageParams} from './page-tools';
import {Metric} from './dashboards';
import {EquipmentAssignments,EquipmentCatalogue} from './equipment';
import type {CatalogueEquipment} from '@formline/shared-types/equipment';

const areas = [
  {id:'inventory',label:'Inventory',icon:Box},{id:'equipment',label:'Equipment',icon:Dumbbell},
  {id:'crm',label:'Leads',icon:Building2},{id:'lockers',label:'Lockers',icon:KeyRound},
  {id:'payroll',label:'Payroll',icon:Wallet},{id:'trainers',label:'Training appointments',icon:CalendarClock},
  {id:'wellness',label:'Wellness',icon:HeartPulse},{id:'analytics',label:'Analytics',icon:TrendingUp},
];

const serviceExportColumns:Record<string,string[]> = {
  inventory:['name','sku','branch_id','quantity','reorder_at','price_minor'],
  equipment:['name','asset_code','branch_id','status','due_on','notes'],
  crm:['name','branch_id','contact','source','stage','follow_up','notes'],
  lockers:['name','branch_id','status'],
  payroll:['employee_name','branch_id','period','salary_minor','commission_minor','incentive_minor','gross_minor'],
  trainers:['trainer_name','member_name','branch_id','starts_at','duration_minutes','status'],
  wellness:['category','description','amount','created_at'],
};

export function ServicesPage({identity,params}: {identity:Identity;params:PageParams}) {
  const available = areas.filter(area => identity.features.includes(area.id) && identity.permissions.includes(area.id));
  const [search,setSearch] = useState('');
  const [member,setMember] = useState('');
  const [form,setForm] = useState<{id?:string;kind:string;row?:Record<string,any>}>();
  const [cancel,setCancel] = useState<{id:string;trainer_name:string;version:number}>();
  const [catalogueOpen,setCatalogueOpen] = useState(false);
  const [assignmentAsset,setAssignmentAsset] = useState<{id:string;name:string;status:string}>();
  const own = !!identity.user.member_id;
  const area = available.find(item => item.id === params.get('area')) || available[0];
  const id = area?.id;
  const branchFilter = params.get('branch') || '';
  const filter = params.get('filter') || '';
  const period = params.get('days') || '30';
  const zone = identity.tenant?.timezone;
  const today = localDate(zone);
  const path = id === 'trainers' ? '/trainers/sessions' : id === 'wellness' ?
    (own ? '/wellness' : member ? '/wellness?member_id='+member : null) : id && id !== 'analytics' ? '/'+id : null;
  const data = useData<Record<string,any>[]>(path ?? null);
  const insight = useData<{visits:number;busy_hour:number|null;average_minutes:number;period_days:number;starts_on:string;ends_on:string;
    unique_members:number;hourly:number[];weekdays:number[]}>(id==='analytics' ? route('/analytics',{days:period,branch:branchFilter}) : null);
  const branches = useData<Branch[]>(!own && form ? '/branches' : null);
  const trainers = useData<{id:string;name:string}[]>(form?.kind === 'trainers' ? '/trainers' : null);
  const equipmentGuides = useData<CatalogueEquipment[]>(form?.kind === 'equipment' ? '/equipment/catalogue' : null);
  const members = useData<List<Member>>(!own && form && ['trainers','allocate'].includes(form.kind) ? '/members?limit=200' : null);
  const action = useAction();
  const currency = identity.tenant?.currency;
  const row = form?.row;
  const labels: Record<string,string[]> = {
    inventory:['Product','SKU','On hand','Sale price','Status','Actions'], equipment:['Equipment','Asset code','Status','Next service','Actions'],
    crm:['Lead','Contact','Source','Stage','Follow-up','Actions'], lockers:['Locker','Status','Allocated to','Expires','Actions'],
    payroll:['Employee','Period','Gross amount'], trainers:['Trainer','Member','Start time','Duration','Status','Actions'],
    wellness:['Category','Description','Amount','Logged'],
  };
  const branch:Field = {name:'branch_id',label:'Branch',initial:row?.branch_id || branchFilter || branches.data?.[0]?.id,options:options(branches.data)};
  const memberField:Field = {name:'member_id',label:'Member',options:options(members.data?.items)};
  const fields: Record<string,Field[]> = {
    inventory:[{name:'name',label:'Product name'},{name:'sku',label:'SKU'},branch,{name:'quantity',label:'Initial stock',type:'number',min:0,initial:0},
      {name:'price_minor',label:'Sale price (minor units)',type:'number',min:0,initial:0},{name:'reorder_at',label:'Reorder threshold',type:'number',min:0,initial:5}],
    adjust:[{name:'delta',label:'Stock adjustment',type:'number',hint:'Use a negative number for stock leaving.'},{name:'reason',label:'Reason'}],
    equipment:[{name:'name',label:'Equipment name',initial:row?.name},{name:'asset_code',label:'Asset code',initial:row?.asset_code},branch,
      {name:'status',label:'Status',options:choices(['operational','service','retired']),initial:row?.status ?? 'operational'},
      {name:'due_on',label:'Next service date',type:'date',optional:true,initial:row?.due_on ?? ''},{name:'notes',label:'Service notes',optional:true,type:'textarea',initial:row?.notes},
      {name:'catalogue_id',label:'Equipment guide',initial:row?.catalogue_id ?? 'none',
        options:[{value:'none',label:'Custom equipment'},...options(equipmentGuides.data)]},
      {name:'instructions',label:'Instructions for members',type:'textarea',optional:true,initial:row?.instructions}],
    crm:[{name:'name',label:'Lead name',initial:row?.name},{name:'contact',label:'Contact',initial:row?.contact},branch,
      {name:'source',label:'Source',options:choices(['walk_in','website','referral','social','corporate']),initial:row?.source ?? 'walk_in'},
      {name:'stage',label:'Stage',options:choices(['new','contacted','trial','converted','lost']),initial:row?.stage ?? 'new'},
      {name:'follow_up',label:'Follow-up date',type:'date',optional:true,initial:row?.follow_up ?? ''},{name:'notes',label:'Notes',optional:true,type:'textarea',initial:row?.notes}],
    lockers:[{name:'name',label:'Locker name'},branch,{name:'status',label:'Status',options:choices(['available','maintenance']),initial:'available'}],
    allocate:[memberField,{name:'expires_on',label:'Expiry',type:'date'},{name:'deposit_minor',label:'Deposit (minor units)',type:'number',initial:0,min:0}],
    payroll:[{name:'employee_name',label:'Employee name'},branch,{name:'period',label:'Period date',type:'date'},
      {name:'salary_minor',label:'Salary (minor units)',type:'number',min:0},{name:'commission_minor',label:'Commission (minor units)',type:'number',min:0,initial:0},
      {name:'incentive_minor',label:'Incentives (minor units)',type:'number',min:0,initial:0}],
    trainers:[{name:'trainer_id',label:'Trainer',options:options(['trainer','coach','nutrition'].includes(identity.user.role) ?
      trainers.data?.filter(item => item.id === identity.user.id) : trainers.data)},...(!own ? [memberField] : []),
      {name:'starts_at',label:'Start time',type:'datetime-local',hint:'Choose a time on the hour or half hour.'}],
    wellness:[{name:'category',label:'Category',options:choices(['meal','water','sleep','note']),initial:'note'},
      {name:'description',label:'Description'},{name:'amount',label:'Amount',hint:'Use mL for water or hours for sleep.',min:.01,step:'.01',type:'number',optional:true}],
  };
  const actions:Record<string,string> = {inventory:'Add product',equipment:'Register equipment',crm:'Add lead',lockers:'Add locker',
    payroll:'Record payroll',trainers:'Book training',wellness:'Add wellness entry',adjust:'Adjust stock',allocate:'Assign locker'};
  async function save(values:Record<string,unknown>) {
    if (!form) return;
    if (form.kind === 'adjust') await api.post('/inventory/'+form.id+'/adjust',{...values,idempotency_key:crypto.randomUUID()});
    else if (form.kind === 'allocate') await api.put('/lockers/'+form.id+'/assignment',values);
    else if (form.kind === 'trainers') await api.post('/trainers/sessions',values);
    else if (form.kind === 'wellness') await api.post('/wellness',{...values,member_id:own ? undefined : member});
    else if (form.kind === 'equipment') {
      const asset = {...values,catalogue_id:values.catalogue_id === 'none' ? null : values.catalogue_id,instructions:values.instructions ?? ''};
      if (form.id) await api.put('/equipment/'+form.id,asset);
      else await api.post('/equipment',asset);
    }
    else if (form.id) await api.put('/'+form.kind+'/'+form.id,values);
    else await api.post('/'+form.kind,values);
  }
  function cells(item:Record<string,any>) {
    const edit = <button className="button secondary small" onClick={() => setForm({kind:id!,id:item.id,row:item})}>Edit</button>;
    switch (id) {
      case 'inventory': return [item.name,item.sku,item.quantity,money(item.price_minor,currency),<Status>{item.quantity<=item.reorder_at ? 'Low stock' : 'In stock'}</Status>,
        <button className="button secondary small" onClick={() => setForm({kind:'adjust',id:item.id})}>Adjust stock</button>];
      case 'equipment': return [item.name,item.asset_code,<Status>{item.status}</Status>,item.due_on ? dateText(item.due_on) : '—',
        <div className="row-actions">{edit}{identity.permissions.includes('members') && identity.features.includes('members') &&
          <button className="button secondary small" onClick={() => setAssignmentAsset({id:item.id,name:item.name,status:item.status})}>Assignments</button>}</div>];
      case 'crm': return [item.name,item.contact,item.source,<Status>{item.stage}</Status>,item.follow_up ? dateText(item.follow_up) : '—',edit];
      case 'lockers': return [item.name,<Status>{item.assignment ? 'Assigned' : item.status}</Status>,item.assignment?.member_name || '—',
        item.assignment ? dateText(item.assignment.expires_on) : '—',item.assignment ?
          <button className="button secondary small" onClick={() => action.run(() => api.delete('/lockers/'+item.id+'/assignment'),'Locker released')}>Release</button> :
          <button className="button secondary small" onClick={() => setForm({kind:'allocate',id:item.id})}>Assign</button>];
      case 'payroll': return [item.employee_name,dateText(item.period),money(item.gross_minor,currency)];
      case 'trainers': return [item.trainer_name,item.member_name,dateText(item.starts_at,zone,true)+' · '+clock(item.starts_at,zone),
        item.duration_minutes+' min',<Status>{item.status === 'cancelled' ? 'Cancelled' : Date.parse(item.starts_at) <= Date.now() ? 'Past' : 'Booked'}</Status>,
        item.status !== 'cancelled' && Date.parse(item.starts_at) > Date.now() ? <button className="button secondary small"
          onClick={() => setCancel({id:item.id,trainer_name:item.trainer_name,version:item.version})}>Cancel appointment</button> : '—'];
      case 'wellness': return [item.category,item.description,item.amount || '—',dateText(item.created_at)];
      default: return [];
    }
  }
  const filters:Record<string,{value:string;label:string;match:(row:Record<string,any>)=>boolean}[]> = {
    inventory:[{value:'low',label:'Low stock',match:item => item.quantity<=item.reorder_at}],
    equipment:[{value:'due',label:'Service due',match:item => !!item.due_on && item.due_on<=today && item.status !== 'retired'},
      ...choices(['operational','service','retired']).map(option => ({...option,match:(item:Record<string,any>) => item.status===option.value}))],
    crm:[{value:'follow-up',label:'Follow-up due',match:item => !!item.follow_up && item.follow_up<=today && !['converted','lost'].includes(item.stage)},
      ...choices(['new','contacted','trial','converted','lost']).map(option => ({...option,match:(item:Record<string,any>) => item.stage===option.value}))],
    lockers:[{value:'available',label:'Available',match:item => !item.assignment && item.status==='available'},
      {value:'assigned',label:'Assigned',match:item => !!item.assignment},
      {value:'expired',label:'Allocation expired',match:item => !!item.assignment && item.assignment.expires_on<today}],
    payroll:[{value:'month',label:'This month',match:item => item.period?.startsWith(today.slice(0,7))}],
    trainers:[{value:'upcoming',label:'Upcoming',match:item => item.status!=='cancelled' && Date.parse(item.starts_at)>Date.now()},
      {value:'cancelled',label:'Cancelled',match:item => item.status==='cancelled'}],
    wellness:choices(['meal','water','sleep','note']).map(option => ({...option,match:item => item.category===option.value})),
  };
  const areaFilters = id ? filters[id] ?? [] : [];
  const items = data.data?.filter(item => !branchFilter || item.branch_id === branchFilter);
  const activeFilter = areaFilters.find(item => item.value === filter);
  const rows = items?.filter(item => (!activeFilter || activeFilter.match(item)) && [
    item.name,item.employee_name,item.category,item.description,item.contact,item.sku,item.asset_code,
    item.member_name,item.trainer_name,item.assignment?.member_name,
  ].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  const exportColumns = id ? serviceExportColumns[id] : undefined;
  const canExport = own ? id === 'wellness' : identity.features.includes('exports') && identity.permissions.includes('exports');
  const queue = areaFilters[0];
  const stats = insight.data;
  const hours = stats?.hourly ?? [];
  const weekdays = stats?.weekdays ?? [];
  const maxHourly = Math.max(...hours,1);
  const maxWeekday = Math.max(...weekdays,1);
  const visitLink = (details = {}) => route('attendance',{branch:branchFilter,starts_on:stats?.starts_on,ends_on:stats?.ends_on,...details});
  const setFilter = (values:Record<string,string|null>) => changeFilters('services',params,{area:id || '',...values});
  return <>
    <PageHeader title="Gym services" caption="Manage the operations and services available in your workspace."/>
    <div className="module-nav">{available.map(item => <a key={item.id} aria-current={id===item.id ? 'page' : undefined}
      className="button secondary" href={'#'+route('services',{area:item.id,branch:branchFilter})} onClick={() => setSearch('')}><item.icon size={15}/>{item.label}</a>)}</div>
    {!cancel && action.feedback}
    {area && queue && items && <div className="metric-grid">
      <Metric icon={area.icon} title={area.label} value={items.length} foot="Records in filter scope"
        to={route('services',{area:id,branch:branchFilter})}/>
      <Metric icon={CalendarClock} tone="sand" title={queue.label} value={items.filter(queue.match).length} foot="Open matching records"
        to={route('services',{area:id,branch:branchFilter,filter:queue.value})}/>
    </div>}
    {area && <Panel title={area.label} action={<>
      {id === 'equipment' && <button className="button secondary small" onClick={() => setCatalogueOpen(true)}><Plus size={15}/>Add from catalogue</button>}
      {id === 'wellness' && !own && <MemberSelector member={member} onChange={setMember}/>}
      {canExport && exportColumns && !!rows?.length && <DownloadButton
        onClick={() => downloadTable(area.id+'.csv',exportColumns,rows.map(row =>
          exportColumns.map(field => row[field] ?? '')))}>Export records</DownloadButton>}
      {id && actions[id] && (!own || ['trainers','wellness'].includes(id)) && (id !== 'wellness' || own || member) &&
        <button className="button secondary small" onClick={() => setForm({kind:id})}><Plus size={15}/>{actions[id]}</button>}
    </>}>
      <div className="filter-bar">
        {!own && <BranchFilter value={branchFilter} onChange={value => setFilter({branch:value})}/>}
        {id === 'analytics' ? <label>Period<select value={period} onChange={event => setFilter({days:event.target.value})}>
          {[7,30,60,90].map(value => <option key={value} value={value}>Last {value} days</option>)}</select></label> :
          <><label>Search<input aria-label={'Search '+area.label.toLowerCase()} value={search} onChange={event => setSearch(event.target.value)}/></label>
            {!!areaFilters.length && <label>Filter<select value={filter} onChange={event => setFilter({filter:event.target.value})}>
              <option value="">All records</option>{areaFilters.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>}</>}
      </div>
      {data.isLoading || insight.isLoading ? <Loading/> : null}
      {(data.error || insight.error) && <ErrorState error={data.error || insight.error}/>}
      {id === 'analytics' && stats ? <div className="analytics-body">
        <div className="metric-grid">
          <Metric icon={Activity} title="Check-ins" value={stats.visits} foot={'Last '+stats.period_days+' days'} to={visitLink()}/>
          <Metric icon={CalendarClock} tone="lilac" title="Busiest hour" value={stats.busy_hour===null ? '—' : String(stats.busy_hour).padStart(2,'0')+':00'}
            foot="Gym local time" to={visitLink({hour:stats.busy_hour})}/>
          <Metric icon={UsersRound} tone="blue" title="Unique visitors" value={stats.unique_members ?? '—'} foot="Members with a visit" to={visitLink()}/>
          <Metric icon={Clock3} tone="sand" title="Average confirmed visit" value={stats.average_minutes+' min'} foot="Completed visits" to={visitLink({status:'complete'})}/>
        </div>
        <div className="dashboard-grid">
          <Panel title="Visits by hour" caption="Select an hour to see its attendance records">
            {hours.length ? <div className="hours-grid">{hours.map((value,hour) => <a key={hour} href={'#'+visitLink({hour})}
              aria-label={hour+':00, '+value+' visits'} title={hour+':00 · '+value+' visits'}
              data-intense={value > maxHourly*.5 || undefined}
              style={{backgroundColor:'color-mix(in srgb, var(--lime) '+Math.round(5+75*value/maxHourly)+'%, var(--raised))'}}>
              {String(hour).padStart(2,'0')}<small>{value}</small>
            </a>)}</div> : <Empty title="No hourly breakdown available"/>}
          </Panel>
          <Panel title="Visits by weekday" action={<TextLink to={visitLink()}>View visits</TextLink>}>
            {weekdays.length ? <div className="insight-list">{['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].map((day,index) =>
              <a key={day} href={'#'+visitLink({weekday:index})}><span>{day}</span><strong>{weekdays[index]}</strong>
                <progress aria-label={day+' visits'} max={maxWeekday} value={weekdays[index]}/></a>)}</div> : <Empty title="No weekday breakdown available"/>}
          </Panel>
        </div>
      </div> : rows?.length && id ? <Table label={area.label} pageKey={JSON.stringify([id,filter,search,branchFilter])} headers={labels[id]}>{rows.map(item =>
        <tr key={item.id}>{cells(item).map((cell,index) => <td key={index}>{cell}</td>)}</tr>)}</Table> :
        (data.data || !path && id !== 'analytics') && <Empty title={id === 'wellness' && !own && !member ? 'Choose a member' : 'No matching records'}/>}
    </Panel>}
    {catalogueOpen && <EquipmentCatalogue branch={branchFilter} close={() => setCatalogueOpen(false)}/>}
    {assignmentAsset && <EquipmentAssignments asset={assignmentAsset} close={() => setAssignmentAsset(undefined)}/>}
    {form && (branches.isLoading || trainers.isLoading || members.isLoading || equipmentGuides.isLoading ? <Loading/> :
      <FormDialog title={form.id && form.row ? 'Edit '+area?.label.toLowerCase() : actions[form.kind]} fields={fields[form.kind]} onClose={() => setForm(undefined)} onSave={save}/>)}
    {cancel && <Dialog title="Cancel training appointment" onClose={() => setCancel(undefined)}><div className="dialog-form">
      <p>Cancel the appointment with {cancel.trainer_name} and make the time available again.</p>{action.feedback}
      <div className="dialog-actions"><button className="button secondary" onClick={() => setCancel(undefined)}>Keep appointment</button>
        <button className="button danger" disabled={action.waiting} onClick={async () => {
          if (await action.run(() => api.post(route('/trainers/sessions/'+cancel.id+'/cancel',{version:cancel.version})),'Appointment cancelled')) setCancel(undefined);
        }}>Cancel appointment</button></div>
    </div></Dialog>}
  </>;
}

