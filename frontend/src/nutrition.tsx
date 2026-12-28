import {useState} from 'react';
import {ArrowRight, CalendarDays, Check, Copy, Pencil, Plus, Search, Upload, UsersRound, Utensils} from 'lucide-react';
import {checkoutRequestId} from '@formline/api-client';
import type {Identity, MealFood, MealSlot, MealStatus, NutritionAssignment, NutritionCadence, NutritionDay, NutritionDraft, NutritionMeal, NutritionSchedule, NutritionTemplate} from '@formline/shared-types';
import {BranchFilter, changeFilters, daysBefore, localDate, MemberSelector, route, useAction} from './page-tools';
import type {PageParams} from './page-tools';
import {MemberMultiPicker} from './member-multi-picker';
import type {Candidate} from './member-multi-picker';
import {FoodPicker} from './health-tools';
import {MealPlanImport} from './meal-plan-import';
import {portionLabel,validPortion} from '@formline/shared-types/health-tools';
import {api, downloadTable, useApp} from './state';
import {dateText, Dialog, DownloadButton, Empty, ErrorState, FormDialog, Loading, PageHeader, Panel, Status, useData} from './ui';
import {PaginatedList} from './pagination';

const cycles = {daily:1,weekly:7,monthly:31};
const cadences = Object.keys(cycles) as NutritionCadence[];
const slots:Record<MealSlot,string> = {breakfast:'Breakfast',morning_snack:'Morning snack',lunch:'Lunch',
  afternoon_snack:'Afternoon snack',dinner:'Dinner',evening_snack:'Evening snack'};
const mealSlots = Object.keys(slots) as MealSlot[];
const macros = [['calories','Calories'],['protein_g','Protein (g)'],['carbs_g','Carbs (g)'],['fat_g','Fat (g)']] as const;
const statusChoices = [{value:'planned',label:'Planned'},{value:'completed',label:'Completed'},{value:'skipped',label:'Skipped'}];
type DraftMeal = NutritionMeal & {key:string};
type AssignmentResult = {assigned:{name:string}[];unavailable:{member_id:string;name:string;reason:string}[]};
type Change = {row:NutritionAssignment;kind:'edit'|'refresh'|'end'};

function MealFoodItem({food}: {food:MealFood}) {
  return <li>{food.fdc_id ? <a className="text-link" href={'#'+route('health-tools',{food:food.fdc_id,grams:food.grams})}>
    {food.name}</a> : food.name}{food.portion && ' · '+food.portion}</li>;
}

