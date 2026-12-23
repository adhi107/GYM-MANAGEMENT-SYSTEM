import {useEffect, useRef, useState} from 'react';
import type {FormEvent, ReactNode} from 'react';
import {AlertCircle, ArrowDownToLine, ArrowRight, CircleCheck, Inbox, X} from 'lucide-react';
import {business} from '@formline/shared-types/branding';
import {keepPreviousData, useQuery, useQueryClient} from '@tanstack/react-query';
import {api, showError, useApp} from './state';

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

export function Brand({href = '#overview'}: {href?: string} = {}) {
  return <a href={href} className="brand" aria-label={business.name + ' home'}>
    <img src="/fitness-zone-attili-logo.jpg" width="38" height="38" alt=""/>
    <span>Fitness Zone<small>ATTILI</small></span>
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

export function Table({headers, children}: {headers: string[]; children: ReactNode}) {
  return <div className="table-wrap"><table><thead><tr>{headers.map((h, i) => <th scope="col" key={i}>{h}</th>)}</tr></thead>
    <tbody>{children}</tbody></table></div>;
}

export function Dialog({title, onClose, children}: {title: string; onClose: () => void; children: ReactNode}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = ref.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={ref} onCancel={event => { event.preventDefault(); onClose(); }} aria-labelledby="dialog-title">
    <div className="dialog-head"><h2 id="dialog-title">{title}</h2><button className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={20}/></button></div>
    {children}
  </dialog>;
}

export type Field = {
  name: string; label: string; type?: string; options?: {value: string; label: string}[];
  optional?: boolean; initial?: string | number | boolean; placeholder?: string; min?: number; max?: number; step?: string; hint?: string; minLength?: number;
};

export function FormDialog({title, fields, submit, onClose, onSave}: {
  title: string; fields: Field[]; submit?: string; onClose: () => void; onSave: (values: Record<string, any>) => Promise<unknown>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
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
      await onSave(values);
      await client.invalidateQueries();
      useApp.getState().setNotice('Changes saved');
      onClose();
    } catch (cause) {
      setError(cause);
    } finally {
      setSaving(false);
    }
  }

  return <Dialog title={title} onClose={onClose}><form className="dialog-form" onSubmit={handle}>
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
            defaultValue={String(field.initial ?? '')} placeholder={field.placeholder}/>}
        {field.hint && <small>{field.hint}</small>}
      </label>)}</div>
    {error !== null && <ErrorState error={error}/>}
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

