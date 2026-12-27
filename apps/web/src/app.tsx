import {lazy,Suspense,useEffect,useMemo,useState} from 'react';
import type {CSSProperties,FormEvent,ReactNode} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {Activity,Bell,Box,Building2,CalendarDays,ChevronDown,ChevronRight,ClipboardList,Clock3,Dumbbell,Ellipsis,HeartPulse,History,House,LayoutDashboard,LogOut,Menu,Moon,ScanLine,Search,Settings,ShieldCheck,SlidersHorizontal,Sun,TrendingUp,UserRound,UsersRound,Utensils,Wallet,X} from 'lucide-react';
import type {LucideIcon} from 'lucide-react';
import type {Identity} from '@formline/shared-types';
import {business} from '@formline/shared-types/branding';
import Login,{PasswordGate} from './login';
import {api,useApp} from './state';
import {Avatar,Brand,Dialog,Empty,ErrorState,GymMark,Loading,Toast,useData} from './ui';
import {useAction} from './page-tools';
import {BackendStatus} from './backend-status';
import {Pagination} from './pagination';

const Members = lazy(() => import('./people').then(m => ({default:m.Members})));
const GymOverview = lazy(() => import('./dashboards').then(m => ({default:m.GymOverview})));
const MemberOverview = lazy(() => import('./dashboards').then(m => ({default:m.MemberOverview})));
const Memberships = lazy(() => import('./people').then(m => ({default:m.Memberships})));
const AttendancePage = lazy(() => import('./people').then(m => ({default:m.AttendancePage})));
const Workouts = lazy(() => import('./workout-library').then(m => ({default:m.Workouts})));
const Nutrition = lazy(() => import('./nutrition').then(m => ({default:m.Nutrition})));
const Progress = lazy(() => import('./training').then(m => ({default:m.Progress})));
const Classes = lazy(() => import('./training').then(m => ({default:m.Classes})));
const Finance = lazy(() => import('./finance').then(m => ({default:m.FinancePage})));
const Platform = lazy(() => import('./platform').then(m => ({default:m.PlatformPage})));
const SettingsPage = lazy(() => import('./settings').then(m => ({default:m.SettingsPage})));
const ServicesPage = lazy(() => import('./services').then(m => ({default:m.ServicesPage})));
const GymAction = lazy(() => import('./gym-action').then(m => ({default:m.GymAction})));
const MyEquipment = lazy(() => import('./equipment').then(m => ({default:m.MyEquipment})));
const HealthTools = lazy(() => import('./health-tools').then(m => ({default:m.HealthTools})));

type Nav = {id:string;label:string;icon:LucideIcon};
type Notice = {id:string;subject:string;body:string;read:boolean;link?:string};
type NoticePage = {items:Notice[];total:number;unread:number};

function accentInk(accent:string) {
  const channels = [1,3,5].map(index => {
    const value = parseInt(accent.slice(index,index+2),16)/255;
    return value <= .04045 ? value/12.92 : ((value+.055)/1.055)**2.4;
  });
  const luminance = .2126*channels[0]+.7152*channels[1]+.0722*channels[2];
  return luminance >= .179 ? '#000000' : '#ffffff';
}
const records: Nav[] = [
  {id:'members',label:'Members',icon:UsersRound},{id:'memberships',label:'Memberships',icon:ClipboardList},
  {id:'attendance',label:'Attendance',icon:Activity},{id:'classes',label:'Group classes',icon:CalendarDays},
  {id:'workouts',label:'Workouts',icon:Dumbbell},{id:'nutrition',label:'Nutrition',icon:Utensils},{id:'progress',label:'Progress',icon:TrendingUp},
  {id:'finance',label:'Finances',icon:Wallet},
];
const platform: Nav[] = [{id:'tenants',label:'Gyms',icon:Building2},{id:'platform-plans',label:'Subscription plans',icon:ClipboardList},
  {id:'platform-modules',label:'Module access',icon:SlidersHorizontal},{id:'platform-activity',label:'Platform activity',icon:History}];
const phoneQuery = '(max-width: 625px)';

