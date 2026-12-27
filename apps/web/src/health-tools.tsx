import {useState} from 'react';
import {adultBmi,adultBmiCategories,adultBmiUrl,bmiWeightComparison,portionAmount,portionLabel,portionPresets,
  portionSummary,usdaFoodUrl,validPortion} from '@formline/shared-types/health-tools';
import type {FoodDetail,FoodSearch} from '@formline/shared-types/health-tools';
import type {MealFood} from '@formline/shared-types';
import {Dialog,Empty,ErrorState,Loading,PageHeader,Panel,Status,Table,useData} from './ui';

function FoodResults({selection,onSelect,initialQuery=''}: {selection?:number;onSelect:(id:number)=>void;initialQuery?:string}) {
  const [query,setQuery] = useState(initialQuery);
  const [submitted,setSubmitted] = useState(initialQuery);
  const [offset,setOffset] = useState(0);
  const results = useData<FoodSearch>('/nutrition/foods?'+new URLSearchParams({q:submitted,offset:String(offset)}));
  return <>
      <form className="filter-bar" onSubmit={event => {
        event.preventDefault();setSubmitted(query.trim());setOffset(0);
      }}>
        <label>Food name<input value={query} onChange={event => setQuery(event.target.value)}
          maxLength={100} placeholder="Cooked rice, chickpeas, yogurt"/></label>
        <button className="button primary">Search</button>
      </form>
      {results.isLoading && <Loading/>}{results.error && <ErrorState error={results.error} retry={() => results.refetch()}/>}
      {results.data?.total === 0 && <Empty title="No matching foods in USDA FoodData Central"/>}
      <div className="health-food-results" aria-label="Matching foods">{results.data?.items.map(food =>
        <button className="tile health-food-choice" type="button" key={food.id} aria-pressed={food.id === selection}
          onClick={() => onSelect(food.id)}><strong>{food.name}</strong><small>{food.dataset}</small></button>)}</div>
      {!!results.data?.total && <div className="row-actions health-page-controls">
        <button className="button secondary small" type="button" disabled={offset === 0} onClick={() => setOffset(offset-24)}>Previous</button>
        <span aria-live="polite">{offset+1}–{Math.min(offset+24,results.data.total)} of {results.data.total}</span>
        <button className="button secondary small" type="button" disabled={offset+24 >= results.data.total} onClick={() => setOffset(offset+24)}>Next</button>
      </div>}
  </>;
}

function PortionInput({portion,setPortion}: {portion:string;setPortion:(value:string)=>void}) {
  const grams = Number(portion);
  return <>
    <div className="row-actions" aria-label="Portion presets">{portionPresets.map(value => <button key={value}
      type="button" className={'button small '+(grams === value ? 'primary' : 'secondary')} aria-pressed={grams === value}
      onClick={() => setPortion(String(value))}>{portionLabel(value)}</button>)}</div>
    <label className="health-portion">Portion weight (g)<input type="number" min="0.1" max="10000" step="any"
      value={portion} onChange={event => setPortion(event.target.value)}/></label>
  </>;
}

function NutrientSummary({food,grams}: {food:FoodDetail;grams:number}) {
  return validPortion(grams) ? <dl className="health-nutrient-summary" aria-label={'Nutrients for '+portionLabel(grams)}>
    {portionSummary(food,grams).map(row => <div key={row.label}><dt>{row.label}</dt><dd>{row.amount}</dd></div>)}
  </dl> : <p role="status">Enter a portion from 0.1 to 10,000 g.</p>;
}

export function FoodPicker({initialQuery,close,onAdd}: {initialQuery?:string;close:()=>void;onAdd:(food:MealFood)=>void}) {
  const [selection,setSelection] = useState<number>();
  const [portion,setPortion] = useState('100');
  const detail = useData<FoodDetail>(selection ? '/nutrition/foods/'+selection : null);
  const grams = Number(portion);
  const food = detail.data;
  return <Dialog title="Choose a food and portion" onClose={close}><div className="dialog-form">
    {selection ? <button className="button secondary" type="button" onClick={() => setSelection(undefined)}>Choose a different food</button> :
      <FoodResults onSelect={setSelection} initialQuery={initialQuery}/>}
    {detail.isLoading && <Loading/>}{detail.error && <ErrorState error={detail.error}/>}
    {food && <div className="tile">
      <h3>{food.name}</h3>
      <PortionInput portion={portion} setPortion={setPortion}/>
      <NutrientSummary food={food} grams={grams}/>
      <button type="button" className="button primary" disabled={!validPortion(grams)} onClick={() =>
        onAdd({name:food.name,portion:portionLabel(grams),fdc_id:food.id,grams})}>Add selected food</button>
    </div>}
  </div></Dialog>;
}

