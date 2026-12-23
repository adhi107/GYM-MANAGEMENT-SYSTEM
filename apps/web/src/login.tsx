import {useEffect, useState} from 'react';
import {ArrowDown, ArrowRight, ArrowUpRight, Building2, Dumbbell, Eye, EyeOff, HeartPulse,
  LockKeyhole, Mail, MapPin, Moon, Sun, UserRound} from 'lucide-react';
import type {Session} from '@formline/shared-types';
import {business} from '@formline/shared-types/branding';
import {workspaceCodePattern} from '@formline/api-client';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {useForm, useWatch} from 'react-hook-form';
import {zodResolver} from '@hookform/resolvers/zod';
import {z} from 'zod';
import {api, useApp} from './state';
import {MembershipCatalogue, MembershipCheckout, TrialDialog, usePublicGym} from './public-gym';
import {Brand, ErrorState, FormDialog} from './ui';

const schema = z.object({
  username: z.string().trim().min(1, 'Enter your username or email'),
  password: z.string().min(1, 'Enter your password'),
  tenant: z.string().trim().refine(code => !code || workspaceCodePattern.test(code), 'Enter a valid workspace code'),
  remember: z.boolean(),
});

const demos = [
  {role: 'Gym owner', user: 'owner'}, {role: 'Member', user: 'customer'},
  {role: 'Trainer', user: 'trainer'}, {role: 'Super admin', user: 'superadmin'},
  {role: 'Fitness Zone owner', user: 'fitness-zone-owner'},
];