export function Nutrition({identity,params}: {identity:Identity;params:PageParams}) {
  const own = !!identity.user.member_id;
  const member = own ? null : params.get('member');
  const tab = own ? 'schedule' : params.get('tab') === 'schedule' ? 'schedule' : 'library';
  const today = localDate(identity.tenant?.timezone);
  const [query,setQuery] = useState('');
  const [cadence,setCadence] = useState('');
  const [archived,setArchived] = useState(false);
  const [editor,setEditor] = useState<{source?:NutritionTemplate;copy?:boolean;draft?:NutritionDraft}>();
  const [importing,setImporting] = useState(false);
  const [preview,setPreview] = useState<NutritionTemplate>();
  const [assign,setAssign] = useState<NutritionTemplate>();
  const [availability,setAvailability] = useState<NutritionTemplate>();
  const templates = useData<NutritionTemplate[]>(!own && tab === 'library' ? '/nutrition/templates' : null);
  const action = useAction();
  const change = (updates:Record<string,string|null>) => changeFilters('nutrition',params,updates);
  const matches = templates.data?.filter(row => row.archived === archived && (!cadence || row.cadence === cadence) &&
    [row.title,row.focus,...row.meals.map(meal => meal.title)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <PageHeader title={own ? 'My nutrition' : 'Nutrition'} caption={own ? 'See your meal plan, prep your groceries, and log meals as you go.' :
      'Create reusable meal plans, schedule them for members, and review adherence.'}
      actions={<><a className="button secondary" href="#health-tools">Food lookup &amp; BMI</a>
        {!own && tab === 'library' && <>
          <button className="button secondary" onClick={() => setImporting(true)}><Upload size={17}/>Import plan</button>
          <button className="button primary" onClick={() => setEditor({})}><Plus size={17}/>Create meal plan</button>
        </>}</>}/>
    {!own && <nav className="module-nav" aria-label="Nutrition views">
      <a className="button secondary" href={'#'+route('nutrition',{tab:'library',member})} aria-current={tab === 'library' ? 'page' : undefined}>Meal plan library</a>
      <a className="button secondary" href={'#'+route('nutrition',{tab:'schedule',member})} aria-current={tab === 'schedule' ? 'page' : undefined}>Member meal plans</a>
      {tab === 'schedule' && <MemberSelector member={member ?? ''} onChange={value => change({member:value,p:null})}/>}
    </nav>}
    {tab === 'library' && <Panel title="Meal plan library" caption={matches ? matches.length+' '+(matches.length === 1 ? 'plan' : 'plans') : undefined}>
      <div className="filter-bar nutrition-filters">
        <label>Search meal plans<span className="nutrition-search"><Search size={16} aria-hidden="true"/>
          <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Plan, focus, or meal"/></span></label>
        <label>Repeat cycle<select value={cadence} onChange={event => setCadence(event.target.value)}>
          <option value="">All cycles</option>{cadences.map(value => <option value={value} key={value}>{value[0].toUpperCase()+value.slice(1)}</option>)}</select></label>
        <label>Availability<select value={archived ? 'archived' : 'active'} onChange={event => setArchived(event.target.value === 'archived')}>
          <option value="active">Available</option><option value="archived">Archived</option></select></label>
      </div>
      {templates.isLoading && <Loading/>}{templates.error && <ErrorState error={templates.error}/>}
      {matches?.length ? <PaginatedList key={JSON.stringify([query,cadence,archived])} items={matches} label="Meal plan library" pageSize={9}>
        {items => <div className="tile-grid nutrition-grid">{items.map(row => {
        const editable = row.built_in || row.created_by === identity.user.id || ['owner','manager','admin'].includes(identity.user.role);
        const plannedDays = new Set(row.meals.map(meal => meal.day)).size;
        return <article className="tile planning-template" key={row.id}>
          <div className="nutrition-card-head"><span className="metric-icon mint"><Utensils size={19}/></span>
            <span className="nutrition-cycle">{row.cadence}</span></div>
          <h3><button type="button" className="nutrition-card-title" onClick={() => setPreview(row)} aria-label={'Preview '+row.title}>
            <span>{row.title}</span><ArrowRight size={17} aria-hidden="true"/>
          </button></h3>
          <p>{row.focus || row.notes || (row.built_in ? 'Starter meal plan' : 'Custom meal plan')}</p>
          <div className="nutrition-card-facts">
            <span><CalendarDays size={15}/>{plannedDays} {plannedDays === 1 ? 'day' : 'days'} planned</span>
            <span><Utensils size={15}/>{row.meals.length} {row.meals.length === 1 ? 'meal' : 'meals'}</span>
          </div>
          <div className="row-actions nutrition-card-actions">
            {!row.archived && <button className="button primary small" onClick={() => setAssign(row)}><UsersRound size={14}/>Assign</button>}
            {editable && !row.archived && <button className="button secondary small" onClick={() => setEditor({source:row})}><Pencil size={14}/>Edit</button>}
            <button className="button secondary small" onClick={() => setEditor({source:row,copy:true})}><Copy size={14}/>Copy</button>
            {editable && row.version > 0 && <button className="button secondary small" onClick={() => setAvailability(row)}>{row.archived ? 'Restore' : 'Archive'}</button>}
          </div>
        </article>;
      })}</div>}</PaginatedList> : matches && <Empty title="No meal plans match your filters"/>}
    </Panel>}
    {tab === 'schedule' && (own || member ? <MealSchedule key={member ?? 'own'} own={own} member={member} today={today}/> :
      <Panel title="Member meal plans"><Empty title="Choose a member to review their meal plan"/></Panel>)}
    {importing && <MealPlanImport close={() => setImporting(false)} onReview={draft => {
      setImporting(false);setEditor({draft});
    }}/>}
    {editor && <MealPlanEditor {...editor} close={() => setEditor(undefined)}/>}
    {preview && <MealPreview template={preview} close={() => setPreview(undefined)}/>}
    {assign && <AssignMeals template={assign} member={member} today={today} close={() => setAssign(undefined)}/>}
    {availability && <Dialog title={(availability.archived ? 'Restore ' : 'Archive ')+availability.title} onClose={() => setAvailability(undefined)}>
      <div className="dialog-form"><p>{availability.archived ? 'Make this plan available for new assignments.' :
        'Archive this template for future assignments. Members keep their assigned meal schedule.'}</p>
        {action.feedback}<div className="dialog-actions">
          <button className="button secondary" onClick={() => setAvailability(undefined)}>Cancel</button>
          <button className="button primary" disabled={action.waiting} onClick={async () => {
            if (await action.run(() => api.patch('/nutrition/templates/'+availability.id+'/status',
              {archived:!availability.archived,version:availability.version}),availability.archived ? 'Template restored' : 'Template archived')) setAvailability(undefined);
          }}>{availability.archived ? 'Restore template' : 'Archive template'}</button>
        </div></div>
    </Dialog>}
  </>;
}

function MealPreview({template,close}: {template:NutritionTemplate;close:()=>void}) {
  const days = [...new Set(template.meals.map(meal => meal.day))].sort((a,b) => a-b);
  const [day,setDay] = useState(days[0]);
  return <Dialog title={template.title} onClose={close}>
    <div className="dialog-form">
      <div className="row-actions"><Status>{template.cadence}</Status>{template.built_in && <Status>Starter template</Status>}</div>
      {template.notes && <p>{template.notes}</p>}
      {days.length > 1 && <label>Cycle day<select value={day} onChange={event => setDay(Number(event.target.value))}>
        {days.map(value => <option key={value} value={value}>Day {value}</option>)}</select></label>}
      <div className="planning-days">{template.meals.filter(meal => meal.day === day).sort((a,b) => mealSlots.indexOf(a.slot)-mealSlots.indexOf(b.slot))
        .map(meal => <article className="tile meal-entry" key={meal.slot}>
          <div><small>{slots[meal.slot]}</small><h3>{meal.title}</h3></div>
          <ul className="exercise-log">{meal.foods.map((food,index) => <MealFoodItem key={index} food={food}/>)}</ul>
          <div className="row-actions">{macros.filter(([key]) => meal[key] != null).map(([key,label]) => <Status key={key}>{label} {meal[key]}</Status>)}</div>
          {meal.notes && <p>{meal.notes}</p>}
        </article>)}</div>
    </div>
  </Dialog>;
}

function MealPlanEditor({source,copy,draft,close}: {source?:NutritionTemplate;copy?:boolean;draft?:NutritionDraft;close:()=>void}) {
  const initial = draft ?? source;
  const [cadence,setCadence] = useState<NutritionCadence>(initial?.cadence ?? 'daily');
  const [title,setTitle] = useState(initial ? initial.title+(copy ? ' copy' : '') : '');
  const [day,setDay] = useState(initial?.meals[0]?.day ?? 1);
  const [target,setTarget] = useState(2);
  const [meals,setMeals] = useState<DraftMeal[]>(() => initial?.meals.map(row => ({...row,key:checkoutRequestId()})) ?? []);
  const [foodPicker,setFoodPicker] = useState<{mealKey:string;replace?:number;query?:string}>();
  const editing = source && !copy;
  const action = useAction();
  const current = meals.filter(row => row.day === day);
  const nextSlot = mealSlots.find(slot => !current.some(row => row.slot === slot));
  const visibleDays = Array.from({length:cycles[cadence]},(_,index) => index+1);
  const hasOutOfRange = meals.some(row => row.day > cycles[cadence]);
  function update(item:DraftMeal,fields:Partial<DraftMeal>) {
    setMeals(rows => rows.map(row => row.key === item.key ? {...row,...fields} : row));
  }
  function updateFoods(mealKey:string,change:(foods:DraftMeal['foods'])=>DraftMeal['foods']) {
    setMeals(rows => rows.map(row => row.key === mealKey ? {...row,foods:change(row.foods),
      calories:null,protein_g:null,carbs_g:null,fat_g:null} : row));
  }
  return <><Dialog title={editing ? 'Edit meal plan' : draft ? 'Review imported meal plan' : 'Create meal plan'} onClose={close}>
    <form className="dialog-form" onSubmit={async event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const saved = await action.run(() => {
        const payload = {title,focus:form.get('focus'),cadence,notes:form.get('notes'),meals:meals.map(({key,...row}) => {
          if (!row.title.trim() || !row.foods.length || row.foods.some(food => food.fdc_id && !validPortion(food.grams ?? 0))) {
            throw new Error('Day '+row.day+' · '+slots[row.slot]+' needs a meal name and at least one food with a valid portion.');
          }
          return row;
        })};
        return editing ? api.put('/nutrition/templates/'+source.id,{...payload,version:source.version}) : api.post('/nutrition/templates',payload);
      },'Meal plan saved');
      if (saved) close();
    }}>
      {editing && source.built_in && <p className="quiet">Edit this starter plan for your gym. Apply the latest template from a member’s assignments to update their future meals.</p>}
      {draft && <p className="quiet">Check the meals and portions before saving. Use Match to food list to verify imported foods with incomplete nutrition data.</p>}
      <div className="form-grid">
        <label className="form-wide">Plan name<input required maxLength={120} value={title} onChange={event => setTitle(event.target.value)}/></label>
        <label>Repeat cycle<select value={cadence} onChange={event => {setCadence(event.target.value as NutritionCadence);setDay(1);setTarget(2);}}>
          <option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label>
        <label>Focus<input name="focus" defaultValue={initial?.focus} maxLength={120} placeholder="For example, balanced vegetarian"/></label>
        <label className="form-wide">Plan notes<textarea name="notes" defaultValue={initial?.notes} rows={2} maxLength={500}/></label>
      </div>
      {hasOutOfRange && <div className="feature-row"><p>Some meals fall outside this cycle.</p><button type="button" className="button secondary small"
        onClick={() => setMeals(rows => rows.filter(row => row.day <= cycles[cadence]))}>Remove out-of-range meals</button></div>}
      {cycles[cadence] > 1 && <div className="filter-bar">
        <label>Cycle day<select value={day} onChange={event => setDay(Number(event.target.value))}>{visibleDays.map(value =>
          <option key={value} value={value}>Day {value} ({meals.filter(row => row.day === value).length} meals)</option>)}</select></label>
        <label>Copy meals to<select value={target} onChange={event => setTarget(Number(event.target.value))}>{visibleDays.map(value =>
          <option key={value} value={value}>Day {value}</option>)}</select></label>
        <button type="button" className="button secondary small" disabled={day === target || !current.some(row =>
          !meals.some(other => other.day === target && other.slot === row.slot))} onClick={() => setMeals(rows => [
          ...rows,...current.filter(row => !rows.some(other => other.day === target && other.slot === row.slot))
            .map(row => ({...row,day:target,key:checkoutRequestId()})),
        ])}>Copy empty meal slots</button>
      </div>}
      {current.map(item => <fieldset className="exercise-editor" key={item.key}><legend>{slots[item.slot]}</legend>
        <div className="form-grid">
          <label>Meal time<select value={item.slot} onChange={event => update(item,{slot:event.target.value as MealSlot})}>
            {mealSlots.filter(slot => slot === item.slot || !current.some(row => row.slot === slot)).map(slot =>
              <option key={slot} value={slot}>{slots[slot]}</option>)}</select></label>
          <label>Meal name<input required maxLength={120} value={item.title} onChange={event => update(item,{title:event.target.value})}/></label>
          <div className="form-wide meal-foods">
            <h3>Foods and portions</h3>
            {item.foods.map((food,index) => <div className="tile meal-food-row" key={index}>
              <strong>{food.name}</strong>
              {food.fdc_id ? <label>Portion (g)<input aria-label={'Portion weight for '+food.name} type="number"
                min="0.1" max="10000" step="any" required value={food.grams ?? ''} onChange={event => {
                  const grams = event.target.valueAsNumber;
                  updateFoods(item.key,foods => foods.map((row,position) => position === index ?
                    {...row,grams:Number.isFinite(grams) ? grams : null,portion:validPortion(grams) ? portionLabel(grams) : ''} : row));
                }}/></label> : <><small>{food.portion || 'No saved portion'}</small>
                <button type="button" className="button secondary small" onClick={() => setFoodPicker({mealKey:item.key,replace:index,query:food.name})}>
                  Match to food list</button></>}
              <button type="button" className="button secondary small" aria-label={'Remove '+food.name}
                onClick={() => updateFoods(item.key,foods => foods.filter((_,position) => position !== index))}>Remove</button>
            </div>)}
            <button type="button" className="button secondary small" disabled={item.foods.length >= 16}
              onClick={() => setFoodPicker({mealKey:item.key})}><Plus size={16}/>Choose food</button>
            <small>Meal nutrition totals use USDA values for the selected foods and portions.</small>
          </div>
          <label className="form-wide">Meal notes<textarea rows={2} maxLength={400} value={item.notes} onChange={event => update(item,{notes:event.target.value})}/></label>
        </div>
        <button className="button secondary small" type="button" onClick={() => setMeals(rows => rows.filter(row => row.key !== item.key))}>Remove meal</button>
      </fieldset>)}
      {!current.length && <p className="quiet">No meals on day {day}. Add a meal or leave the day open.</p>}
      {action.feedback}<div className="dialog-actions">
        <button type="button" className="button secondary" disabled={!nextSlot} onClick={() => {
          if (nextSlot) setMeals(rows => [...rows,{key:checkoutRequestId(),day,slot:nextSlot,title:'',foods:[],notes:''}]);
        }}><Plus size={16}/>Add meal</button>
        <button className="button primary" disabled={action.waiting || !meals.length || hasOutOfRange}>Save meal plan</button>
      </div>
    </form>
  </Dialog>{foodPicker && <FoodPicker initialQuery={foodPicker.query} close={() => setFoodPicker(undefined)} onAdd={food => {
    updateFoods(foodPicker.mealKey,foods => foodPicker.replace === undefined ? [...foods,food] :
      foods.map((row,index) => index === foodPicker.replace ? food : row));
    setFoodPicker(undefined);
  }}/>}</>;
}

function AssignMeals({template,member,today,close}: {template:NutritionTemplate;member:string|null;today:string;close:()=>void}) {
  const [branch,setBranch] = useState('');
  const [start,setStart] = useState(today);
  const [selection,setSelection] = useState<Candidate[]>();
  const [result,setResult] = useState<AssignmentResult>();
  const preset = useData<Candidate>(member ? '/members/'+encodeURIComponent(member) : null);
  const selected = selection ?? (preset.data ? [preset.data] : []);
  const action = useAction();
  return <Dialog title={'Assign '+template.title} onClose={close}><form className="dialog-form" onSubmit={async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await action.run(async () => {
      const response = await api.post<AssignmentResult>('/nutrition/templates/'+template.id+'/assign',
        {starts_on:start,ends_on:form.get('ends_on') || null,note:form.get('note'),member_ids:selected.map(row => row.id)});
      if (response.unavailable.length) {
        setResult(response);
        setSelection(selected.filter(row => response.unavailable.some(item => item.member_id === row.id)));
      } else {
        useApp.getState().setNotice('Meal plan assigned to '+response.assigned.length+(response.assigned.length === 1 ? ' member' : ' members'));
        close();
      }
    },'');
  }}>
    <div className="form-grid">
      <label>Start date<input type="date" min={today} required value={start} onChange={event => setStart(event.target.value)}/></label>
      <label>End date<input name="ends_on" type="date" min={start}/></label>
      <label className="form-wide">Note for selected members<textarea name="note" rows={2} maxLength={400}/></label>
      <BranchFilter value={branch} onChange={setBranch}/>
    </div>
    <MemberMultiPicker key={branch} endpoint="/nutrition/assignable-members" branch={branch}
      max={50} selected={selected} onChange={setSelection}/>
    {result && <div className="tile" role="status"><strong>{result.assigned.length} assigned</strong><ul className="exercise-log">
      {result.unavailable.map(row => <li key={row.member_id}>{row.name} · {row.reason}</li>)}</ul></div>}
    {action.feedback}<div className="dialog-actions"><button type="button" className="button secondary" onClick={close}>Close</button>
      <button className="button primary" disabled={action.waiting || !selected.length}>Assign to {selected.length} {selected.length === 1 ? 'member' : 'members'}</button></div>
  </form></Dialog>;
}

