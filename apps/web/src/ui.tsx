import {Children,useEffect, useId, useRef, useState} from 'react';
import type {FormEvent, ReactNode} from 'react';
import {AlertCircle, ArrowDownToLine, ArrowRight, CircleCheck, Inbox, X} from 'lucide-react';
import {business} from '@formline/shared-types/branding';
import {keepPreviousData, useQuery, useQueryClient} from '@tanstack/react-query';
import {api, showError, useApp} from './state';
import {PaginatedList} from './pagination';

export function useData<T>(path: string | null, poll?: number, retain = false) {
  const session = useApp(state => state.session);
  return useQuery({queryKey: [session?.user.tenant_id, session?.user.id, path],
    queryFn: () => api.get<T>(path!), enabled: !!path, refetchInterval: poll,
    placeholderData: retain ? keepPreviousData : undefined});
}

export function money(amount: number, currency = 'INR') {
  return new Intl.NumberFormat('en-IN', {style: 'currency', currency, maximumFractionDigits: 2,
    minimumFractionDigits: amount % 100 ? 2 : 0}).format(amount / 100);
}

export function dateText(date: string, timezone?: string, includeYear = false) {
  return new Intl.DateTimeFormat('en-GB', {day: 'numeric', month: 'short',
    year: includeYear ? 'numeric' : undefined,
    timeZone: date.length === 10 ? 'UTC' : timezone}).format(new Date(date));
}

export function clock(date: string, timezone?: string) {
  return new Intl.DateTimeFormat('en-IN', {hour: 'numeric', minute: '2-digit', timeZone: timezone}).format(new Date(date));
}

export function minutes(seconds: number) {
  const whole = Math.floor(seconds / 60);
  return whole >= 60 ? Math.floor(whole / 60) + 'h ' + whole % 60 + 'm' : whole + ' min';
}

type GymBrand = {name:string;slug?:string;logo_url?:string|null};

export function GymMark({gym,size = 38}: {gym:GymBrand;size?:number}) {
  const [unavailable,setUnavailable] = useState<string>();
  const logo = gym.logo_url || (gym.slug === business.code ? '/fitness-zone-attili-logo.jpg' : null);
  return logo && logo !== unavailable ? <img className="gym-mark" src={logo} width={size} height={size} alt=""
    onError={() => setUnavailable(logo)}/> : <Avatar name={gym.name} size={size}/>;
}

export function Brand({href = '#overview',gym = {name:business.name,slug:business.code}}: {href?:string;gym?:GymBrand} = {}) {
  const fitnessZone = gym.slug === business.code && gym.name === business.name;
  return <a href={href} className="brand" aria-label={gym.name + ' home'} title={gym.name}>
    <GymMark gym={gym}/>
    <span>{fitnessZone ? <>Fitness Zone<small>ATTILI</small></> : gym.name}</span>
  </a>;
}

export function Avatar({name, size = 34}: {name: string; size?: number}) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  const tone = ['mint','lilac','sand','blue','rose'][name.charCodeAt(0) % 5] || 'mint';
  return <span className={'avatar ' + tone} style={{width:size,height:size}} aria-hidden="true">{initials}</span>;
}

export function Status({children}: {children: ReactNode}) {
  const name = String(children).toLowerCase().replaceAll(' ', '-');
  return <span className={'status status-' + name}><span />{children}</span>;
}

export function Empty({title = 'Nothing here yet', children}: {title?: string; children?: ReactNode}) {
  return <div className="empty"><Inbox aria-hidden /><strong>{title}</strong>{children && <p>{children}</p>}</div>;
}

export function Loading() {
  return <div className="loading" role="status" aria-label="Loading workspace">
    <div /><div /><div />
  </div>;
}

export function ErrorState({error, retry}: {error: unknown; retry?: () => void}) {
  return <div className="error-state" role="alert"><AlertCircle size={19} /><span>{showError(error)}</span>
    {retry && <button className="button secondary small" onClick={retry}>Try again</button>}</div>;
}

export function PageHeader({title, caption, actions}: {title: string; caption: string; actions?: ReactNode}) {
  return <div className="page-header"><div><h1>{title}</h1><p>{caption}</p></div>{actions && <div className="page-actions">{actions}</div>}</div>;
}

export function Panel({title, caption, action, children, className = ''}: {
  title: string; caption?: string; action?: ReactNode; children: ReactNode; className?: string;
}) {
  return <section className={'panel ' + className}><div className="panel-head"><div><h2>{title}</h2>{caption && <p>{caption}</p>}</div>{action}</div>{children}</section>;
}

export function TextLink({to, children}: {to: string; children: ReactNode}) {
  return <a className="text-link" href={'#' + to}>{children}<ArrowRight size={15}/></a>;
}

export function DownloadButton({onClick, children}: {onClick: () => void; children: ReactNode}) {
  return <button className="button secondary" onClick={onClick}><ArrowDownToLine size={16}/>{children}</button>;
}

