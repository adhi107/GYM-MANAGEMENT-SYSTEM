import {useState} from 'react';
import type {FormEvent} from 'react';
import {Download, Plus, Trash2, Upload} from 'lucide-react';
import {checkoutRequestId} from '@formline/api-client';
import type {GymPlan, ImportedPlanDraft, MembershipImportPreview} from '@formline/shared-types/api.generated';
import {api, downloadTable} from './state';
import {Dialog, ErrorState} from './ui';
import {useAction} from './page-tools';

const fileTypes = '.pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.xls,.csv,.tsv,.json,.txt';
const maxPlans = 30;
const maxUpload = 2 * 1024 * 1024;

type Draft = {
  id:string; source:string; name:string; duration:string; unit:'days'|'months';
  price:string; joiningFee:string; collection:string; offer:string; description:string; highlights:string;
};

function editable(plan?:ImportedPlanDraft):Draft {
  return {
    id:checkoutRequestId(), source:plan?.source ?? '', name:plan?.name ?? '',
    duration:String(plan?.duration_months ?? plan?.duration_days ?? ''), unit:plan?.duration_months ? 'months' : 'days',
    price:plan?.price_minor == null ? '' : String(plan.price_minor/100),
    joiningFee:plan?.joining_fee_minor === null ? '' : String((plan?.joining_fee_minor ?? 0)/100),
    collection:plan?.collection ?? '', offer:plan?.offer ?? '', description:plan?.description ?? '',
    highlights:plan?.highlights?.join('\n') ?? '',
  };
}

function downloadExample() {
  downloadTable('membership-plans-example.csv',
    ['Plan name','Duration','Price','Joining fee','Plan family','Offer','Description','Inclusions'],[
      ['Strength · 1 month','1 month',899,0,'Strength','No joining fee','Strength training access','Weight room;Locker room'],
      ['Strength · 3 months','3 months',1999,0,'Strength','','Strength training access','Weight room;Locker room'],
    ]);
}