function SignInForm({code, name}: {code?: string; name?: string}) {
  const [error, setError] = useState<unknown>(null);
  const [show, setShow] = useState(false);
  const [workspace, setWorkspace] = useState(false);
  const [pending, setPending] = useState(false);
  const session = useApp(state => state.session);
  const client = useQueryClient();
  const options = useQuery({queryKey: ['login-options'], queryFn: () => api.get<{demo: boolean}>('/auth/options'), enabled: !code});
  const {register, handleSubmit, control, formState: {errors}} = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema), defaultValues: {username: '', password: '', tenant: code ?? '', remember: true},
  });
  const workspaceValue = useWatch({control, name: 'tenant'}).trim();

  async function signIn(values: z.infer<typeof schema>, fallbackTenant?: string) {
    setError(null);
    setPending(true);
    try {
      client.removeQueries({predicate: query => query.queryKey[0] !== 'login-options'});
      await api.login({...values, tenant: values.tenant || fallbackTenant});
      window.location.hash = 'overview';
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
      <label htmlFor="login-username">Username or email
        <span className="entry-field"><Mail size={17} aria-hidden="true"/>
          <input id="login-username" autoComplete="username" placeholder="Enter your username or email"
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
      {code && <input type="hidden" {...register('tenant')}/>}
      {!code && workspace && <label htmlFor="login-workspace">Workspace code
        <input id="login-workspace" placeholder={business.code} autoCapitalize="none" autoCorrect="off"
          spellCheck={false} maxLength={80} {...register('tenant')}/>
        {errors.tenant && <small role="alert">{errors.tenant.message}</small>}
      </label>}
      {workspace && workspaceCodePattern.test(workspaceValue) && <a className="entry-text-link" href={'/?gym=' + encodeURIComponent(workspaceValue) + '#memberships'}>
        View this gym’s plans<ArrowUpRight size={14}/>
      </a>}
      {error !== null && <ErrorState error={error}/>}
      <button className="entry-button entry-primary entry-submit" disabled={pending}>{pending ? 'Signing in…' : 'Sign in'}<ArrowRight size={18}/></button>
    </form>
    {options.data?.demo && <section className="entry-demo" aria-labelledby="demo-title">
      <h3 id="demo-title">Try a demo account</h3>
      <div>{demos.map(demo => <button className="entry-button entry-outline" key={demo.user} disabled={pending} onClick={() =>
        signIn({username:demo.user,password:'12345',tenant:demo.user === 'superadmin' ? '' :
          demo.user === 'fitness-zone-owner' ? business.code : 'elite-fitness',remember:false})}>
        {demo.role}<ArrowUpRight size={14}/></button>)}</div>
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
  const signInLink = scopedCode ? '/?workspace=' + encodeURIComponent(scopedCode) : '/?signin=1';
  const plansLink = landing && !planId ? '#memberships' : (scopedCode ? '/?gym=' + encodeURIComponent(scopedCode) : '/') + '#memberships';
  const signedIntoGym = session && session.user.tenant_id === catalogueCode;
  const isBusiness = catalogueCode === business.code;
  const signInText = signedIntoGym ? 'Workspace' : 'Sign in';
  const canBookTrial = !!gym?.trial_booking && gym.branches.length > 0;

  useEffect(() => {
    document.title = (gym?.name ?? business.name) + (planId ? ' | Membership checkout' : landing ? ' | Gym & memberships' : ' | Sign in');
  }, [gym,landing,planId]);
  useEffect(() => {
    const target = window.location.hash.slice(1);
    if (target === 'memberships' || target === 'about-gym' || target === 'sign-in') document.getElementById(target)?.scrollIntoView();
  }, []);

  return <div className="entry">
    <header className="entry-header">
      <Brand href="/"/>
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
    {planId ? <MembershipCheckout key={planId} code={catalogueCode} planId={planId} query={query}/> : <main className={'entry-main' + (landing ? ' entry-landing' : ' entry-login-page')}>
      <div className="entry-top">
        <section className="entry-hero" aria-labelledby="entry-title">
          <div className="entry-hero-copy">
            <p className="entry-hero-kicker"><span/>{isBusiness ? 'Unisex gym in Attili, Andhra Pradesh' : 'Gym memberships'}</p>
            <h1 id="entry-title">{isBusiness ? business.name : gym?.name ?? 'Find your gym'}</h1>
            <p>{isBusiness ? 'Cardio, strength training, bodybuilding and personal training.' : 'Compare memberships and find the right place to train.'}</p>
            <div className="entry-hero-actions">
              <a className="entry-button entry-hero-button" href={plansLink}>View membership plans<ArrowDown size={17}/></a>
              {landing && canBookTrial && <button className="entry-button entry-hero-button" onClick={() => setTrial(true)}>Request a trial<ArrowRight size={16}/></button>}
            </div>
          </div>
        </section>
        {!landing && <SignInForm code={scopedCode} name={gym?.name}/>}
      </div>
      {landing && <MembershipCatalogue code={catalogueCode} query={query}/>}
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
    <footer className="entry-footer"><Brand href="/"/>{isBusiness && <a href={business.instagram} target="_blank" rel="noreferrer">Instagram <ArrowUpRight size={14}/></a>}</footer>
    {trial && gym && scopedCode && <TrialDialog code={scopedCode} gym={gym} close={() => setTrial(false)}/>}
  </div>;
}


export function PasswordGate() {
  const session = useApp(state => state.session);
  const [error, setError] = useState<unknown>(null);
  return <main className="gate"><Brand/><h1>Secure your account</h1><p>Set a new password for {session?.user.username}.</p>
    <FormDialog title="Change temporary password" onClose={() => {if (useApp.getState().session?.user.must_change_password) void api.logout().catch(setError);}} submit="Change password" fields={[
      {name:'current',label:'Temporary password',type:'password',minLength:1},
      {name:'password',label:'New password',type:'password',hint:'Use at least 14 characters.'},
    ]} onSave={async values => {
      await api.post('/auth/password', values);
      const identity = await api.get<Session>('/auth/me');
      if (session) useApp.setState({session:{...session,...identity}});
    }}/>
    {error !== null && <ErrorState error={error}/>}
    <button className="button secondary" onClick={() => api.logout().catch(setError)}>Sign out</button>
  </main>;
}

