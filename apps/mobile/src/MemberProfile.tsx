import {useEffect, useState} from 'react';
import {ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import type {ReactNode} from 'react';
import {SafeAreaView} from 'react-native-safe-area-context';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type {MemberProfile as MemberDetails} from '@formline/shared-types';
import {api} from './client';
import {PaginatedList,Pagination} from './Pagination';

type Palette = {background:string;panel:string;text:string;muted:string;border:string;accent:string};
const pageSize = 10;
const ranges = [{days:7,label:'7 days'}, {days:30,label:'30 days'}, {days:90,label:'90 days'}, {days:0,label:'All time'}];
const price = (minor:number,currency:string) => new Intl.NumberFormat('en-IN',{style:'currency',currency}).format(minor / 100);
const duration = (seconds:number) => Math.floor(seconds / 60) + ' min';

export default function MemberProfile({id, close, colors, timezone, currency, titleFont, manage, onChange, openTraining}: {
  id:string;close:()=>void;colors:Palette;timezone?:string;currency:string;titleFont?:string;
  manage:boolean;onChange:()=>void;openTraining?:()=>void;
}) {
  const [details,setDetails] = useState<MemberDetails>();
  const [error,setError] = useState('');
  const [pending,setPending] = useState(true);
  const [days,setDays] = useState(30);
  const [page,setPage] = useState(0);
  const [retry,setRetry] = useState(0);
  const [confirmation,setConfirmation] = useState<'archive'|'deactivate'|'reactivate'|'restore'>();
  const captions = {archive:'Archive member',deactivate:'Deactivate member',reactivate:'Reactivate member',restore:'Restore member'};

  async function updateAccess() {
    const path = '/members/'+encodeURIComponent(id);
    setPending(true);
    setError('');
    try {
      if (confirmation === 'archive') await api.delete(path);
      else if (confirmation === 'restore') await api.post(path+'/restore');
      else await api.patch(path,{status:confirmation === 'deactivate' ? 'inactive' : 'active'});
      setConfirmation(undefined);
      setRetry(value => value+1);
      onChange();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Member access could not be changed.');
      setPending(false);
    }
  }

  useEffect(() => {
    let active = true;
    setPending(true);
    setError('');
    const path = '/profile/members/' + encodeURIComponent(id) + '?days=' + days + '&offset=' + page * pageSize + '&limit=' + pageSize;
    void api.get<MemberDetails>(path).then(data => {
      if (active) setDetails(data);
    }, cause => {
      if (active) setError(cause instanceof Error ? cause.message : 'The profile couldn’t be loaded.');
    }).finally(() => {if (active) setPending(false);});
    return () => {active = false;};
  },[id, days, page, retry]);

  const formatDate = (value:string, time=false) => new Intl.DateTimeFormat('en-IN',{
    day:'numeric',month:'short',year:'numeric',
    ...(time ? {hour:'numeric',minute:'2-digit'} : {}),
    timeZone:value.length === 10 ? 'UTC' : timezone,
  }).format(new Date(value));
  const heading = (label:string) => <Text accessibilityRole="header" style={[styles.heading,{color:colors.text,fontFamily:titleFont}]}>{label}</Text>;
  const text = (value:ReactNode) => <Text style={{color:colors.text}}>{value}</Text>;
  const card = [styles.card,{backgroundColor:colors.panel,borderColor:colors.border}];
  const label = (title:string,value:string) => <View style={styles.fact}>
    <Text style={{color:colors.muted,fontSize:12}}>{title}</Text><Text selectable style={{color:colors.text,fontWeight:'600'}}>{value}</Text>
  </View>;

  let body: ReactNode = null;
  if (details) {
    const {member,branch_name,trainer_name,memberships,attendance,fees} = details;
    const archived = member.status === 'archived';
    const access = archived ? 'restore' : ['active','trial'].includes(member.status) ? 'deactivate' : 'reactivate';
    body = <>
      <View style={card}>
        <Text accessibilityRole="header" style={[styles.name,{color:colors.text,fontFamily:titleFont}]}>{member.name}</Text>
        <Text style={{color:colors.muted,textTransform:'capitalize'}}>{member.status}</Text>
        <View style={styles.facts}>
          {label('Phone',member.phone || '—')}{label('Email',member.email || '—')}
          {label('Joined',formatDate(member.joined_on))}{label('Branch',branch_name || member.branch_id)}
          {label('Trainer',trainer_name || 'Unassigned')}
          {label('Member ID',member.id)}
          {member.baseline_kg != null && label('Joining weight',member.baseline_kg + ' kg')}
        </View>
        {member.goal && label('Fitness goal',member.goal)}
        {confirmation ? <View style={styles.record}>
          {text(confirmation === 'archive' || confirmation === 'deactivate' ?
            'Member sign-in will be disabled. Their history will be preserved.' : 'Return this member to the gym directory or enable their access.')}
          <View style={styles.controls}>
            <Control label="Cancel" colors={colors} disabled={pending} onPress={() => setConfirmation(undefined)}/>
            <Control label={'Confirm '+captions[confirmation].toLowerCase()} colors={colors} selected disabled={pending} onPress={updateAccess}/>
          </View>
        </View> : <View style={styles.controls}>
          {openTraining && !archived && <Control label="Member training" colors={colors} onPress={openTraining}/>}
          {manage && <Control label={captions[access]} colors={colors} onPress={() => setConfirmation(access)}/>}
          {manage && !archived && <Control label="Archive member" colors={colors} onPress={() => setConfirmation('archive')}/>}
        </View>}
      </View>
      {memberships && <View style={card}>
        {heading('Memberships')}
        {!memberships.length && text('No membership records.')}
        <PaginatedList items={memberships} colors={colors}>{items => items.map(term => <View key={term.id} style={[styles.record,{borderColor:colors.border}]}>
          <Text style={{color:colors.text,fontWeight:'700'}}>{term.plan_name}</Text>
          {text(formatDate(term.starts_on) + ' – ' + formatDate(term.ends_on))}
          {text(price(term.price_minor,currency) + ' · ' + term.status)}
          {!!term.joining_fee_minor && text(price(term.joining_fee_minor,currency)+' joining fee')}
          {term.status === 'active' && text(term.remaining_days ? term.remaining_days + ' days left' : 'Last day today')}
        </View>)}</PaginatedList>
      </View>}
      {fees && <View style={card}>
        {heading('Fees and payments')}
        {!!fees.payments.length && label('Total paid',Object.entries(fees.totals).map(([code, amount]) => price(amount,code)).join(' · '))}
        {!fees.payments.length && text('No payments recorded.')}
        <PaginatedList items={fees.payments} colors={colors}>{items => items.map(payment => <View key={payment.id} style={[styles.record,{borderColor:colors.border}]}>
          <Text style={{color:colors.text,fontWeight:'700'}}>{payment.description} · {price(payment.amount_minor,payment.currency)}</Text>
          {text(formatDate(payment.created_at) + ' · ' + payment.method)}
          {payment.reference && text('Reference ' + payment.reference)}
        </View>)}</PaginatedList>
      </View>}
      {attendance && <View style={card}>
        {heading('Attendance history')}
        <View style={styles.controls}>{ranges.map(range => <Control key={range.days} label={range.label} colors={colors}
          selected={days === range.days} onPress={() => {setDays(range.days);setPage(0);}}/>)}</View>
        <View style={styles.facts}>
          {label('Visits in period',String(attendance.total))}{label('Days attended',String(attendance.days_visited))}
          {label('Confirmed gym time',duration(attendance.confirmed_seconds))}
          {label('Last visit',attendance.last_visit ? formatDate(attendance.last_visit) : '—')}
        </View>
        {!attendance.items.length && text('No visits in this period.')}
        {attendance.items.map(visit => <View key={visit.id} style={[styles.record,{borderColor:colors.border}]}>
          <Text style={{color:colors.text,fontWeight:'700'}}>{formatDate(visit.check_in,true)}</Text>
          {text(visit.check_out ? 'Checked out ' + formatDate(visit.check_out,true) : 'No checkout recorded')}
          {visit.duration_seconds != null && text(duration(visit.duration_seconds))}
        </View>)}
        <Pagination page={page} size={pageSize} total={attendance.total} colors={colors} onPage={setPage} disabled={pending}/>
      </View>}
    </>;
  }

  return <Modal visible onRequestClose={close} animationType="none">
    <SafeAreaView style={[styles.root,{backgroundColor:colors.background}]}>
      <View style={[styles.header,{borderColor:colors.border}]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to previous screen" onPress={close} style={styles.back}>
          <MaterialIcons name="arrow-back" color={colors.text} size={22}/>
        </Pressable>
        {heading('Member profile')}
        {pending && <ActivityIndicator color={colors.accent} accessibilityLabel="Loading member profile"/>}
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        {!!error && <View style={card}><Text accessibilityRole="alert" style={{color:colors.text}}>{error}</Text>
          <Control label="Try again" colors={colors} onPress={() => setRetry(retry + 1)}/></View>}
        {body}
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}

function Control({label,colors,onPress,selected,disabled}: {
  label:string;colors:Palette;onPress:()=>void;selected?:boolean;disabled?:boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{selected,disabled}} disabled={disabled}
    onPress={onPress} style={[styles.control,{
      backgroundColor:selected ? colors.accent : colors.background,borderColor:colors.border,opacity:disabled ? .55 : 1,
    }]}><Text style={{color:selected ? '#18200d' : colors.text,fontWeight:'600'}}>{label}</Text></Pressable>;
}

const styles = StyleSheet.create({
  root:{flex:1},
  header:{minHeight:58,borderBottomWidth:1,flexDirection:'row',alignItems:'center',gap:10,paddingHorizontal:14},
  back:{alignItems:'center',justifyContent:'center',height:44,width:44},
  content:{gap:12,padding:14},
  card:{padding:14,borderWidth:1,borderRadius:16,gap:9},
  heading:{fontSize:20,fontWeight:'700'},
  name:{fontSize:27,fontWeight:'700',letterSpacing:-.6},
  facts:{flexDirection:'row',flexWrap:'wrap',gap:10},
  fact:{flexGrow:1,flexBasis:'43%',minWidth:0,gap:3},
  record:{gap:3,paddingTop:9,borderTopWidth:1},
  controls:{flexDirection:'row',flexWrap:'wrap',gap:6},
  control:{minHeight:44,paddingHorizontal:9,borderWidth:1,borderRadius:8,justifyContent:'center',alignSelf:'flex-start'},
});
