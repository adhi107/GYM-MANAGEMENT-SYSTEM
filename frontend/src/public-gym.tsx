import {Activity, ArrowLeft, ArrowRight, ArrowUpRight, Building2, CalendarClock, CalendarDays, Check, CircleCheck, ClipboardList,
  Dumbbell, HeartPulse, MapPin, ScanLine, Search, TrendingUp, UserRound, Utensils} from 'lucide-react';
import {useState} from 'react';
import type {CSSProperties,FormEvent} from 'react';
import {ApiError, checkoutRequestId, publicGymPath, workspaceCodePattern} from '@formline/api-client';
import type {PublicCheckoutInput, PublicGymCatalogue, PublicGymPlan} from '@formline/shared-types';
import type {PublicGymSummary} from '@formline/shared-types/api.generated';
import {business} from '@formline/shared-types/branding';
import {fitnessZoneFlyer} from '@formline/shared-types/fitness-zone';
import {comparePlanPrice, groupPlans, planTerm} from '@formline/shared-types/plans';
import {api} from './state';
import {Dialog, ErrorState, FormDialog, GymMark, Loading, money, useData} from './ui';
import {PaginatedList} from './pagination';

export function publicMembershipHref(code: string, branch?: string) {
  return '/?' + new URLSearchParams({gym:code,...(branch ? {branch} : {})}) + '#memberships';
}

export function usePublicGym(code: string) {
  const valid = workspaceCodePattern.test(code);
  const query = useData<PublicGymCatalogue>(valid ? publicGymPath(code) : null);
  const unavailable = !valid || (query.error instanceof ApiError && query.error.status === 404);
  const usingFlyer = code === business.code && !query.data && !unavailable;
  return {...query, data:unavailable ? undefined : query.data ?? (usingFlyer ? fitnessZoneFlyer : undefined), usingFlyer, unavailable};
}

function GymLookup() {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  function findGym(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const workspace = code.trim().toLowerCase();
    if (!workspaceCodePattern.test(workspace)) {
      setError(workspace ? 'Use the workspace code your gym gave you.' : 'Enter your gym’s workspace code.');
      return;
    }
    window.location.assign(publicMembershipHref(workspace));
  }

  return <form className="gym-lookup" onSubmit={findGym}>
    <label htmlFor="gym-lookup">Gym workspace code</label>
    <div className="gym-lookup-row">
      <span className="entry-field"><Search size={18} aria-hidden="true"/>
        <input id="gym-lookup" placeholder={business.code} value={code} autoCapitalize="none"
          autoCorrect="off" spellCheck={false} maxLength={80} aria-invalid={!!error}
          aria-describedby={error ? 'gym-lookup-error' : undefined}
          onChange={event => {setCode(event.target.value);setError('');}}/>
      </span>
      <button className="entry-button entry-primary" type="submit">Find plans<ArrowRight size={16}/></button>
    </div>
    {error && <small id="gym-lookup-error" role="alert">{error}</small>}
  </form>;
}