export function MembershipPlanImport({endpoint,gym,currency,isPublic,close}: {
  endpoint:string; gym:string; currency:string; isPublic:boolean; close:()=>void;
}) {
  const [mode,setMode] = useState<'file'|'text'>('file');
  const [file,setFile] = useState<File>();
  const [pasted,setPasted] = useState('');
  const [result,setResult] = useState<MembershipImportPreview>();
  const [rows,setRows] = useState<Draft[]>([]);
  const [requestId,setRequestId] = useState(checkoutRequestId);
  const [review,setReview] = useState(false);
  const [reading,setReading] = useState(false);
  const [error,setError] = useState<unknown>(null);
  const action = useAction();

  async function readSource(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const source = mode === 'file' ? file : new File([pasted.trim()],'membership-plans.txt',{type:'text/plain'});
    if (!source || !source.size || reading) return;
    if (source.size > maxUpload) {
      setError(new Error('Choose a membership file that is 2 MB or smaller.'));
      return;
    }
    setReading(true);
    setError(null);
    try {
      const preview = await api.upload<MembershipImportPreview>(endpoint+'/import-preview?filename='+encodeURIComponent(source.name),source,'POST');
      setResult(preview);
      setRows(preview.plans.length ? preview.plans.map(editable) : [editable()]);
      setRequestId(checkoutRequestId());
      setReview(true);
    } catch (cause) {
      setError(cause);
    } finally {
      setReading(false);
    }
  }

  function update(id:string, values:Partial<Draft>) {
    setRows(current => current.map(row => row.id === id ? {...row,...values} : row));
  }

  async function publish(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!rows.length || action.waiting) return;
    const plans:GymPlan[] = [];
    const priceError = rows.findIndex(row => !row.name.trim() || !row.price.trim() || !row.joiningFee.trim() ||
      row.highlights.split('\n').filter(line => line.trim()).length > 6 ||
      row.highlights.split('\n').some(line => line.trim().length > 120));
    if (priceError >= 0) {
      setError(new Error('Review plan '+(priceError+1)+'. Enter prices and a name, and use up to six inclusions of 120 characters each.'));
      return;
    }
    setError(null);
    for (const row of rows) {
      const duration = Number(row.duration);
      plans.push({name:row.name.trim(),duration_days:row.unit === 'months' ? duration*30 : duration,
        duration_months:row.unit === 'months' ? duration : null,price_minor:Math.round(Number(row.price)*100),
        joining_fee_minor:Math.round(Number(row.joiningFee)*100),collection:row.collection.trim() || null,
        offer:row.offer.trim() || null,description:row.description.trim(),
        highlights:row.highlights.split('\n').map(line => line.trim()).filter(Boolean)});
    }
    const saved = await action.run(() => api.post(endpoint+'/import-publish',{request_id:requestId,plans}),
      plans.length === 1 ? 'Membership plan added' : plans.length+' membership plans added');
    if (saved) close();
  }

  return <Dialog title={review ? 'Review imported plans' : 'Import membership plans'} className="membership-import-dialog"
    onClose={() => {if (!action.waiting) close();}}>
    {review ? <form className="dialog-form" onSubmit={publish}>
      <p className="quiet">{gym} · {currency}. {isPublic ? 'Published plans appear on this gym’s public membership page.' :
        'Plans will appear in the gym’s catalogue. Public memberships must be enabled to show them to visitors.'}</p>
      {!!result?.warnings.length && <ul className="membership-import-warnings">{result.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>}
      {result?.source_text && <details className="membership-import-source"><summary>View extracted text</summary><pre>{result.source_text}</pre></details>}
      {rows.map((row,index) => <fieldset className="membership-import-plan" key={row.id}>
        <legend>Plan {index+1}</legend>
        <div className="form-grid">
          <label>Plan name<input value={row.name} onChange={event => update(row.id,{name:event.target.value})} maxLength={120} required/></label>
          <label>Plan family<input value={row.collection} onChange={event => update(row.id,{collection:event.target.value})}
            maxLength={120} placeholder="Group plans with different durations"/></label>
          <label>Duration<input type="number" value={row.duration} onChange={event => update(row.id,{duration:event.target.value})}
            min={1} max={row.unit === 'months' ? 120 : 36525} step={1} required/></label>
          <label>Duration unit<select value={row.unit} onChange={event => update(row.id,{unit:event.target.value as Draft['unit']})}>
            <option value="days">Days</option><option value="months">Calendar months</option>
          </select></label>
          <label>Price ({currency})<input type="number" value={row.price} onChange={event => update(row.id,{price:event.target.value})}
            min="0" max="10000000000" step=".01" required/></label>
          <label>Joining fee ({currency})<input type="number" value={row.joiningFee} onChange={event => update(row.id,{joiningFee:event.target.value})}
            min="0" max="10000000000" step=".01" required/></label>
          <label>Public offer<input value={row.offer} onChange={event => update(row.id,{offer:event.target.value})}
            maxLength={160} placeholder="For example, no joining fee"/></label>
          <label>Public description<textarea value={row.description} onChange={event => update(row.id,{description:event.target.value})} maxLength={400}/></label>
          <label>Inclusions<textarea value={row.highlights} onChange={event => update(row.id,{highlights:event.target.value})}
            placeholder="Up to six, one per line" rows={2}/></label>
        </div>
        {row.source && <p className="quiet membership-import-reference">{row.source}</p>}
        <button type="button" className="button secondary small" aria-label={'Remove plan '+(index+1)} disabled={action.waiting}
          onClick={() => setRows(current => current.filter(item => item.id !== row.id))}><Trash2 size={15}/>Remove plan</button>
      </fieldset>)}
      <div className="row-actions">
        <button type="button" className="button secondary" disabled={action.waiting || rows.length >= maxPlans}
          onClick={() => setRows(current => [...current,editable()])}><Plus size={16}/>Add plan</button>
        <button type="button" className="button secondary" disabled={action.waiting}
          onClick={() => {setReview(false);setError(null);}}>Back to source</button>
      </div>
      {error !== null && <ErrorState error={error}/>}
      {action.feedback}
      <div className="dialog-actions"><button className="button primary" disabled={action.waiting || !rows.length}>
        {action.waiting ? 'Saving…' : (isPublic ? 'Publish' : 'Save')+' '+rows.length+(rows.length === 1 ? ' plan' : ' plans')}
      </button></div>
    </form> : <form className="dialog-form" onSubmit={readSource}>
      <p className="quiet">{gym} · {currency}. Review and edit the draft before adding plans to your catalogue.</p>
      <div className="segments" role="group" aria-label="Import source">
        <button type="button" aria-pressed={mode === 'file'} disabled={reading} onClick={() => {setMode('file');setError(null);}}>Upload file</button>
        <button type="button" aria-pressed={mode === 'text'} disabled={reading} onClick={() => {setMode('text');setError(null);}}>Paste text</button>
      </div>
      {mode === 'file' ? <label>Membership flyer or price list
        <input type="file" accept={fileTypes} disabled={reading} onChange={event => {setFile(event.target.files?.[0]);setError(null);}}/>
        <small>PDF, PNG, JPEG, WebP, Word, Excel, CSV, TSV, JSON, or text. Up to 2 MB and four PDF pages.</small>
        {file && <small>{file.name}</small>}
      </label> : <label>Plan and offer details
        <textarea value={pasted} onChange={event => setPasted(event.target.value)} disabled={reading} maxLength={20000} rows={7}
          placeholder={'Strength · 1 month · '+currency+' 899\nCardio · 3 months · '+currency+' 2999 · No joining fee'}/>
      </label>}
      <button className="text-link" type="button" onClick={downloadExample}><Download size={16}/>Download CSV example</button>
      {error !== null && <ErrorState error={error}/>}
      <div className="dialog-actions">
        <button className="button secondary" type="button" onClick={close}>Cancel</button>
        <button className="button primary" disabled={reading || (mode === 'file' ? !file : !pasted.trim())}>
          <Upload size={17} aria-hidden="true"/>{reading ? 'Reading plans…' : 'Extract plans'}
        </button>
      </div>
    </form>}
  </Dialog>;
}
