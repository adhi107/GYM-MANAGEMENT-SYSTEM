import {useState} from 'react';
import {ErrorState, Loading, useData} from './ui';
import {route} from './page-tools';
import type {List} from './page-tools';
import {Pagination} from './pagination';

export type Candidate = {id:string;name:string;branch_id:string};

export function MemberMultiPicker({endpoint,branch,selected,onChange,max,legend = 'Select members'}: {
  endpoint:string;branch?:string;selected:Candidate[];onChange:(value:Candidate[])=>void;max:number;legend?:string;
}) {
  const [search,setSearch] = useState('');
  const [page,setPage] = useState(0);
  const size = 8;
  const candidates = useData<List<Candidate>>(route(endpoint,{q:search,branch,offset:page*size,limit:size}));
  const chosen = new Set(selected.map(item => item.id));
  const results = candidates.data?.items ?? [];
  const remaining = Math.max(0,max-selected.length);
  const unselected = results.filter(row => !chosen.has(row.id));
  return <fieldset className="member-picker">
    <legend>{legend}</legend>
    <div className="member-picker-bar">
      <label>Search members<input value={search} maxLength={100} placeholder="Find a member by name"
        onChange={event => {setSearch(event.target.value);setPage(0);}}/></label>
      <button type="button" className="button secondary small" disabled={!remaining || !unselected.length}
        onClick={() => onChange([...selected,...unselected.slice(0,remaining)])}>Select this page</button>
    </div>
    <span className="member-selection-count" aria-live="polite">{selected.length} selected{max > 0 ? ' / '+max : ''}</span>
    {!!selected.length && <div className="selected-members">{selected.map(row => <button type="button"
      className="button secondary small" key={row.id} aria-label={'Remove '+row.name}
      onClick={() => onChange(selected.filter(item => item.id !== row.id))}>{row.name} ×</button>)}</div>}
    {candidates.error && <ErrorState error={candidates.error} retry={() => candidates.refetch()}/>}
    {candidates.isLoading && <Loading/>}
    {candidates.data?.total === 0 && <p>No eligible members match this search.</p>}
    <div className="assignment-options">{results.map(row => <label key={row.id} className="checkbox">
      <input type="checkbox" checked={chosen.has(row.id)} disabled={!chosen.has(row.id) && remaining === 0}
        onChange={() => onChange(chosen.has(row.id) ? selected.filter(item => item.id !== row.id) : [...selected,row])}/>
      {row.name}
    </label>)}</div>
    {candidates.data && <Pagination label="Eligible members" page={page} size={size} total={candidates.data.total} onPage={setPage}/>}
  </fieldset>;
}
