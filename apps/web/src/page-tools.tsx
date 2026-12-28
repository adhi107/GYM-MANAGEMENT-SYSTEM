import {useState} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import type {Member} from '@formline/shared-types';
import {ErrorState, useData} from './ui';
import {useApp} from './state';

export type Open = (action: string) => void;
export type PageParams = URLSearchParams;
export type List<T> = {items: T[];total: number};
export type Plan = {id:string;name:string;duration_days:number;duration_months?:number|null;term?:string|null;price_minor:number;
  joining_fee_minor?:number;description:string;collection?:string|null;highlights?:string[];offer?:string|null;retired?:boolean;version:number};
export type Branch = {id:string;name:string};
export const options = (items?: {id:string;name:string}[]) => items?.map(item => ({value:item.id,label:item.name})) ?? [];
export const choices = (values: string[]) => values.map(value => ({value,label:value[0].toUpperCase()+value.slice(1).replaceAll('_',' ')}));

export function route(page:string, filters:Record<string,string | number | null | undefined> = {}) {
  const query = new URLSearchParams();
  for (const [key,value] of Object.entries(filters)) {
    if (value != null && value !== '') query.set(key,String(value));
  }
  return page + (query.size ? '?' + query : '');
}

export function changeFilters(page:string, params:PageParams, updates:Record<string,string | null>) {
  const query = new URLSearchParams(params);
  Object.entries(updates).forEach(([key,value]) => value ? query.set(key,value) : query.delete(key));
  window.location.hash = page + (query.size ? '?' + query : '');
}

export function localDate(timezone?:string, when = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:timezone})
    .formatToParts(when);
  return ['year','month','day'].map(type => parts.find(part => part.type === type)?.value).join('-');
}

export function daysBefore(day:string, count:number) {
  const value = new Date(day+'T00:00:00Z');
  value.setUTCDate(value.getUTCDate()-count);
  return value.toISOString().slice(0,10);
}

export function BranchFilter({value,onChange}: {value:string;onChange:(id:string)=>void}) {
  const data = useData<Branch[]>('/branches');
  return <label>Branch<select aria-label="Filter by branch" value={value} onChange={event => onChange(event.target.value)}>
    <option value="">All branches</option>{data.data?.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
  </select></label>;
}

export function useAction() {
  const client = useQueryClient();
  const [error,setError] = useState<unknown>(null);
  const [waiting,setWaiting] = useState(false);
  async function run(action: () => Promise<unknown>, message = 'Changes saved') {
    setError(null);
    setWaiting(true);
    try {
      await action();
      await client.invalidateQueries();
      if (message) useApp.getState().setNotice(message);
      return true;
    } catch (cause) {
      setError(cause);
      return false;
    } finally {
      setWaiting(false);
    }
  }
  return {run,waiting,feedback:error === null ? null : <ErrorState error={error}/>};
}

export function MemberSelector({member,onChange}: {member:string;onChange:(value:string)=>void}) {
  const [query,setQuery] = useState('');
  const data = useData<List<Member>>(route('/members',{limit:30,q:query}));
  const selected = useData<Member>(member && data.data && !data.data.items.some(row => row.id === member) ? '/members/'+encodeURIComponent(member) : null);
  return <div className="record-picker">
    <input aria-label="Find member" placeholder="Find member…" value={query} maxLength={100} onChange={event => setQuery(event.target.value)}/>
    <select value={member} onChange={e => onChange(e.target.value)} aria-label="Select member">
      <option value="">Choose a member</option>
      {member && !data.data?.items.some(row => row.id === member) && <option value={member}>{selected.data?.name ?? 'Selected member'}</option>}
      {options(data.data?.items).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  </div>;
}

