import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {ActivityIndicator,Image,ImageBackground,Linking,Modal,Pressable,RefreshControl,ScrollView,StatusBar,StyleSheet,Text,TextInput,View,useWindowDimensions} from 'react-native';
import {SafeAreaProvider,SafeAreaView} from 'react-native-safe-area-context';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import {CameraView,useCameraPermissions} from 'expo-camera';
import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';
import * as Notifications from 'expo-notifications';
import {useFonts} from 'expo-font';
import {PublicSans_700Bold} from '@expo-google-fonts/public-sans/700Bold';
import {workspaceCodePattern} from '@formline/api-client';
import type {Attendance,FitnessClass,GymDashboard,Identity,MealStatus,Member,MemberDashboard,Measurement,NutritionSchedule,Payment,Session,Workout,WorkoutProgram,WorkoutSchedule,WorkoutTemplate} from '@formline/shared-types';
import {business} from '@formline/shared-types/branding';
import {api,assetUri,authKey,tokenKey,updateIdentity,watchSession} from './client';
import MembershipPlans from './MembershipPlans';
import RequestInbox from './RequestInbox';
import MemberProfile from './MemberProfile';
import {PaginatedList,Pagination} from './Pagination';
import WorkoutEditor from './WorkoutEditor';
import {workoutCadences} from '@formline/shared-types/form-options';
import {EquipmentGuides,HealthTools} from './HealthTools';
import {ExerciseChoices} from './ExerciseChoices';

const light = {background:'#f3f4f0',panel:'#fff',text:'#161914',muted:'#4e564a',border:'#daddd4',accent:'#c7f861'};
const dark = {background:'#080808',panel:'#141414',text:'#f5f5f3',muted:'#bdbdb8',border:'#303030',accent:'#c7f861'};
const themeKey = 'formline-color-theme';
type Palette = typeof dark;
type Tab = 'Home'|'Workout'|'Nutrition'|'Inbox'|'QR'|'Progress'|'Profile'|'Members'|'Attendance'|'Finance'|'Classes'|'More'|'Nutrition & BMI'|'Equipment';
type Finance = {collected_minor:number;expenses_minor:number;cash_surplus_minor:number;currency:string;starts_on:string;ends_on:string;
  by_category:{category:string;amount_minor:number}[]};
type Expense = {id:string;description:string;category:string;amount_minor:number;incurred_on:string};
const glyphs: Record<Tab, React.ComponentProps<typeof MaterialIcons>['name']> = {
  Home:'home', Workout:'fitness-center', QR:'qr-code-scanner', Progress:'show-chart',
  Profile:'person-outline', Members:'people-outline', Attendance:'schedule',
  Finance:'account-balance-wallet', Classes:'event', More:'more-horiz', Nutrition:'restaurant-menu', Inbox:'notifications-none',
  'Nutrition & BMI':'monitor-heart', Equipment:'sports-gymnastics',
};
type Data = {dashboard?:MemberDashboard|GymDashboard;attendance?:Attendance[];workouts?:Workout[];legacyPlans?:Workout[];
  programs?:WorkoutProgram[];templates?:WorkoutTemplate[];progress?:Measurement[];members?:Member[];finance?:Finance;
  expenses?:Expense[];payments?:Payment[];classes?:FitnessClass[];memberTotal?:number;workoutSchedule?:WorkoutSchedule;
  nutrition?:NutritionSchedule;inbox?:{id:string;subject:string;body:string;read:boolean;link?:string}[];
  attendanceTotal?:number;liveVisit?:Attendance;inboxTotal?:number;unread?:number};

const errorText = (cause:unknown) => cause instanceof Error ? cause.message : 'Unable to complete the request.';
const clock = (value:string) => new Date(value).toLocaleString();
const cash = (value:number,currency:string) => new Intl.NumberFormat('en-IN',{style:'currency',currency}).format(value/100);
const calendarDay = (value:string) => new Date(value+'T12:00:00Z').toLocaleDateString(undefined,{month:'short',day:'numeric',timeZone:'UTC'});
function moveDay(value:string,offset:number) {
  const date = new Date(value+'T12:00:00Z');
  date.setUTCDate(date.getUTCDate()+offset);
  return date.toISOString().slice(0,10);
}

function ClassTimer({item,colors}: {item:FitnessClass;colors:Palette}) {
  const [time,setTime] = useState(Date.now);
  const start = Date.parse(item.starts_at);
  const end = start+(item.duration_minutes ?? 60)*60_000;
  const finished = time >= end;
  useEffect(() => {
    if (finished || item.cancelled_at) return;
    const timer = setInterval(() => setTime(Date.now()),1_000);
    return () => clearInterval(timer);
  },[finished,item.cancelled_at]);
  if (item.cancelled_at) return null;
  if (finished) return <Text style={{color:colors.muted}}>Finished</Text>;
  const started = time >= start;
  const seconds = Math.max(0,Math.ceil(((started ? end : start)-time)/1_000));
  const days = Math.floor(seconds/86_400);
  const span = [Math.floor(seconds/3_600)%24,Math.floor(seconds/60)%60,seconds%60]
    .map(value => String(value).padStart(2,'0')).join(':');
  return <Text style={{color:colors.text,fontVariant:['tabular-nums']}}>{started ? 'Ends in ' : 'Starts in '}{days ? days+'d ' : ''}{span}</Text>;
}

function WorkspaceClock({timezone,colors}: {timezone?:string;colors:Palette}) {
  const [time,setTime] = useState(() => new Date());
  const formatter = useMemo(() => new Intl.DateTimeFormat('en-GB',{
    timeZone:timezone,hourCycle:'h23',hour:'2-digit',minute:'2-digit',second:'2-digit',
  }),[timezone]);
  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()),1000);
    return () => clearInterval(timer);
  },[]);
  const value = formatter.format(time);
  return <Text accessibilityLabel={(timezone ? 'Gym time ' : 'Local time ')+value}
    style={[styles.workspaceClock,{backgroundColor:colors.panel,borderColor:colors.border,color:colors.text}]}>{value}</Text>;
}

function Button({title,onPress,colors,secondary=false,disabled=false}: {
  title:string;onPress:()=>void;colors:Palette;secondary?:boolean;disabled?:boolean;
}) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[
    styles.button,{backgroundColor:secondary ? colors.panel : colors.accent,borderColor:colors.border,opacity:disabled ? .5 : 1}]}>
    <Text style={{fontWeight:'700',color:secondary ? colors.text : '#17200e'}}>{title}</Text></Pressable>;
}

function Field({label,value,onChange,colors,secure=false,numeric=false,onToggleSecret}: {
  label:string;value:string;onChange:(value:string)=>void;colors:Palette;secure?:boolean;numeric?:boolean;onToggleSecret?:()=>void;
}) {
  return <View style={styles.field}>
    <Text style={[styles.fieldLabel,{color:colors.muted}]}>{label}</Text>
    <View style={[styles.inputFrame,{borderColor:colors.border,backgroundColor:colors.background}]}>
      <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} secureTextEntry={secure}
        keyboardType={numeric ? 'decimal-pad' : 'default'} autoCapitalize="none" placeholderTextColor={colors.muted}
        style={[styles.input,{color:colors.text}]}/>
      {onToggleSecret && <Pressable accessibilityRole="button" accessibilityLabel={secure ? 'Show password' : 'Hide password'}
        onPress={onToggleSecret} style={styles.inputAction}>
        <MaterialIcons name={secure ? 'visibility' : 'visibility-off'} size={20} color={colors.muted}/>
      </Pressable>}
    </View>
  </View>;
}

