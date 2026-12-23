import {useState} from 'react';
import {ArrowRight, Building2, CircleDollarSign, Layers3, Plus, UsersRound} from 'lucide-react';
import {featureNames} from '@formline/shared-types';
import type {Identity,PlatformTenant} from '@formline/shared-types';
import {api} from './state';
import {Metric} from './dashboards';
import {Avatar,dateText,Dialog,Empty,ErrorState,FormDialog,Loading,money,PageHeader,Panel,Status,Table,useData} from './ui';
import {choices,options,useAction} from './page-tools';

type Plan = {id:string;name:string;features:string[];price_minor:number;member_limit:number;branch_limit:number;retired:boolean};

export function PlatformPage({view,identity}: {view:string;identity:Identity}) {
  const [create,setCreate] = useState(false);
  const [selected,setSelected] = useState('');
  const [edit,setEdit] = useState('');
  const [planEdit,setPlanEdit] = useState<Plan | 'new' | null>(null);
  const [selectedFeatures,setFeatures] = useState<string[]>([]);
  const action = useAction();
  const admin = identity.permissions.includes('platform');
  const summary = useData<{tenants:number;active:number;trial:number;suspended:number;members:number;active_subscriptions:number;contracted_mrr_minor:number}>(view === 'overview' ? '/platform/summary' : null);
  const tenants = useData<PlatformTenant[]>(view !== 'platform-plans' ? '/platform/tenants' : null);
  const plans = useData<Plan[]>('/platform/plans');
  const detail = useData<PlatformTenant>(selected ? '/platform/tenants/'+selected : null);
  const counts = summary.data;
  const current = detail.data;
  const currentPlan = planEdit && planEdit !== 'new' ? planEdit : undefined;
  return <>
    <PageHeader title={view === 'platform-plans' ? 'Subscription plans' : view === 'tenants' ? 'Gyms' : 'Platform overview'}
      caption={view === 'platform-plans' ? 'Manage product tiers, limits, and module access.' : 'Manage gym workspaces and platform subscriptions.'}
      actions={admin && <button className="button primary" disabled={view !== 'platform-plans' && plans.isPending} onClick={() => {
        if (view === 'platform-plans') {setPlanEdit('new');setFeatures([]);} else setCreate(true);
      }}><Plus size={17}/>{view === 'platform-plans' ? 'Create plan' : 'Create gym'}</button>}/>
    {action.feedback}{summary.error && <ErrorState error={summary.error}/>}
    {view === 'overview' && <><div className="platform-hero"><Building2 size={25}/><h2>Gym workspaces</h2><p>Provision gyms, manage subscriptions, and configure access.</p></div>
      {counts && <div className="metric-grid">
        <Metric icon={Building2} title="Registered gyms" value={counts.tenants} foot={counts.trial+' on trial'}/>
        <Metric icon={Layers3} title="Active gyms" value={counts.active} foot={counts.suspended+' suspended'} tone="lilac"/>
        <Metric icon={UsersRound} title="Platform members" value={counts.members} foot="Across all gyms" tone="sand"/>
        <Metric icon={CircleDollarSign} title="Contracted MRR" value={money(counts.contracted_mrr_minor)} foot={counts.active_subscriptions+' active subscriptions'} tone="blue"/>
      </div>}</>}
    {view !== 'platform-plans' && <Panel title="Gym directory">
      {tenants.isLoading && <Loading/>}{tenants.error && <ErrorState error={tenants.error}/>}
      {tenants.data?.length ? <Table headers={['Gym','Workspace code','Created','Status','']}>
        {tenants.data.map(tenant => <tr key={tenant.id}><td><div className="person"><Avatar name={tenant.name}/><strong>{tenant.name}</strong></div></td>
          <td>{tenant.slug}</td><td>{dateText(tenant.created_at)}</td><td><Status>{tenant.status}</Status></td>
          <td><button className="button secondary small" onClick={() => setSelected(tenant.id)}>Manage<ArrowRight size={14}/></button></td></tr>)}</Table>
        : tenants.data && <Empty title="No gyms registered"/>}</Panel>}
    {view === 'platform-plans' && <Panel title="Plan catalogue">
      {plans.error && <ErrorState error={plans.error}/>}
      {plans.data?.length ? <div className="tile-grid">{plans.data.map(plan => <article className="tile" key={plan.id}><h3>{plan.name}</h3>
        <strong>{money(plan.price_minor)} / month</strong><p>{plan.member_limit} members · {plan.branch_limit} branches</p>
        <p>{plan.features.length} modules · {plan.retired ? 'Retired' : 'Available'}</p>{admin && <button className="button secondary small" onClick={() => {
          setPlanEdit(plan);setFeatures(plan.features);
        }}>Edit plan</button>}</article>)}</div> : plans.data && <Empty title="No plans available"/>}</Panel>}
    {create && <FormDialog title="Create gym workspace" onClose={() => setCreate(false)} submit="Create gym" fields={[
      {name:'name',label:'Gym name'},{name:'slug',label:'Workspace code',hint:'Lowercase words separated by hyphens.'},
      {name:'owner_name',label:'Owner full name'},{name:'owner_username',label:'Owner username'},
      {name:'owner_password',label:'Owner temporary password',type:'password'},
      {name:'plan_id',label:'Subscription plan',options:options(plans.data?.filter(plan => !plan.retired)),initial:'professional'},
      {name:'branch_name',label:'First branch name',initial:'Main branch'},{name:'timezone',label:'Timezone',initial:'Asia/Kolkata'},
      {name:'currency',label:'Currency code',initial:'INR'},{name:'accent',label:'Brand accent',type:'color',initial:'#c7f861'},
    ]} onSave={values => api.post('/platform/tenants',values)}/>}
    {selected && !edit && <Dialog title={current?.name || 'Gym workspace'} onClose={() => setSelected('')}>
      <div className="dialog-form">{detail.isLoading && <Loading/>}{detail.error && <ErrorState error={detail.error}/>}
        {current && <><div className="feature-row"><Avatar name={current.name} size={46}/><div><strong>{current.slug}</strong>
          <p>{current.subscription?.plan_id} · {current.timezone}</p></div><Status>{current.status}</Status></div>
          <div className="dialog-actions">{admin && <button className="button secondary" onClick={() => setEdit('tenant')}>Edit gym</button>}
          {(admin || identity.permissions.includes('platform_billing')) && <button className="button secondary" onClick={() => setEdit('subscription')}>Edit subscription</button>}</div>
          <div className="feature-flags">{Object.entries(featureNames).map(([id,label]) => <label key={id} className="checkbox">
            <input type="checkbox" checked={current.features?.includes(id) ?? false} disabled={!admin || action.waiting}
              onChange={e => action.run(() => api.put('/platform/tenants/'+selected+'/features/'+id,{enabled:e.target.checked}),'Module access updated')}/>{label}
          </label>)}</div></>}{action.feedback}</div></Dialog>}
    {edit === 'tenant' && current && <FormDialog title="Edit gym workspace" onClose={() => setEdit('')} fields={[
      {name:'name',label:'Gym name',initial:current.name},{name:'status',label:'Status',initial:current.status,options:choices(['active','trial','suspended'])},
      {name:'accent',label:'Brand accent',type:'color',initial:current.accent},
    ]} onSave={values => api.patch('/platform/tenants/'+selected,values)}/>}
    {edit === 'subscription' && current && <FormDialog title="Edit subscription" onClose={() => setEdit('')} fields={[
      {name:'plan_id',label:'Subscription plan',options:options(plans.data),initial:current.subscription?.plan_id},
      {name:'expires_on',label:'Expiry date',type:'date',optional:true,initial:current.subscription?.expires_on || ''},
      {name:'grace_days',label:'Grace period (days)',type:'number',min:0,max:90,initial:current.subscription?.grace_days || 0},
    ]} onSave={values => api.put('/platform/tenants/'+selected+'/subscription',values)}/>}
    {planEdit && <Dialog title={currentPlan ? 'Edit subscription plan' : 'Create subscription plan'} onClose={() => setPlanEdit(null)}>
      <form className="dialog-form" onSubmit={event => {
        event.preventDefault();const data = new FormData(event.currentTarget);
        void action.run(async () => {
          await api.put('/platform/plans/'+data.get('key'),{name:data.get('name'),price_minor:Math.round(Number(data.get('price'))*100),
            member_limit:Number(data.get('members')),branch_limit:Number(data.get('branches')),retired:data.get('retired') === 'on',features:selectedFeatures});
          setPlanEdit(null);
        });
      }}><div className="form-grid">
        <label>Plan code<input name="key" required readOnly={!!currentPlan} defaultValue={currentPlan?.id}/></label>
        <label>Name<input name="name" required defaultValue={currentPlan?.name}/></label>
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

