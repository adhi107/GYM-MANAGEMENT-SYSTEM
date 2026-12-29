import {useEffect, useState} from 'react';
import type {CSSProperties} from 'react';
import {ArrowDown, ArrowLeft, ArrowRight, ArrowUpRight, Building2, Dumbbell, Eye, EyeOff, HeartPulse,
  LockKeyhole, Mail, MapPin, Moon, Sun, UserRound} from 'lucide-react';
import type {Session} from '@formline/shared-types';
import {business} from '@formline/shared-types/branding';
import {groupPlans} from '@formline/shared-types/plans';
import {workspaceCodePattern} from '@formline/api-client';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {useForm, useWatch} from 'react-hook-form';
import {zodResolver} from '@hookform/resolvers/zod';
import {z} from 'zod';
import {api, useApp} from './state';
import {MembershipCatalogue, MembershipCheckout, PublicMemberTools, publicMembershipHref, TrialDialog, usePublicGym} from './public-gym';
import {Brand, ErrorState, FormDialog, money, useData} from './ui';
import {BackendStatus} from './backend-status';

const schema = z.object({
  username: z.string().trim().min(1, 'Enter your mobile number, username or email'),
  password: z.string().min(1, 'Enter your password'),
  tenant: z.string().trim().refine(code => !code || workspaceCodePattern.test(code), 'Enter a valid workspace code'),
  remember: z.boolean(),
  setup_code: z.string().trim().max(80).optional(),
});

const demos = [
  {role:'Fitness Zone owner',user:'fitness-zone-owner',tenant:business.code,workspace:'Fitness Zone Attili'},
  {role:'Gym owner',user:'owner',tenant:'elite-fitness',workspace:'Elite Fitness'},
  {role:'Trainer',user:'trainer',tenant:'elite-fitness',workspace:'Elite Fitness'},
  {role:'Member',user:'customer',tenant:'elite-fitness',workspace:'Elite Fitness'},
  {role:'Super admin',user:'superadmin',tenant:'_platform',workspace:'Platform'},
];

