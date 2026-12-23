import {useState} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import type {Member} from '@formline/shared-types';
import {ErrorState, useData} from './ui';
import {useApp} from './state';

export type Open = (action: string) => void;
export type PageParams = URLSearchParams;
export type List<T> = {items: T[];total: number};
export type Plan = {id:string;name:string;duration_days:number;price_minor:number;description:string};
export type Branch = {id:string;name:string};
export const options = (items?: {id:string;name:string}[]) => items?.map(item => ({value:item.id,label:item.name})) ?? [];
export const choices = (values: string[]) => values.map(value => ({value,label:value[0].toUpperCase()+value.slice(1).replaceAll('_',' ')}));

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
  const data = useData<List<Member>>('/members?limit=200');
  return <label className="inline-filter">Member<select value={member} onChange={e => onChange(e.target.value)} aria-label="Select member">
    <option value="">Choose a member</option>{options(data.data?.items).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>;
}

