import type {Identity,Member} from '@formline/shared-types';
import {exerciseNames} from '@formline/shared-types/form-options';
import {useState} from 'react';
import {api} from './state';
import {Dialog,ErrorState,FormDialog,Loading,money,useData} from './ui';
import type {Field} from './ui';
import {choices,options} from './page-tools';
import type {Branch,List,Plan} from './page-tools';
import {ScheduleClass} from './class-tools';
import {AccountSetupForm,ResetMobileSignIn} from './account-setup';
import type {LoginSetupResult} from './account-setup';

const states = choices(['active','inactive','suspended','trial']);

function publicPlanFields(plan?:Plan):Field[] {
  return [
    {name:'collection',label:'Public plan family',optional:true,initial:plan?.collection ?? undefined,
      hint:'Plans with the same family appear together as duration options.'},
    {name:'description',label:'Public description',type:'textarea',optional:true,initial:plan?.description},
    {name:'offer',label:'Public offer',optional:true,initial:plan?.offer ?? undefined},
    {name:'highlights',label:'What’s included',type:'textarea',optional:true,initial:plan?.highlights?.join('\n'),
      hint:'Enter up to six features, one per line.'},
  ];
}

const planHighlights = (value:string | undefined) => (value ?? '').split('\n').map(line => line.trim()).filter(Boolean);

function PricingEditor({plan:initialPlan,currency,close}: {plan:Plan;currency:string;close:()=>void}) {
  const [plan] = useState(initialPlan);
  const price = plan.price_minor/100;
  const fee = (plan.joining_fee_minor ?? 0)/100;
  const priceFields:Field[] = [
    {name:'name',label:'Plan name',initial:plan.name},
    {name:'retired',label:'Retire this plan from new sales and assignments',type:'checkbox',initial:!!plan.retired},
    {name:'amount',label:'Membership price ('+currency+')',type:'number',min:0,max:10_000_000_000,step:'.01',initial:price},
    {name:'joining',label:'Joining fee ('+currency+')',type:'number',min:0,max:10_000_000_000,step:'.01',initial:fee},
    ...publicPlanFields(plan),
  ];
  return <FormDialog title="Edit plan & pricing" fields={priceFields} onClose={close}
    preview={values => {
      const total = Math.round(Number(values?.get('amount') ?? price)*100)+Math.round(Number(values?.get('joining') ?? fee)*100);
      return <div className="pricing-preview"><div><strong>Total for new checkouts</strong>
        <p>Existing memberships and submitted quotes keep their recorded amounts.</p></div>
        <output>{money(total,currency)}</output></div>;
    }} onSave={({amount,joining,highlights,offer,...values}) => api.patch('/membership-plans/'+plan.id,{...values,offer:offer ?? null,version:plan.version,
      price_minor:Math.round(amount*100),joining_fee_minor:Math.round(joining*100),highlights:planHighlights(highlights)})}/>;
}

