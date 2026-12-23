import {useState} from 'react';
import {Box,Building2,CalendarClock,Dumbbell,HeartPulse,KeyRound,Plus,TrendingUp,Wallet} from 'lucide-react';
import type {Identity,Member} from '@formline/shared-types';
import {api} from './state';
import {dateText,Empty,ErrorState,FormDialog,Loading,money,PageHeader,Panel,Status,Table,useData} from './ui';
import type {Field} from './ui';
import {choices,MemberSelector,options,useAction} from './page-tools';
import type {Branch,List} from './page-tools';

const areas = [
  {id:'inventory',label:'Inventory',icon:Box},{id:'equipment',label:'Equipment',icon:Dumbbell},
  {id:'crm',label:'Leads',icon:Building2},{id:'lockers',label:'Lockers',icon:KeyRound},
  {id:'payroll',label:'Payroll',icon:Wallet},{id:'trainers',label:'Training appointments',icon:CalendarClock},
  {id:'wellness',label:'Wellness',icon:HeartPulse},{id:'analytics',label:'Analytics',icon:TrendingUp},
];

export function ServicesPage({identity}: {identity:Identity}) {
  const available = areas.filter(area => identity.features.includes(area.id) && identity.permissions.includes(area.id));
  const [selected,setSelected] = useState('');
  const [member,setMember] = useState('');
  const [form,setForm] = useState<{id?:string;kind:string;row?:Record<string,any>}>();
  const own = !!identity.user.member_id;
  const area = available.find(item => item.id === selected) || available[0];
  const id = area?.id;
  const path = id === 'trainers' ? '/trainers/sessions' : id === 'wellness' ?
    (own ? '/wellness' : member ? '/wellness?member_id='+member : null) : id && id !== 'analytics' ? '/'+id : null;
  const data = useData<Record<string,any>[]>(path ?? null);
  const insight = useData<{visits:number;busy_hour:number|null;average_minutes:number;period_days:number}>(id==='analytics' ? '/analytics' : null);
  const branches = useData<Branch[]>(!own && form ? '/branches' : null);
  const trainers = useData<{id:string;name:string}[]>(form?.kind === 'trainers' ? '/trainers' : null);
  const members = useData<List<Member>>(!own && form && ['trainers','allocate'].includes(form.kind) ? '/members?limit=200' : null);
  const action = useAction();
  const currency = identity.tenant?.currency;
  const row = form?.row;
  const labels: Record<string,string[]> = {
    inventory:['Product','SKU','On hand','Sale price','Status','Actions'], equipment:['Equipment','Asset code','Status','Next service','Actions'],
    crm:['Lead','Contact','Source','Stage','Follow-up','Actions'], lockers:['Locker','Status','Allocated to','Expires','Actions'],
    payroll:['Employee','Period','Gross amount'], trainers:['Trainer','Member','Start time','Duration'],
    wellness:['Category','Description','Amount','Logged'],
  };
  const branch:Field = {name:'branch_id',label:'Branch',initial:row?.branch_id ?? branches.data?.[0]?.id,options:options(branches.data)};
  const memberField:Field = {name:'member_id',label:'Member',options:options(members.data?.items)};
  const fields: Record<string,Field[]> = {
    inventory:[{name:'name',label:'Product name'},{name:'sku',label:'SKU'},branch,{name:'quantity',label:'Initial stock',type:'number',min:0,initial:0},
      {name:'price_minor',label:'Sale price (minor units)',type:'number',min:0,initial:0},{name:'reorder_at',label:'Reorder threshold',type:'number',min:0,initial:5}],
    adjust:[{name:'delta',label:'Stock adjustment',type:'number',hint:'Use a negative number for stock leaving.'},{name:'reason',label:'Reason'}],
    equipment:[{name:'name',label:'Equipment name',initial:row?.name},{name:'asset_code',label:'Asset code',initial:row?.asset_code},branch,
      {name:'status',label:'Status',options:choices(['operational','service','retired']),initial:row?.status ?? 'operational'},
      {name:'due_on',label:'Next service date',type:'date',optional:true,initial:row?.due_on ?? ''},{name:'notes',label:'Notes',optional:true,type:'textarea',initial:row?.notes}],
    crm:[{name:'name',label:'Lead name',initial:row?.name},{name:'contact',label:'Contact',initial:row?.contact},branch,
      {name:'source',label:'Source',options:choices(['walk_in','website','referral','social','corporate']),initial:row?.source ?? 'walk_in'},
      {name:'stage',label:'Stage',options:choices(['new','contacted','trial','converted','lost']),initial:row?.stage ?? 'new'},
      {name:'follow_up',label:'Follow-up date',type:'date',optional:true,initial:row?.follow_up ?? ''},{name:'notes',label:'Notes',optional:true,type:'textarea',initial:row?.notes}],
    lockers:[{name:'name',label:'Locker name'},branch,{name:'status',label:'Status',options:choices(['available','maintenance']),initial:'available'}],
    allocate:[memberField,{name:'expires_on',label:'Expiry',type:'date'},{name:'deposit_minor',label:'Deposit (minor units)',type:'number',initial:0,min:0}],
    payroll:[{name:'employee_name',label:'Employee name'},branch,{name:'period',label:'Period date',type:'date'},
      {name:'salary_minor',label:'Salary (minor units)',type:'number',min:0},{name:'commission_minor',label:'Commission (minor units)',type:'number',min:0,initial:0},
      {name:'incentive_minor',label:'Incentives (minor units)',type:'number',min:0,initial:0}],
    trainers:[{name:'trainer_id',label:'Trainer',options:options(trainers.data)},...(!own ? [memberField] : []),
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
    else if (form.id) await api.put('/'+form.kind+'/'+form.id,values);
    else await api.post('/'+form.kind,values);
  }
  function cells(item:Record<string,any>) {
    const edit = <button className="button secondary small" onClick={() => setForm({kind:id!,id:item.id,row:item})}>Edit</button>;
    switch (id) {
      case 'inventory': return [item.name,item.sku,item.quantity,money(item.price_minor,currency),<Status>{item.quantity<=item.reorder_at ? 'Low stock' : 'In stock'}</Status>,
        <button className="button secondary small" onClick={() => setForm({kind:'adjust',id:item.id})}>Adjust stock</button>];
      case 'equipment': return [item.name,item.asset_code,<Status>{item.status}</Status>,item.due_on ? dateText(item.due_on) : '—',edit];
      case 'crm': return [item.name,item.contact,item.source,<Status>{item.stage}</Status>,item.follow_up ? dateText(item.follow_up) : '—',edit];
      case 'lockers': return [item.name,<Status>{item.assignment ? 'Assigned' : item.status}</Status>,item.assignment?.member_name || '—',
        item.assignment ? dateText(item.assignment.expires_on) : '—',item.assignment ?
          <button className="button secondary small" onClick={() => action.run(() => api.delete('/lockers/'+item.id+'/assignment'),'Locker released')}>Release</button> :
          <button className="button secondary small" onClick={() => setForm({kind:'allocate',id:item.id})}>Assign</button>];
      case 'payroll': return [item.employee_name,dateText(item.period),money(item.gross_minor,currency)];
      case 'trainers': return [item.trainer_name,item.member_name,new Date(item.starts_at).toLocaleString(),item.duration_minutes+' min'];
      case 'wellness': return [item.category,item.description,item.amount || '—',dateText(item.created_at)];
      default: return [];
    }
  }
  return <>
    <PageHeader title="Gym services" caption="Manage the operations and services available in your workspace."/>
    <div className="page-actions">{available.map(item => <button key={item.id} aria-pressed={id===item.id}
      className={'button '+(id===item.id ? 'primary' : 'secondary')} onClick={() => setSelected(item.id)}><item.icon size={15}/>{item.label}</button>)}</div>
    {action.feedback}
    {area && <Panel title={area.label} action={<>
      {id === 'wellness' && !own && <MemberSelector member={member} onChange={setMember}/>}
      {id && actions[id] && (id !== 'wellness' || own || member) && <button className="button secondary small" onClick={() => setForm({kind:id})}><Plus size={15}/>{actions[id]}</button>}
    </>}>
      {data.isLoading || insight.isLoading ? <Loading/> : null}
      {(data.error || insight.error) && <ErrorState error={data.error || insight.error}/>}
      {id === 'analytics' && insight.data ? <div className="tile-grid">
        <div className="tile"><h3>{insight.data.visits} visits</h3><p>Recorded over {insight.data.period_days} days</p></div>
        <div className="tile"><h3>{insight.data.busy_hour === null ? '—' : String(insight.data.busy_hour).padStart(2,'0')+':00'}</h3><p>Busiest hour in the gym timezone</p></div>
        <div className="tile"><h3>{insight.data.average_minutes} minutes</h3><p>Average confirmed session</p></div>
      </div> : data.data?.length && id ? <Table headers={labels[id]}>{data.data.map(item =>
        <tr key={item.id}>{cells(item).map((cell,index) => <td key={index}>{cell}</td>)}</tr>)}</Table> :
        (data.data || !path && id !== 'analytics') && <Empty title={id === 'wellness' && !own && !member ? 'Choose a member' : 'No records yet'}/>}
    </Panel>}
    {form && (branches.isLoading || trainers.isLoading || members.isLoading ? <Loading/> :
      <FormDialog title={form.id && form.row ? 'Edit '+area?.label.toLowerCase() : actions[form.kind]} fields={fields[form.kind]} onClose={() => setForm(undefined)} onSave={save}/>)}
  </>;
}

