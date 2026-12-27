import {useRef,useState} from 'react';
import {ArrowRight,Download,FileSpreadsheet,Upload} from 'lucide-react';
import type {NutritionDraft} from '@formline/shared-types';
import {api,downloadTable} from './state';
import {Dialog,ErrorState,Status,Table} from './ui';

type ImportPreview = {draft:NutritionDraft;unmatched_foods:number;warnings:string[]};

export function MealPlanImport({close,onReview}: {close:()=>void;onReview:(draft:NutritionDraft)=>void}) {
  const input = useRef<HTMLInputElement>(null);
  const [file,setFile] = useState<File>();
  const [preview,setPreview] = useState<ImportPreview>();
  const [pending,setPending] = useState(false);
  const [error,setError] = useState<unknown>(null);

  function selectFile(selected?:File) {
    setPreview(undefined);
    setError(null);
    if (selected && selected.size > 2*1024*1024) {
      setFile(undefined);
      setError(new Error('Choose a meal plan file that is 2 MB or smaller.'));
    } else {
      setFile(selected);
    }
  }

  async function readFile() {
    if (!file || pending) return;
    setPending(true);
    setError(null);
    setPreview(undefined);
    try {
      setPreview(await api.upload<ImportPreview>('/nutrition/templates/import-preview?filename='+encodeURIComponent(file.name),file,'POST'));
    } catch (cause) {
      setError(cause);
    } finally {
      setPending(false);
    }
  }

  function downloadExample() {
    downloadTable('meal-plan-example.csv',['Plan name','Cadence','Day','Meal','Meal name','Food','Grams','USDA ID','Notes'],[
      ['Sample weekly plan','Weekly',1,'Breakfast','Apple and oats','Apples, raw, with skin',150,171688,''],
      ['','',1,'Breakfast','Apple and oats','Rolled oats',40,'',''],
      ['','',1,'Lunch','Rice and chickpeas','Cooked chickpeas',120,'',''],
      ['','',2,'Dinner','Rice and chickpeas','Cooked rice',150,'',''],
    ]);
  }

  return <Dialog title="Import a meal plan" className="meal-import-dialog" onClose={close}>
    <div className="dialog-form meal-import-body">
      <p className="quiet">Upload Excel, CSV, TSV, or JSON to create a draft you can check and edit before saving.</p>
      <div className="meal-import-drop" onDragOver={event => event.preventDefault()} onDrop={event => {
        event.preventDefault();
        if (!pending) selectFile(event.dataTransfer.files[0]);
      }}>
        <span className="meal-import-icon"><FileSpreadsheet size={25} aria-hidden="true"/></span>
        <div><strong>{file?.name ?? 'Drop a meal plan file here'}</strong>
          <p>Excel (.xlsx or .xls), CSV, TSV, or JSON · up to 2 MB</p></div>
        <input ref={input} type="file" hidden accept=".xlsx,.xls,.csv,.tsv,.json" aria-label="Meal plan file"
          onChange={event => {selectFile(event.target.files?.[0]);event.target.value = '';}}/>
        <button className="button secondary" type="button" disabled={pending} onClick={() => input.current?.click()}>
          <Upload size={17} aria-hidden="true"/>{file ? 'Choose another file' : 'Choose file'}
        </button>
      </div>
      <div className="meal-import-example">
        <p>Use a row for each food, or list meals under Breakfast, Lunch, and Dinner columns. Enter weights in grams for nutrient calculations.</p>
        <button type="button" className="text-link" onClick={downloadExample}><Download size={16} aria-hidden="true"/>Download CSV example</button>
      </div>
      {error !== null && <ErrorState error={error}/>}
      {preview && <section className="meal-import-preview" aria-label="Imported plan preview">
        <div className="meal-import-preview-head"><div><h3>{preview.draft.title}</h3>
          <p>{preview.draft.meals.length} meals across {new Set(preview.draft.meals.map(row => row.day)).size} days</p></div>
          <Status>{preview.draft.cadence}</Status></div>
        {preview.warnings.length > 0 && <ul className="meal-import-warnings">{preview.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>}
        <Table headers={['Day','Meal','Foods','Totals']} label="Imported meals">
          {preview.draft.meals.map(meal => <tr key={meal.day+':'+meal.slot}>
            <td>{meal.day}</td><td><strong>{meal.title}</strong><br/>{meal.slot.replaceAll('_',' ')}</td>
            <td>{meal.foods.map(food => [food.name,food.portion].filter(Boolean).join(' · ')).join(', ')}</td>
            <td>{meal.calories == null ? 'Needs review' : `${meal.calories.toLocaleString(undefined,{maximumFractionDigits:1})} kcal`}</td>
          </tr>)}
        </Table>
      </section>}
      <div className="dialog-actions">
        <button className="button secondary" type="button" onClick={close}>Cancel</button>
        {preview ? <button type="button" className="button primary" onClick={() => onReview(preview.draft)}>
          Review and edit plan <ArrowRight size={16} aria-hidden="true"/>
        </button> : <button type="button" className="button primary" disabled={!file || pending} onClick={() => void readFile()}>
          {pending ? 'Reading file…' : 'Preview plan'}
        </button>}
      </div>
    </div>
  </Dialog>;
}
