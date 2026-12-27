import {useState} from 'react';
import {Timer} from 'lucide-react';
import type {Identity,FitnessClass} from '@formline/shared-types';
import {classNames} from '@formline/shared-types/form-options';
import {checkoutRequestId} from '@formline/api-client';
import {MemberMultiPicker} from './member-multi-picker';
import type {Candidate} from './member-multi-picker';
import {useAction} from './page-tools';
import type {Branch} from './page-tools';
import {api,useApp} from './state';
import {Dialog,Status,useData} from './ui';

export function ScheduleClass({identity,branches,close}: {identity:Identity;branches:Branch[];close:()=>void}) {
  const [branch,setBranch] = useState(branches[0]?.id ?? '');
  const [capacity,setCapacity] = useState(15);
  const [selection,setSelection] = useState<Candidate[]>([]);
  const [privateClass,setPrivateClass] = useState(false);
  const [requestId] = useState(checkoutRequestId);
  const action = useAction();
  const notices = identity.features.includes('notifications');
  const trainers = useData<{id:string;name:string}[]>(identity.permissions.includes('trainers') && identity.features.includes('trainers') ? '/trainers' : null);
  const instructorNames = [...new Set([identity.user.name,...(trainers.data ?? []).map(row => row.name)])];
  return <Dialog title="Schedule group class" onClose={close}><form className="dialog-form" onSubmit={async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const saved = await action.run(async () => {
      const row = await api.post<FitnessClass>('/classes',{
        title:form.get('title'),instructor:form.get('instructor'),branch_id:branch,
        starts_at:new Date(String(form.get('starts_at'))).toISOString(),capacity,
        duration_minutes:Number(form.get('duration_minutes')),reminder_minutes:notices ? Number(form.get('reminder_minutes')) : 0,
        member_ids:selection.map(member => member.id),private:privateClass,request_id:requestId,
      });
      const count = row.notified_members ?? 0;
      const reserved = row.booked_count ? ' · '+row.booked_count+' seats reserved' : '';
      const delivered = count ? ' · '+count+' notified' : '';
      useApp.getState().setNotice('Class scheduled'+reserved+delivered);
    },'');
    if (saved) close();
  }}>
    <div className="form-grid">
      <label>Class name<input name="title" required maxLength={120} list="group-class-types"/></label>
      <datalist id="group-class-types">{classNames.map(name => <option key={name} value={name}/>)}</datalist>
      <label>Instructor<input name="instructor" required maxLength={120} list="class-instructors"/></label>
      <datalist id="class-instructors">{instructorNames.map(name => <option key={name} value={name}/>)}</datalist>
      <label>Branch<select value={branch} required onChange={event => {setBranch(event.target.value);setSelection([]);}}>
        <option value="">Choose a branch</option>{branches.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>
      <label>Start time<input name="starts_at" type="datetime-local" required/><small>Use your device’s local time.</small></label>
      <label>Capacity<input type="number" min={Math.max(1,selection.length)} max={500} required value={capacity || ''}
        onChange={event => setCapacity(Number(event.target.value))}/></label>
      <label>Duration (minutes)<input name="duration_minutes" type="number" min={5} max={480} required defaultValue={60}/></label>
      {notices && <label className="form-wide">Member reminder<select name="reminder_minutes" defaultValue="30">
        <option value="0">No reminder</option><option value="10">10 minutes before</option><option value="30">30 minutes before</option>
        <option value="60">1 hour before</option><option value="1440">1 day before</option>
      </select></label>}
    </div>
    {branch && <MemberMultiPicker key={branch} endpoint="/classes/assignable-members" branch={branch} selected={selection}
      onChange={setSelection} max={capacity} legend="Reserve seats for members"/>}
    <label className="checkbox"><input type="checkbox" checked={privateClass}
      onChange={event => setPrivateClass(event.target.checked)}/>Only selected members can see and book this class</label>
    {notices && <p className="quiet">Members with a login receive a reservation and scheduled reminder in their inbox.</p>}
    {action.feedback}
    <div className="dialog-actions"><button type="button" className="button secondary" onClick={close}>Cancel</button>
      <button className="button primary" disabled={action.waiting || privateClass && !selection.length}>Schedule class</button></div>
  </form></Dialog>;
}

export function classWindow(row:FitnessClass) {
  const start = Date.parse(row.starts_at);
  return {start,end:start+(row.duration_minutes ?? 60)*60_000};
}

export function ClassCountdown({row,current}: {row:FitnessClass;current:number}) {
  const {start,end} = classWindow(row);
  if (row.cancelled_at) return <Status>Cancelled</Status>;
  if (current >= end) return <Status>Finished</Status>;
  const started = current >= start;
  const seconds = Math.max(0,Math.ceil(((started ? end : start)-current)/1_000));
  const days = Math.floor(seconds/86_400);
  const digits = [Math.floor(seconds/3_600)%24,Math.floor(seconds/60)%60,seconds%60]
    .map(value => String(value).padStart(2,'0')).join(':');
  return <span className="class-countdown"><Timer size={16} aria-hidden="true"/>
    <span>{started ? 'Ends in' : 'Starts in'}</span><strong>{days ? days+'d ' : ''}{digits}</strong></span>;
}
