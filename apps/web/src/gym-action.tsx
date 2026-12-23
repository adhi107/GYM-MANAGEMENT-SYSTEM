import type {Identity,Member} from '@formline/shared-types';
import {api} from './state';
import {Dialog,ErrorState,FormDialog,Loading,useData} from './ui';
import type {Field} from './ui';
import {choices,options} from './page-tools';
import type {Branch,List,Plan} from './page-tools';

const states = choices(['active','inactive','suspended','trial']);
export function GymAction({keyName,identity,close}: {keyName:string;identity:Identity;close:()=>void}) {
  const [key,id,secondary] = keyName.split(':');
  const memberPicker = ['membership','checkin','checkout','payment'].includes(key);
  const members = useData<List<Member>>(memberPicker ? '/members?limit=200' : null);
  const plans = useData<Plan[]>(key === 'membership' ? '/membership-plans' : null);
  const branches = useData<Branch[]>(['member','checkin','expense','class'].includes(key) ? '/branches' : null);
  const staff = useData<{id:string;name:string;role:string}[]>(key === 'member' && identity.permissions.includes('manage_roles') ? '/staff' : null);
  const person = useData<Member>(key === 'edit-member' || (memberPicker && id) ? '/members/'+encodeURIComponent(id) : null);
  if ([members,plans,branches,person,staff].some(query => query.isLoading)) return <Dialog title="Loading" onClose={close}><Loading/></Dialog>;
  const error = [members,plans,branches,person,staff].find(query => query.error)?.error;
  if (error) return <Dialog title="Unable to open form" onClose={close}><ErrorState error={error}/></Dialog>;
  const branch:Field = {name:'branch_id',label:'Branch',initial:branches.data?.[0]?.id || 'main',options:options(branches.data)};
  const memberOptions = options(members.data?.items);
  const selectedMember = person.data;
  if (selectedMember && !memberOptions.some(item => item.value === selectedMember.id)) {
    memberOptions.push({value:selectedMember.id,label:selectedMember.name});
  }
  const member:Field = {name:'member_id',label:'Member',initial:id,options:memberOptions};
  const currency = identity.tenant?.currency ?? 'INR';
  const amount:Field = {name:'amount',label:'Amount ('+currency+')',type:'number',min:.01,step:'0.01'};
  const moneyPayload = ({amount,...rest}:Record<string,any>) =>
    ({...rest,amount_minor:Math.round(amount*100),idempotency_key:crypto.randomUUID()});
  const workout:Field[] = [
    {name:'title',label:'Exercise or session'},{name:'sets',label:'Sets',type:'number',min:1,initial:3},
    {name:'reps',label:'Repetitions',type:'number',min:1,initial:10},{name:'load_kg',label:'Load (kg)',type:'number',min:0,step:'0.1',initial:0},
    {name:'minutes',label:'Duration (minutes)',type:'number',min:0,initial:30},{name:'notes',label:'Notes',optional:true,type:'textarea'},
  ];
  const forms:Record<string,{title:string;fields:Field[];save:(values:Record<string,any>)=>Promise<unknown>}> = {
    member:{title:'Add member',fields:[
      {name:'name',label:'Full name'},{name:'email',label:'Email',type:'email',optional:true},{name:'phone',label:'Phone',type:'tel',optional:true},branch,
      {name:'joined_on',label:'Joining date',type:'date',optional:true},{name:'status',label:'Status',options:states,initial:'active'},
      {name:'trainer_id',label:'Assigned trainer',optional:true,options:options(staff.data?.filter(row => ['trainer','coach','nutrition'].includes(row.role)))},
      {name:'baseline_kg',label:'Joining weight (kg)',type:'number',min:1,step:'0.1',optional:true},
      {name:'username',label:'Member login username',optional:true},{name:'password',label:'Temporary password',type:'password',optional:true},
      {name:'goal',label:'Fitness goal',type:'textarea',optional:true},{name:'progress_consent',label:'Member consents to staff viewing progress',type:'checkbox'}
    ],save:values => api.post('/members',values)},
    'edit-member':{title:'Edit member',fields:[
      {name:'name',label:'Full name',initial:person.data?.name},{name:'phone',label:'Phone',type:'tel',optional:true,initial:person.data?.phone},
      {name:'status',label:'Status',options:states,initial:person.data?.status},{name:'goal',label:'Fitness goal',type:'textarea',optional:true,initial:person.data?.goal},
      ...(person.data?.progress_consent === undefined ? [] : [{name:'progress_consent',label:'Member consents to staff viewing progress',type:'checkbox',initial:person.data.progress_consent}]),
    ],save:values => api.patch('/members/'+id,values)},
    plan:{title:'Create membership plan',fields:[
      {name:'name',label:'Plan name'},{name:'duration_days',label:'Duration (days)',type:'number',min:1,initial:30},{...amount,min:0},
      {name:'description',label:'Description',optional:true,type:'textarea'},{name:'joining',label:'Joining fee ('+currency+')',type:'number',min:0,step:'0.01',initial:0}
    ],save:({amount,joining,...values}) => api.post('/membership-plans',{...values,price_minor:Math.round(amount*100),joining_fee_minor:Math.round(joining*100)})},
    membership:{title:'Assign membership',fields:[member,{name:'plan_id',label:'Membership plan',options:options(plans.data)},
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
    class:{title:'Schedule group class',fields:[{name:'title',label:'Class name'},{name:'instructor',label:'Instructor'},branch,
      {name:'starts_at',label:'Start time',type:'datetime-local'},{name:'capacity',label:'Capacity',type:'number',min:1,initial:15}],
      save:values => api.post('/classes',values)},
    payment:{title:'Record payment',fields:[member,{name:'description',label:'Description'},amount,
      {name:'method',label:'Method',options:choices(['cash','upi','card','transfer']),initial:'cash'},{name:'reference',label:'Reference',optional:true}],
      save:values => api.post('/finance/payments',moneyPayload(values))},
    expense:{title:'Record expense',fields:[{name:'description',label:'Description'},{name:'category',label:'Category'},amount,branch,
      {name:'incurred_on',label:'Expense date',type:'date',optional:true}],save:values => api.post('/finance/expenses',moneyPayload(values))},
  };
  const form = forms[key];
  return form ? <FormDialog title={form.title} fields={form.fields} onClose={close} onSave={form.save}/> : null;
}

