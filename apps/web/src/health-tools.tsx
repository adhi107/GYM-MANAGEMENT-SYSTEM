import {useRef,useState} from 'react';
import {Apple,ArrowLeft,ArrowRight,ChevronDown,ExternalLink,Flame,Info,Scale,Search} from 'lucide-react';
import {adultBmi,adultBmiCategories,adultBmiUrl,bmiWeightComparison,portionAmount,portionLabel,portionPresets,
  portionSummary,usdaFoodUrl,validPortion} from '@formline/shared-types/health-tools';
import type {FoodDetail,FoodSearch} from '@formline/shared-types/health-tools';
import type {MealFood} from '@formline/shared-types';
import {Dialog,Empty,ErrorState,Loading,PageHeader,Panel,Table,useData} from './ui';

function FoodResults({selection,onSelect,initialQuery=''}: {selection?:number;onSelect:(id:number)=>void;initialQuery?:string}) {
  const [query,setQuery] = useState(initialQuery);
  const [submitted,setSubmitted] = useState(initialQuery);
  const [offset,setOffset] = useState(0);
  const results = useData<FoodSearch>('/nutrition/foods?'+new URLSearchParams({q:submitted,offset:String(offset)}));
  return <>
      <form className="health-search" onSubmit={event => {
        event.preventDefault();setSubmitted(query.trim());setOffset(0);
      }}>
        <label className="health-field">Food name<span className="health-search-input">
          <Search size={19} aria-hidden="true"/>
          <input value={query} onChange={event => setQuery(event.target.value)} maxLength={100} placeholder="e.g. cooked rice"/>
        </span></label>
        <button className="button primary">Search</button>
      </form>
      {results.isLoading && <Loading/>}{results.error && <ErrorState error={results.error} retry={() => results.refetch()}/>}
      {results.data?.total === 0 && <Empty title="No matching foods in USDA FoodData Central"/>}
      {!!results.data?.total && <>
        <div className="health-food-results" role="group" aria-label="Matching foods">{results.data.items.map(food =>
          <button className="health-food-choice" type="button" key={food.id} aria-pressed={food.id === selection}
            onClick={() => onSelect(food.id)}>
            <span><strong>{food.name}</strong><small>{food.dataset}</small></span><ArrowRight size={17} aria-hidden="true"/>
          </button>)}</div>
        <div className="health-page-controls">
          <span aria-live="polite">{offset+1}–{Math.min(offset+24,results.data.total)} of {results.data.total}</span>
          <div className="row-actions">
            <button className="button secondary small" type="button" disabled={offset === 0} onClick={() => setOffset(offset-24)}>Previous</button>
            <button className="button secondary small" type="button" disabled={offset+24 >= results.data.total} onClick={() => setOffset(offset+24)}>Next</button>
          </div>
        </div>
      </>}
  </>;
}

function PortionInput({portion,setPortion}: {portion:string;setPortion:(value:string)=>void}) {
  const grams = Number(portion);
  return <div className="health-portions">
    <div className="health-portion-presets" role="group" aria-label="Portion presets">{portionPresets.map(value => <button key={value}
      type="button" className="button secondary" aria-pressed={grams === value}
      onClick={() => setPortion(String(value))}>{portionLabel(value)}</button>)}</div>
    <label className="health-field health-portion">Portion weight (g)<input type="number" min="0.1" max="10000" step="any"
      inputMode="decimal" value={portion} onChange={event => setPortion(event.target.value)}/></label>
  </div>;
}

function NutrientSummary({food,grams}: {food:FoodDetail;grams:number}) {
  return validPortion(grams) ? <dl className="health-nutrient-summary" aria-label={'Nutrients for '+portionLabel(grams)}>
    {portionSummary(food,grams).map(row => <div key={row.label} className={row.label === 'Calories' ? 'health-energy' : undefined}>
      <dt>{row.label}</dt><dd>{row.amount}</dd>{row.label === 'Calories' && <Flame size={21} aria-hidden="true"/>}
    </div>)}
  </dl> : <p className="health-note" role="status">Enter a portion from 0.1 to 10,000 g.</p>;
}

function FoodHeading({food}: {food:FoodDetail}) {
  return <header className="health-food-heading">
    <h3>{food.name}</h3><p>{food.dataset} <span aria-hidden="true">·</span> FDC {food.id}</p>
  </header>;
}

