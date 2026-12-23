import {useCallback,useEffect,useRef,useState} from 'react';
import {ActivityIndicator,Image,ImageBackground,Linking,Pressable,RefreshControl,ScrollView,StyleSheet,Text,TextInput,View,useColorScheme} from 'react-native';
import {SafeAreaProvider,SafeAreaView} from 'react-native-safe-area-context';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import {CameraView,useCameraPermissions} from 'expo-camera';
import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';
import * as Notifications from 'expo-notifications';
import {useFonts} from 'expo-font';
import {PublicSans_700Bold} from '@expo-google-fonts/public-sans/700Bold';
import {workspaceCodePattern} from '@formline/api-client';
import type {Attendance,GymDashboard,Identity,Member,MemberDashboard,Measurement,Session,Workout} from '@formline/shared-types';
import {business} from '@formline/shared-types/branding';
import {api,authKey,tokenKey,updateIdentity,watchSession} from './client';
import MembershipPlans from './MembershipPlans';
import RequestInbox from './RequestInbox';
import MemberProfile from './MemberProfile';

const light = {background:'#f4f5f0',panel:'#fff',text:'#191c15',muted:'#566152',border:'#d7dcce',accent:'#a7df46'};
const dark = {background:'#111412',panel:'#1a201b',text:'#f3f6ee',muted:'#a9b4a5',border:'#353d34',accent:'#c7f861'};
type Palette = typeof dark;
type Tab = 'Home'|'Workout'|'QR'|'Progress'|'Profile'|'Members'|'Attendance'|'Finance'|'More';
type Finance = {collected_minor:number;expenses_minor:number;cash_surplus_minor:number;currency:string};
const glyphs: Record<Tab, React.ComponentProps<typeof MaterialIcons>['name']> = {
  Home:'home', Workout:'fitness-center', QR:'qr-code-scanner', Progress:'show-chart',
  Profile:'person-outline', Members:'people-outline', Attendance:'schedule',
  Finance:'account-balance-wallet', More:'more-horiz',
};
type Data = {dashboard?:MemberDashboard|GymDashboard;attendance?:Attendance[];workouts?:Workout[];progress?:Measurement[];members?:Member[];finance?:Finance};