export function GymAction({keyName,identity,close}: {keyName:string;identity:Identity;close:()=>void}) {
  const [key,id,secondary] = keyName.split(':');
  const memberPicker = ['membership','checkin','checkout','payment'].includes(key);
  const members = useData<List<Member>>(memberPicker ? '/members?limit=200' : null);
  const plans = useData<Plan[]>(['membership','plan-presentation','edit-plan'].includes(key) ? '/membership-plans' : null);
  const branches = useData<Branch[]>(['member','checkin','class'].includes(key) ? '/branches' : null);
  const staff = useData<{id:string;name:string;role:string}[]>(key === 'member' && identity.permissions.includes('manage_roles') ? '/staff' : null);
  const person = useData<Member>(['edit-member','change-trainer','phone-setup'].includes(key) || (memberPicker && id) ? '/members/'+encodeURIComponent(id) : null);
  const trainers = useData<{id:string;name:string}[]>(key === 'change-trainer' ? '/members/'+encodeURIComponent(id)+'/trainers' : null);
  if ([members,plans,branches,person,staff,trainers].some(query => query.isLoading)) return <Dialog title="Loading" onClose={close}><Loading/></Dialog>;
  const error = [members,plans,branches,person,staff,trainers].find(query => query.error)?.error;
  if (error) return <Dialog title="Unable to open form" onClose={close}><ErrorState error={error}/></Dialog>;
  if (key === 'class') return <ScheduleClass identity={identity} branches={branches.data ?? []} close={close}/>;
  if (key === 'phone-setup') return <ResetMobileSignIn endpoint={'/members/'+encodeURIComponent(id)+'/phone-setup'}
    phone={person.data?.phone} close={close}/>;
  const branch:Field = {name:'branch_id',label:'Branch',initial:branches.data?.[0]?.id || 'main',options:options(branches.data)};
  const memberOptions = options(members.data?.items);
  const selectedMember = person.data;
  if (selectedMember && !memberOptions.some(item => item.value === selectedMember.id)) {
    memberOptions.push({value:selectedMember.id,label:selectedMember.name});
  }
  const member:Field = {name:'member_id',label:'Member',initial:id,options:memberOptions};
  const currency = identity.tenant?.currency ?? 'INR';
  const selectedPlan = plans.data?.find(plan => plan.id === id);
  if (['plan-presentation','edit-plan'].includes(key) && !selectedPlan) {
    return <Dialog title="Plan unavailable" onClose={close}><div className="dialog-form"><p>This plan could not be loaded.</p></div></Dialog>;
  }
  const planChoices = plans.data?.filter(plan => !plan.retired).map(plan => ({
    value:plan.id,label:plan.name+' · '+money(plan.price_minor+(plan.joining_fee_minor ?? 0),currency),
  }));
  if (key === 'edit-plan' && selectedPlan) return <PricingEditor plan={selectedPlan} currency={currency} close={close}/>;
  const planCopy = publicPlanFields(selectedPlan);
  const amount:Field = {name:'amount',label:'Amount ('+currency+')',type:'number',min:.01,step:'0.01'};
  const moneyPayload = ({amount,...rest}:Record<string,any>) =>
    ({...rest,amount_minor:Math.round(amount*100),idempotency_key:crypto.randomUUID()});
  const workout:Field[] = [
    {name:'title',label:'Exercise or session',suggestions:exerciseNames},{name:'sets',label:'Sets',type:'number',min:1,initial:3},
    {name:'reps',label:'Repetitions',type:'number',min:1,initial:10},{name:'load_kg',label:'Load (kg)',type:'number',min:0,step:'0.1',initial:0},
    {name:'minutes',label:'Duration (minutes)',type:'number',min:0,initial:30},{name:'notes',label:'Notes',optional:true,type:'textarea'},
  ];
  if (key === 'member') return <AccountSetupForm title="Add member" onClose={close} fields={[
      {name:'name',label:'Full name'},{name:'email',label:'Email',type:'email',optional:true},{name:'phone',label:'Phone',type:'tel',optional:true},branch,
      {name:'joined_on',label:'Joining date',type:'date',optional:true},{name:'status',label:'Status',options:states,initial:'active'},
      {name:'trainer_id',label:'Assigned trainer',optional:true,options:options(staff.data?.filter(row => ['trainer','coach','nutrition'].includes(row.role)))},
      {name:'baseline_kg',label:'Joining weight (kg)',type:'number',min:1,step:'0.1',optional:true},
      {name:'goal',label:'Fitness goal',type:'textarea',optional:true},{name:'progress_consent',label:'Member consents to staff viewing progress',type:'checkbox'}
    ]} onSave={values => api.post<LoginSetupResult>('/members',{
      ...values,phone_login:Boolean(values.phone) && ['active','trial'].includes(values.status),
    })}/>;
  const forms:Record<string,{title:string;fields:Field[];save:(values:Record<string,any>)=>Promise<unknown>}> = {
    'edit-member':{title:'Edit member',fields:[
      {name:'name',label:'Full name',initial:person.data?.name},{name:'phone',label:'Phone',type:'tel',optional:true,initial:person.data?.phone},
      {name:'status',label:'Status',options:states,initial:person.data?.status},{name:'goal',label:'Fitness goal',type:'textarea',optional:true,initial:person.data?.goal},
      ...(person.data?.progress_consent === undefined ? [] : [{name:'progress_consent',label:'Member consents to staff viewing progress',type:'checkbox',initial:person.data.progress_consent}]),
    ],save:values => api.patch('/members/'+id,values)},
    'change-trainer':{title:'Change assigned trainer',fields:[
      {name:'trainer_id',label:'Trainer',initial:person.data?.trainer_id ?? 'none',
        options:[{value:'none',label:'Unassigned'},...options(trainers.data)]},
    ],save:values => api.put('/members/'+id+'/trainer',{trainer_id:values.trainer_id === 'none' ? null : values.trainer_id})},
    plan:{title:'Create membership plan',fields:[
      {name:'name',label:'Plan name'},{name:'duration_days',label:'Duration (days)',type:'number',min:1,initial:30},{...amount,min:0},
      {name:'joining',label:'Joining fee ('+currency+')',type:'number',min:0,step:'0.01',initial:0},...planCopy,
    ],save:({amount,joining,highlights,...values}) => api.post('/membership-plans',{...values,highlights:planHighlights(highlights),
      price_minor:Math.round(amount*100),joining_fee_minor:Math.round(joining*100)})},
    'plan-presentation':{title:'Edit public plan details',fields:planCopy,
      save:({highlights,offer,...values}) => api.patch('/membership-plans/'+id+'/presentation',{...values,offer:offer ?? null,highlights:planHighlights(highlights)})},
    membership:{title:secondary ? 'Renew membership' : 'Assign membership',fields:[member,{name:'plan_id',label:'Membership plan',options:planChoices,
      initial:planChoices?.some(option => option.value === secondary) ? secondary : undefined},
      {name:'starts_on',label:'Start date',type:'date',optional:true,hint:'Defaults to today or after an existing membership.'}],
      save:values => api.post('/memberships',values)},
    freeze:{title:'Freeze membership',fields:[{name:'days',label:'Freeze duration (days)',type:'number',min:1,max:90,initial:7}],
      save:values => api.post('/memberships/'+id+'/'+secondary+'/freeze',values)},
    checkin:{title:'Check in a member',fields:[member,branch],save:values => api.post('/attendance/check-in',values)},
    checkout:{title:'Check out a member',fields:[member],save:values => api.post('/attendance/check-out',values)},
    correct:{title:'Correct attendance',fields:[{name:'check_out',label:'Confirmed check-out time',type:'datetime-local'},
      {name:'reason',label:'Reason for correction',type:'textarea'}],save:values => api.patch('/attendance/'+id+'/'+secondary,values)},
    measurement:{title:'Add progress measurement',fields:[
      {name:'metric',label:'Measurement',options:choices(['weight','height','waist','chest','arm','hip','thigh','body_fat','muscle_mass','heart_rate']),initial:'weight'},
      {name:'value',label:'Measured value',type:'number',min:.01,step:'0.01',hint:'Use kg, cm, %, or bpm for the selected measurement.'},
      {name:'source',label:'Source',options:choices(['measured','device_estimate']),initial:'measured'},
      {name:'notes',label:'Notes',optional:true,type:'textarea'}],save:values => api.post('/progress',{...values,member_id:id || undefined})},
    workout:{title:'Log workout',fields:workout,save:values => api.post('/workouts',{...values,member_id:id || undefined})},
    'workout-plan':{title:'Create workout plan',fields:workout,save:values => api.post('/workouts/plans',{...values,member_id:id})},
    payment:{title:'Record payment',fields:[member,{name:'description',label:'Description'},amount,
      {name:'method',label:'Method',options:choices(['cash','upi','card','transfer']),initial:'cash'},{name:'reference',label:'Reference',optional:true}],
      save:values => api.post('/finance/payments',moneyPayload(values))},
  };
  const form = forms[key];
  return form ? <FormDialog title={form.title} fields={form.fields} onClose={close} onSave={form.save}/> : null;
}