function WorkspaceClock({timezone}: {timezone?:string}) {
  const [time,setTime] = useState(() => new Date());
  const formatter = useMemo(() => new Intl.DateTimeFormat('en-GB',{
    timeZone:timezone,hourCycle:'h23',hour:'2-digit',minute:'2-digit',second:'2-digit',
  }),[timezone]);
  useEffect(() => {
    const timer = window.setInterval(() => setTime(new Date()),1000);
    return () => window.clearInterval(timer);
  },[]);
  return <div className="workspace-clock" title={timezone ? 'Gym time · '+timezone : 'Local time'}>
    <Clock3 size={14} aria-hidden="true"/>
    <time data-testid="workspace-clock" dateTime={time.toISOString()}>{formatter.format(time)}</time>
  </div>;
}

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
  const publicAnchor = ['', '#memberships', '#about-gym', '#member-tools', '#locations'].includes(window.location.hash);
  if (publicSlug) return <><Login key={publicSlug} code={publicSlug} landing onSignIn={openSignIn} planId={params.get('plan') ?? undefined}/><Toast/></>;
  if (!signInPage && (!session || publicAnchor)) return <><Login landing onSignIn={openSignIn}/><Toast/></>;
  if (!session || (workspaceCode && session.user.tenant_id !== workspaceCode)) {
    return <>{error && <div className="global-error"><ErrorState error={error}/></div>}
      <Login key={workspaceCode} code={workspaceCode} onSignIn={openSignIn}/><Toast/></>;
  }
  if (session.user.must_change_password) return <PasswordGate/>;
  return <Workspace key={session.user.tenant_id+':'+session.user.id} initial={session}/>;
}