function SignInForm({code, name, navigate}: {code?: string; name?: string; navigate?: (href:string)=>void}) {
  const [error, setError] = useState<unknown>(null);
  const [show, setShow] = useState(false);
  const [workspace, setWorkspace] = useState(false);
  const [showSetup, setShowSetup] = useState(false);
  const [pending, setPending] = useState(false);
  const session = useApp(state => state.session);
  const client = useQueryClient();
  const options = useQuery({queryKey: ['login-options'], queryFn: () => api.get<{demo: boolean}>('/auth/options')});
  const {register, handleSubmit, control, formState: {errors}} = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema), defaultValues: {username: '', password: '', tenant: code ?? '', remember: true},
  });
  const workspaceValue = useWatch({control, name: 'tenant'}).trim();

  async function signIn(values: z.infer<typeof schema>, fallbackTenant?: string) {
    setError(null);
    setPending(true);
    try {
      client.removeQueries({predicate: query => query.queryKey[0] !== 'login-options'});
      const signedIn = await api.login({...values, tenant: values.tenant || fallbackTenant});
      if (code && code !== signedIn.user.tenant_id && navigate) {
        const tenant = signedIn.user.tenant_id;
        navigate(tenant === '_platform' ? '/?signin=1#overview' : '/?workspace='+encodeURIComponent(tenant)+'#overview');
      } else {
        window.location.hash = 'overview';
      }
    } catch (cause) {
      setError(cause);
    } finally {
      setPending(false);
    }
  }

  return <section id="sign-in" className="entry-card entry-sign-in" aria-labelledby="sign-in-title">
    <span className="entry-card-icon"><LockKeyhole size={22} aria-hidden="true"/></span>
    <h2 id="sign-in-title">Welcome back</h2>
    <p className="entry-card-description">Sign in to {name ?? code ?? business.name}.</p>
    {code && <a className="entry-workspace-label" href="/"><Building2 size={15} aria-hidden="true"/>{code}<span>Change</span></a>}
    {session && <a className="entry-text-link" href="/">Return to my workspace<ArrowRight size={14}/></a>}
    <form onSubmit={handleSubmit(values => signIn(values, business.code))}>
      <label htmlFor="login-username">Mobile number, username or email
        <span className="entry-field"><Mail size={17} aria-hidden="true"/>
          <input id="login-username" autoComplete="username" placeholder="Enter your mobile number, username or email"
            aria-invalid={!!errors.username} aria-describedby={errors.username ? 'login-username-error' : undefined} {...register('username')}/>
        </span>
        {errors.username && <small id="login-username-error" role="alert">{errors.username.message}</small>}
      </label>
      <div className="entry-form-control">
        <label htmlFor="login-password">Password</label>
        <span className="entry-field"><LockKeyhole size={17} aria-hidden="true"/>
          <input id="login-password" type={show ? 'text' : 'password'} autoComplete="current-password"
            placeholder="Enter your password" aria-invalid={!!errors.password}
            aria-describedby={errors.password ? 'login-password-error' : undefined} {...register('password')}/>
          <button type="button" className="icon-button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}>
            {show ? <EyeOff size={18}/> : <Eye size={18}/>}
          </button>
        </span>
        {errors.password && <small id="login-password-error" role="alert">{errors.password.message}</small>}
      </div>
      <div className="entry-login-options">
        <label className="checkbox"><input type="checkbox" {...register('remember')}/>Keep me signed in</label>
        {!code && <button type="button" className="entry-text-link" aria-expanded={workspace} onClick={() => setWorkspace(!workspace)}>
          {workspace ? 'Hide workspace code' : 'Use workspace code'}
        </button>}
      </div>
      <button type="button" className="entry-text-link" aria-expanded={showSetup} onClick={() => setShowSetup(!showSetup)}>
        {showSetup ? 'Hide setup code' : 'Use a setup code'}
      </button>
      {showSetup && <label htmlFor="login-setup-code">Setup code
        <input id="login-setup-code" autoComplete="one-time-code" maxLength={80} required
          {...register('setup_code',{shouldUnregister:true})}/>
      </label>}
      {code && <input type="hidden" {...register('tenant')}/>}
      {!code && workspace && <label htmlFor="login-workspace">Workspace code
        <input id="login-workspace" placeholder={business.code} autoCapitalize="none" autoCorrect="off"
          spellCheck={false} maxLength={80} {...register('tenant')}/>
        {errors.tenant && <small role="alert">{errors.tenant.message}</small>}
      </label>}
      {workspace && workspaceCodePattern.test(workspaceValue) && <a className="entry-text-link" href={publicMembershipHref(workspaceValue.toLowerCase())}>
        View this gym’s plans<ArrowUpRight size={14}/>
      </a>}
      {error !== null && <ErrorState error={error}/>}
      <button className="entry-button entry-primary entry-submit" disabled={pending}>{pending ? 'Signing in…' : 'Sign in'}<ArrowRight size={18}/></button>
    </form>
    {options.data?.demo && <section className="entry-demo" aria-labelledby="demo-title">
      <h3 id="demo-title">Try a demo account</h3>
      <div>{demos.map(demo => <button className="entry-button entry-outline" type="button" key={demo.user} disabled={pending}
        aria-label={demo.role} title={demo.workspace} onClick={() =>
          signIn({username:demo.user,password:'12345',tenant:demo.tenant,remember:false})}>
        <span>{demo.role}<small aria-hidden="true">{demo.workspace}</small></span><ArrowUpRight size={14} aria-hidden="true"/></button>)}</div>
    </section>}
  </section>;
}