function Mobile() {
  const [lightMode,setLightMode] = useState(false);
  const {width} = useWindowDimensions();
  const [fontsLoaded] = useFonts({PublicSans_700Bold});
  const titleFont = fontsLoaded ? 'PublicSans_700Bold' : undefined;
  const titleStyle = {fontFamily:titleFont};
  const [session,setSession] = useState<Session|null>(null);
  const colors = lightMode ? light : dark;
  const [tab,setTab] = useState<Tab>('Home');
  const [moreOpen,setMoreOpen] = useState(false);
  const [data,setData] = useState<Data>({});
  const [busy,setBusy] = useState(false);
  const [initializing,setInitializing] = useState(true);
  const [error,setError] = useState('');
  const [feedback,setFeedback] = useState('');
  const [username,setUsername] = useState('');
  const [password,setPassword] = useState('');
  const [setupCode,setSetupCode] = useState('');
  const [showSetupCode,setShowSetupCode] = useState(false);
  const [showPassword,setShowPassword] = useState(false);
  const [workspace,setWorkspace] = useState('');
  const [showWorkspace,setShowWorkspace] = useState(false);
  const [showSignIn,setShowSignIn] = useState(false);
  const [planCode,setPlanCode] = useState('');
  const [publicBrand,setPublicBrand] = useState<{slug:string;name:string;logo_url?:string|null}>();
  const [profilePlans,setProfilePlans] = useState(false);
  const [memberProfile,setMemberProfile] = useState('');
  const [trainingMember,setTrainingMember] = useState('');
  const [workoutFrom,setWorkoutFrom] = useState('');
  const [mealDate,setMealDate] = useState('');
  const [selectedRoutine,setSelectedRoutine] = useState('');
  const [editedRoutine,setEditedRoutine] = useState<WorkoutTemplate|WorkoutProgram>();
  const [workoutMinutes,setWorkoutMinutes] = useState('30');
  const [completionKey,setCompletionKey] = useState('');
  const [memberSearch,setMemberSearch] = useState('');
  const [searchTerm,setSearchTerm] = useState('');
  const [memberStatus,setMemberStatus] = useState('');
  const [memberPage,setMemberPage] = useState(0);
  const [attendancePage,setAttendancePage] = useState(0);
  const [inboxPage,setInboxPage] = useState(0);
  const [financeView,setFinanceView] = useState<'summary'|'payments'|'expenses'>('summary');
  const [expenseCategory,setExpenseCategory] = useState('');
  const [bookedOnly,setBookedOnly] = useState(false);
  const [linkedClass,setLinkedClass] = useState('');
  const [newPassword,setNewPassword] = useState('');
  const [title,setTitle] = useState('');
  const [weight,setWeight] = useState('');
  const [camera,setCamera] = useState(false);
  const [bioLocked,setBioLocked] = useState(false);
  const [permission,askCamera] = useCameraPermissions();
  const scanned = useRef(false);
  const contentScroll = useRef<ScrollView>(null);
  const loadRevision = useRef(0);
  const own = !!session?.user.member_id;
  const allowed = (feature:string) => !!session?.features.includes(feature) && !!session.permissions.includes(feature);

  const load = useCallback(async () => {
    if (!session || session.user.must_change_password || !session.tenant) return;
    const revision = ++loadRevision.current;
    const available = (feature:string) => session.features.includes(feature) && session.permissions.includes(feature);
    const state:Data = {};
    const refreshed = await api.get<Identity>('/auth/me');
    if (JSON.stringify(refreshed.features) !== JSON.stringify(session.features) ||
        JSON.stringify(refreshed.permissions) !== JSON.stringify(session.permissions) ||
        JSON.stringify(refreshed.tenant) !== JSON.stringify(session.tenant)) {
      updateIdentity({...session,...refreshed});
      return;
    }
    if (tab === 'Home') state.dashboard = await api.get('/dashboard');
    if ((tab === 'QR' || tab === 'Attendance') && available('attendance')) {
      const [visits,live] = await Promise.all([
        api.get<{items:Attendance[];total:number}>('/attendance/page?limit=10&offset='+attendancePage*10),
        own ? api.get<Attendance[]>('/attendance?status=inside&limit=1') : Promise.resolve([]),
      ]);
      state.attendance = visits.items;state.attendanceTotal = visits.total;state.liveVisit = live[0];
    }
    if (tab === 'Workout' && available('workouts')) {
      if (!own) state.templates = await api.get('/workouts/templates');
      if (own || trainingMember) {
        const query = trainingMember && !own ? '?member_id='+encodeURIComponent(trainingMember) : '';
        const scheduleQuery = new URLSearchParams(query);
        if (workoutFrom) scheduleQuery.set('starts_on',workoutFrom);
        const [logs,programs,schedule] = await Promise.all([
          api.get<{sessions:Workout[];plans:Workout[]}>('/workouts'+query),
          api.get<WorkoutProgram[]>('/workouts/programs'+query),
          api.get<WorkoutSchedule>('/workouts/schedule?'+scheduleQuery),
        ]);
        state.workouts = logs.sessions;state.legacyPlans = logs.plans;state.programs = programs;state.workoutSchedule = schedule;
      }
    }
    if (tab === 'Nutrition' && own && available('nutrition')) {
      const query = new URLSearchParams({days:'1'});
      if (mealDate) query.set('starts_on',mealDate);
      state.nutrition = await api.get('/nutrition/schedule?'+query);
    }
    if (tab === 'Inbox' && available('notifications')) {
      const inbox = await api.get<{items:NonNullable<Data['inbox']>;total:number;unread:number}>('/notifications/page?limit=10&offset='+inboxPage*10);
      state.inbox = inbox.items;state.inboxTotal = inbox.total;state.unread = inbox.unread;
    }
    if (tab === 'Progress' && own && available('progress')) state.progress = (await api.get<{measurements:Measurement[]}>('/progress')).measurements;
    if (tab === 'Members' && available('members')) {
      const query = new URLSearchParams({limit:'25',offset:String(memberPage*25),q:searchTerm});
      if (memberStatus) query.set('status',memberStatus);
      const result = await api.get<{items:Member[];total:number}>('/members?'+query);
      state.members = result.items;state.memberTotal = result.total;
    }
    if (tab === 'Finance' && available('finance')) {
      state.finance = await api.get<Finance>('/finance/report');
      const query = new URLSearchParams({starts_on:state.finance.starts_on,ends_on:state.finance.ends_on});
      if (financeView === 'expenses') {
        if (expenseCategory) query.set('category',expenseCategory);
        state.expenses = await api.get('/finance/expenses?'+query);
      }
      if (financeView === 'payments') state.payments = await api.get('/finance/payments?'+query);
    }
    if (tab === 'Classes' && available('classes')) state.classes = await api.get('/classes');
    if (revision === loadRevision.current) setData(state);
  },[session,tab,own,trainingMember,workoutFrom,mealDate,memberPage,attendancePage,inboxPage,searchTerm,memberStatus,financeView,expenseCategory]);

  useEffect(() => {
    watchSession(next => {
      setSession(next);
      if (!next) {
        loadRevision.current++;
        setData({});setTab('Home');setMoreOpen(false);setPlanCode('');setProfilePlans(false);setShowSignIn(false);setMemberProfile('');
        setTrainingMember('');setSelectedRoutine('');setEditedRoutine(undefined);setMemberSearch('');setSearchTerm('');setMemberStatus('');setMemberPage(0);setAttendancePage(0);setInboxPage(0);
        setFinanceView('summary');setExpenseCategory('');setBookedOnly(false);setLinkedClass('');setMealDate('');setWorkoutFrom('');
      }
    });
    void SecureStore.getItemAsync(themeKey).then(theme => setLightMode(theme === 'light')).catch(() => {});
    void (async () => {
      try {
        const token = await SecureStore.getItemAsync(tokenKey);
        if (token && await SecureStore.getItemAsync(authKey) === 'on') setBioLocked(true);
        else if (token) await api.refreshSession(token);
      } catch (cause) {
        setError(errorText(cause));
      } finally {setInitializing(false);}
    })();
  },[]);
  useEffect(() => {setData({});setError('');void load().catch(cause => setError(errorText(cause)));},[load]);
  const signInCode = workspace.trim();
  const brandCode = planCode || (showSignIn && workspaceCodePattern.test(signInCode) ? signInCode : business.code);
  useEffect(() => {
    if (session) return;
    let active = true;
    const timer = setTimeout(() => {
      void api.get<NonNullable<typeof publicBrand>>('/public/'+encodeURIComponent(brandCode)+'/branding')
        .then(brand => {if (active) setPublicBrand(brand);},() => {if (active) setPublicBrand(undefined);});
    },250);
    return () => {active = false;clearTimeout(timer);};
  },[session,brandCode]);
  useEffect(() => {
    if (tab !== 'Inbox') return;
    const timer = setInterval(() => void load().catch(() => {}),15_000);
    return () => clearInterval(timer);
  },[tab,load]);

  async function run(job:()=>Promise<unknown>,message='') {
    setBusy(true);setError('');setFeedback('');
    try {await job();setFeedback(message);} catch (cause) {setError(errorText(cause));}
    finally {setBusy(false);}
  }

  function toggleTheme() {
    const next = !lightMode;
    setLightMode(next);
    void SecureStore.setItemAsync(themeKey,next ? 'light' : 'dark').catch(() => {});
  }

  function selectedWorkspace() {
    const code = workspace.trim() || business.code;
    if (!workspaceCodePattern.test(code)) throw new Error('Use the workspace code your gym gave you.');
    return code;
  }

  function browsePlans() {
    setError('');
    try {setPlanCode(selectedWorkspace());}
    catch (cause) {setError(errorText(cause));}
  }

  const useCode = useCallback(async (code:string) => {
    if (scanned.current || !session || !own || !allowed('qr')) return;
    const prefix = 'formline://attendance?token=';
    if (!code.startsWith(prefix)) {setError('Scan a Formline attendance code.');return;}
    scanned.current = true;
    setCamera(false);
    await run(async () => {
      const rows = await api.get<Attendance[]>('/attendance');
      const inside = rows.some(row => !row.check_out && Date.now()-Date.parse(row.check_in) < 18*3600000);
      await api.post('/attendance/'+(inside ? 'check-out' : 'check-in'),{qr_token:decodeURIComponent(code.slice(prefix.length))});
      await load();
    },'Attendance recorded');
  },[session,own,load]);

  useEffect(() => {
    const listener = Linking.addEventListener('url',({url}) => {setTab('QR');scanned.current=false;void useCode(url);});
    if (session && own) void Linking.getInitialURL().then(url => {
      if (url?.startsWith('formline://attendance?')) {setTab('QR');void useCode(url);}
    }).catch(cause => setError(errorText(cause)));
    return () => listener.remove();
  },[useCode,session,own]);

  const card = (heading:string,detail:string,onPress?:()=>void) => {
    const content = <><View style={styles.cardHeading}><Text style={[styles.cardTitle,titleStyle,{color:colors.text}]}>{heading}</Text>
      {onPress && <MaterialIcons name="chevron-right" size={19} color={colors.muted}/>}</View><Text style={[styles.cardDetail,{color:colors.muted}]}>{detail}</Text></>;
    const style = [styles.card,{borderColor:colors.border,backgroundColor:colors.panel}];
    return onPress ? <Pressable accessibilityRole="button" style={style} onPress={onPress}>{content}</Pressable> : <View style={style}>{content}</View>;
  };
  const manageMembers = !own && !['trainer','coach','nutrition'].includes(session?.user.role ?? '');
  const selectedProgram = data.programs?.find(item => item.id === selectedRoutine);
  const selectedTemplate = data.templates?.find(item => item.id === selectedRoutine);
  const mealDay = data.nutrition?.days[0];
  function showProgram(item:WorkoutProgram) {
    setSelectedRoutine(item.id);setCompletionKey('mobile-'+Date.now()+'-'+Math.random().toString(36).slice(2));
    setWorkoutMinutes(String(item.exercises.reduce((total,exercise) => total+exercise.minutes,0) || 30));
    setTab('Workout');
  }
  const live = data.liveVisit;
  const tabs:Tab[] = own ? ['Home',...(allowed('workouts') ? ['Workout' as const] : []),...(allowed('attendance') ? ['QR' as const] : []),
    ...(allowed('progress') ? ['Progress' as const] : []),'Profile'] :
    ['Home',...(allowed('members') ? ['Members' as const] : []),...(allowed('attendance') ? ['Attendance' as const] : []),
      ...(allowed('finance') ? ['Finance' as const] : allowed('workouts') ? ['Workout' as const] : []),'More'];
  const moreTabs = ([['Home',true],['Members',allowed('members')],['Attendance',allowed('attendance')],
    ['Classes',allowed('classes')],['Workout',allowed('workouts')],['Finance',allowed('finance')],['Inbox',allowed('notifications')],
    ['Nutrition & BMI',true],['Equipment',allowed('equipment')]] as const)
    .filter(([,enabled]) => enabled).map(([item]) => item);
  function goTo(destination:Tab) {
    setMoreOpen(false);setCamera(false);setFeedback('');setTab(destination);
  }
  function moreTile(label:string,icon:React.ComponentProps<typeof MaterialIcons>['name'],onPress:()=>void,selected=false) {
    return <Pressable key={label} accessibilityRole="button" accessibilityState={{selected}}
      style={[styles.moreTile,{backgroundColor:colors.background,borderColor:selected ? colors.accent : colors.border}]} onPress={onPress}>
      <View style={[styles.moreIcon,{backgroundColor:colors.panel}]}>
        <MaterialIcons name={icon} size={20} color={selected ? colors.accent : colors.muted}/>
      </View>
      <Text style={{color:colors.text,fontWeight:'600',flexShrink:1}}>{label}</Text>
    </Pressable>;
  }
  const brand = session ? session.tenant ?? {slug:'_platform',name:'Platform Admin',logo_url:null} :
    publicBrand?.slug === brandCode ? publicBrand : {slug:brandCode,name:brandCode === business.code ? business.name : brandCode,logo_url:null};
  const defaultBrand = brand.slug === business.code;
  return <SafeAreaView style={[styles.root,{backgroundColor:colors.background}]}>
    <StatusBar barStyle={lightMode ? 'dark-content' : 'light-content'}/>
    <View style={[styles.top,{borderBottomColor:colors.border}]}>
      <View style={styles.brandLockup}>
        {brand.logo_url || defaultBrand ? <Image source={brand.logo_url ? {uri:assetUri(brand.logo_url)} :
          require('../assets/fitness-zone-attili-logo.jpg')} resizeMode="contain" style={styles.brandIcon} accessibilityIgnoresInvertColors/> :
          <View style={[styles.brandIcon,{alignItems:'center',justifyContent:'center',backgroundColor:colors.panel}]}>
            <MaterialIcons name="business" size={21} color={colors.text}/></View>}
        <View style={{flexShrink:1}}><Text numberOfLines={1} style={[styles.brand,titleStyle,{color:colors.text}]}>
          {defaultBrand && brand.name === business.name ? 'Fitness Zone' : brand.name}</Text>
          {defaultBrand && brand.name === business.name && <Text style={[styles.brandLocation,{color:colors.muted}]}>ATTILI</Text>}</View>
      </View>
      {width >= 500 && session?.tenant && <Text numberOfLines={1} style={[styles.tenantLabel,{color:colors.muted}]}>{session.tenant.name}</Text>}
      <View style={styles.headerActions}>
        {session ? <WorkspaceClock timezone={session.tenant?.timezone} colors={colors}/> :
          <Pressable accessibilityRole="button" accessibilityLabel={lightMode ? 'Use dark theme' : 'Use light theme'}
          style={[styles.themeToggle,{borderColor:colors.border}]} onPress={toggleTheme}>
            <MaterialIcons name={lightMode ? 'dark-mode' : 'light-mode'} size={20} color={colors.text}/>
          </Pressable>}
        {allowed('notifications') && <Pressable accessibilityRole="button" accessibilityLabel="Notifications"
          style={[styles.themeToggle,{borderColor:colors.border}]} onPress={() => goTo('Inbox')}>
          <MaterialIcons name={glyphs.Inbox} size={19} color={colors.text}/>
        </Pressable>}
        {!session && !initializing && !showSignIn && <Pressable accessibilityRole="button" onPress={() => {
          setPlanCode('');setShowSignIn(true);setError('');
        }} style={[styles.topSignIn,{backgroundColor:colors.accent}]}>
          <Text style={styles.topSignInText}>Sign in</Text>
        </Pressable>}
      </View>
    </View>
    <ScrollView ref={contentScroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.content}
      refreshControl={session ? <RefreshControl refreshing={busy} onRefresh={() => run(load)} tintColor={colors.accent}/> : undefined}>
      {initializing && <ActivityIndicator color={colors.accent}/>}
      {error !== '' && <Text accessibilityRole="alert" style={[styles.feedback,{color:colors.text,borderColor:'#a25f59'}]}>{error}</Text>}
      {feedback !== '' && <Text accessibilityRole="alert" style={[styles.feedback,{color:colors.text,borderColor:colors.accent}]}>{feedback}</Text>}
      {!initializing && !session && !showSignIn && !planCode && <>
        <ImageBackground source={require('../assets/formline-strength.jpg')} imageStyle={styles.heroImage} resizeMode="cover"
          style={styles.loginHero} accessibilityIgnoresInvertColors>
          <View style={styles.heroShade}>
            <Text style={[styles.heroTitle,titleStyle]}>Fitness Zone Attili</Text>
            <Text style={styles.heroLabelText}>Unisex gym in Attili, Andhra Pradesh</Text>
          </View>
        </ImageBackground>
        <Button title="View membership plans" colors={colors} onPress={browsePlans}/>
        <View style={[styles.signInCard,{backgroundColor:colors.panel,borderColor:colors.border}]}>
          <Text accessibilityRole="header" style={[styles.sectionTitle,titleStyle,{color:colors.text}]}>About the gym</Text>
          <Text style={{color:colors.muted,lineHeight:21}}>Cardio, strength training, bodybuilding and personal training with Coach Chakri. The gym is air-conditioned.</Text>
        </View>
      </>}
      {!initializing && !session && showSignIn && !planCode && <>
        <Pressable accessibilityRole="button" style={styles.workspaceAction} onPress={() => {setShowSignIn(false);setError('');}}>
          <Text style={{color:colors.text,fontWeight:'700'}}>‹ Back to Fitness Zone</Text>
        </Pressable>
        <Button title="Back to membership plans" colors={colors} secondary disabled={busy} onPress={browsePlans}/>
        <View style={[styles.signInCard,{backgroundColor:colors.panel,borderColor:colors.border}]}>
        <Text accessibilityRole="header" style={[styles.title,titleStyle,{color:colors.text}]}>Welcome back</Text>
        <Text style={{color:colors.muted}}>Sign in to {brand.name}.</Text>
        {bioLocked && <Button title="Unlock saved session" colors={colors} disabled={busy} onPress={() => run(async () => {
          const result = await LocalAuthentication.authenticateAsync({promptMessage:'Unlock Formline'});
          if (!result.success) return;
          const token = await SecureStore.getItemAsync(tokenKey);
          if (token) await api.refreshSession(token);
          setBioLocked(false);
        })}/>}
        <Field label="Mobile number, username or email" colors={colors} value={username} onChange={setUsername}/>
        <Field label="Password" colors={colors} value={password} onChange={setPassword} secure={!showPassword} onToggleSecret={() => setShowPassword(!showPassword)}/>
        <Pressable accessibilityRole="button" accessibilityState={{expanded:showWorkspace}} style={styles.workspaceAction} onPress={() => setShowWorkspace(!showWorkspace)}>
          <Text style={{color:colors.text,fontSize:12,fontWeight:'700'}}>{showWorkspace ? 'Hide workspace code' : 'Use workspace code'}</Text>
        </Pressable>
        {showWorkspace && <Field label="Workspace code" colors={colors} value={workspace} onChange={setWorkspace}/>}
        <Pressable accessibilityRole="button" accessibilityState={{expanded:showSetupCode}} style={styles.workspaceAction}
          onPress={() => {setShowSetupCode(!showSetupCode);setSetupCode('');}}>
          <Text style={{color:colors.text,fontSize:12,fontWeight:'700'}}>{showSetupCode ? 'Hide setup code' : 'Use a setup code'}</Text>
        </Pressable>
        {showSetupCode && <Field label="Setup code" colors={colors} value={setupCode} onChange={setSetupCode} secure/>}
        <Button colors={colors} title={busy ? 'Signing in…' : 'Sign in'} disabled={busy} onPress={() => run(async () => {
          await api.login({username:username.trim(),password,tenant:selectedWorkspace(),remember:true,
            setup_code:showSetupCode ? setupCode.trim() : undefined});
          setPassword('');setShowPassword(false);setSetupCode('');setShowSetupCode(false);
        })}/>
        </View>
      </>}
      {!initializing && !session && !!planCode && <>
        <Button title={showSignIn ? 'Back to sign in' : 'Back to Fitness Zone'} colors={colors} secondary onPress={() => {setPlanCode('');setError('');}}/>
        <View style={[styles.signInCard,{backgroundColor:colors.panel,borderColor:colors.border}]}>
          <Text accessibilityRole="header" style={[styles.title,titleStyle,{color:colors.text}]}>Membership plans</Text>
          <MembershipPlans code={planCode} key={planCode} colors={colors} titleFont={titleFont}/>
        </View>
        <Field label="Gym workspace code" colors={colors} value={workspace} onChange={setWorkspace}/>
        <Button title="Find plans" colors={colors} secondary onPress={browsePlans}/>
      </>}
      {session?.user.must_change_password && <>
        <Text style={[styles.title,{color:colors.text}]}>Change temporary password</Text>
        <Field label="Temporary password" value={password} onChange={setPassword} colors={colors} secure/>
        <Field label="New password (14 characters minimum)" value={newPassword} onChange={setNewPassword} colors={colors} secure/>
        <Button colors={colors} title="Change password" disabled={busy} onPress={() => run(async () => {
          await api.post('/auth/password',{current:password,password:newPassword});const identity = await api.get<Identity>('/auth/me');
          updateIdentity({...session,...identity});setPassword('');setNewPassword('');
        })}/>
      </>}
      {session && !session.user.must_change_password && <>
        <Text style={[styles.title,titleStyle,{color:colors.text}]}>{tab === 'Home' ? 'Hello, '+session.user.name.split(' ')[0] : tab === 'QR' ? 'Gym check-in' : tab}</Text>
        {tab === 'Nutrition & BMI' && <HealthTools colors={colors} onNavigate={() => contentScroll.current?.scrollTo({y:0,animated:false})}/>}
        {tab === 'Equipment' && (allowed('equipment') || own && session.features.includes('equipment')) && <EquipmentGuides colors={colors} member={!!own}/>}
        {tab === 'Home' && session.user.role === 'owner' && allowed('members') && allowed('memberships') &&
          session.features.includes('public') && <RequestInbox colors={colors} titleFont={titleFont} openMember={setMemberProfile}/>}
        {tab === 'Home' && data.dashboard?.scope === 'gym' && <>
          {allowed('members') && card('Members',String(data.dashboard.members)+' registered',() => {setMemberStatus('');setMemberPage(0);setTab('Members');})}
          {allowed('attendance') && card('Attendance',data.dashboard.checkins_today+' check-ins today · '+data.dashboard.inside+' inside',() => setTab('Attendance'))}
          {allowed('finance') && card('Collections this month',cash(data.dashboard.collected_month_minor,session.tenant!.currency),() => {setFinanceView('payments');setTab('Finance');})}
          {allowed('finance') && card('Expenses this month',cash(data.dashboard.costs_month_minor,session.tenant!.currency),() => {
            setExpenseCategory('');setFinanceView('expenses');setTab('Finance');
          })}
          {allowed('workouts') && card('Workout library','Browse and assign reusable workout templates',() => {setTrainingMember('');setTab('Workout');})}
        </>}
        {tab === 'Home' && data.dashboard?.scope === 'member' && <>
          {allowed('memberships') && card(data.dashboard.membership?.plan_name || 'My membership',data.dashboard.membership?.status === 'scheduled'
            ? 'Starts ' + data.dashboard.membership.starts_on : data.dashboard.membership ? data.dashboard.membership.remaining_days+' days remaining' : 'No active plan',
            () => {setProfilePlans(true);setTab('Profile');})}
          {allowed('attendance') && card('Gym visits',data.dashboard.visits+' visits · '+Math.floor(data.dashboard.total_seconds/60)+' confirmed minutes',() => setTab('QR'))}
          {allowed('workouts') && card('Workouts this week',(data.dashboard.workouts_week ?? '—')+' logged',() => {setSelectedRoutine('');setTab('Workout');})}
          {allowed('nutrition') && card('My nutrition','Open your daily meals and track what you complete',() => {setMealDate('');setTab('Nutrition');})}
          {allowed('classes') && card('Class bookings','View classes and manage your bookings',() => {setBookedOnly(false);setTab('Classes');})}
          {data.dashboard.workout_programs?.map(item => <View key={item.id}>{card(item.title,item.exercises.length+' exercises',() => showProgram(item))}</View>)}
          {data.dashboard.workout_plans.map(item => <View key={item.id}>{card(item.title,item.sets+' sets × '+item.reps+' reps',() => setTab('Workout'))}</View>)}
        </>}
        {tab === 'QR' && allowed('attendance') && <>
          {card(live ? 'Session in progress' : 'Ready to train',live ? clock(live.check_in) : 'Scan your gym’s attendance code.')}
          {camera && permission?.granted && <CameraView style={{height:295,borderRadius:12}} barcodeScannerSettings={{barcodeTypes:['qr']}}
            onBarcodeScanned={event => void useCode(event.data)}/>}
          {allowed('qr') && <Button colors={colors} title={camera ? 'Close camera' : 'Scan gym QR'} onPress={() => run(async () => {
            if (camera) {setCamera(false);return;}
            const grant = permission?.granted ? permission : await askCamera();
            if (!grant.granted) throw new Error('Camera permission is required to scan a QR code.');
            scanned.current=false;setCamera(true);
          })}/>}
          <Button colors={colors} secondary title={live ? 'Check out manually' : 'Check in manually'} disabled={busy}
            onPress={() => run(async () => {await api.post('/attendance/'+(live ? 'check-out' : 'check-in'),{});await load();},'Attendance recorded')}/>
        </>}
        {(tab === 'QR' || tab === 'Attendance') && data.attendance?.map(item => <Pressable key={item.id}
          accessibilityRole={allowed('members') ? 'button' : undefined} accessibilityLabel={allowed('members') ? 'View '+item.member_name : undefined}
          disabled={!allowed('members')} onPress={() => setMemberProfile(item.member_id)}>
          {card(item.member_name,clock(item.check_in)+' · '+(item.duration_seconds === null ? 'Unconfirmed duration' : Math.floor(item.duration_seconds/60)+' min'))}</Pressable>)}
        {(tab === 'QR' || tab === 'Attendance') && data.attendanceTotal != null &&
          <Pagination page={attendancePage} size={10} total={data.attendanceTotal} colors={colors} onPage={setAttendancePage} disabled={busy}/>}
        {tab === 'Workout' && allowed('workouts') && <>
          {!own && <Button colors={colors} secondary title={trainingMember ? 'Choose a different member' : 'Choose a member to assign training'}
            onPress={() => setTab('Members')}/>}
          {data.workoutSchedule && <>
            {card('Daily workout schedule',data.workoutSchedule.completed+' completed · '+data.workoutSchedule.remaining+' remaining')}
            <View style={styles.cardHeading}>
              <Button title="Previous 7 days" colors={colors} secondary onPress={() => setWorkoutFrom(moveDay(data.workoutSchedule!.days[0].date,-7))}/>
              <Button title="Today" colors={colors} secondary onPress={() => setWorkoutFrom('')}/>
              <Button title="Next 7 days" colors={colors} secondary onPress={() => setWorkoutFrom(moveDay(data.workoutSchedule!.days[0].date,7))}/>
            </View>
            {!data.workoutSchedule.total && card('No workouts scheduled','Try a different week or check assigned training below.')}
            {data.workoutSchedule.days.filter(day => day.workouts.length).map(day => <View key={day.date}
              style={[styles.card,{backgroundColor:colors.panel,borderColor:colors.border}]}>
              <Text style={[styles.cardTitle,titleStyle,{color:colors.text}]}>{day.date === data.workoutSchedule!.today ? 'Today · ' : ''}{calendarDay(day.date)}</Text>
              {day.workouts.map(item => <View key={item.id} style={{gap:6}}>
                <Text style={{color:colors.text,fontWeight:'700'}}>{item.title}</Text>
                <Text style={{color:colors.muted}}>{item.checked_exercises.length} of {item.exercises.length} exercises done</Text>
                {item.exercises.map((exercise,index) => {
                  const checked = item.checked_exercises.includes(index);
                  return <Pressable key={index} accessibilityRole="checkbox" accessibilityState={{checked}}
                    disabled={!own || item.completed || day.date > data.workoutSchedule!.today || busy}
                    style={{flexDirection:'row',alignItems:'center',gap:8,minHeight:44}} onPress={() => run(async () => {
                      await api.put('/workouts/programs/'+item.id+'/days/'+day.date+'/exercises/'+index,{completed:!checked});
                      await load();
                    })}>
                    <MaterialIcons name={checked ? 'check-box' : 'check-box-outline-blank'} size={21} color={checked ? colors.accent : colors.muted}/>
                    <Text style={{color:colors.text,flex:1}}>{exercise.title} · {exercise.minutes ? exercise.minutes+' min' : exercise.sets+' sets × '+exercise.reps+' reps'}</Text>
                  </Pressable>;
                })}
                {own && !item.completed && day.date <= data.workoutSchedule!.today ?
                  <Button title="Mark complete" colors={colors} disabled={busy} onPress={() => run(async () => {
                    await api.post('/workouts/programs/complete',{assignment_id:item.id,workout_on:day.date,minutes:item.minutes || 30});
                    await load();
                  },'Workout completed')}/> :
                  <Text style={{color:colors.muted}}>{item.completed ? 'Completed' : day.date > data.workoutSchedule!.today ? 'Upcoming' : 'Remaining'}</Text>}
              </View>)}
            </View>)}
          </>}
          {data.programs?.map(item => <View key={item.id}>{card(item.title,item.exercises.length+' assigned exercises',() => showProgram(item))}</View>)}
          {data.legacyPlans?.map(item => <View key={item.id}>{card(item.title,item.sets+' sets × '+item.reps+' reps'+(item.notes ? '\n'+item.notes : ''))}</View>)}
          {data.templates && <PaginatedList items={data.templates} colors={colors}>{items =>
            items.map(item => <View key={item.id}>{card(item.title,item.focus+' · '+item.level,() => setSelectedRoutine(item.id))}</View>)}</PaginatedList>}
          {(selectedProgram || selectedTemplate) && <View style={[styles.card,{borderColor:colors.accent,backgroundColor:colors.panel}]}>
            <Text style={[styles.cardTitle,titleStyle,{color:colors.text}]}>{(selectedProgram ?? selectedTemplate)!.title}</Text>
            <Text style={{color:colors.muted}}>{(selectedProgram ?? selectedTemplate)!.notes}</Text>
            {(selectedProgram ?? selectedTemplate)!.exercises.map((item,index) => <Text key={index} style={{color:colors.text}}>
              {workoutCadences[(selectedProgram ?? selectedTemplate)?.cadence ?? 'daily'].days > 1 ? 'Day '+(item.day ?? 1)+' · ' : ''}
              {item.title} · {item.minutes ? item.minutes+' min' : item.sets+' sets × '+item.reps+' reps'}{item.notes ? ' · '+item.notes : ''}
            </Text>)}
            {selectedProgram && workoutCadences[selectedProgram.cadence ?? 'daily'].days === 1 && <><Field label="Duration (minutes)" value={workoutMinutes} onChange={setWorkoutMinutes} colors={colors} numeric/>
              <Button colors={colors} title="Log completed workout" disabled={busy || !Number.isInteger(Number(workoutMinutes)) || Number(workoutMinutes)<1 || Number(workoutMinutes)>600}
                onPress={() => run(async () => {
                  await api.post('/workouts/programs/complete',{assignment_id:selectedProgram.id,idempotency_key:completionKey,minutes:Number(workoutMinutes)});
                  setSelectedRoutine('');await load();
                },'Workout recorded')}/></>}
            {selectedTemplate && trainingMember && <Button colors={colors} title="Assign to selected member" disabled={busy} onPress={() => run(async () => {
              await api.post('/workouts/templates/'+selectedTemplate.id+'/assign',{member_ids:[trainingMember]});setSelectedRoutine('');await load();
            },'Workout assigned')}/>}
            {selectedTemplate && (selectedTemplate.built_in || manageMembers || selectedTemplate.created_by === session.user.id) &&
              <Button colors={colors} title="Edit workout template" secondary onPress={() => setEditedRoutine(selectedTemplate)}/>}
            {!own && selectedProgram && <Button colors={colors} title="Edit assigned workout" secondary onPress={() => setEditedRoutine(selectedProgram)}/>}
            <Button colors={colors} title="Close workout details" secondary onPress={() => setSelectedRoutine('')}/>
          </View>}
          {(own || trainingMember) && <><Field label="Exercise" value={title} onChange={setTitle} colors={colors}/>
            <ExerciseChoices value={title} colors={colors} onSelect={setTitle}/>
            <Button colors={colors} title="Log 3 × 10 sets" disabled={busy || !title.trim()} onPress={() => run(async () => {
              await api.post('/workouts',{title,sets:3,reps:10,...(!own ? {member_id:trainingMember} : {})});setTitle('');await load();
            },'Workout recorded')}/></>}
          {data.workouts && <PaginatedList items={data.workouts} colors={colors}>{items =>
            items.map(item => <View key={item.id}>{card(item.title,item.program_id ? item.minutes+' min · '+(item.exercises?.length ?? 0)+' exercises' :
              item.sets+' sets × '+item.reps+' reps')}</View>)}</PaginatedList>}
        </>}
        {tab === 'Nutrition' && own && data.nutrition && mealDay && <>
          {card('My nutrition · '+calendarDay(mealDay.date),data.nutrition.completed+' completed · '+data.nutrition.skipped+' skipped · '+data.nutrition.remaining+' remaining')}
          <View style={styles.cardHeading}>
            <Button title="Previous day" colors={colors} secondary onPress={() => setMealDate(moveDay(mealDay.date,-1))}/>
            <Button title="Today" colors={colors} secondary onPress={() => setMealDate('')}/>
            <Button title="Next day" colors={colors} secondary onPress={() => setMealDate(moveDay(mealDay.date,1))}/>
          </View>
          {mealDay.plan ? <>{card(mealDay.plan.title,['Cycle day '+mealDay.plan.cycle_day,mealDay.plan.notes,mealDay.plan.note].filter(Boolean).join('\n'))}
            {mealDay.plan.meals.map(meal => <View key={meal.slot} style={[styles.card,{backgroundColor:colors.panel,borderColor:colors.border}]}>
              <Text style={[styles.cardTitle,titleStyle,{color:colors.text}]}>{meal.title}</Text>
              <Text style={{color:colors.muted,textTransform:'capitalize'}}>{meal.slot.replaceAll('_',' ')} · {meal.tracking?.status ?? 'planned'}</Text>
              {meal.foods.map((food,index) => <Text key={index} style={{color:colors.text}}>{food.name}{food.portion ? ' · '+food.portion : ''}</Text>)}
              {meal.notes && <Text style={{color:colors.muted}}>{meal.notes}</Text>}
              {meal.tracking?.note && <Text style={{color:colors.muted}}>{meal.tracking.note}</Text>}
              {mealDay.date <= data.nutrition!.today && <View style={{flexDirection:'row',gap:8,flexWrap:'wrap'}}>
                {(['completed','skipped','planned'] as MealStatus[]).filter(status => status !== (meal.tracking?.status ?? 'planned'))
                  .map(status => <Button key={status} title={status === 'completed' ? 'Mark complete' : status === 'skipped' ? 'Skip' : 'Reset'}
                    colors={colors} secondary={status !== 'completed'} disabled={busy} onPress={() => run(async () => {
                      await api.put('/nutrition/tracking/'+mealDay.date+'/'+meal.slot,{
                        assignment_id:mealDay.plan!.id,status,note:meal.tracking?.note ?? '',
                      });
                      await load();
                    },'Meal updated')}/>)}
              </View>}
            </View>)}
            {!mealDay.plan.meals.length && card('No meals scheduled','Choose another day to view the next meals.')}</> :
            card('No meal plan for this date','Browse another date or ask your trainer about a meal plan.')}
        </>}
        {tab === 'Inbox' && data.inbox && <>
          {card('Notifications',(data.unread ?? 0)+' unread')}
          {!!data.unread && <Button title="Mark all as read" colors={colors} secondary disabled={busy}
            onPress={() => run(async () => {await api.post('/notifications/read-all');await load();})}/>}
          {!data.inbox.length && card('You’re all caught up','Class reservations, reminders, and new meal plans will appear here.')}
          {data.inbox.map(item => {
            const targetClass = item.link?.match(/^classes\?class=([\w-]+)&status=all$/)?.[1];
            const destination = targetClass && allowed('classes') ? 'Classes' : item.link === 'nutrition' && own && allowed('nutrition') ?
              'Nutrition' : item.link === 'workouts' && allowed('workouts') ? 'Workout' : null;
            return <View key={item.id} style={[styles.card,{backgroundColor:colors.panel,borderColor:colors.border}]}>
              <Text style={[styles.cardTitle,titleStyle,{color:colors.text}]}>{item.subject}</Text>
              <Text style={{color:colors.muted}}>{item.body}</Text>
              {destination && <Button title="Open details" colors={colors} secondary disabled={busy} onPress={() => run(async () => {
                if (!item.read) await api.post('/notifications/'+item.id+'/read');
                if (targetClass) setLinkedClass(targetClass);
                goTo(destination);
              })}/>}
              {!item.read && <Button title="Mark read" colors={colors} secondary disabled={busy}
                onPress={() => run(async () => {await api.post('/notifications/'+item.id+'/read');await load();})}/>}
            </View>;
          })}
          <Pagination page={inboxPage} size={10} total={data.inboxTotal ?? 0} colors={colors} onPage={setInboxPage}/>
        </>}
        {tab === 'Progress' && allowed('progress') && <>
          <Field label="Weight (kg)" value={weight} onChange={setWeight} colors={colors} numeric/>
          <Button colors={colors} title="Add measurement" disabled={busy || !(Number(weight)>0)} onPress={() => run(async () => {
            await api.post('/progress',{metric:'weight',value:Number(weight)});setWeight('');await load();
          },'Measurement recorded')}/>
          {data.progress && <PaginatedList items={data.progress} colors={colors}>{items =>
            items.map(item => <View key={item.id}>{card(item.value+' '+item.unit,item.metric+' · '+clock(item.measured_at))}</View>)}</PaginatedList>}
        </>}
        {tab === 'Members' && <><Field label="Find member" value={memberSearch} onChange={setMemberSearch} colors={colors}/>
          <Button title="Search members" colors={colors} secondary onPress={() => {setMemberPage(0);setSearchTerm(memberSearch.trim().slice(0,100));}}/>
          <View style={styles.cardHeading}>{['','active','inactive',...(manageMembers ? ['archived'] : [])].map(value =>
            <Button key={value} title={value ? value[0].toUpperCase()+value.slice(1) : 'All'} colors={colors} secondary={memberStatus!==value}
              onPress={() => {setMemberStatus(value);setMemberPage(0);}}/>)}</View>
          {data.members?.map(item => <Pressable key={item.id}
          accessibilityRole="button" accessibilityLabel={'View '+item.name} onPress={() => setMemberProfile(item.id)}>
            {card(item.name,[item.status,item.email || item.phone].filter(Boolean).join(' · '))}
          </Pressable>)}
          {data.memberTotal === 0 && card('No matching members','Try a different search or status.')}
          {data.memberTotal != null && <Pagination colors={colors} page={memberPage} size={25} total={data.memberTotal} onPage={setMemberPage}/>}
        </>}
        {tab === 'Finance' && data.finance && <>
          {card('Collected',cash(data.finance.collected_minor,data.finance.currency),() => setFinanceView('payments'))}
          {card('Expenses',cash(data.finance.expenses_minor,data.finance.currency),() => {setExpenseCategory('');setFinanceView('expenses');})}
          {card('Cash surplus',cash(data.finance.cash_surplus_minor,data.finance.currency),() => setFinanceView('summary'))}
          {financeView === 'summary' && data.finance.by_category?.map(item => <View key={item.category}>{card(item.category,cash(item.amount_minor,data.finance!.currency),
            () => {setExpenseCategory(item.category);setFinanceView('expenses');})}</View>)}
          {data.payments && <PaginatedList items={data.payments} colors={colors}>{items => items.map(item => <View key={item.id}>
            {card(item.description,item.member_name+' · '+cash(item.amount_minor,item.currency),
              allowed('members') ? () => setMemberProfile(item.member_id) : undefined)}</View>)}</PaginatedList>}
          {data.expenses && <PaginatedList key={expenseCategory} items={data.expenses} colors={colors}>{items => items.map(item => <View key={item.id}>
            {card(item.description,item.category+' · '+cash(item.amount_minor,data.finance!.currency)+' · '+item.incurred_on)}</View>)}</PaginatedList>}
          {(data.payments?.length === 0 || data.expenses?.length === 0) && card('No transactions','There are no matching records this month.')}
        </>}
        {tab === 'Classes' && allowed('classes') && <>
          {linkedClass && <Button title="Back to class schedule" colors={colors} secondary onPress={() => setLinkedClass('')}/>}
          {own && !linkedClass && <Button title={bookedOnly ? 'Show all upcoming classes' : 'My bookings'} colors={colors} secondary onPress={() => setBookedOnly(!bookedOnly)}/>}
          {data.classes && <PaginatedList colors={colors} key={linkedClass || String(bookedOnly)} items={data.classes.filter(item =>
            linkedClass ? item.id === linkedClass : bookedOnly ? item.is_booked :
            !item.cancelled_at && Date.parse(item.starts_at)+(item.duration_minutes ?? 60)*60_000 > Date.now())}>{items => items.map(item =>
            <View key={item.id} style={[styles.card,{borderColor:colors.border,backgroundColor:colors.panel}]}>
              <Text style={[styles.cardTitle,titleStyle,{color:colors.text}]}>{item.title}</Text>
              <Text style={{color:colors.muted}}>{item.instructor} · {clock(item.starts_at)} · {item.cancelled_at ? 'Cancelled' : item.capacity-item.booked_count+' spots available'}</Text>
              <ClassTimer item={item} colors={colors}/>
              {item.cancellation_reason && <Text style={{color:colors.muted}}>{item.cancellation_reason}</Text>}
              {own && !item.cancelled_at && <Button colors={colors} title={item.is_booked ? 'Cancel booking' : 'Book class'}
                disabled={busy || Date.parse(item.starts_at)<=Date.now() || !item.is_booked && item.booked_count>=item.capacity}
                onPress={() => run(async () => {
                  const path = '/classes/'+item.id+'/booking';
                  if (item.is_booked) await api.delete(path);else await api.post(path);
                  await load();
                },item.is_booked ? 'Booking cancelled' : 'Class booked')}/>}
            </View>)}</PaginatedList>}
        </>}
        {tab === 'Profile' && <>
          {card(session.user.name,session.user.username+' · '+session.user.role)}
          {own && card('Digital membership card',session.tenant?.name+' · '+session.user.member_id)}
          <Button title={lightMode ? 'Use dark mode' : 'Use light mode'} colors={colors} secondary onPress={toggleTheme}/>
          {allowed('classes') && <Button title="Group classes" colors={colors} secondary onPress={() => setTab('Classes')}/>}
          {own && allowed('nutrition') && <Button title="My nutrition" colors={colors} secondary onPress={() => setTab('Nutrition')}/>}
          <Button title="Nutrition & BMI" colors={colors} secondary onPress={() => goTo('Nutrition & BMI')}/>
          {(allowed('equipment') || own && session.features.includes('equipment')) &&
            <Button title={own ? 'My equipment' : 'Equipment catalogue'} colors={colors} secondary onPress={() => goTo('Equipment')}/>}
          {!own && allowed('workouts') && <Button title="Workout library" colors={colors} secondary onPress={() => setTab('Workout')}/>}
          {session.tenant && session.features.includes('public') && <>
            <Button title={profilePlans ? 'Hide membership plans' : 'View membership plans'} colors={colors} secondary onPress={() => setProfilePlans(!profilePlans)}/>
            {profilePlans && <MembershipPlans key={session.tenant.slug} code={session.tenant.slug} colors={colors} titleFont={titleFont}/>}
          </>}
          <Button title="Require biometrics on return" colors={colors} secondary onPress={() => run(async () => {
            if (!await LocalAuthentication.hasHardwareAsync() || !await LocalAuthentication.isEnrolledAsync()) throw new Error('Enroll device biometrics first.');
            const result = await LocalAuthentication.authenticateAsync({promptMessage:'Enable Formline biometric access'});
            if (!result.success) return;
            await SecureStore.setItemAsync(authKey,'on');
          },'Biometric preference saved')}/>
          <Button title="Disable biometric prompt" colors={colors} secondary onPress={() => run(() => SecureStore.deleteItemAsync(authKey),'Biometric preference saved')}/>
          {allowed('notifications') && <Button title="Enable push notifications" colors={colors} secondary onPress={() => run(async () => {
            const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
            if (!projectId) throw new Error('Push notifications require a configured mobile build.');
            const result = await Notifications.requestPermissionsAsync();
            if (!result.granted) throw new Error('Notification permission was denied.');
            const token = await Notifications.getExpoPushTokenAsync({projectId});
            await api.post('/notifications/devices',{token:token.data});
          },'Device registered for notifications')}/>}
          <Button title="Sign out" colors={colors} onPress={() => run(() => api.logout())}/>
        </>}
      </>}
    </ScrollView>
    {session && editedRoutine && <WorkoutEditor key={editedRoutine.id} routine={editedRoutine} colors={colors}
      onClose={() => setEditedRoutine(undefined)} onSaved={() => {setEditedRoutine(undefined);void run(load,'Workout saved');}}/>}
    {session && !session.user.must_change_password && <View accessibilityRole="tablist" style={[styles.tabs,{borderTopColor:colors.border}]}>
      {tabs.map(item => <Pressable key={item} accessibilityRole={item === 'More' ? 'button' : 'tab'}
        accessibilityState={item === 'More' ? {expanded:moreOpen} : {selected:tab===item}}
        onPress={() => item === 'More' ? setMoreOpen(true) : goTo(item)} style={styles.tab}>
        <View style={[styles.tabIcon,(tab === item || item === 'More' && moreOpen) && {backgroundColor:colors.panel}]}>
          <MaterialIcons name={glyphs[item]} size={21} color={tab === item || item === 'More' && moreOpen ? colors.accent : colors.muted}/>
        </View>
        <Text style={{color:tab===item ? colors.text : colors.muted,fontSize:10,fontWeight:tab===item ? '800' : '600'}}>{item==='QR' ? 'Check-in' : item}</Text></Pressable>)}
    </View>}
    {session && moreOpen && <Modal visible transparent animationType="fade" onRequestClose={() => setMoreOpen(false)}>
      <View style={styles.moreOverlay}>
        <Pressable style={StyleSheet.absoluteFill} accessible={false} onPress={() => setMoreOpen(false)}/>
        <SafeAreaView edges={['bottom']} accessibilityViewIsModal style={[styles.moreSheet,{backgroundColor:colors.panel,borderColor:colors.border}]}>
          <View style={[styles.moreHead,{borderColor:colors.border}]}>
            <Text accessibilityRole="header" style={[styles.title,titleStyle,{color:colors.text}]}>More</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close menu" style={styles.themeToggle} onPress={() => setMoreOpen(false)}>
              <MaterialIcons name="close" size={23} color={colors.text}/>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.moreBody}>
            {card(session.tenant?.name ?? business.name,session.user.name+' · '+session.user.role.replaceAll('_',' '))}
            <Text accessibilityRole="header" style={[styles.cardTitle,titleStyle,{color:colors.text}]}>Workspace</Text>
            <View style={styles.moreGrid}>{moreTabs.map(item => moreTile(item,glyphs[item],() => goTo(item),tab===item))}</View>
            <Text accessibilityRole="header" style={[styles.cardTitle,titleStyle,{color:colors.text}]}>Account &amp; tools</Text>
            <View style={styles.moreGrid}>
              {moreTile('Settings','settings',() => goTo('Profile'),tab==='Profile')}
              {moreTile(lightMode ? 'Dark mode' : 'Light mode',lightMode ? 'dark-mode' : 'light-mode',toggleTheme)}
              {moreTile('Sign out','logout',() => {setMoreOpen(false);void run(() => api.logout());})}
            </View>
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>}
    {session?.tenant && memberProfile && allowed('members') && <MemberProfile key={memberProfile} id={memberProfile}
      close={() => setMemberProfile('')} colors={colors} titleFont={titleFont}
      timezone={session.tenant.timezone} currency={session.tenant.currency} manage={manageMembers}
      onChange={() => {void load().catch(cause => setError(errorText(cause)));}}
      openTraining={allowed('workouts') ? () => {
        setTrainingMember(memberProfile);setMemberProfile('');setSelectedRoutine('');setTab('Workout');
      } : undefined}/>}
  </SafeAreaView>;
}