const errorText = (cause:unknown) => cause instanceof Error ? cause.message : 'Unable to complete the request.';
const clock = (value:string) => new Date(value).toLocaleString();
const cash = (value:number,currency:string) => new Intl.NumberFormat('en-IN',{style:'currency',currency}).format(value/100);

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
  const lightMode = useColorScheme() === 'light';
  const [fontsLoaded] = useFonts({PublicSans_700Bold});
  const titleFont = fontsLoaded ? 'PublicSans_700Bold' : undefined;
  const titleStyle = {fontFamily:titleFont};
  const [session,setSession] = useState<Session|null>(null);
  const colors = lightMode ? light : dark;
  const [tab,setTab] = useState<Tab>('Home');
  const [data,setData] = useState<Data>({});
  const [busy,setBusy] = useState(false);
  const [initializing,setInitializing] = useState(true);
  const [error,setError] = useState('');
  const [feedback,setFeedback] = useState('');
  const [username,setUsername] = useState('');
  const [password,setPassword] = useState('');
  const [showPassword,setShowPassword] = useState(false);
  const [workspace,setWorkspace] = useState('');
  const [showWorkspace,setShowWorkspace] = useState(false);
  const [showSignIn,setShowSignIn] = useState(false);
  const [planCode,setPlanCode] = useState('');
  const [profilePlans,setProfilePlans] = useState(false);
  const [memberProfile,setMemberProfile] = useState('');
  const [newPassword,setNewPassword] = useState('');
  const [title,setTitle] = useState('');
  const [weight,setWeight] = useState('');
  const [camera,setCamera] = useState(false);
  const [bioLocked,setBioLocked] = useState(false);
  const [permission,askCamera] = useCameraPermissions();
  const scanned = useRef(false);
  const own = !!session?.user.member_id;
  const allowed = (feature:string) => !!session?.features.includes(feature) && !!session.permissions.includes(feature);

  const load = useCallback(async () => {
    if (!session || session.user.must_change_password || !session.tenant) return;
    const available = (feature:string) => session.features.includes(feature) && session.permissions.includes(feature);
    const state:Data = {};
    const refreshed = await api.get<Identity>('/auth/me');
    if (JSON.stringify(refreshed.features) !== JSON.stringify(session.features) ||
        JSON.stringify(refreshed.permissions) !== JSON.stringify(session.permissions)) {
      updateIdentity({...session,...refreshed});
      return;
    }
    if (tab === 'Home') state.dashboard = await api.get('/dashboard');
    if ((tab === 'QR' || tab === 'Attendance') && available('attendance')) state.attendance = await api.get('/attendance');
    if (tab === 'Workout' && own && available('workouts')) state.workouts = (await api.get<{sessions:Workout[]}>('/workouts')).sessions;
    if (tab === 'Progress' && own && available('progress')) state.progress = (await api.get<{measurements:Measurement[]}>('/progress')).measurements;
    if (tab === 'Members' && available('members')) state.members = (await api.get<{items:Member[]}>('/members?limit=50')).items;
    if (tab === 'Finance' && available('finance')) state.finance = await api.get('/finance/report');
    setData(state);
  },[session,tab,own]);

  useEffect(() => {
    watchSession(next => {
      setSession(next);
      if (!next) {setData({});setTab('Home');setPlanCode('');setProfilePlans(false);setShowSignIn(false);setMemberProfile('');}
    });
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

  async function run(job:()=>Promise<unknown>,message='') {
    setBusy(true);setError('');setFeedback('');
    try {await job();setFeedback(message);} catch (cause) {setError(errorText(cause));}
    finally {setBusy(false);}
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

  const card = (heading:string,detail:string) => <View style={[styles.card,{borderColor:colors.border,backgroundColor:colors.panel}]}>
    <Text style={[styles.cardTitle,{color:colors.text}]}>{heading}</Text><Text style={{color:colors.muted}}>{detail}</Text></View>;
  const live = data.attendance?.find(item => !item.check_out && Date.now()-Date.parse(item.check_in)<18*3600000);
  const tabs:Tab[] = own ? ['Home',...(allowed('workouts') ? ['Workout' as const] : []),...(allowed('attendance') ? ['QR' as const] : []),
    ...(allowed('progress') ? ['Progress' as const] : []),'Profile'] :
    ['Home',...(allowed('members') ? ['Members' as const] : []),...(allowed('attendance') ? ['Attendance' as const] : []),
      ...(allowed('finance') ? ['Finance' as const] : []),'More'];
  return <SafeAreaView style={[styles.root,{backgroundColor:colors.background}]}>
    <View style={[styles.top,{borderBottomColor:colors.border}]}>
      <View style={styles.brandLockup}>
        <Image source={require('../assets/fitness-zone-attili-logo.jpg')} style={styles.brandIcon} accessibilityIgnoresInvertColors/>
        <View><Text style={[styles.brand,titleStyle,{color:colors.text}]}>Fitness Zone</Text>
          <Text style={[styles.brandLocation,{color:colors.muted}]}>ATTILI</Text></View>
      </View>
      {session?.tenant && <Text numberOfLines={1} style={[styles.tenantLabel,{color:colors.muted}]}>{session.tenant.name}</Text>}
      {!session && !initializing && !showSignIn && <Pressable accessibilityRole="button" onPress={() => {
        setPlanCode('');setShowSignIn(true);setError('');
      }} style={[styles.topSignIn,{backgroundColor:colors.accent}]}>
        <Text style={styles.topSignInText}>Sign in</Text>
      </Pressable>}
    </View>
    <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}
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
        <View style={[styles.signInCard,{backgroundColor:colors.panel,borderColor:colors.border}]}>
        <Text accessibilityRole="header" style={[styles.title,titleStyle,{color:colors.text}]}>Welcome back</Text>
        <Text style={{color:colors.muted}}>Sign in to {workspace.trim() && workspace.trim() !== business.code ? workspace.trim() : business.name}.</Text>
        {bioLocked && <Button title="Unlock saved session" colors={colors} disabled={busy} onPress={() => run(async () => {
          const result = await LocalAuthentication.authenticateAsync({promptMessage:'Unlock Formline'});
          if (!result.success) return;
          const token = await SecureStore.getItemAsync(tokenKey);
          if (token) await api.refreshSession(token);
          setBioLocked(false);
        })}/>}
        <Field label="Username or email" colors={colors} value={username} onChange={setUsername}/>
        <Field label="Password" colors={colors} value={password} onChange={setPassword} secure={!showPassword} onToggleSecret={() => setShowPassword(!showPassword)}/>
        <Pressable accessibilityRole="button" accessibilityState={{expanded:showWorkspace}} style={styles.workspaceAction} onPress={() => setShowWorkspace(!showWorkspace)}>
          <Text style={{color:colors.text,fontSize:12,fontWeight:'700'}}>{showWorkspace ? 'Hide workspace code' : 'Use workspace code'}</Text>
        </Pressable>
        {showWorkspace && <Field label="Workspace code" colors={colors} value={workspace} onChange={setWorkspace}/>}
        <Button colors={colors} title={busy ? 'Signing in…' : 'Sign in'} disabled={busy} onPress={() => run(async () => {
          await api.login({username:username.trim(),password,tenant:selectedWorkspace(),remember:true});
          setPassword('');setShowPassword(false);
        })}/>
        </View>
        <Button title="View membership plans" colors={colors} secondary disabled={busy} onPress={browsePlans}/>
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
        <Text style={[styles.title,{color:colors.text}]}>{tab === 'Home' ? 'Hello, '+session.user.name.split(' ')[0] : tab === 'QR' ? 'Gym check-in' : tab}</Text>
        {tab === 'Home' && session.user.role === 'owner' && allowed('members') && allowed('memberships') &&
          session.features.includes('public') && <RequestInbox colors={colors} titleFont={titleFont} openMember={setMemberProfile}/>}
        {tab === 'Home' && data.dashboard?.scope === 'gym' && <>
          {allowed('members') && card('Members',String(data.dashboard.members)+' registered')}
          {allowed('attendance') && card('Attendance',data.dashboard.checkins_today+' check-ins today · '+data.dashboard.inside+' inside')}
          {allowed('finance') && card('Collections this month',cash(data.dashboard.collected_month_minor,session.tenant!.currency))}
        </>}
        {tab === 'Home' && data.dashboard?.scope === 'member' && <>
          {allowed('memberships') && card(data.dashboard.membership?.plan_name || 'My membership',data.dashboard.membership?.status === 'scheduled'
            ? 'Starts ' + data.dashboard.membership.starts_on : data.dashboard.membership ? data.dashboard.membership.remaining_days+' days remaining' : 'No active plan')}
          {allowed('attendance') && card('Gym visits',data.dashboard.visits+' visits · '+Math.floor(data.dashboard.total_seconds/60)+' confirmed minutes')}
          {data.dashboard.workout_plans.map(item => <View key={item.id}>{card(item.title,item.sets+' sets × '+item.reps+' reps')}</View>)}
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
        {tab === 'Workout' && allowed('workouts') && <>
          <Field label="Exercise" value={title} onChange={setTitle} colors={colors}/>
          <Button colors={colors} title="Log 3 × 10 sets" disabled={busy || !title.trim()} onPress={() => run(async () => {
            await api.post('/workouts',{title,sets:3,reps:10});setTitle('');await load();
          },'Workout recorded')}/>
          {data.workouts?.map(item => <View key={item.id}>{card(item.title,item.sets+' sets × '+item.reps+' reps')}</View>)}
        </>}
        {tab === 'Progress' && allowed('progress') && <>
          <Field label="Weight (kg)" value={weight} onChange={setWeight} colors={colors} numeric/>
          <Button colors={colors} title="Add measurement" disabled={busy || !(Number(weight)>0)} onPress={() => run(async () => {
            await api.post('/progress',{metric:'weight',value:Number(weight)});setWeight('');await load();
          },'Measurement recorded')}/>
          {data.progress?.map(item => <View key={item.id}>{card(item.value+' '+item.unit,item.metric+' · '+clock(item.measured_at))}</View>)}
        </>}
        {tab === 'Members' && data.members?.map(item => <Pressable key={item.id}
          accessibilityRole="button" accessibilityLabel={'View '+item.name} onPress={() => setMemberProfile(item.id)}>
          {card(item.name,[item.status,item.email || item.phone].filter(Boolean).join(' · '))}</Pressable>)}
        {tab === 'Finance' && data.finance && <>
          {card('Collected',cash(data.finance.collected_minor,data.finance.currency))}
          {card('Expenses',cash(data.finance.expenses_minor,data.finance.currency))}
          {card('Cash surplus',cash(data.finance.cash_surplus_minor,data.finance.currency))}
        </>}
        {(tab === 'Profile' || tab === 'More') && <>
          {card(session.user.name,session.user.username+' · '+session.user.role)}
          {own && card('Digital membership card',session.tenant?.name+' · '+session.user.member_id)}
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
    {session && !session.user.must_change_password && <View accessibilityRole="tablist" style={[styles.tabs,{borderTopColor:colors.border}]}>
      {tabs.map(item => <Pressable key={item} accessibilityRole="tab" accessibilityState={{selected:tab===item}}
        onPress={() => {setCamera(false);setFeedback('');setTab(item);}} style={styles.tab}>
        <View style={[styles.tabIcon,tab === item && {backgroundColor:colors.panel}]}>
          <MaterialIcons name={glyphs[item]} size={21} color={tab === item ? colors.text : colors.muted}/>
        </View>
        <Text style={{color:tab===item ? colors.text : colors.muted,fontSize:10,fontWeight:tab===item ? '800' : '600'}}>{item==='QR' ? 'Check-in' : item}</Text></Pressable>)}
    </View>}
    {session?.tenant && memberProfile && allowed('members') && <MemberProfile key={memberProfile} id={memberProfile}
      close={() => setMemberProfile('')} colors={colors} titleFont={titleFont}
      timezone={session.tenant.timezone} currency={session.tenant.currency}/>}
  </SafeAreaView>;
}

export default function App() {return <SafeAreaProvider><Mobile/></SafeAreaProvider>;}

const styles = StyleSheet.create({
  root:{flex:1},
  top:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingHorizontal:17,paddingVertical:10,borderBottomWidth:1,gap:9,minHeight:60},
  brandLockup:{flexDirection:'row',alignItems:'center',gap:8},
  brandIcon:{width:39,height:39,borderRadius:10},
  brand:{fontSize:21,fontWeight:'800',letterSpacing:-.9},
  brandLocation:{fontSize:9,fontWeight:'800',letterSpacing:1.4},
  tenantLabel:{flexShrink:1,textAlign:'right',fontSize:12,fontWeight:'600'},
  topSignIn:{minHeight:44,justifyContent:'center',paddingHorizontal:14,borderRadius:20},
  topSignInText:{color:'#18200d',fontWeight:'700'},
  content:{padding:15,gap:13},
  title:{fontSize:30,fontWeight:'700',letterSpacing:-.8},
  sectionTitle:{fontSize:21,fontWeight:'700',letterSpacing:-.3},
  loginHero:{height:215,borderRadius:20,overflow:'hidden',justifyContent:'flex-end'},
  heroImage:{borderRadius:20},
  heroShade:{flex:1,justifyContent:'flex-end',padding:17,backgroundColor:'#11191159'},
  heroTitle:{color:'#f4f5f1',fontSize:36,fontWeight:'700',lineHeight:39,letterSpacing:-.9,maxWidth:240},
  heroLabelText:{color:'#edf0e9',fontSize:12,fontWeight:'600',marginTop:8},
  signInCard:{padding:16,gap:11,borderWidth:1,borderRadius:22},
  card:{padding:16,borderWidth:1,borderRadius:15,gap:5},
  cardTitle:{fontSize:17,fontWeight:'700'},
  field:{gap:5},
  fieldLabel:{fontSize:12,fontWeight:'600'},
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