function GymChooser({code, close}: {code:string; close:()=>void}) {
  const directory = useData<PublicGymSummary[]>('/public/directory/gyms');
  const [search, setSearch] = useState('');
  const filter = search.trim().toLowerCase();
  const gyms = directory.error ? undefined : directory.data?.filter(gym =>
    gym.name.toLowerCase().includes(filter) || gym.slug.includes(filter));

  return <Dialog title="Choose a gym" className="gym-chooser" onClose={close} closeOnBackdrop>
    <div className="dialog-form">
      <label htmlFor="gym-search">Search by gym name or workspace code
        <span className="entry-field"><Search size={17} aria-hidden="true"/>
          <input id="gym-search" type="search" value={search} onChange={event => setSearch(event.target.value)} autoFocus/>
        </span>
      </label>
      {directory.isLoading && <Loading/>}
      {directory.error && <ErrorState error={directory.error} retry={() => directory.refetch()}/>}
      {gyms && (gyms.length ? <PaginatedList key={filter} items={gyms} pageSize={6} label="Gyms">
        {items => <ul className="gym-chooser-list">{items.map(gym => <li key={gym.slug}>
          <a href={publicMembershipHref(gym.slug)} aria-current={gym.slug === code ? 'true' : undefined}
            onClick={gym.slug === code ? close : undefined}>
            <GymMark gym={gym} size={34}/>
            <span><strong>{gym.name}</strong><small>{gym.slug}</small></span>
            {gym.slug === code ? <Check size={17} aria-hidden="true"/> : <ArrowUpRight size={17} aria-hidden="true"/>}
          </a>
        </li>)}</ul>}
      </PaginatedList> : <p role="status" className="entry-empty">{filter ? 'No gyms match your search.' : 'No gyms have public memberships available.'}</p>)}
      <details className="gym-chooser-code" open={directory.error ? true : undefined}>
        <summary>Use a workspace code</summary>
        <GymLookup/>
      </details>
    </div>
  </Dialog>;
}