export function FoodPicker({initialQuery,close,onAdd}: {initialQuery?:string;close:()=>void;onAdd:(food:MealFood)=>void}) {
  const [selection,setSelection] = useState<number>();
  const [portion,setPortion] = useState('100');
  const detail = useData<FoodDetail>(selection ? '/nutrition/foods/'+selection : null);
  const grams = Number(portion);
  const food = detail.data;
  return <Dialog title="Choose a food and portion" className="health-picker-dialog" onClose={close}><div className="dialog-form health-picker-body">
    {selection ? <button className="button secondary" type="button" onClick={() => setSelection(undefined)}>Choose a different food</button> :
      <FoodResults onSelect={setSelection} initialQuery={initialQuery}/>}
    {detail.isLoading && <Loading/>}{detail.error && <ErrorState error={detail.error}/>}
    {food && <div className="health-picked-food">
      <FoodHeading food={food}/>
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
  const search = useRef<HTMLDivElement>(null);
  const nutrition = useRef<HTMLDivElement>(null);
  function selectFood(id:number) {
    setSelection(id);
    if (nutrition.current && search.current && nutrition.current.offsetTop > search.current.offsetTop) {
      nutrition.current.focus({preventScroll:true});
      nutrition.current.scrollIntoView({block:'start'});
    }
  }
  const food = detail.data;
  return <div className="health-tools-grid health-food-grid">
    <div className="health-scroll-target" ref={search}>
      <Panel title="Find a food" caption="Choose the preparation you weighed, such as dry or cooked rice." className="health-panel">
        <div className="health-panel-body">
          <FoodResults selection={selection} onSelect={selectFood}/>
          <a className="health-source" href="https://fdc.nal.usda.gov/data-documentation/" target="_blank" rel="noreferrer">
            USDA FoodData Central <ExternalLink size={15} aria-hidden="true"/>
          </a>
        </div>
      </Panel>
    </div>
    <div className="health-scroll-target" ref={nutrition} tabIndex={-1}>
      <Panel title="Nutrition by weight" caption="USDA reference values scaled to your portion." className="health-panel">
        <div className="health-panel-body" aria-busy={detail.isLoading}>
          {!selection && <div className="health-placeholder">
            <span className="health-emblem"><Apple size={24} aria-hidden="true"/></span>
            <h3>Select a food to see its nutrients</h3>
            <p>Compare calories, protein, fat, and other nutrients at the weight you choose.</p>
          </div>}
          {detail.isLoading && <Loading/>}{detail.error && <ErrorState error={detail.error} retry={() => detail.refetch()}/>}
          {food && <>
            <button type="button" className="text-link health-back" onClick={() => {
              search.current?.querySelector('input')?.focus({preventScroll:true});search.current?.scrollIntoView({block:'start'});
            }}><ArrowLeft size={16} aria-hidden="true"/>Back to food search</button>
            <FoodHeading food={food}/>
            <PortionInput portion={portion} setPortion={setPortion}/>
            <NutrientSummary food={food} grams={grams}/>
            {validPortion(grams) && <details className="health-disclosure"><summary>All reported nutrients ({food.nutrients.length})
                <ChevronDown size={18} aria-hidden="true"/></summary>
              <div className="health-nutrient-table"><Table label="All reported nutrients" headers={['Nutrient','Per 100 g','In this portion']}>
                {food.nutrients.map(row => <tr key={row.id}>
                  <td>{row.name}</td><td>{portionAmount(row,100)}</td><td>{portionAmount(row,grams)}</td>
                </tr>)}
              </Table></div>
            </details>}
            <footer className="health-detail-footer">
              <p>Values vary by recipe, brand, and preparation. An unreported nutrient has no value in the source record.</p>
              <a className="health-source" href={usdaFoodUrl(food.id)} target="_blank" rel="noreferrer">
                View this food at USDA <ExternalLink size={15} aria-hidden="true"/>
              </a>
            </footer>
          </>}
        </div>
      </Panel>
    </div>
  </div>;
}

const bmiThresholds = adultBmiCategories.slice(1).map(category => category.minimum);
const bmiScaleMin = 12;
const bmiScaleMax = 45;
const bmiScaleStops = [bmiScaleMin,...bmiThresholds,bmiScaleMax];
const bmiPosition = (value:number) => `${100*(Math.min(bmiScaleMax,Math.max(bmiScaleMin,value))-bmiScaleMin)/(bmiScaleMax-bmiScaleMin)}%`;

function BmiScale({value}: {value?:number}) {
  return <div className="bmi-scale" aria-hidden="true">
    <div className="bmi-scale-track">
      {bmiScaleStops.slice(1).map((stop,index) => <span key={stop} className={`bmi-tone-${index}`}
        style={{flexGrow:stop-bmiScaleStops[index]}}/>)}
      {value !== undefined && <i style={{left:bmiPosition(value)}}/>}
    </div>
    <div className="bmi-scale-labels">{bmiThresholds.map(value => <span key={value} style={{left:bmiPosition(value)}}>{value}</span>)}</div>
  </div>;
}

function BmiCalculator() {
  const [height,setHeight] = useState('');
  const [weight,setWeight] = useState('');
  const [adult,setAdult] = useState(false);
  const result = adult ? adultBmi(Number(height),Number(weight)) : null;
  return <div className="health-tools-grid health-bmi-grid">
    <Panel title="Adult BMI" caption="Enter your measurements to see your result." className="health-panel">
      <div className="health-panel-body">
        <div className="bmi-fields">
          <label className="health-field">Height (cm)<input value={height} onChange={event => setHeight(event.target.value)}
            type="number" inputMode="decimal" min="0.1" step="any" placeholder="175"/></label>
          <label className="health-field">Weight (kg)<input value={weight} onChange={event => setWeight(event.target.value)}
            type="number" inputMode="decimal" min="0.1" step="any" placeholder="70"/></label>
        </div>
        <label className="checkbox bmi-adult-confirm"><input type="checkbox" checked={adult} onChange={event => setAdult(event.target.checked)}/>I am 20 or older</label>
        <div className="bmi-result" aria-live="polite">
          {result ? <>
            <div className="bmi-result-header">
              <h3>BMI <strong>{result.bmi.toFixed(2)}</strong> <span>kg/m²</span></h3>
              <span className="bmi-result-category"><i className={`bmi-tone-${adultBmiCategories.indexOf(result.category)}`} aria-hidden="true"/>{result.category.label}</span>
            </div>
            <BmiScale value={result.bmi}/>
            <div className="bmi-weight-range">
              <h4>Healthy weight range at this height</h4>
              <p className="bmi-range-number">{result.minimumKg.toFixed(1)} kg to under {result.upperBoundaryKg.toFixed(1)} kg</p>
              <p>{bmiWeightComparison(result.relativeKg)}</p>
            </div>
          </> : <>
            <div className="bmi-result-header"><span className="health-emblem"><Scale size={24} aria-hidden="true"/></span>
              <div><h3>Your BMI</h3><p>Enter both measurements and confirm your age.</p></div>
            </div><BmiScale/>
          </>}
        </div>
        <p className="health-note"><Info size={16} aria-hidden="true"/>Your measurements stay on this device.</p>
      </div>
    </Panel>
    <Panel title="Adult BMI categories" caption="Reference ranges for adults aged 20 or older." className="health-panel">
      <div className="health-panel-body">
        <dl className="bmi-categories">
          {adultBmiCategories.map((category,index) => <div key={category.label} data-current={result?.category === category || undefined}>
            <dt><i className={`bmi-tone-${index}`} aria-hidden="true"/>{category.label}</dt><dd>{category.range}</dd>
          </div>)}
        </dl>
        <footer className="health-detail-footer">
          <p>BMI is one screening measure. A health professional can interpret it with other measures and your health history.</p>
          <a className="health-source" href={adultBmiUrl} target="_blank" rel="noreferrer">CDC adult BMI guidance <ExternalLink size={15} aria-hidden="true"/></a>
        </footer>
      </div>
    </Panel>
  </div>;
}

export function HealthTools({bmi,fdcId,grams}: {bmi:boolean;fdcId:string|null;grams:string|null}) {
  const foodId = Number(fdcId);
  const portion = Number(grams);
  return <div className="health-tools">
    <div className="health-page-header"><PageHeader title="Nutrition & BMI" caption="Explore the nutrients in your food or calculate your adult BMI."/></div>
    <nav className="health-nav" aria-label="Health tools">
      <a href="#health-tools" aria-current={!bmi ? 'page' : undefined}><Apple size={18} aria-hidden="true"/>Food lookup</a>
      <a href="#health-tools?view=bmi" aria-current={bmi ? 'page' : undefined}><Scale size={18} aria-hidden="true"/>BMI calculator</a>
    </nav>
    {bmi ? <BmiCalculator/> : <FoodLookup key={fdcId+':'+grams} foodId={Number.isSafeInteger(foodId) && foodId > 0 ? foodId : undefined}
      portionGrams={validPortion(portion) ? portion : undefined}/>}
  </div>;
}
