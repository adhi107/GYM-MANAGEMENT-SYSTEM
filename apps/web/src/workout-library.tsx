import {useId,useState} from 'react';
import {exerciseNames,workoutCadences,workoutFocuses,workoutLevels} from '@formline/shared-types/form-options';
import type {WorkoutCadence} from '@formline/shared-types/form-options';
import {ArrowRight, CalendarDays, Check, ChevronRight, Copy, Dumbbell, Pencil, Plus, Trash2, UsersRound} from 'lucide-react';
import {checkoutRequestId} from '@formline/api-client';
import type {Exercise, Identity, Workout, WorkoutProgram, WorkoutSchedule, WorkoutTemplate} from '@formline/shared-types';
import {BranchFilter, changeFilters, daysBefore, localDate, MemberSelector, route, useAction} from './page-tools';
import type {Open,PageParams} from './page-tools';
import {api,downloadTable} from './state';
import {dateText, Dialog, DownloadButton, Empty, ErrorState, FormDialog, Loading, PageHeader, Panel, Status, Table, useData} from './ui';
import {PaginatedList} from './pagination';
import {MemberMultiPicker} from './member-multi-picker';
import type {Candidate} from './member-multi-picker';

const blankExercise:Exercise = {title:'',sets:3,reps:10,minutes:0,load_kg:0,notes:'',day:1};
const cadenceOptions = Object.keys(workoutCadences) as WorkoutCadence[];
const cycleFor = (routine:WorkoutTemplate) => workoutCadences[routine.cadence ?? 'daily'];
type Editable = Pick<WorkoutTemplate,'title'|'focus'|'level'|'notes'|'exercises'|'cadence'>;

