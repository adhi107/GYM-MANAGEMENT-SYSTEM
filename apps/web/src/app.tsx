import {lazy,Suspense,useEffect,useMemo,useState} from 'react';
import type {CSSProperties,FormEvent,ReactNode} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {Activity,Bell,Box,Building2,CalendarDays,ChevronDown,ChevronRight,ClipboardList,Dumbbell,Ellipsis,House,LayoutDashboard,LogOut,Menu,Moon,ScanLine,Search,Settings,ShieldCheck,Sun,TrendingUp,UserRound,UsersRound,Wallet,X} from 'lucide-react';
import type {LucideIcon} from 'lucide-react';
import type {Identity} from '@formline/shared-types';
import {business} from '@formline/shared-types/branding';
import Login,{PasswordGate} from './login';
import {api,useApp} from './state';
import {Avatar,Brand,Dialog,Empty,ErrorState,Loading,Toast,useData} from './ui';
import {useAction} from './page-tools';

const Members = lazy(() => import('./people').then(m => ({default:m.Members})));
const GymOverview = lazy(() => import('./dashboards').then(m => ({default:m.GymOverview})));
const MemberOverview = lazy(() => import('./dashboards').then(m => ({default:m.MemberOverview})));
const Memberships = lazy(() => import('./people').then(m => ({default:m.Memberships})));
const AttendancePage = lazy(() => import('./people').then(m => ({default:m.AttendancePage})));
const Workouts = lazy(() => import('./training').then(m => ({default:m.Workouts})));
const Progress = lazy(() => import('./training').then(m => ({default:m.Progress})));
const Classes = lazy(() => import('./training').then(m => ({default:m.Classes})));
const Finance = lazy(() => import('./finance').then(m => ({default:m.FinancePage})));
const Platform = lazy(() => import('./platform').then(m => ({default:m.PlatformPage})));
const SettingsPage = lazy(() => import('./settings').then(m => ({default:m.SettingsPage})));
const ServicesPage = lazy(() => import('./services').then(m => ({default:m.ServicesPage})));
const GymAction = lazy(() => import('./gym-action').then(m => ({default:m.GymAction})));

type Nav = {id:string;label:string;icon:LucideIcon};
const records: Nav[] = [
  {id:'members',label:'Members',icon:UsersRound},{id:'memberships',label:'Memberships',icon:ClipboardList},
  {id:'attendance',label:'Attendance',icon:Activity},{id:'classes',label:'Group classes',icon:CalendarDays},
  {id:'workouts',label:'Workouts',icon:Dumbbell},{id:'progress',label:'Progress',icon:TrendingUp},
  {id:'finance',label:'Finances',icon:Wallet},
];
const platform: Nav[] = [{id:'tenants',label:'Gyms',icon:Building2},{id:'platform-plans',label:'Subscription plans',icon:ClipboardList}];

function useLocation() {
  const [hash,setHash] = useState(window.location.hash.slice(1));
  useEffect(() => {
    const update = () => setHash(window.location.hash.slice(1));
    window.addEventListener('hashchange',update);
    return () => window.removeEventListener('hashchange',update);
  },[]);
  return useMemo(() => {
    const [page,query] = hash.split('?');
    return {page:page || 'overview',params:new URLSearchParams(query)};
  },[hash]);
}

function LoginRoot() {
  const session = useApp(state => state.session);
  const [error,setError] = useState<unknown>();
  const [search,setSearch] = useState(window.location.search);
  useEffect(() => {
    if (!useApp.getState().session) void api.refreshSession().catch(setError);
    const followHistory = () => setSearch(window.location.search);
    window.addEventListener('popstate',followHistory);
    return () => window.removeEventListener('popstate',followHistory);
  },[]);
  function openSignIn(href: string) {
    window.history.pushState(null,'',href);
    setSearch(window.location.search);
    window.scrollTo(0,0);
  }
  const params = new URLSearchParams(search);
  const publicSlug = params.get('gym')?.trim();
  const workspaceCode = params.get('workspace')?.trim();
  const signInPage = params.has('signin') || !!workspaceCode;
  const publicAnchor = ['', '#memberships', '#about-gym'].includes(window.location.hash);
  if (publicSlug) return <><Login key={publicSlug} code={publicSlug} landing onSignIn={openSignIn} planId={params.get('plan') ?? undefined}/><Toast/></>;
  if (!signInPage && (!session || publicAnchor)) return <><Login landing onSignIn={openSignIn}/><Toast/></>;
  if (!session || (workspaceCode && session.user.tenant_id !== workspaceCode)) {
    return <>{error && <div className="global-error"><ErrorState error={error}/></div>}
      <Login key={workspaceCode} code={workspaceCode}/><Toast/></>;
  }
  if (session.user.must_change_password) return <PasswordGate/>;
  return <Workspace key={session.user.tenant_id+':'+session.user.id} initial={session}/>;
}

