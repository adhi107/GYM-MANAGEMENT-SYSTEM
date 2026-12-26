import {useState} from 'react';
import type {ReactNode} from 'react';
import {ChevronLeft, ChevronRight} from 'lucide-react';

export function Pagination({page,size,total,onPage,onSize,label = 'Results',busy = false}: {
  page:number;size:number;total:number;onPage:(page:number)=>void;onSize?:(size:number)=>void;label?:string;busy?:boolean;
}) {
  const pages = Math.max(1,Math.ceil(total/size));
  const current = Math.max(0,Math.min(page,pages-1));
  if (pages === 1 && page === 0 && !(onSize && total > 10)) return null;
  return <nav className="pager record-pagination" aria-label={label+' pagination'}>
    <span className="page-range" role="status">{total > 0 ? (current*size+1)+'–'+Math.min((current+1)*size,total)+' of '+total : '0 results'}</span>
    {onSize && <label>Per page<select aria-label={label+' per page'} value={size} disabled={busy}
      onChange={event => onSize(Number(event.target.value))}>
      {[...new Set([10,25,50,size])].sort((a,b) => a-b).map(value => <option key={value} value={value}>{value}</option>)}
    </select></label>}
    <div className="pagination-arrows">
      <button type="button" title="Previous page" aria-label="Previous page" className="button secondary small"
        disabled={busy || page === 0} onClick={() => onPage(Math.max(0,current-(page > current ? 0 : 1)))}><ChevronLeft size={17}/></button>
      <span aria-current="page">{current+1} / {pages}</span>
      <button type="button" title="Next page" aria-label="Next page" className="button secondary small"
        disabled={busy || current >= pages-1} onClick={() => onPage(current+1)}><ChevronRight size={17}/></button>
    </div>
  </nav>;
}

export function PaginatedList<T>({items,children,label,pageSize = 10,changeSize = false}: {
  items:T[];children:(values:T[])=>ReactNode;label?:string;pageSize?:number;changeSize?:boolean;
}) {
  const [page,setPage] = useState(0);
  const [size,setSize] = useState(pageSize);
  const current = Math.min(page,Math.max(0,Math.ceil(items.length/size)-1));
  return <>{children(items.slice(current*size,(current+1)*size))}
    <Pagination page={current} size={size} total={items.length} onPage={setPage} label={label}
      onSize={changeSize ? value => {setPage(0);setSize(value);} : undefined}/>
  </>;
}