export function Table({headers, children, paginate = true, pageKey, label}: {
  headers:string[];children:ReactNode;paginate?:boolean;pageKey?:string;label?:string;
}) {
  const render = (rows:ReactNode) => <div className="table-wrap"><table><thead><tr>
    {headers.map((h, i) => <th scope="col" key={i}>{h}</th>)}</tr></thead><tbody>{rows}</tbody></table></div>;
  return paginate ? <PaginatedList key={pageKey} items={Children.toArray(children)} label={label} changeSize>
    {render}</PaginatedList> : render(children);
}

export function Dialog({title,onClose,children,className,id,closeOnBackdrop}: {
  title:string;onClose:()=>void;children:ReactNode;className?:string;id?:string;closeOnBackdrop?:boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = ref.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={ref} id={id} className={className} onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={closeOnBackdrop ? event => {if (event.target === event.currentTarget) onClose();} : undefined} aria-labelledby={titleId}>
    <div className="dialog-head"><h2 id={titleId}>{title}</h2><button className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={20}/></button></div>
    {children}
  </dialog>;
}

export type Field = {
  name: string; label: string; type?: string; options?: {value: string; label: string}[];
  suggestions?: string[];
  optional?: boolean; initial?: string | number | boolean; placeholder?: string; min?: number; max?: number; step?: string; hint?: string; minLength?: number;
};

export function FormDialog<T>({title, fields, submit, onClose, onSave, onSaved, preview}: {
  title: string; fields: Field[]; submit?: string; onClose: () => void; onSave: (values: Record<string, any>) => Promise<T>;
  onSaved?: (result: T) => void;
  preview?: (values?: FormData) => ReactNode;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [previewValues,setPreviewValues] = useState<FormData>();
  const choicesId = useId();
  const client = useQueryClient();
  async function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const values: Record<string, any> = {};
    for (const field of fields) {
      const value = data.get(field.name);
      if (field.type === 'checkbox') values[field.name] = value === 'on';
      else if (field.optional && value === '') continue;
      else if (field.type === 'number') values[field.name] = Number(value);
      else if (field.type === 'datetime-local' && value) values[field.name] = new Date(String(value)).toISOString();
      else values[field.name] = value;
    }
    setError(null);
    setSaving(true);
    try {
      const result = await onSave(values);
      await client.invalidateQueries();
      useApp.getState().setNotice('Changes saved');
      if (onSaved) onSaved(result);
      else onClose();
    } catch (cause) {
      setError(cause);
    } finally {
      setSaving(false);
    }
  }

  return <Dialog title={title} onClose={onClose}><form className="dialog-form" onSubmit={handle}
    onChange={preview ? event => setPreviewValues(new FormData(event.currentTarget)) : undefined}>
    <div className="form-grid">{fields.map(field => field.type === 'checkbox'
      ? <label className="checkbox form-wide" key={field.name}><input type="checkbox" name={field.name} defaultChecked={Boolean(field.initial)}/>{field.label}</label>
      : <label key={field.name} className={field.type === 'textarea' ? 'form-wide' : ''}>{field.label}
        {field.options ? <select aria-label={field.label} name={field.name} required={!field.optional} defaultValue={String(field.initial ?? '')}>
          <option value="">Choose {field.label.toLowerCase()}</option>
          {field.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select> : field.type === 'textarea' ?
          <textarea aria-label={field.label} name={field.name} required={!field.optional} defaultValue={String(field.initial ?? '')} rows={3}/>
          : <input aria-label={field.label} type={field.type || 'text'} name={field.name} required={!field.optional} min={field.min}
            max={field.max} step={field.step} minLength={field.minLength ?? (field.type === 'password' ? 14 : undefined)}
            list={field.suggestions?.length ? choicesId+'-'+field.name : undefined}
            defaultValue={String(field.initial ?? '')} placeholder={field.placeholder}/>}
        {!!field.suggestions?.length && <datalist id={choicesId+'-'+field.name}>
          {field.suggestions.map(value => <option key={value} value={value}/>)}
        </datalist>}
        {field.hint && <small>{field.hint}</small>}
      </label>)}</div>
    {preview?.(previewValues)}{error !== null && <ErrorState error={error}/>}
    <div className="dialog-actions"><button type="button" className="button secondary" onClick={onClose}>Cancel</button>
      <button type="submit" disabled={saving} className="button primary">{saving ? 'Saving…' : submit || 'Save changes'}</button></div>
  </form></Dialog>;
}

export function Toast() {
  const notice = useApp(state => state.notice);
  const setNotice = useApp(state => state.setNotice);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 4200);
    return () => clearTimeout(timer);
  }, [notice, setNotice]);
  return notice ? <div role="status" className="toast"><CircleCheck size={18}/>{notice}
    <button className="icon-button" onClick={() => setNotice('')} aria-label="Dismiss message"><X size={16}/></button></div> : null;
}