export default function App() {return <SafeAreaProvider><Mobile/></SafeAreaProvider>;}

const styles = StyleSheet.create({
  root:{flex:1},
  headerActions:{flexDirection:'row',alignItems:'center',gap:8},
  themeToggle:{height:44,width:44,borderRadius:12,borderWidth:1,alignItems:'center',justifyContent:'center'},
  workspaceClock:{borderWidth:1,borderRadius:9,paddingHorizontal:8,paddingVertical:5,fontSize:13,fontWeight:'600',fontVariant:['tabular-nums']},
  moreOverlay:{flex:1,justifyContent:'flex-end',backgroundColor:'#0009'},
  moreSheet:{maxHeight:'88%',borderTopLeftRadius:24,borderTopRightRadius:24,borderWidth:1,overflow:'hidden'},
  moreHead:{minHeight:60,paddingHorizontal:16,borderBottomWidth:1,flexDirection:'row',justifyContent:'space-between',alignItems:'center'},
  moreBody:{padding:14,gap:12},
  moreGrid:{flexDirection:'row',flexWrap:'wrap',gap:8},
  moreTile:{flexBasis:'47%',flexGrow:1,minHeight:52,flexDirection:'row',alignItems:'center',gap:8,padding:7,borderWidth:1,borderRadius:11},
  moreIcon:{width:33,height:33,alignItems:'center',justifyContent:'center',borderRadius:8},
  cardHeading:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:5},
  top:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingHorizontal:17,paddingVertical:10,borderBottomWidth:1,gap:9,minHeight:60},
  brandLockup:{flexDirection:'row',alignItems:'center',gap:8,flexShrink:1,minWidth:0},
  brandIcon:{width:39,height:39,borderRadius:10},
  brand:{fontSize:21,fontWeight:'800',letterSpacing:-.9},
  brandLocation:{fontSize:9,fontWeight:'800',letterSpacing:1.4},
  tenantLabel:{flexShrink:1,textAlign:'right',fontSize:12,fontWeight:'600'},
  topSignIn:{minHeight:44,justifyContent:'center',paddingHorizontal:14,borderRadius:20},
  topSignInText:{color:'#18200d',fontWeight:'700'},
  content:{padding:17,gap:16},
  title:{fontSize:30,lineHeight:38,fontWeight:'700',letterSpacing:-.45},
  sectionTitle:{fontSize:21,lineHeight:28,fontWeight:'700',letterSpacing:-.2},
  loginHero:{height:215,borderRadius:20,overflow:'hidden',justifyContent:'flex-end'},
  heroImage:{borderRadius:20},
  heroShade:{flex:1,justifyContent:'flex-end',padding:17,backgroundColor:'#08080880'},
  heroTitle:{color:'#f4f5f1',fontSize:36,fontWeight:'700',lineHeight:39,letterSpacing:-.9,maxWidth:240},
  heroLabelText:{color:'#edf0e9',fontSize:12,fontWeight:'600',marginTop:8},
  signInCard:{padding:17,gap:14,borderWidth:1,borderRadius:22},
  card:{padding:17,borderWidth:1,borderRadius:15,gap:7},
  cardTitle:{fontSize:17,lineHeight:24,fontWeight:'700',flexShrink:1},
  cardDetail:{fontSize:14,lineHeight:21},
  field:{gap:7},
  fieldLabel:{fontSize:14,lineHeight:20,fontWeight:'600'},
  workspaceAction:{alignSelf:'flex-start',minHeight:39,justifyContent:'center'},
  inputFrame:{flexDirection:'row',alignItems:'center',borderWidth:1,borderRadius:11},
  input:{flex:1,paddingHorizontal:12,paddingVertical:11,minHeight:47,fontSize:16},
  inputAction:{width:43,minHeight:44,alignItems:'center',justifyContent:'center'},
  button:{paddingHorizontal:14,minHeight:48,borderWidth:1,borderRadius:12,alignItems:'center',justifyContent:'center'},
  tabs:{flexDirection:'row',borderTopWidth:1,paddingTop:3,paddingBottom:4},
  tab:{flex:1,alignItems:'center',justifyContent:'center',gap:2,minHeight:54},
  tabIcon:{width:42,height:28,borderRadius:10,alignItems:'center',justifyContent:'center'},
  feedback:{borderWidth:1,borderRadius:10,padding:10},
});