export function MembershipCatalogue({code, query}: {code: string; query: ReturnType<typeof usePublicGym>}) {
  const gym = query.data;
  const isBusiness = code === business.code;
  const askForRates = isBusiness && !!gym && !gym.plans.length;
  const [chooseGym, setChooseGym] = useState(false);
  const [compareTerm,setCompareTerm] = useState('');
  const [selected,setSelected] = useState<Record<string,string>>({});
  const [location,setLocation] = useState(() => new URLSearchParams(window.location.search).get('branch') ?? '');
  const groups = groupPlans(gym?.plans ?? []);
  const terms = [...new Set((gym?.plans ?? []).slice().sort((a,b) => a.duration_days-b.duration_days).map(planTerm))];
  const shown = groups.filter(group => !compareTerm || group.options.some(plan => planTerm(plan) === compareTerm));
  const branch = gym?.branches.find(item => item.id === location);
  const canRequest = gym?.checkout_available && !!gym.branches.length;

  return <>
    <section id="memberships" tabIndex={-1} className="entry-catalogue" aria-labelledby="memberships-title">
      <div className="entry-catalogue-intro">
        <div>
          <h2 id="memberships-title">Membership plans</h2>
          {gym && <p>{askForRates ? 'Contact Fitness Zone Attili for current membership options and prices.'
            : 'Compare what’s included, choose a duration, and see the full price before you request a membership.'}</p>}
        </div>
        <button type="button" className="entry-button entry-outline" onClick={() => setChooseGym(true)} aria-haspopup="dialog">
          <Building2 size={17} aria-hidden="true"/>{gym ? 'Change gym' : 'Choose a gym'}
        </button>
      </div>
      {query.isLoading && !query.usingFlyer && <Loading/>}
      {query.unavailable && <p role="status" className="entry-empty">There’s no public catalogue for this workspace code.</p>}
      {query.error && !query.unavailable && !query.usingFlyer && <ErrorState error={query.error} retry={() => query.refetch()}/>}
      {askForRates && <a className="entry-button entry-outline entry-pricing-link" href={business.instagram} target="_blank" rel="noreferrer">
        Ask about pricing on Instagram<ArrowUpRight size={16}/>
      </a>}
      {gym && (gym.plans.length ? <>
        {(terms.length > 1 || gym.branches.length > 1) && <div className="catalogue-controls">
          {terms.length > 1 && <div className="catalogue-terms" role="group" aria-label="Compare plans by duration">
            <CalendarClock size={18} aria-hidden="true"/>
            <button type="button" aria-pressed={!compareTerm} onClick={() => {setCompareTerm('');setSelected({});}}>All durations</button>
            {terms.map(term => <button key={term} type="button" aria-pressed={compareTerm===term}
              onClick={() => setCompareTerm(term)}>{term}</button>)}
          </div>}
          {gym.branches.length > 1 && <label className="catalogue-location"><MapPin size={17} aria-hidden="true"/>
            <span>Training location</span><select value={branch?.id ?? ''} onChange={event => setLocation(event.target.value)}>
              <option value="">Choose at checkout</option>{gym.branches.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>}
        </div>}
        <PaginatedList key={compareTerm} items={shown} pageSize={9} label="Public membership plans">
          {items => <div className="entry-plan-grid">{items.map(({key,title,options},index) => <PlanCard key={key} title={title} options={options} gym={gym} code={code} index={index}
            branch={branch?.id} active={compareTerm ? options.find(plan => planTerm(plan) === compareTerm)?.id : selected[key]}
            choose={plan => {setCompareTerm('');setSelected(current => ({...current,[key]:plan}));}}/>)}</div>}
        </PaginatedList>
        {canRequest && <div className="catalogue-next">
          <ClipboardList size={19} aria-hidden="true"/>
          <p><strong>How to join</strong> Select a plan and send your details. The gym reviews the request and confirms your start date.</p>
        </div>}
      </> : !isBusiness && <p className="entry-empty">This gym hasn’t published any membership plans yet.</p>)}
      {chooseGym && <GymChooser code={code} close={() => setChooseGym(false)}/>}
    </section>
    {!!gym?.branches.length && <section id="locations" className="entry-locations" aria-labelledby="locations-title">
      <h2 id="locations-title">Gym locations</h2>
      <ul>{gym.branches.map(item => <li key={item.id}><a href="#memberships" onClick={() => setLocation(item.id)}>
        <MapPin size={20} aria-hidden="true"/>{item.name}<ArrowUpRight size={15} aria-hidden="true"/>
      </a></li>)}</ul>
    </section>}
  </>;
}

function PlanCard({title,options,gym,code,index,active,branch,choose}: {
  title:string;options:PublicGymPlan[];gym:PublicGymCatalogue;code:string;index:number;active?:string;branch?:string;choose:(id:string)=>void;
}) {
  const plan = options.find(option => option.id === active) ?? options[0];
  const {perMonthMinor,savingsMinor} = comparePlanPrice(plan,options);
  const family = title.toLowerCase();
  const coaching = /personal training|coaching/.test(family);
  const cardio = family.includes('cardio');
  const Icon = coaching ? UserRound : cardio ? HeartPulse : Dumbbell;
  const checkout = new URLSearchParams({gym:code,plan:plan.id,...(branch ? {branch} : {})});
  return <article className="entry-plan" aria-label={title} data-style={coaching ? 'coaching' : cardio ? 'cardio' : 'strength'}
    style={{'--plan-order':Math.min(index,4)} as CSSProperties}>
    <div className="entry-plan-head"><span className="entry-plan-icon"><Icon size={23} aria-hidden="true"/></span><h3>{title}</h3></div>
    {plan.description && <p className="entry-plan-description">{plan.description}</p>}
    <div className="entry-plan-options" role="group" aria-label={title + ' duration'}>
      {options.length > 1 ? options.map(option => <button key={option.id} type="button" aria-pressed={option.id === plan.id}
        onClick={() => choose(option.id)}>{planTerm(option)}</button>) :
        <span className="entry-plan-duration"><CalendarDays size={15} aria-hidden="true"/>{planTerm(plan)}</span>}
    </div>
    <div aria-live="polite" className="entry-plan-totals">
      <div key={plan.id} className="entry-plan-price-change">
        {plan.offer && <p className="membership-plan-offer">{plan.offer}</p>}
        <div className="entry-plan-price-line"><p className="entry-plan-price">{money(plan.price_minor,gym.currency)}</p><span>for {planTerm(plan)}</span></div>
        {perMonthMinor !== null && <p className="entry-plan-math">{money(perMonthMinor,gym.currency)} per month equivalent</p>}
        {savingsMinor > 0 && <p className="entry-plan-savings"><Check size={14} aria-hidden="true"/>Save {money(savingsMinor,gym.currency)} compared with monthly plan fees</p>}
        {plan.joining_fee_minor > 0 && <p className="entry-joining-fee">+ {money(plan.joining_fee_minor,gym.currency)} joining fee · {money(plan.price_minor+plan.joining_fee_minor,gym.currency)} total</p>}
      </div>
    </div>
    {!!plan.highlights?.length && <ul className="entry-plan-inclusions" aria-label="Included in this plan">{plan.highlights.map((highlight,i) =>
      <li key={highlight+i}><Check size={16} aria-hidden="true"/>{highlight}</li>)}</ul>}
    {gym.checkout_available && gym.branches.length > 0 && <a className="entry-button entry-primary"
      href={'/?'+checkout+'#checkout'}>
      Select plan<ArrowRight size={16}/>
    </a>}
  </article>;
}

const publicMemberTools = {
  qr:{icon:ScanLine,title:'QR gym check-in',detail:'Scan at the gym and review your visits.'},
  workouts:{icon:Dumbbell,title:'Assigned workouts',detail:'Open your trainer’s routines and log completed sessions.'},
  nutrition:{icon:Utensils,title:'Meal plans',detail:'See your assigned meals and track what you complete.'},
  progress:{icon:TrendingUp,title:'Progress tracking',detail:'Record measurements and see changes over time.'},
  classes:{icon:CalendarDays,title:'Class booking',detail:'See upcoming group classes and available places.'},
  trainers:{icon:CalendarClock,title:'Training appointments',detail:'Book available sessions with a trainer.'},
  wellness:{icon:Activity,title:'Wellness journal',detail:'Keep a record of meals, water, sleep, and notes.'},
};

export function PublicMemberTools({gym,signInLink}: {gym:PublicGymCatalogue;signInLink:string}) {
  const available = Object.entries(publicMemberTools).filter(([feature]) => gym.member_features?.includes(feature));
  if (!available.length) return null;
  return <section id="member-tools" className="public-member-tools" aria-labelledby="member-tools-title">
    <div className="member-tools-head"><div><h2 id="member-tools-title">Your member workspace</h2>
      <p>Tools available at {gym.name} with a member account.</p></div>
      <a className="entry-button entry-outline" href={signInLink}>Member sign-in<ArrowUpRight size={16}/></a>
    </div>
    <div className="member-tools-grid">{available.map(([id,{icon:Icon,title,detail}]) => <article key={id}>
      <Icon size={22} aria-hidden="true"/><div><h3>{title}</h3><p>{detail}</p></div>
    </article>)}</div>
  </section>;
}

export function MembershipCheckout({code, planId, query}: {
  code: string; planId: string; query: ReturnType<typeof usePublicGym>;
}) {
  const gym = query.data;
  const plan = gym?.plans.find(option => option.id === planId);
  const requestedBranch = new URLSearchParams(window.location.search).get('branch');
  const branch = gym?.branches.find(item => item.id === requestedBranch)?.id;
  const back = publicMembershipHref(code, branch);
  return <main id="checkout" className="entry-main entry-checkout">
    <a className="entry-text-link" href={back}><ArrowLeft size={16}/>Back to membership plans</a>
    <h1>Membership checkout</h1>
    {gym?.checkout_available && plan && gym.branches.length ? <CheckoutForm code={code} gym={gym} plan={plan} branch={branch}
      canSubmit={!query.usingFlyer} offline={query.usingFlyer && !!query.error} refresh={() => {void query.refetch();}}/> :
      query.isLoading ? <Loading/> : query.error ? <ErrorState error={query.error} retry={() => query.refetch()}/> :
        <p role="status" className="entry-empty">This membership plan is unavailable.</p>}
  </main>;
}

function CheckoutForm({code,gym,plan,branch,refresh,canSubmit,offline}: {
  code:string;gym:PublicGymCatalogue;plan:PublicGymPlan;branch?:string;refresh:()=>void;canSubmit:boolean;offline:boolean;
}) {
  const [requestId] = useState(checkoutRequestId);
  const [reference, setReference] = useState('');
  const [error, setError] = useState<unknown>();
  const [pending, setPending] = useState(false);
  const total = plan.price_minor + plan.joining_fee_minor;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || reference || !canSubmit) return;
    const fields = new FormData(event.currentTarget);
    const input: PublicCheckoutInput = {
      plan_id: plan.id, quote_minor: total, request_id: requestId,
      name: String(fields.get('name') ?? '').trim(), contact: String(fields.get('contact') ?? '').trim(),
      branch_id: String(fields.get('branch_id') ?? ''),
    };
    setError(undefined);
    setPending(true);
    try {
      const result = await api.post<{reference: string}>(publicGymPath(code) + '/checkout', input);
      setReference(result.reference);
    } catch (cause) {
      setError(cause);
      if (cause instanceof ApiError && cause.status === 409) refresh();
    } finally {
      setPending(false);
    }
  }

  return <div className="entry-checkout-grid">
    <section className="entry-card entry-order-summary" aria-labelledby="order-title">
      <h2 id="order-title">Order summary</h2>
      <p className="entry-card-description">{gym.name}</p>
      <h3>{plan.collection ?? plan.name}</h3>
      {plan.offer && <p className="membership-plan-offer">{plan.offer}</p>}
      <dl>
        <div><dt>Duration</dt><dd>{planTerm(plan)}</dd></div>
        <div><dt>Membership</dt><dd>{money(plan.price_minor, gym.currency)}</dd></div>
        {plan.joining_fee_minor > 0 && <div><dt>Joining fee</dt><dd>{money(plan.joining_fee_minor, gym.currency)}</dd></div>}
        <div className="entry-order-total"><dt>Total</dt><dd>{money(total, gym.currency)}</dd></div>
      </dl>
      {code === business.code && <p className="entry-card-description">Paid fees are non-refundable.</p>}
    </section>
    <section className="entry-card entry-checkout-contact" aria-labelledby="checkout-contact-title">
      {reference ? <div role="status">
        <span className="entry-card-icon"><CircleCheck size={23} aria-hidden="true"/></span>
        <h2 id="checkout-contact-title">Request received</h2>
        <p className="entry-card-description">Your request is waiting for the gym owner to review.</p>
        <p className="entry-card-description">Reference {reference}</p>
      </div> : <>
        <h2 id="checkout-contact-title">Your details</h2>
        <p className="entry-card-description">Send your details so the owner can review your membership request and confirm your start date.</p>
        <form onSubmit={submit}>
          <label>Full name<input required name="name" autoComplete="name" maxLength={120}/></label>
          <label>Email or phone<input required name="contact" maxLength={120}/></label>
          <label>Gym location<select name="branch_id" required defaultValue={branch ?? (gym.branches.length === 1 ? gym.branches[0].id : '')}>
            {gym.branches.length > 1 && <option value="">Choose a location</option>}
            {gym.branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select></label>
          {error != null && <ErrorState error={error}/>}
          {offline && <div role="status" className="entry-checkout-offline">Checkout is temporarily unavailable.
            <button type="button" className="entry-text-link" onClick={refresh}>Try again</button>
          </div>}
          <button type="submit" className="entry-button entry-primary entry-submit" disabled={pending || !canSubmit}>
            {pending ? 'Sending…' : 'Request membership'}<ArrowRight size={16}/>
          </button>
        </form>
      </>}
    </section>
  </div>;
}

export function TrialDialog({code, gym, close}: {code: string; gym: PublicGymCatalogue; close: () => void}) {
  return <FormDialog title="Request a trial" submit="Send request" onClose={close} fields={[
    {name:'name',label:'Full name'},{name:'contact',label:'Email or phone'},
    {name:'branch_id',label:'Branch',initial:gym.branches.length === 1 ? gym.branches[0].id : undefined,
      options:gym.branches.map(branch => ({value:branch.id,label:branch.name}))},
  ]} onSave={async values => {await api.post(publicGymPath(code) + '/trial', values);}}/>;
}