function Workspace({initial}: {initial:Identity}) {
  const refreshed = useData<Identity>('/auth/me',8000);
  const identity = refreshed.data ?? initial;
  const canNotify = identity.features.includes('notifications') && identity.permissions.includes('notifications');
  const inbox = useData<NoticePage>(canNotify ? '/notifications/page?limit=1' : null,15_000);
  const unread = inbox.data?.unread ?? 0;
  const {page,params} = useLocation();
  const action = useAction();
  const client = useQueryClient();
  const [dialog,setDialog] = useState('');
  const [drawer,setDrawer] = useState(false);
  const [mobileMore,setMobileMore] = useState(false);
  const [account,setAccount] = useState(false);
  const [search,setSearch] = useState('');
  const theme = useApp(state => state.theme);
  const toggleTheme = useApp(state => state.toggleTheme);
  const isPlatform = identity.user.tenant_id === '_platform';
  const member = !!identity.user.member_id;
  const recordsAllowed = records.filter(item => identity.features.includes(item.id) && identity.permissions.includes(item.id));
  const services = ['inventory','equipment','crm','lockers','payroll','trainers','wellness','analytics'].some(key => identity.permissions.includes(key) && identity.features.includes(key));
  const navigation:Nav[] = [{id:'overview',label:'Overview',icon:LayoutDashboard},
    ...(isPlatform ? platform : [...recordsAllowed,...(services ? [{id:'services',label:'Gym services',icon:Box}] : [])]),
    ...(member && identity.features.includes('equipment') ? [{id:'my-equipment',label:'My equipment',icon:Dumbbell}] : []),
    {id:'health-tools',label:'Nutrition & BMI',icon:HeartPulse},
  ];
  const gym = identity.tenant ?? {name:'Platform Admin'};
  const workspace = gym.name;
  const headline = navigation.find(item => item.id === page)?.label || 'Settings';
  const role = identity.user.role === 'owner' ? 'Gym owner' : identity.user.role === 'superadmin' ? 'Super admin' : identity.user.role.replaceAll('_',' ');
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
  function openNavigation() {
    setAccount(false);
    if (window.matchMedia(phoneQuery).matches) setMobileMore(true);
    else setDrawer(value => !value);
  }
  function openSearch() {
    setMobileMore(false);
    setSearch('');
    setDialog('search');
  }
  useEffect(() => {setDrawer(false);setMobileMore(false);setAccount(false);setDialog('');window.scrollTo(0,0);},[page]);
  useEffect(() => {
    const phone = window.matchMedia(phoneQuery);
    function layoutChanged() {
      if (phone.matches) setDrawer(false);
      else setMobileMore(false);
    }
    phone.addEventListener('change',layoutChanged);
    return () => phone.removeEventListener('change',layoutChanged);
  },[]);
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
    workouts:<Workouts {...child}/>,nutrition:<Nutrition {...child}/>,progress:<Progress {...child}/>,classes:<Classes {...child}/>,
    finance:<Finance {...child}/>,services:<ServicesPage {...child}/>,
  };
  const enabled = navigation.some(item => item.id === page);
  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = search.trim();
    const match = navigation.find(item => item.label.toLowerCase() === query.toLowerCase());
    window.location.hash = match?.id || (query && recordsAllowed.some(item => item.id === 'members') ?
      'members?q='+encodeURIComponent(query) : navigation.find(item => item.label.toLowerCase().includes(query.toLowerCase()))?.id || 'overview');
    setDialog('');
  }
  return <div className={member ? "shell member-shell" : "shell"} style={identity.tenant ?
    {'--tenant-accent':identity.tenant.accent,'--tenant-accent-ink':accentInk(identity.tenant.accent)} as CSSProperties : undefined}>
    <a className="skip" href="#workspace-content" onClick={event => {event.preventDefault();document.getElementById('workspace-content')?.focus();}}>Skip to content</a>
    {drawer && <button className="backdrop" onClick={() => setDrawer(false)} aria-label="Close navigation"/>}
    <aside className={'sidebar '+(drawer ? 'drawer-open' : '')}>
      <div className="sidebar-logo"><Brand gym={gym}/><button className="icon-button drawer-close" onClick={() => setDrawer(false)} aria-label="Close navigation"><X size={18}/></button></div>
      <div className="workspace-switch"><span className="workspace-icon">{isPlatform ? <ShieldCheck size={19}/> : <GymMark gym={gym} size={26}/>}</span>
        <div><strong>{workspace}</strong><small>{isPlatform ? 'Platform administration' : member ? 'Member workspace' : 'Gym workspace'}</small></div></div>
      <nav className="nav-list" aria-label="Main navigation">
        <div className="nav-label">{isPlatform ? 'PLATFORM' : 'WORKSPACE'}</div>
        {navigation.map(item => <a key={item.id} href={'#'+item.id} aria-current={page === item.id ? 'page' : undefined}>
          <item.icon size={18}/><span>{item.label}</span>{page === item.id && <span className="nav-dot"/>}</a>)}
        <div className="nav-label secondary-label">PREFERENCES</div>
        <a href="#settings" aria-current={page === 'settings' ? 'page' : undefined}><Settings size={18}/><span>Settings</span></a>
      </nav>
      <div className="sidebar-footer"><div className="sidebar-user"><Avatar name={identity.user.name}/><div><strong>{identity.user.name}</strong>
        <small>{role}</small></div>
        <button className="icon-button" onClick={signOut} aria-label="Sign out"><LogOut size={17}/></button></div></div>
    </aside>
    <div className="main-shell">
      <header className="topbar">
        <div className="breadcrumbs"><button className="icon-button menu-toggle" aria-label="Open navigation" aria-expanded={drawer || mobileMore}
          onClick={openNavigation}><Menu size={21}/></button>
          <a className="mobile-brand" href="#overview" aria-label={gym.name + ' home'}>
            <GymMark gym={gym} size={28}/><span>{identity.tenant?.slug === business.code && gym.name === business.name ? 'Fitness Zone' : gym.name}</span>
          </a>
          <span>Workspace</span><ChevronRight size={13}/><strong>{headline}</strong></div>
        <div className="top-actions"><WorkspaceClock timezone={identity.tenant?.timezone}/>
          <button className="top-search" onClick={openSearch} aria-label="Search workspace"><Search size={17}/><span>Search workspace</span></button>
          <button className="icon-button top-theme" aria-label="Toggle color theme" onClick={toggleTheme}>{theme === 'dark' ? <Sun size={18}/> : <Moon size={18}/>}</button>
          {canNotify && <button className="icon-button inbox-button" aria-label="Notifications" title={unread ? unread+' unread' : undefined}
            onClick={() => setDialog('notifications')}><Bell size={18}/>{unread > 0 && <span className="inbox-dot" aria-label={unread+' unread'}/>}</button>}
          <div className="account-wrapper"><button className="account-button" onClick={() => setAccount(!account)} aria-expanded={account} aria-label="Account menu">
            <Avatar name={identity.user.name} size={31}/><ChevronDown size={13}/></button>
            {account && <div className="account-menu"><a href="#settings" onClick={() => setAccount(false)}><Settings size={16}/>Account settings</a>
              {identity.tenant && identity.features.includes('public') && <a href={'/?gym='+encodeURIComponent(identity.tenant.slug)}><Dumbbell size={16}/>Membership plans</a>}
              <button onClick={signOut}><LogOut size={16}/>Sign out</button></div>}</div>
        </div>
      </header>
      <main id="workspace-content" tabIndex={-1} className="content">
        <BackendStatus/>
        {action.feedback}
        {refreshed.error && <ErrorState error={refreshed.error} retry={() => refreshed.refetch()}/>}
        <Suspense fallback={<Loading/>}>
          {page === 'settings' ? <SettingsPage identity={identity}/> : !enabled ?
            <Empty title="This module is unavailable"><a href="#overview" className="text-link">Return to overview</a></Empty> :
            page === 'health-tools' ? <HealthTools bmi={params.get('view') === 'bmi'} fdcId={params.get('food')} grams={params.get('grams')}/> :
            page === 'my-equipment' ? <MyEquipment/> : isPlatform ? <Platform view={page} params={params} identity={identity}/> : page === 'overview' ?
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
        <button type="button" aria-haspopup="dialog" aria-expanded={mobileMore} aria-controls={mobileMore ? 'mobile-more' : undefined}
          onClick={openNavigation}>
          <span className="dock-icon"><Ellipsis size={21}/></span><span>More</span>
        </button>}
    </nav>
    {mobileMore && <Dialog title="More" id="mobile-more" className="more-sheet" closeOnBackdrop onClose={() => setMobileMore(false)}>
      <div className="more-sheet-body">
        <div className="more-workspace">
          <Avatar name={identity.user.name} size={42}/><div><strong>{workspace}</strong><small>{identity.user.name} · {role}</small></div>
        </div>
        <nav className="more-section" aria-label="Workspace modules">
          <h3>{isPlatform ? 'Platform' : 'Workspace'}</h3>
          <div className="more-grid">{navigation.map(item =>
            <a href={'#'+item.id} key={item.id} className="more-item" aria-current={page === item.id ? 'page' : undefined}
              onClick={() => setMobileMore(false)}><span className="more-icon"><item.icon size={19}/></span><span>{item.label}</span></a>)}</div>
        </nav>
        <div className="more-section">
          <h3>Account &amp; tools</h3>
          <div className="more-grid">
            <a href="#settings" className="more-item" aria-current={page === 'settings' ? 'page' : undefined}
              onClick={() => setMobileMore(false)}><span className="more-icon"><Settings size={19}/></span><span>Settings</span></a>
            <button type="button" className="more-item" onClick={openSearch}><span className="more-icon"><Search size={19}/></span><span>Search</span></button>
            <button type="button" className="more-item" onClick={toggleTheme}>
              <span className="more-icon">{theme === 'dark' ? <Sun size={19}/> : <Moon size={19}/>}</span>
              <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
            </button>
            <button type="button" className="more-item more-sign-out" onClick={() => {setMobileMore(false);signOut();}}>
              <span className="more-icon"><LogOut size={19}/></span><span>Sign out</span>
            </button>
          </div>
        </div>
      </div>
    </Dialog>}
    {dialog === 'search' && <Dialog title="Search workspace" onClose={() => setDialog('')}><form className="dialog-form" onSubmit={submitSearch}>
      <label>{recordsAllowed.some(item => item.id === 'members') ? 'Find a page or member' : 'Find a page'}<input autoFocus maxLength={100} value={search} onChange={event => setSearch(event.target.value)}/></label>
      <div className="dialog-actions"><button className="button primary"><Search size={16}/>Search</button></div></form></Dialog>}
    {dialog === 'notifications' && <Notifications close={() => setDialog('')}/>}
    <Toast/>
  </div>;
}