type ScheduledMeal = NonNullable<NutritionDay['plan']>['meals'][number];
function MealSchedule({own,member,today}: {own:boolean;member:string|null;today:string}) {
  const [from,setFrom] = useState(today);
  const [range,setRange] = useState(7);
  const [pick,setPick] = useState(today);
  const [mealEdit,setMealEdit] = useState<ScheduledMeal>();
  const [assignmentEdit,setAssignmentEdit] = useState<Change>();
  const schedule = useData<NutritionSchedule>(route('/nutrition/schedule',{member_id:member,starts_on:from,days:range}));
  const assignments = useData<NutritionAssignment[]>(!own ? route('/nutrition/assignments',{member_id:member}) : null);
  const day = schedule.data?.days.find(row => row.date === pick);
  const plan = day?.plan;
  const action = useAction();
  const grocery = new Map<string,{name:string;portion:string;count:number}>();
  for (const row of schedule.data?.days ?? []) for (const meal of row.plan?.meals ?? []) for (const food of meal.foods) {
    const key = [food.name.toLowerCase(),food.portion.toLowerCase()].join('|');
    grocery.set(key,{...food,count:1+(grocery.get(key)?.count ?? 0)});
  }
  function navigate(date:string) {
    setFrom(date);
    setPick(date);
  }
  function record(item:ScheduledMeal,status:MealStatus,note = item.tracking?.note ?? '') {
    return api.put('/nutrition/tracking/'+pick+'/'+item.slot,{assignment_id:plan?.id,status,note});
  }
  return <>
    <Panel title="Meal schedule" className="nutrition-schedule-panel" action={!!grocery.size && <DownloadButton onClick={() => downloadTable('grocery-list.csv',
      ['Food','Portion per meal','Times planned'],[...grocery.values()].sort((a,b) => a.name.localeCompare(b.name)).map(row => [row.name,row.portion,row.count]))}>Grocery list</DownloadButton>}>
      <div className="filter-bar meal-calendar-toolbar">
        <label>Calendar view<select value={range} onChange={event => {setRange(Number(event.target.value));setFrom(pick);}}>
          <option value={1}>Day</option><option value={7}>Week</option><option value={31}>31 days</option></select></label>
        <label>Starting date<input type="date" value={from} onChange={event => {if (event.target.value) navigate(event.target.value);}}/></label>
        <div className="row-actions"><button className="button secondary small" onClick={() => navigate(daysBefore(from,range))}>Previous</button>
          <button className="button secondary small" onClick={() => navigate(today)}>Today</button>
          <button className="button secondary small" onClick={() => navigate(daysBefore(from,-range))}>Next</button></div>
      </div>
      {schedule.isLoading && <Loading/>}{schedule.error && <ErrorState error={schedule.error}/>}
      {schedule.data && <>
        {schedule.data.tracked ? <div className="planning-stats">
          <div><strong>{schedule.data.completed}</strong><span>Completed meals</span></div><div><strong>{schedule.data.skipped}</strong><span>Skipped meals</span></div>
          <div><strong>{schedule.data.remaining}</strong><span>Remaining through today</span></div>
        </div> : <p className="quiet">Tracking is visible to staff when the member shares progress.</p>}
        {range > 1 && <div className="meal-dates" role="group" aria-label="Meal schedule dates">
          {schedule.data.days.map(row => <button key={row.date} type="button" className="button secondary small"
            aria-pressed={row.date === pick} onClick={() => setPick(row.date)}><CalendarDays size={15}/>{dateText(row.date)}
            <small>{row.plan?.meals.length ?? 0} {row.plan?.meals.length === 1 ? 'meal' : 'meals'}</small></button>)}
        </div>}
        {plan ? <div className="planning-days"><section className="planning-day">
          <h3>{plan.title}</h3><p className="quiet">{dateText(pick)} · Cycle day {plan.cycle_day}</p>
          {plan.notes && <p>{plan.notes}</p>}{plan.note && <p>{plan.note}</p>}
          {!plan.meals.length && <Empty title="No meals planned for this day"/>}
          {plan.meals.map(meal => <article className="tile meal-entry" key={meal.slot}>
            <div className="feature-row"><div><small>{slots[meal.slot]}</small><h3>{meal.title}</h3></div>
              {schedule.data!.tracked && <Status>{meal.tracking?.status ?? 'planned'}</Status>}</div>
            <ul className="exercise-log">{meal.foods.map((food,index) => <MealFoodItem key={index} food={food}/>)}</ul>
            <div className="row-actions">{macros.filter(([key]) => meal[key] != null).map(([key,label]) => <Status key={key}>{label} {meal[key]}</Status>)}</div>
            {meal.notes && <p>{meal.notes}</p>}{meal.tracking?.note && <p className="quiet">Meal log · {meal.tracking.note}</p>}
            {own && pick <= schedule.data!.today && <div className="row-actions">
              {meal.tracking?.status !== 'completed' && <button className="button primary small" disabled={action.waiting}
                onClick={() => action.run(() => record(meal,'completed'),'Meal completed')}><Check size={16}/>Mark complete</button>}
              {meal.tracking?.status !== 'skipped' && <button className="button secondary small" disabled={action.waiting}
                onClick={() => action.run(() => record(meal,'skipped'),'Meal skipped')}>Skip</button>}
              {meal.tracking && meal.tracking.status !== 'planned' && <button className="button secondary small" disabled={action.waiting}
                onClick={() => action.run(() => record(meal,'planned'),'Meal reset')}>Reset</button>}
              <button className="button secondary small" onClick={() => setMealEdit(meal)}>Meal note</button>
            </div>}
          </article>)}
        </section></div> : <Empty title="No meal plan on this date"/>}
      </>}
      {action.feedback}
    </Panel>
    {!own && <Panel title="Meal plan assignments" action={<a className="text-link" href={'#'+route('nutrition',{tab:'library',member})}>Assign from the library</a>}>
      {assignments.isLoading && <Loading/>}{assignments.error && <ErrorState error={assignments.error}/>}
      {assignments.data?.length ? <PaginatedList items={assignments.data} label="Meal plan assignments">
        {items => items.map(row => <div key={row.id} className="feature-row nutrient-assignment">
        <div><strong>{row.title}</strong><p>{dateText(row.starts_on)} · {row.ends_on ? dateText(row.ends_on) : 'Ongoing'}</p>
          {row.next_update_on && <p>Update scheduled for {dateText(row.next_update_on)}</p>}</div>
        <div className="row-actions"><Status>{row.status}</Status>
          {['active','scheduled'].includes(row.status) && <>
            <button className="button secondary small" onClick={() => setAssignmentEdit({row,kind:'edit'})}>Edit assignment</button>
            <button className="button secondary small" onClick={() => setAssignmentEdit({row,kind:'refresh'})}>Apply latest template</button>
            <button className="button secondary small" onClick={() => setAssignmentEdit({row,kind:'end'})}>{row.status === 'scheduled' ? 'Cancel assignment' : 'End plan'}</button>
          </>}
        </div>
      </div>)}</PaginatedList> : assignments.data && <Empty title="No meal plans assigned"/>}
    </Panel>}
    {mealEdit && <FormDialog title={'Log '+mealEdit.title} onClose={() => setMealEdit(undefined)}
      fields={[{name:'status',label:'Meal status',options:statusChoices,initial:mealEdit.tracking?.status ?? 'planned'},
        {name:'note',label:'Personal meal note',type:'textarea',optional:true,initial:mealEdit.tracking?.note}]}
      onSave={values => record(mealEdit,values.status,values.note ?? '')}/>}
    {assignmentEdit && member && <EditAssignment {...assignmentEdit} member={member} close={() => setAssignmentEdit(undefined)}/>}
  </>;
}