function FoodLookup({foodId,portionGrams}: {foodId?:number;portionGrams?:number}) {
  const [selection,setSelection] = useState(foodId);
  const [portion,setPortion] = useState(String(portionGrams ?? 100));
  const detail = useData<FoodDetail>(selection ? '/nutrition/foods/'+selection : null);
  const grams = Number(portion);
  return <div className="dashboard-grid health-tools-grid">
    <Panel title="Find a food" caption="Choose the preparation that matches what you weighed, such as cooked rice or dry rice.">
      <FoodResults selection={selection} onSelect={setSelection}/>
      <p><a className="text-link" href="https://fdc.nal.usda.gov/data-documentation/" target="_blank" rel="noreferrer">USDA FoodData Central</a></p>
    </Panel>
    <Panel title="Nutrition by weight" caption="Amounts scale from the USDA values per 100 g of edible food.">
      {!selection && <Empty title="Select a food to see its nutrients"/>}
      {detail.isLoading && <Loading/>}{detail.error && <ErrorState error={detail.error}/>}
      {detail.data && <>
        <h3>{detail.data.name}</h3>
        <p>{detail.data.dataset} · FDC {detail.data.id}</p>
        <PortionInput portion={portion} setPortion={setPortion}/>
        <NutrientSummary food={detail.data} grams={grams}/>
        {validPortion(grams) && <details><summary>All reported nutrients ({detail.data.nutrients.length})</summary>
            <Table label="All reported nutrients" headers={['Nutrient','Per 100 g','In this portion']}>
              {detail.data.nutrients.map(row => <tr key={row.id}>
                <td>{row.name}</td><td>{portionAmount(row,100)}</td><td>{portionAmount(row,grams)}</td>
              </tr>)}
            </Table>
          </details>}
        <p>Recipes, brands and preparation can change nutrient values. Unreported nutrients have no value for this food in the source.</p>
        <a className="text-link" href={usdaFoodUrl(detail.data.id)} target="_blank" rel="noreferrer">View this food at USDA</a>
      </>}
    </Panel>
  </div>;
}

function BmiCalculator() {
  const [height,setHeight] = useState('');
  const [weight,setWeight] = useState('');
  const [adult,setAdult] = useState(false);
  const result = adult ? adultBmi(Number(height),Number(weight)) : null;
  return <div className="dashboard-grid health-tools-grid">
    <Panel title="Adult BMI" caption="For adults aged 20 or older. Values you enter here stay on this device.">
      <div className="filter-bar">
        <label>Height (cm)<input value={height} onChange={event => setHeight(event.target.value)} type="number" min="0.1" step="any"/></label>
        <label>Weight (kg)<input value={weight} onChange={event => setWeight(event.target.value)} type="number" min="0.1" step="any"/></label>
      </div>
      <label className="checkbox"><input type="checkbox" checked={adult} onChange={event => setAdult(event.target.checked)}/>I am 20 or older</label>
      {result && <div className="tile" aria-live="polite">
        <h3>BMI {result.bmi.toFixed(2)} kg/m²</h3>
        <Status>{result.category.label}</Status>
        <p>Healthy BMI weight range at this height is {result.minimumKg.toFixed(1)} kg to under {result.upperBoundaryKg.toFixed(1)} kg.</p>
        <p>{bmiWeightComparison(result.relativeKg)}</p>
      </div>}
      <p>BMI is one screening measure. A health professional can interpret it with other measures and your health history.</p>
    </Panel>
    <Panel title="Adult BMI categories">
      <Table label="Adult BMI categories" headers={['Category','BMI (kg/m²)']}>
        {adultBmiCategories.map(category => <tr key={category.label}>
          <td>{result?.category === category ? <strong>{category.label}</strong> : category.label}</td><td>{category.range}</td>
        </tr>)}
      </Table>
      <p><a className="text-link" href={adultBmiUrl} target="_blank" rel="noreferrer">CDC adult BMI guidance</a></p>
    </Panel>
  </div>;
}

export function HealthTools({bmi,fdcId,grams}: {bmi:boolean;fdcId:string|null;grams:string|null}) {
  const foodId = Number(fdcId);
  const portion = Number(grams);
  return <>
    <PageHeader title="Nutrition & BMI" caption="Look up food nutrients by portion or calculate your adult BMI."/>
    <nav className="module-nav" aria-label="Health tools">
      <a className="button secondary" href="#health-tools" aria-current={!bmi ? 'page' : undefined}>Food lookup</a>
      <a className="button secondary" href="#health-tools?view=bmi" aria-current={bmi ? 'page' : undefined}>BMI calculator</a>
    </nav>
    {bmi ? <BmiCalculator/> : <FoodLookup key={fdcId+':'+grams} foodId={Number.isSafeInteger(foodId) && foodId > 0 ? foodId : undefined}
      portionGrams={validPortion(portion) ? portion : undefined}/>}
  </>;
}