function Notifications({close}: {close:()=>void}) {
  const [page,setPage] = useState(0);
  const data = useData<NoticePage>('/notifications/page?limit=10&offset='+page*10,15_000,true);
  const action = useAction();
  return <Dialog title="Notifications" onClose={close}><div className="dialog-form">{action.feedback}
    {!!data.data?.unread && <div className="dialog-actions">
      <button className="button secondary small" disabled={action.waiting}
        onClick={() => action.run(() => api.post('/notifications/read-all'),'Notifications marked as read')}>Mark all as read</button>
    </div>}
    {data.isLoading && <Loading/>}{data.error && <ErrorState error={data.error}/>}
    {data.data?.items.length ? data.data.items.map(item => <div className="feature-row" key={item.id}><div><strong>{item.subject}</strong><p>{item.body}</p></div>
      <div className="row-actions">
        {item.link && /^(?:nutrition|workouts|classes\?class=[\w-]+&status=all)$/.test(item.link) &&
          <a className="button secondary small" href={'#'+item.link} onClick={() => {
            if (!item.read) void action.run(() => api.post('/notifications/'+item.id+'/read'),'');
            close();
          }}>Open details</a>}
        {!item.read && <button disabled={action.waiting} className="button secondary small" onClick={() => action.run(() => api.post('/notifications/'+item.id+'/read'),'')}>Mark read</button>}
      </div></div>)
      : data.data && <Empty title="You’re all caught up"/>}
    {data.data && <Pagination page={page} size={10} total={data.data.total} label="Notifications"
      busy={data.isPlaceholderData} onPage={setPage}/>}</div></Dialog>;
}

export default LoginRoot;