export function Workouts({identity,params,open}: {identity:Identity;params:PageParams;open:Open}) {
  const own = !!identity.user.member_id;
  const member = own ? null : params.get('member');
  const tab = own ? (['history','member'].includes(params.get('tab') ?? '') ? params.get('tab') : 'schedule') :
    params.get('tab') || (member ? 'member' : 'library');
  const today = localDate(identity.tenant?.timezone);
  const first = params.get('from') || today;
  const requestedDays = Number(params.get('days'));
  const days = [7,14,28].includes(requestedDays) ? requestedDays : 7;
  const schedule = useData<WorkoutSchedule>(tab === 'schedule' && (own || member) ? route('/workouts/schedule',{member_id:member,starts_on:first,days}) : null);
  const selected = params.get('program');
  const data = useData<{sessions:Workout[];plans:Workout[]}>(tab !== 'library' && (own || member) ? route('/workouts',{member_id:member}) : null);
  const programs = useData<WorkoutProgram[]>(tab !== 'library' && (own || member) ? route('/workouts/programs',{member_id:member}) : null);
  const library = useData<WorkoutTemplate[]>(!own && tab === 'library' ? '/workouts/templates' : null);
  const [query,setQuery] = useState('');
  const [focus,setFocus] = useState('');
  const [level,setLevel] = useState('');
  const [cadenceFilter,setCadenceFilter] = useState('');
  const [assignment,setAssignment] = useState<WorkoutTemplate>();
  const [edit,setEdit] = useState<{source?:WorkoutTemplate;copy?:boolean;program?:WorkoutProgram}>();
  const [editLegacy,setEditLegacy] = useState<Workout>();
  const [complete,setComplete] = useState<{program:Pick<WorkoutProgram,'id'|'title'|'exercises'>;key:string;date?:string}>();
  const [removed,setRemoved] = useState<WorkoutProgram>();
  const [logFilter,setLogFilter] = useState('');
  const action = useAction();
  const tracking = useAction();
  const change = (updates:Record<string,string|null>) => changeFilters('workouts',params,updates);
  const results = library.data?.filter(row => (!focus || row.focus === focus) && (!level || row.level === level) &&
    (!cadenceFilter || (row.cadence ?? 'daily') === cadenceFilter) &&
    [row.title,row.notes,...row.exercises.map(item => item.title)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const program = programs.data?.find(row => row.id === selected);
  const template = library.data?.find(row => row.id === params.get('template'));
  const coach = ['trainer','coach','nutrition'].includes(identity.user.role);
  const canEdit = (row:WorkoutTemplate) => !own && (row.built_in || !coach || row.created_by === identity.user.id);
  const logs = data.data?.sessions.filter(row => !logFilter || (logFilter === 'programs' ? !!row.program_id : !row.program_id));
  return <>
    <PageHeader title={own ? 'My workouts' : 'Workout plans'} caption={own ? 'Follow your training and review completed sessions.' :
      'Build reusable routines, assign them to members, and review their training.'} actions={<>
      {!own && tab === 'library' && <button className="button primary" onClick={() => setEdit({})}><Plus size={17}/>Create template</button>}
      {!own && member && tab !== 'library' && <button className="button secondary" onClick={() => open('workout-plan:'+member)}><Plus size={16}/>Create plan</button>}
      {(own || member) && tab !== 'library' && <button className="button primary" onClick={() => open('workout:'+(member ?? ''))}><Plus size={17}/>Log workout</button>}
    </>}/>
    <div className="module-nav">
      {!own && <a className="button secondary" aria-current={tab === 'library' ? 'page' : undefined}
        href={'#'+route('workouts',{tab:'library',member})}>Workout library</a>}
      <a className="button secondary" aria-current={tab === 'schedule' ? 'page' : undefined}
        href={'#'+route('workouts',{tab:'schedule',member})}>Daily schedule</a>
      <a className="button secondary" aria-current={tab === 'member' ? 'page' : undefined}
        href={'#'+route('workouts',{tab:'member',member})}>{own ? 'My training' : 'Member training'}</a>
      <a className="button secondary" aria-current={tab === 'history' ? 'page' : undefined}
        href={'#'+route('workouts',{tab:'history',member})}>Workout history</a>
      {!own && tab !== 'library' && <MemberSelector member={member ?? ''} onChange={value => change({member:value,program:null})}/>}
    </div>
    {!removed && action.feedback}
    {[data,programs,library].some(result => result.isLoading) && <Loading/>}
    {data.error && <ErrorState error={data.error}/>}
    {programs.error && <ErrorState error={programs.error}/>}
    {library.error && <ErrorState error={library.error}/>}
    {tab === 'schedule' && <Panel title="Daily workout schedule" className="workout-schedule-panel" action={<div className="row-actions workout-schedule-controls">
      <label>View<select value={days} onChange={event => change({days:event.target.value})}>
        <option value={7}>7 days</option><option value={14}>14 days</option><option value={28}>28 days</option></select></label>
      <button className="button secondary small" onClick={() => change({from:daysBefore(first,days)})}>Previous {days} days</button>
      <button className="button secondary small" onClick={() => change({from:null})}>Today</button>
      <button className="button secondary small" onClick={() => change({from:daysBefore(first,-days)})}>Next {days} days</button>
    </div>}>
      {!own && !member && <Empty title="Choose a member to see scheduled workouts"/>}
      {schedule.isLoading && <Loading/>}{schedule.error && <ErrorState error={schedule.error}/>}
      {tracking.feedback}
      {schedule.data && <><div className="planning-stats">
        <div><strong>{schedule.data.completed}</strong><span>Completed</span></div>
        <div><strong>{schedule.data.remaining}</strong><span>Remaining</span></div>
        <div><strong>{schedule.data.total}</strong><span>Scheduled this period</span></div>
      </div>
      {schedule.data.total > 0 && <progress className="training-progress" value={schedule.data.completed}
        max={schedule.data.total} aria-label="Scheduled workout completion"/>}
      {!schedule.data.total ? <Empty title="No workouts scheduled for these dates"/> :
        <div className="planning-days">{schedule.data.days.map(day => <section className="planning-day" key={day.date}>
          <h3>{day.date === schedule.data!.today ? 'Today · ' : ''}{dateText(day.date)}</h3>
          {!day.workouts.length && <p className="quiet">No session scheduled</p>}
          {day.workouts.map(row => <article className="tile" key={row.id}>
            <div className="feature-row"><div><strong>{row.title}</strong><p>{row.checked_exercises.length} of {row.exercises.length} exercises done{row.minutes > 0 && ' · '+row.minutes+' min'}</p></div>
              <Status>{row.completed ? 'Completed' : day.date > schedule.data!.today ? 'Upcoming' : 'Remaining'}</Status></div>
            <ul className="workout-checklist">{row.exercises.map((item,index) => <li key={index}>
              <label className="checkbox"><input type="checkbox" checked={row.checked_exercises.includes(index)}
                disabled={!own || row.completed || day.date > schedule.data!.today || tracking.waiting}
                onChange={event => {
                  const completed = event.target.checked;
                  void tracking.run(() => api.put('/workouts/programs/'+row.id+'/days/'+day.date+'/exercises/'+index,{completed}),'');
                }}/><span>{item.title}<small>{exerciseSummary(item)}{item.notes && ' · '+item.notes}</small></span></label>
            </li>)}</ul>
            {own && !row.completed && day.date <= schedule.data!.today && <button className="button primary small"
              onClick={() => setComplete({program:row,key:checkoutRequestId(),date:day.date})}><Check size={16}/>Mark complete</button>}
          </article>)}
        </section>)}</div>}</>}
    </Panel>}
    {tab === 'library' && !own && <Panel title="Workout library" caption={results ? results.length+' templates' : undefined}>
      <div className="filter-bar">
        <label>Search templates<input placeholder="Workout or exercise" value={query} onChange={event => setQuery(event.target.value)}/></label>
        <label>Focus<select value={focus} onChange={event => setFocus(event.target.value)}><option value="">All focuses</option>
          {[...new Set(library.data?.map(row => row.focus))].sort().map(value => <option key={value}>{value}</option>)}</select></label>
        <label>Level<select value={level} onChange={event => setLevel(event.target.value)}><option value="">All levels</option>
          {[...new Set(library.data?.map(row => row.level))].sort().map(value => <option key={value}>{value}</option>)}</select></label>
        <label>Schedule<select value={cadenceFilter} onChange={event => setCadenceFilter(event.target.value)}><option value="">All schedules</option>
          {cadenceOptions.map(value => <option key={value} value={value}>{workoutCadences[value].label}</option>)}</select></label>
      </div>
      {results?.length ? <PaginatedList key={JSON.stringify([query,level,focus,cadenceFilter])} items={results} label="Workout library" pageSize={9}>
        {items => <div className="tile-grid workout-grid">{items.map(row => <article className="tile workout-tile" key={row.id}>
        <a className="workout-card-link" href={'#'+route('workouts',{tab:'library',member,template:row.id})}>
          <span className="metric-icon mint"><Dumbbell size={19}/></span><ChevronRight className="card-arrow" size={17}/>
          <div className="workout-card-meta"><Status>{cycleFor(row).label}</Status><span>{row.exercises.length} exercises</span></div>
          <h3>{row.title}</h3><p>{row.focus} · {row.level}</p>
        </a>
        <div className="row-actions">
          <button className="button primary small" onClick={() => setAssignment(row)}><UsersRound size={15}/>Assign</button>
          {canEdit(row) && <button className="button secondary small" onClick={() => setEdit({source:row})}><Pencil size={14}/>Edit</button>}
          <button className="button secondary small" onClick={() => setEdit({source:row,copy:true})}><Copy size={14}/>Copy</button>
        </div>
      </article>)}</div>}</PaginatedList> : results && <Empty title="No matching templates"/>}
    </Panel>}
    {tab === 'member' && <Panel title="Assigned training" action={!own && member && <a className="text-link"
      href={'#'+route('workouts',{tab:'library',member})}>Assign from the library<ArrowRight size={15}/></a>}>
      {!own && !member ? <Empty title="Choose a member to view their training"/> :
        (programs.data?.length || data.data?.plans.length) ? <AssignedTraining key={member ?? 'own'} programs={programs.data ?? []}
          plans={data.data?.plans ?? []} own={own} member={member} today={today}
          onComplete={program => setComplete({program,key:checkoutRequestId()})} onRemove={setRemoved}
          onEdit={program => setEdit({source:program,program})} onEditLegacy={setEditLegacy}/> :
          data.data && programs.data && <Empty title="No workouts assigned"/>}
    </Panel>}
    {(tab === 'history' || tab === 'member' && (own || member)) && <Panel title="Workout log" action={<div className="row-actions"><label className="inline-filter">Session type<select value={logFilter}
      onChange={event => setLogFilter(event.target.value)}><option value="">All workouts</option><option value="programs">Assigned programs</option>
      <option value="individual">Individual exercises</option></select></label>
      {!!logs?.length && (own || identity.features.includes('exports') && identity.permissions.includes('exports')) &&
        <DownloadButton onClick={() => downloadTable('workouts.csv',['Workout','Duration (minutes)','Training','Logged at','Notes'],
          logs.map(row => [row.title,row.minutes,row.exercises?.map(item => item.title+' · '+exerciseSummary(item)).join(' | ') ??
            row.sets+' × '+row.reps+' · '+row.load_kg+' kg',row.created_at,row.notes]))}>Export workouts</DownloadButton>}
    </div>}>
      {logs?.length ? <Table label="Workout log" pageKey={JSON.stringify([member,tab,logFilter])} headers={['Workout','Training','Duration','Logged']}>
        {logs.map(row => <tr key={row.id}>
          <td>{row.exercises?.length ? <details><summary><strong>{row.title}</strong></summary><ul className="exercise-log">
            {row.exercises.map((item,index) => <li key={index}>{item.title} · {exerciseSummary(item)}</li>)}</ul>
          </details> : <strong>{row.title}</strong>}</td>
          <td>{row.program_id ? (row.exercises?.length ?? 0)+' exercises' : row.sets+' × '+row.reps+' · '+row.load_kg+' kg'}</td>
          <td>{row.minutes} min</td><td>{dateText(row.created_at,identity.tenant?.timezone,true)}</td>
        </tr>)}</Table> : (!own && !member || data.data) && <Empty title={!own && !member ? 'Choose a member to view their workout history' : 'No matching workouts'}/>}
    </Panel>}
    {(template || program) && !assignment && !complete && !edit && <Dialog title={(template ?? program)!.title}
      onClose={() => change({template:null,program:null})}>
      <div className="dialog-form"><WorkoutDetails routine={(template ?? program)!}/>
        <div className="dialog-actions">
          {template && canEdit(template) && <button className="button secondary" onClick={() => setEdit({source:template})}><Pencil size={16}/>Edit template</button>}
          {program && !own && <button className="button secondary" onClick={() => setEdit({source:program,program})}><Pencil size={16}/>Edit assigned workout</button>}
          {template ? <button className="button primary" onClick={() => setAssignment(template)}>Assign to members</button> :
          program && (cycleFor(program).days > 1 || (program.starts_on && program.starts_on > today)) ?
            <a className="button primary" href={'#'+route('workouts',{tab:'schedule',member,from:program.starts_on && program.starts_on > today ? program.starts_on : null})}>View daily schedule</a> :
            <button className="button primary" onClick={() => setComplete({program:program!,key:checkoutRequestId()})}>Log completion</button>}</div>
      </div>
    </Dialog>}
    {edit && <TemplateEditor {...edit} today={today} onClose={() => setEdit(undefined)}/>}
    {editLegacy && <FormDialog title="Edit workout plan" submit="Save workout plan" onClose={() => setEditLegacy(undefined)}
      fields={[
        {name:'title',label:'Exercise name',initial:editLegacy.title,suggestions:exerciseNames},
        {name:'sets',label:'Sets',type:'number',min:1,max:100,initial:editLegacy.sets},
        {name:'reps',label:'Reps',type:'number',min:1,max:500,initial:editLegacy.reps},
        {name:'load_kg',label:'Load (kg)',type:'number',min:0,max:1000,step:'.1',initial:editLegacy.load_kg},
        {name:'minutes',label:'Minutes',type:'number',min:0,max:600,initial:editLegacy.minutes},
        {name:'notes',label:'Notes',type:'textarea',optional:true,initial:editLegacy.notes},
      ]} onSave={values => api.put('/workouts/plans/'+editLegacy.id,{...values,version:editLegacy.version})}/>}
    {assignment && <AssignDialog template={assignment} member={member} today={today} close={() => setAssignment(undefined)}/>}
    {complete && <FormDialog title={'Log '+complete.program.title} submit="Save workout" onClose={() => setComplete(undefined)}
      fields={[
        {name:'minutes',label:'Total duration (minutes)',type:'number',min:1,max:600,
          initial:complete.program.exercises.reduce((total,item) => total+item.minutes,0) || 30},
        {name:'notes',label:'Session notes',type:'textarea',optional:true},
      ]} onSave={values => api.post('/workouts/programs/complete',{...values,assignment_id:complete.program.id,idempotency_key:complete.key,workout_on:complete.date})}/>}
    {removed && <Dialog title="Unassign workout" onClose={() => {if (!action.waiting) setRemoved(undefined);}}>
      <div className="dialog-form"><p>Remove {removed.title} from assigned training. Completed sessions stay in the workout log.</p>
        {action.feedback}<div className="dialog-actions">
          <button className="button secondary" disabled={action.waiting} onClick={() => setRemoved(undefined)}>Cancel</button>
          <button className="button danger" disabled={action.waiting} onClick={async () => {
            if (await action.run(() => api.delete('/workouts/programs/'+removed.id),'Workout unassigned')) setRemoved(undefined);
          }}>Unassign workout</button>
        </div></div>
    </Dialog>}
  </>;
}

function exerciseSummary(item:Exercise) {
  return [item.minutes ? item.minutes+' min' : item.sets+' sets × '+item.reps+' reps',
    item.load_kg ? item.load_kg+' kg' : ''].filter(Boolean).join(' · ');
}

function AssignedTraining({programs,plans,own,member,today,onComplete,onRemove,onEdit,onEditLegacy}: {
  programs:WorkoutProgram[];plans:Workout[];own:boolean;member:string|null;today:string;
  onComplete:(row:WorkoutProgram)=>void;onRemove:(row:WorkoutProgram)=>void;
  onEdit:(row:WorkoutProgram)=>void;onEditLegacy:(row:Workout)=>void;
}) {
  const routines = [...programs,...plans];
  return <PaginatedList items={routines} label="Assigned training" pageSize={9}>{items =>
    <div className="tile-grid workout-grid">{items.map(row => {
      if (!('template_id' in row)) return <article className="tile" key={row.id}>
        <h3>{row.title}</h3><p>{row.sets} sets × {row.reps} reps{row.minutes > 0 && ' · '+row.minutes+' min'}</p>
        {row.notes && <p>{row.notes}</p>}
        {!own && <button className="button secondary small" onClick={() => onEditLegacy(row)}><Pencil size={14}/>Edit workout plan</button>}
      </article>;
      const scheduledStart = row.starts_on && row.starts_on > today ? row.starts_on : null;
      return <article className="tile workout-tile" key={row.id}>
        <a className="workout-card-link" href={'#'+route('workouts',{tab:'member',member,program:row.id})}>
          <span className="metric-icon mint"><Dumbbell size={19}/></span><ChevronRight className="card-arrow" size={17}/>
          <h3>{row.title}</h3><p>{row.focus} · {row.level} · {row.exercises.length} exercises</p>
          {row.pending_update_on && <p>Update starts {dateText(row.pending_update_on)}</p>}
        </a>
        <div className="row-actions">
          {cycleFor(row).days > 1 || scheduledStart ?
            <a className="button primary small" href={'#'+route('workouts',{tab:'schedule',member,from:scheduledStart})}>View daily schedule</a> :
            <button className="button primary small" onClick={() => onComplete(row)}><Check size={15}/>Log completion</button>}
          {!own && <><button className="button secondary small" onClick={() => onEdit(row)}><Pencil size={14}/>Edit</button>
            <button className="button secondary small" onClick={() => onRemove(row)}>Unassign</button></>}
        </div>
      </article>;
    })}</div>}
  </PaginatedList>;
}

function WorkoutDetails({routine}: {routine:WorkoutTemplate}) {
  return <><div className="row-actions"><Status>{routine.level}</Status><Status>{routine.focus}</Status></div>
    {routine.notes && <p>{routine.notes}</p>}
    <ol className="exercise-list">{routine.exercises.map((item,index) => <li key={index}>
      <div><strong>{item.title}</strong><p>{cycleFor(routine).days > 1 && 'Day '+(item.day ?? 1)+' · '}{exerciseSummary(item)}</p>{item.notes && <p>{item.notes}</p>}</div>
    </li>)}</ol>
  </>;
}

function TemplateEditor({source,copy,program,today,onClose}: {
  source?:WorkoutTemplate;copy?:boolean;program?:WorkoutProgram;today:string;onClose:()=>void;
}) {
  const [form,setForm] = useState<Editable>(source ? {title:source.title+(copy ? ' copy' : ''),focus:source.focus,
    level:source.level,notes:source.notes,cadence:source.cadence ?? 'daily',exercises:source.exercises} :
    {title:'',focus:'Strength',level:'Beginner',notes:'',cadence:'daily',exercises:[blankExercise]});
  const action = useAction();
  const editing = source && !copy;
  const inputOptions = useId();
  const [selectedDay,setSelectedDay] = useState(1);
  const cycle = workoutCadences[form.cadence ?? 'daily'];
  const day = Math.min(selectedDay,cycle.days);
  const exercises = form.exercises.map((item,index) => ({item,index}));
  const visible = exercises.filter(({item}) => (item.day ?? 1) === day);
  const overflow = form.exercises.filter(item => (item.day ?? 1) > cycle.days).length;
  const counts = Array.from({length:cycle.days},(_,i) => exercises.filter(({item}) => (item.day ?? 1) === i+1).length);
  const incomplete = form.exercises.some(item => !item.title.trim() ||
    [item.sets,item.reps,item.load_kg,item.minutes].some(value => !Number.isFinite(value)));
  function update(index:number, fields:Partial<Exercise>) {
    setForm(old => ({...old,exercises:old.exercises.map((row,i) => index === i ? {...row,...fields} : row)}));
  }
  return <Dialog title={program ? 'Edit assigned workout' : editing ? 'Edit workout template' : 'Create workout template'} onClose={onClose} className="workout-editor-dialog">
    <form className="dialog-form" onSubmit={async event => {
      event.preventDefault();
      if (overflow || incomplete || !form.exercises.length) return;
      const fields = new FormData(event.currentTarget);
      if (await action.run(() => program ? api.put('/workouts/programs/'+program.id,
        {...form,version:program.version,ends_on:fields.get('ends_on') || null}) :
        editing ? api.put('/workouts/templates/'+source.id,{...form,version:source.version ?? 0}) :
        api.post('/workouts/templates',form),program ? 'Assigned workout updated' : 'Workout template saved')) onClose();
    }}>
      {program && <p className="quiet">Changes apply from {program.starts_on && program.starts_on > today ? dateText(program.starts_on) : 'tomorrow'}.
        Completed sessions and today’s exercise checkoffs stay in history.</p>}
      {!program && editing && source.built_in && <p className="quiet">Save a version of this starter for your gym. Existing assignments keep their own workout details.</p>}
      <div className="form-grid">
        <label className="form-wide">{program ? 'Workout name' : 'Template name'}<input required maxLength={120} value={form.title} onChange={e => setForm({...form,title:e.target.value})}/></label>
        {program && <label className="form-wide">End date<input name="ends_on" type="date"
          min={program.starts_on && program.starts_on > today ? program.starts_on : today} defaultValue={program.ends_on ?? ''}/></label>}
        <label>Focus<input required maxLength={120} value={form.focus} list={inputOptions+'-focus'}
          onChange={e => setForm({...form,focus:e.target.value})}/></label>
        <datalist id={inputOptions+'-focus'}>{workoutFocuses.map(value => <option key={value} value={value}/>)}</datalist>
        <label>Level<select value={form.level} onChange={e => setForm({...form,level:e.target.value})}>
          {[...new Set([...workoutLevels,form.level])].map(value => <option key={value}>{value}</option>)}</select></label>
        <label className="form-wide">Trainer instructions<textarea rows={2} maxLength={400} value={form.notes} onChange={e => setForm({...form,notes:e.target.value})}/></label>
      </div>
      <fieldset className="workout-options">
        <legend>Schedule</legend>
        <div className="workout-cycle-grid">
          {cadenceOptions.map(option => <label className="workout-cycle-option" key={option}>
            <input type="radio" name={inputOptions+'-cadence'} checked={form.cadence === option}
              onChange={() => setForm({...form,cadence:option})}/>
            <span><strong>{workoutCadences[option].label}</strong><small>{workoutCadences[option].description}</small></span>
          </label>)}
        </div>
        <p className="quiet">Day 1 follows the member’s start date. Empty days are rest days.</p>
        {overflow > 0 && <div className="workout-editor-notice" role="status">
          <span>{overflow} {overflow === 1 ? 'exercise falls' : 'exercises fall'} outside this schedule.</span>
          <button type="button" className="button secondary small" disabled={counts[day-1]+overflow > 20}
            onClick={() => setForm({...form,exercises:form.exercises.map(item => (item.day ?? 1) > cycle.days ? {...item,day} : item)})}>Move to day {day}</button>
        </div>}
      </fieldset>
      {cycle.days > 1 && <div className="workout-day-picker" role="group" aria-label="Training days">
        {counts.map((count,index) => <button type="button" className="workout-day-option" key={index+1}
          aria-pressed={day === index+1} onClick={() => setSelectedDay(index+1)}>
          <strong>Day {index+1}</strong><small>{count ? `${count} ${count === 1 ? 'exercise' : 'exercises'}` : 'Rest'}</small>
        </button>)}
      </div>}
      <datalist id={inputOptions+'-exercises'}>{exerciseNames.map(value => <option key={value} value={value}/>)}</datalist>
      <div className="workout-day-heading"><h3>{cycle.days > 1 ? `Day ${day} exercises` : 'Daily exercises'}</h3>
        <button type="button" className="button secondary small" disabled={form.exercises.length >= 112 || visible.length >= 20}
          onClick={() => setForm({...form,exercises:[...form.exercises,{...blankExercise,day}]})}><Plus size={16}/>Add exercise</button>
      </div>
      {!visible.length && <p className="workout-rest-day">Rest day. Add an exercise to schedule training.</p>}
      {visible.map(({item,index},position) => <fieldset className="exercise-editor" key={index}>
        <legend>Exercise {position+1}</legend>
        <div className="form-grid">
          <label className="form-wide">Exercise name<input required maxLength={120} value={item.title} list={inputOptions+'-exercises'}
            onChange={e => update(index,{title:e.target.value})}/></label>
          {cycle.days > 1 && <label className="form-wide">Training day<select value={item.day ?? 1} onChange={e => update(index,{day:Number(e.target.value)})}>
            {counts.map((count,i) => <option key={i+1} value={i+1} disabled={i+1 !== day && count >= 20}>Day {i+1}</option>)}</select></label>}
          {([['sets','Sets',1,100,1],['reps','Reps',1,500,1],['load_kg','Load (kg)',0,1000,.1],['minutes','Minutes',0,600,1]] as const)
            .map(([key,label,min,max,step]) => <label key={key}>{label}<input type="number" required min={min} max={max} step={step}
              value={Number.isNaN(item[key]) ? '' : item[key]} onChange={e => update(index,{[key]:e.target.valueAsNumber})}/></label>)}
          <label className="form-wide">Exercise notes<input maxLength={400} value={item.notes} onChange={e => update(index,{notes:e.target.value})}/></label>
        </div>
        {form.exercises.length > 1 && <button type="button" className="button secondary small" onClick={() =>
          setForm({...form,exercises:form.exercises.filter((_,i) => i !== index)})}><Trash2 size={14}/>Remove exercise</button>}
      </fieldset>)}
      {action.feedback}<div className="dialog-actions">
        {incomplete && <span className="quiet">Complete the exercise details on each training day.</span>}
        <button className="button primary" disabled={action.waiting || !!overflow || incomplete || !form.exercises.length}>{program ? 'Save workout changes' : 'Save template'}</button>
      </div>
    </form>
  </Dialog>;
}

function AssignDialog({template,member,today,close}: {template:WorkoutTemplate;member:string|null;today:string;close:()=>void}) {
  const [branch,setBranch] = useState('');
  const [selected,setSelected] = useState<Candidate[]>();
  const [starts,setStarts] = useState(today);
  const [duration,setDuration] = useState('ongoing');
  const [customEnd,setCustomEnd] = useState('');
  const cycle = cycleFor(template);
  const trainingDays = new Set(template.exercises.map(item => item.day ?? 1)).size;
  const ends = duration === 'custom' ? customEnd : starts && duration !== 'ongoing' ? daysBefore(starts,1-Number(duration)) : '';
  const memberData = useData<Candidate>(member ? '/members/'+encodeURIComponent(member) : null);
  const selection = selected ?? (memberData.data ? [memberData.data] : []);
  const action = useAction();
  return <Dialog title={'Assign '+template.title} onClose={close}>
    <form className="dialog-form" onSubmit={async event => {
      event.preventDefault();
      if (await action.run(() => api.post('/workouts/templates/'+template.id+'/assign',{member_ids:selection.map(row => row.id),
        starts_on:starts,ends_on:ends || null}),
        'Workout assigned to '+selection.length+(selection.length === 1 ? ' member' : ' members'))) close();
    }}>
      <div className="workout-assignment-summary"><CalendarDays size={22}/><div><strong>{cycle.label}</strong>
        <p>{trainingDays} training {trainingDays === 1 ? 'day' : 'days'} and {cycle.days-trainingDays} rest {cycle.days-trainingDays === 1 ? 'day' : 'days'} per rotation</p></div></div>
      <div className="form-grid">
        <label>Start date<input type="date" required min={today} value={starts} onChange={event => setStarts(event.target.value)}/></label>
        <label>Duration<select value={duration} onChange={event => setDuration(event.target.value)}>
          <option value="ongoing">Keep repeating</option><option value={cycle.days}>One rotation</option>
          {cycle.days !== 28 && <option value="28">Four weeks</option>}<option value="custom">Choose end date</option>
        </select></label>
        {duration === 'custom' && <label>End date<input type="date" required min={starts} value={customEnd} onChange={event => setCustomEnd(event.target.value)}/></label>}
        {duration !== 'custom' && ends && <p className="quiet">Ends {dateText(ends)}</p>}
        <BranchFilter value={branch} onChange={setBranch}/>
      </div>
      <MemberMultiPicker key={branch} endpoint="/workouts/assignable-members" branch={branch} max={50} selected={selection} onChange={setSelected}/>
      {action.feedback}<div className="dialog-actions">
        <button type="button" className="button secondary" onClick={close}>Cancel</button>
        <button className="button primary" disabled={action.waiting || !selection.length}>Assign to {selection.length} {selection.length === 1 ? 'member' : 'members'}</button>
      </div>
    </form>
  </Dialog>;
}