function EditAssignment({row,kind,member,close}: Change & {member:string;close:()=>void}) {
  const endpoint = '/nutrition/assignments/'+encodeURIComponent(member)+'/'+row.id;
  const action = useAction();
  if (kind === 'edit') return <FormDialog title="Edit meal plan assignment" onClose={close}
    fields={[...(row.status === 'scheduled' ? [{name:'starts_on',label:'Start date',type:'date',initial:row.starts_on}] : []),
      {name:'ends_on',label:'End date',type:'date',initial:row.ends_on ?? '',optional:true},
      {name:'note',label:'Note for member',type:'textarea',initial:row.note,optional:true}]}
    onSave={values => api.patch(endpoint,{...values,version:row.version})}/>;
  const label = kind === 'refresh' ? 'Apply latest template' : row.status === 'scheduled' ? 'Cancel assignment' : 'End meal plan';
  return <Dialog title={label} onClose={close}><div className="dialog-form">
    <p>{kind === 'refresh' ? 'The latest template will apply from tomorrow or the scheduled start date. Earlier meal logs stay available.' :
      row.status === 'scheduled' ? 'This plan will be removed from the member’s upcoming schedule.' : 'The plan will end after today. The member keeps their past meal logs.'}</p>
    {action.feedback}<div className="dialog-actions">
      <button className="button secondary" onClick={close}>Back</button>
      <button className="button primary" disabled={action.waiting} onClick={async () => {
        if (await action.run(() => api.post(endpoint+'/'+kind,{version:row.version}))) close();
      }}>{label}</button>
    </div></div></Dialog>;
}