export default function Login({code, landing = false, planId, onSignIn}: {
  code?: string; landing?: boolean; planId?: string; onSignIn?: (href: string) => void;
}) {
  const [trial, setTrial] = useState(false);
  const theme = useApp(state => state.theme);
  const toggleTheme = useApp(state => state.toggleTheme);
  const session = useApp(state => state.session);
  const catalogueCode = code ?? business.code;
  const query = usePublicGym(catalogueCode);
  const gym = query.data;
  const scopedCode = code && workspaceCodePattern.test(code) ? code : undefined;
  const isBusiness = catalogueCode === business.code;
  const brand = useData<{name:string;slug:string;accent:string;logo_url:string|null}>(!landing && scopedCode ? '/public/'+encodeURIComponent(scopedCode)+'/branding' : null);
  const shownBrand = brand.data ?? (gym ? {...gym,slug:catalogueCode} : scopedCode && !isBusiness ? {name:scopedCode,slug:scopedCode} : undefined);
  const brandHref = scopedCode ? '/?gym='+encodeURIComponent(scopedCode) : '/';
  const signInLink = scopedCode ? '/?workspace=' + encodeURIComponent(scopedCode) : '/?signin=1';
  const plansLink = landing && !planId ? '#memberships' : scopedCode ? publicMembershipHref(scopedCode) : '/#memberships';
  const signedIntoGym = session && session.user.tenant_id === catalogueCode;
  const signInText = signedIntoGym ? 'Workspace' : 'Sign in';
  const canBookTrial = !!gym?.trial_booking && gym.branches.length > 0;
  const publicPage = landing && !planId;
  const plans = gym?.plans ?? [];
  const planCount = groupPlans(plans).length;
  const lowest = plans.reduce((total,plan) => Math.min(total,plan.price_minor+plan.joining_fee_minor),Infinity);

  useEffect(() => {
    document.title = (shownBrand?.name ?? business.name) + (planId ? ' | Membership checkout' : landing ? ' | Gym & memberships' : ' | Sign in');
  }, [shownBrand?.name,landing,planId]);
  useEffect(() => {
    const target = window.location.hash.slice(1);
    if (['memberships','about-gym','sign-in','member-tools','locations'].includes(target)) {
      document.getElementById(target)?.scrollIntoView();
    }
  }, [!!gym]);

  return <div className={'entry'+(publicPage ? ' entry-gym-page' : '')}
    style={publicPage && gym ? {'--gym-accent':gym.accent} as CSSProperties : undefined}>
    <header className="entry-header">
      <Brand href={brandHref} gym={shownBrand}/>
      <nav aria-label="Website">
        {isBusiness && landing && !planId && <a href="#about-gym" className="entry-nav-memberships">About</a>}
        <a href={plansLink} className="entry-nav-memberships">Memberships</a>
        {landing && <a href={signInLink} className="entry-button entry-primary entry-nav-sign-in" onClick={event => {
          if (!onSignIn || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          onSignIn(signInLink);
        }}>
          {signInText}<ArrowUpRight size={15}/>
        </a>}
        <button type="button" aria-label="Toggle color theme" className="icon-button entry-theme" onClick={toggleTheme}>
          {theme === 'dark' ? <Sun size={18}/> : <Moon size={18}/>}
        </button>
      </nav>
    </header>
    <BackendStatus publicPage={publicPage}/>
    {planId ? <MembershipCheckout key={planId} code={catalogueCode} planId={planId} query={query}/> : <main className={'entry-main' + (landing ? ' entry-landing' : ' entry-login-page')}>
      <div className="entry-top">
        <section className="entry-hero" aria-labelledby="entry-title">
          {publicPage && <div className={'entry-hero-media'+(isBusiness ? ' entry-hero-media-business' : '')} aria-hidden="true"/>}
          <div className="entry-hero-copy">
            <p className="entry-hero-kicker"><MapPin size={15} aria-hidden="true"/>
              {isBusiness ? 'Attili, Andhra Pradesh' : gym?.branches.length === 1 ? gym.branches[0].name : 'Gym memberships'}
            </p>
            <h1 id="entry-title">{shownBrand?.name ?? (isBusiness ? business.name : 'Find your gym')}</h1>
            <p>{isBusiness ? 'Strength, cardio, and personal training in an air-conditioned gym.' :
              'Explore memberships, compare durations, and find a gym location that works for you.'}</p>
            <div className="entry-hero-actions">
              <a className="entry-button entry-hero-button" href={plansLink}>View membership plans<ArrowDown size={17}/></a>
              {publicPage && canBookTrial && <button className="entry-button entry-hero-secondary" onClick={() => setTrial(true)}>Request a trial<ArrowRight size={16}/></button>}
              {publicPage && isBusiness && <a className="entry-button entry-hero-secondary" href="#about-gym">Explore the gym<ArrowUpRight size={16}/></a>}
            </div>
          </div>
          {publicPage && gym && planCount > 0 && <dl className="entry-hero-facts">
            <div><dt>Memberships from</dt><dd>{money(lowest,gym.currency)}</dd></div>
            <div><dt>Plan types</dt><dd>{planCount}</dd></div>
            {!!gym.branches.length && <div><dt>Locations</dt><dd><a href="#locations">{gym.branches.length === 1 ? gym.branches[0].name : gym.branches.length}</a></dd></div>}
          </dl>}
        </section>
        {!landing && <div className="entry-sign-in-stack">
          <a className="entry-mobile-back" href={plansLink}><ArrowLeft size={16} aria-hidden="true"/>Back to membership plans</a>
          <SignInForm code={scopedCode} name={shownBrand?.name} navigate={onSignIn}/>
        </div>}
      </div>
      {landing && <MembershipCatalogue code={catalogueCode} query={query}/>}
      {landing && gym && <PublicMemberTools gym={gym} signInLink={signInLink}/>}
      {landing && isBusiness && <section id="about-gym" className="entry-gym-details" aria-labelledby="gym-details-title">
        <div><h2 id="gym-details-title">About the gym</h2>
          <p>Fitness Zone is an air-conditioned unisex gym in Attili, Andhra Pradesh.</p>
        </div>
        <div className="entry-details-grid">
          <article><Dumbbell size={23}/><h3>Strength & bodybuilding</h3><p>Choose a strength-only membership for weight training.</p></article>
          <article><HeartPulse size={23}/><h3>Cardio & strength</h3><p>Combine cardio and weight training in one membership.</p></article>
          <article><UserRound size={23}/><h3>Personal training</h3><p>Training with Coach Chakri.</p></article>
        </div>
        <a className="entry-text-link" href={business.instagram} target="_blank" rel="noreferrer">
          <MapPin size={16}/>Fitness Zone Attili on Instagram<ArrowUpRight size={14}/>
        </a>
      </section>}
    </main>}
    <footer className="entry-footer"><Brand href={brandHref} gym={shownBrand}/>{isBusiness && <a href={business.instagram} target="_blank" rel="noreferrer">Instagram <ArrowUpRight size={14}/></a>}</footer>
    {trial && gym && scopedCode && <TrialDialog code={scopedCode} gym={gym} close={() => setTrial(false)}/>}
  </div>;
}


export function PasswordGate() {
  const session = useApp(state => state.session);
  const [error, setError] = useState<unknown>(null);
  return <main className="gate"><Brand gym={session?.tenant ?? {name:'Platform Admin'}}/><h1>Secure your account</h1><p>Set a new password for {session?.user.username}.</p>
    <FormDialog title="Change temporary password" onClose={() => {if (useApp.getState().session?.user.must_change_password) void api.logout().catch(setError);}} submit="Change password" fields={[
      {name:'current',label:'Temporary password',type:'password',minLength:1},
      {name:'password',label:'New password',type:'password',minLength:6,hint:'Use at least 6 characters.'},
    ]} onSave={async values => {
      await api.post('/auth/password', values);
      const identity = await api.get<Session>('/auth/me');
      if (session) useApp.setState({session:{...session,...identity}});
    }}/>
    {error !== null && <ErrorState error={error}/>}
    <button className="button secondary" onClick={() => api.logout().catch(setError)}>Sign out</button>
  </main>;
}

