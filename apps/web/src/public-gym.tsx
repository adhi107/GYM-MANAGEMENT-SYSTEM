import {ArrowLeft, ArrowRight, ArrowUpRight, CalendarDays, CircleCheck, MapPin, Search} from 'lucide-react';
import {useState} from 'react';
import type {FormEvent} from 'react';
import {ApiError, checkoutRequestId, publicGymPath, workspaceCodePattern} from '@formline/api-client';
import type {PublicCheckoutInput, PublicGymCatalogue, PublicGymPlan} from '@formline/shared-types';
import {business} from '@formline/shared-types/branding';
import {fitnessZoneFlyer} from '@formline/shared-types/fitness-zone';
import {groupPlans, planTerm} from '@formline/shared-types/plans';
import {api} from './state';
import {ErrorState, FormDialog, Loading, money, useData} from './ui';

export function usePublicGym(code?: string) {
  const query = useData<PublicGymCatalogue>(code && workspaceCodePattern.test(code) ? publicGymPath(code) : null);
  const disabled = query.error instanceof ApiError && query.error.status === 404 &&
    query.error.message === 'This gym’s public catalogue is disabled.';
  const usingFlyer = code === business.code && !query.data && !disabled;
  return {...query, data:query.data ?? (usingFlyer ? fitnessZoneFlyer : undefined), usingFlyer};
}

export function GymLookup() {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  function findGym(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const workspace = code.trim();
    if (!workspaceCodePattern.test(workspace)) {
      setError(workspace ? 'Use the workspace code your gym gave you.' : 'Enter your gym’s workspace code.');
      return;
    }
    window.location.assign('/?gym=' + encodeURIComponent(workspace) + '#memberships');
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

export function MembershipCatalogue({code, query}: {code?: string; query: ReturnType<typeof usePublicGym>}) {
  const gym = query.data;
  const isBusiness = code === business.code;
  const askForRates = isBusiness && (!gym || !gym.plans.length);
  const unavailable = !!code && (!workspaceCodePattern.test(code) ||
    (query.error instanceof ApiError && query.error.status === 404));

  return <>
    <section id="memberships" tabIndex={-1} className="entry-catalogue" aria-labelledby="memberships-title">
      <div className="entry-catalogue-intro">
        <h2 id="memberships-title">Membership plans</h2>
        <p>{askForRates ? 'Contact Fitness Zone Attili for current membership options and prices.'
          : gym ? 'Compare plans and prices at ' + gym.name + '.' : 'Enter your gym’s workspace code to see its plans and prices.'}</p>
      </div>
      {query.isLoading && !query.usingFlyer && <Loading/>}
      {unavailable && !query.usingFlyer && <p role="status" className="entry-empty">There’s no public catalogue for this workspace code.</p>}
      {query.error && !unavailable && !query.usingFlyer && <ErrorState error={query.error} retry={() => query.refetch()}/>}
      {askForRates && <a className="entry-button entry-outline entry-pricing-link" href={business.instagram} target="_blank" rel="noreferrer">
        Ask about pricing on Instagram<ArrowUpRight size={16}/>
      </a>}
      {(!code || (unavailable && !isBusiness)) && <GymLookup/>}
      {gym && (gym.plans.length ? <div className="entry-plan-grid">
        {groupPlans(gym.plans).map(({key,title,options}) => <PlanCard key={key} title={title} options={options} gym={gym} code={code!}/>)}
      </div> : !isBusiness && <p className="entry-empty">This gym hasn’t published any membership plans yet.</p>)}
      {isBusiness && <details className="entry-other-gym">
        <summary>Find another gym</summary>
        <GymLookup/>
      </details>}
    </section>
    {!!gym?.branches.length && <section className="entry-locations" aria-labelledby="locations-title">
      <h2 id="locations-title">Gym locations</h2>
      <ul>{gym.branches.map(branch => <li key={branch.id}><MapPin size={17} aria-hidden="true"/>{branch.name}</li>)}</ul>
    </section>}
  </>;
}

function PlanCard({title, options, gym, code}: {
  title: string; options: PublicGymPlan[]; gym: PublicGymCatalogue; code: string;
}) {
  const [selected, setSelected] = useState(options[0].id);
  const plan = options.find(option => option.id === selected) ?? options[0];
  return <article className="entry-plan" aria-label={title}>
    <h3>{title}</h3>
    {plan.description && <p className="entry-plan-description">{plan.description}</p>}
    <div className="entry-plan-options" role="group" aria-label={title + ' duration'}>
      {options.length > 1 ? options.map(option => <button key={option.id} type="button" aria-pressed={option.id === plan.id}
        onClick={() => setSelected(option.id)}>{planTerm(option)}</button>) :
        <span className="entry-plan-duration"><CalendarDays size={15} aria-hidden="true"/>{planTerm(plan)}</span>}
    </div>
    <div aria-live="polite" className="entry-plan-totals">
      <p className="entry-plan-price">{money(plan.price_minor, gym.currency)}</p>
      {plan.joining_fee_minor > 0 && <p className="entry-joining-fee">+ {money(plan.joining_fee_minor, gym.currency)} joining fee</p>}
    </div>
    {gym.checkout_available && gym.branches.length > 0 && <a className="entry-button entry-primary"
      href={'/?gym=' + encodeURIComponent(code) + '&plan=' + encodeURIComponent(plan.id) + '#checkout'}>
      Select plan<ArrowRight size={16}/>
    </a>}
  </article>;
}

export function MembershipCheckout({code, planId, query}: {
  code: string; planId: string; query: ReturnType<typeof usePublicGym>;
}) {
  const gym = query.data;
  const plan = gym?.plans.find(option => option.id === planId);
  const back = '/?gym=' + encodeURIComponent(code) + '#memberships';
  return <main id="checkout" className="entry-main entry-checkout">
    <a className="entry-text-link" href={back}><ArrowLeft size={16}/>Back to membership plans</a>
    <h1>Membership checkout</h1>
    {gym?.checkout_available && plan && gym.branches.length ? <CheckoutForm code={code} gym={gym} plan={plan}
      canSubmit={!query.usingFlyer} offline={query.usingFlyer && !!query.error} refresh={() => {void query.refetch();}}/> :
      query.isLoading ? <Loading/> : query.error ? <ErrorState error={query.error} retry={() => query.refetch()}/> :
        <p role="status" className="entry-empty">This membership plan is unavailable.</p>}
  </main>;
}

function CheckoutForm({code, gym, plan, refresh, canSubmit, offline}: {
  code: string; gym: PublicGymCatalogue; plan: PublicGymPlan; refresh: () => void; canSubmit: boolean; offline: boolean;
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
          <label>Gym location<select name="branch_id" required defaultValue={gym.branches.length === 1 ? gym.branches[0].id : ''}>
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