function Workspace({initial}: {initial:Identity}) {
  const refreshed = useData<Identity>('/auth/me',8000);
  const identity = refreshed.data ?? initial;
  const {page,params} = useLocation();
  const action = useAction();
  const client = useQueryClient();
  const [dialog,setDialog] = useState('');
  const [drawer,setDrawer] = useState(false);
  const [account,setAccount] = useState(false);
  const [search,setSearch] = useState('');
  const theme = useApp(state => state.theme);
  const toggleTheme = useApp(state => state.toggleTheme);
  const isPlatform = identity.user.tenant_id === '_platform';
  const recordsAllowed = records.filter(item => identity.features.includes(item.id) && identity.permissions.includes(item.id));
  const services = ['inventory','equipment','crm','lockers','payroll','trainers','wellness','analytics'].some(key => identity.permissions.includes(key) && identity.features.includes(key));
  const navigation:Nav[] = [{id:'overview',label:'Overview',icon:LayoutDashboard},...(isPlatform ? platform : [...recordsAllowed,...(services ? [{id:'services',label:'Gym services',icon:Box}] : [])])];
  const workspace = identity.tenant?.name || business.name + ' platform';
  const headline = navigation.find(item => item.id === page)?.label || 'Settings';
  const member = !!identity.user.member_id;
  const mobileTabs:Nav[] = member ? [
    {id:'overview',label:'Home',icon:House},{id:'workouts',label:'Workout',icon:Dumbbell},
    {id:'attendance',label:'Check-in',icon:ScanLine},{id:'progress',label:'Progress',icon:TrendingUp},
    {id:'settings',label:'Profile',icon:UserRound},
  ] : isPlatform ? [
    {id:'overview',label:'Home',icon:House},{id:'tenants',label:'Gyms',icon:Building2},
    {id:'platform-plans',label:'Plans',icon:ClipboardList},
  ] : [
    {id:'overview',label:'Home',icon:House},{id:'members',label:'Members',icon:UsersRound},
    {id:'attendance',label:'Attendance',icon:Activity},
    recordsAllowed.some(item => item.id === 'finance') ? {id:'finance',label:'Finance',icon:Wallet} : {id:'workouts',label:'Workout',icon:Dumbbell},
  ];
  const visibleMobileTabs = mobileTabs.filter(item => item.id === 'settings' || navigation.some(entry => entry.id === item.id));
  function signOut() { void action.run(async () => {await api.logout();client.clear();},''); }
  useEffect(() => {setDrawer(false);setAccount(false);setDialog('');window.scrollTo(0,0);},[page]);
  useEffect(() => {
    if (!drawer) return;
    const closeDrawer = (event:KeyboardEvent) => {if (event.key === 'Escape') setDrawer(false);};
    window.addEventListener('keydown',closeDrawer);
    return () => window.removeEventListener('keydown',closeDrawer);
  },[drawer]);
  useEffect(() => {document.title = headline+' | '+(identity.tenant?.name ?? business.name);},[headline,identity.tenant?.name]);
  const child = {identity,params,open:setDialog};
  const pages:Record<string,ReactNode> = {
    members:<Members {...child}/>,memberships:<Memberships {...child}/>,attendance:<AttendancePage {...child}/>,
    workouts:<Workouts {...child}/>,progress:<Progress {...child}/>,classes:<Classes {...child}/>,
    finance:<Finance {...child}/>,services:<ServicesPage identity={identity}/>,
  };
  const enabled = navigation.some(item => item.id === page);
  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const match = navigation.find(item => item.label.toLowerCase().includes(search.trim().toLowerCase()));
    window.location.hash = search.trim() && recordsAllowed.some(item => item.id === 'members') ?
      'members?q='+encodeURIComponent(search.trim()) : match?.id || 'overview';
    setDialog('');
  }
  return <div className={member ? "shell member-shell" : "shell"} style={identity.tenant ? {'--tenant-accent':identity.tenant.accent} as CSSProperties : undefined}>
    <a className="skip" href="#workspace-content" onClick={event => {event.preventDefault();document.getElementById('workspace-content')?.focus();}}>Skip to content</a>
    {drawer && <button className="backdrop" onClick={() => setDrawer(false)} aria-label="Close navigation"/>}
    <aside className={'sidebar '+(drawer ? 'drawer-open' : '')}>
      <div className="sidebar-logo"><Brand/><button className="icon-button drawer-close" onClick={() => setDrawer(false)} aria-label="Close navigation"><X size={18}/></button></div>
      <div className="workspace-switch"><span className="workspace-icon">{isPlatform ? <ShieldCheck size={19}/> : <Dumbbell size={19}/>}</span>
        <div><strong>{workspace}</strong><small>{isPlatform ? 'Platform administration' : member ? 'Member workspace' : 'Gym workspace'}</small></div></div>
      <nav className="nav-list" aria-label="Main navigation">
        <div className="nav-label">{isPlatform ? 'PLATFORM' : 'WORKSPACE'}</div>
        {navigation.map(item => <a key={item.id} href={'#'+item.id} aria-current={page === item.id ? 'page' : undefined}>
          <item.icon size={18}/><span>{item.label}</span>{page === item.id && <span className="nav-dot"/>}</a>)}
        <div className="nav-label secondary-label">PREFERENCES</div>
        <a href="#settings" aria-current={page === 'settings' ? 'page' : undefined}><Settings size={18}/><span>Settings</span></a>
      </nav>
      <div className="sidebar-footer"><div className="sidebar-user"><Avatar name={identity.user.name}/><div><strong>{identity.user.name}</strong>
        <small>{identity.user.role === 'owner' ? 'Gym owner' : identity.user.role === 'superadmin' ? 'Super admin' : identity.user.role.replaceAll('_',' ')}</small></div>
        <button className="icon-button" onClick={signOut} aria-label="Sign out"><LogOut size={17}/></button></div></div>
    </aside>
    <div className="main-shell">
      <header className="topbar">
        <div className="breadcrumbs"><button className="icon-button menu-toggle" aria-label="Open navigation" onClick={() => setDrawer(!drawer)}><Menu size={21}/></button>
          <a className="mobile-brand" href="#overview" aria-label={business.name + ' home'}><img src="/fitness-zone-attili-logo.jpg" alt="" width="28" height="28"/></a>
          <span>Workspace</span><ChevronRight size={13}/><strong>{headline}</strong></div>
        <div className="top-actions"><button className="top-search" onClick={() => {setSearch('');setDialog('search');}} aria-label="Search workspace"><Search size={17}/><span>Search workspace</span></button>
          <button className="icon-button" aria-label="Toggle color theme" onClick={toggleTheme}>{theme === 'dark' ? <Sun size={18}/> : <Moon size={18}/>}</button>
          {identity.features.includes('notifications') && identity.permissions.includes('notifications') &&
            <button className="icon-button" aria-label="Notifications" onClick={() => setDialog('notifications')}><Bell size={18}/></button>}
          <div className="account-wrapper"><button className="account-button" onClick={() => setAccount(!account)} aria-expanded={account} aria-label="Account menu">
            <Avatar name={identity.user.name} size={31}/><ChevronDown size={13}/></button>
            {account && <div className="account-menu"><a href="#settings" onClick={() => setAccount(false)}><Settings size={16}/>Account settings</a>
              {identity.tenant && identity.features.includes('public') && <a href={'/?gym='+encodeURIComponent(identity.tenant.slug)}><Dumbbell size={16}/>Membership plans</a>}
              <button onClick={signOut}><LogOut size={16}/>Sign out</button></div>}</div>
        </div>
      </header>
      <main id="workspace-content" tabIndex={-1} className="content">
        {action.feedback}
        {refreshed.error && <ErrorState error={refreshed.error} retry={() => refreshed.refetch()}/>}
        <Suspense fallback={<Loading/>}>
          {page === 'settings' ? <SettingsPage identity={identity}/> : !enabled ?
            <Empty title="This module is unavailable"><a href="#overview" className="text-link">Return to overview</a></Empty> :
            isPlatform ? <Platform view={page} identity={identity}/> : page === 'overview' ?
              member ? <MemberOverview identity={identity} open={setDialog}/> : <GymOverview identity={identity} open={setDialog}/> :
                pages[page]}
          {dialog && !['search','notifications'].includes(dialog) && <GymAction key={dialog} keyName={dialog} identity={identity} close={() => setDialog('')}/>}
        </Suspense>
      </main>
    </div>
    <nav className="mobile-dock" aria-label="Mobile navigation">
      {visibleMobileTabs.map(item => <a href={'#'+item.id} aria-current={page === item.id ? 'page' : undefined} key={item.id}>
        <span className="dock-icon"><item.icon size={20}/></span><span>{item.label}</span>
      </a>)}
      {!member &&
        <button type="button" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}>
          <span className="dock-icon"><Ellipsis size={21}/></span><span>More</span>
        </button>}
    </nav>
    {dialog === 'search' && <Dialog title="Search workspace" onClose={() => setDialog('')}><form className="dialog-form" onSubmit={submitSearch}>
      <label>{recordsAllowed.some(item => item.id === 'members') ? 'Find a member by name or email' : 'Find a page'}<input autoFocus value={search} onChange={event => setSearch(event.target.value)}/></label>
      <div className="dialog-actions"><button className="button primary"><Search size={16}/>Search</button></div></form></Dialog>}
    {dialog === 'notifications' && <Notifications close={() => setDialog('')}/>}
    <Toast/>
  </div>;
}

function Notifications({close}: {close:()=>void}) {
  const data = useData<{id:string;subject:string;body:string;read:boolean}[]>('/notifications');
  const action = useAction();
  return <Dialog title="Notifications" onClose={close}><div className="dialog-form">{action.feedback}
    {data.isLoading && <Loading/>}{data.error && <ErrorState error={data.error}/>}
    {data.data?.length ? data.data.map(item => <div className="feature-row" key={item.id}><div><strong>{item.subject}</strong><p>{item.body}</p></div>
      {!item.read && <button disabled={action.waiting} className="button secondary small" onClick={() => action.run(() => api.post('/notifications/'+item.id+'/read'),'')}>Mark read</button>}</div>)
      : data.data && <Empty title="You’re all caught up"/>}</div></Dialog>;
}

export default LoginRoot;

