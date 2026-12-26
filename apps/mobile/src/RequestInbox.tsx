import {useEffect, useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import type {Member, MembershipRequest, MembershipRequests} from '@formline/shared-types';
import {api} from './client';
import {PaginatedList} from './Pagination';

type Palette = {accent:string; border:string; muted:string; panel:string; text:string};
const dateLabel = (day: string) => new Intl.DateTimeFormat('en-IN', {
  day:'numeric',month:'short',year:'numeric',timeZone:'UTC',
}).format(new Date(day));

export default function RequestInbox({colors,titleFont,openMember}: {colors:Palette; titleFont?:string; openMember:(id:string)=>void}) {
  const [data,setData] = useState<MembershipRequests>();
  const [error,setError] = useState('');
  const [refresh,setRefresh] = useState(0);
  const [history,setHistory] = useState(false);
  const [selected,setSelected] = useState<{row:MembershipRequest; action:'approve'|'reject'}>();

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const result = await api.get<MembershipRequests>('/membership-requests');
        if (active) {setData(result);setError('');}
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Couldn’t load membership requests.');
      }
    }
    void load();
    const interval = setInterval(() => void load(),12000);
    return () => {active = false;clearInterval(interval);};
  }, [refresh]);

  const items = data?.items.filter(row => (row.checkout_status === 'approved' || row.checkout_status === 'rejected') === history) ?? [];
  return <View style={styles.group}>
    <Text accessibilityRole="header" style={[styles.heading,{color:colors.text,fontFamily:titleFont}]}>Membership requests</Text>
    <View style={styles.row}>
      <Action title="To review" onPress={() => setHistory(false)} colors={colors} primary={!history}/>
      <Action title="History" onPress={() => setHistory(true)} colors={colors} primary={history}/>
    </View>
    {!!error && <Text accessibilityRole="alert" style={{color:colors.text}}>{error}</Text>}
    {!data && !error && <ActivityIndicator color={colors.accent}/>}
    {data && items.length === 0 && <Text style={{color:colors.muted}}>{history ? 'No completed decisions yet.' : 'No requests to review.'}</Text>}
    <PaginatedList key={String(history)} items={items} colors={colors} size={6}>{rows => rows.map(row =>
      <View key={row.id} style={[styles.card,{borderColor:colors.border,backgroundColor:colors.panel}]}>
      <Text style={[styles.name,{color:colors.text}]}>{row.name}</Text>
      <Text selectable style={{color:colors.muted}}>{row.contact}</Text>
      <Text style={{color:colors.text}}>{row.plan_name}</Text>
      <Text style={{color:colors.muted}}>{new Intl.NumberFormat('en-IN',{style:'currency',currency:row.currency}).format(row.price_minor/100)} · {row.checkout_status}</Text>
      {row.membership && <>
        <Text style={{color:colors.text}}>Starts {dateLabel(row.membership.starts_on)} · Ends {dateLabel(row.membership.ends_on)}</Text>
        <Text style={{color:colors.muted}}>{row.membership.status === 'active' ? row.membership.remaining_days + ' days left' : row.membership.status}</Text>
        <Action title="View member profile" colors={colors} onPress={() => openMember(row.membership!.member_id)}/>
      </>}
      {!!row.decision_reason && <Text style={{color:colors.muted}}>{row.decision_reason}</Text>}
      {!history && selected?.row.id !== row.id && <View style={styles.row}>
        <Action title={row.checkout_status === 'approving' ? 'Resume approval' : 'Approve'} colors={colors} primary onPress={() => setSelected({row,action:'approve'})}/>
        {row.checkout_status === 'pending' && <Action title="Reject" colors={colors} onPress={() => setSelected({row,action:'reject'})}/>}
      </View>}
      {selected?.row.id === row.id && data && <Decision key={row.id + selected.action} row={row} action={selected.action}
        today={data.today} colors={colors} close={() => setSelected(undefined)} done={() => {
          setSelected(undefined);setRefresh(value => value + 1);
        }}/>}
    </View>)}</PaginatedList>
  </View>;
}

function Decision({row,action,today,colors,close,done}: {
  row:MembershipRequest; action:'approve'|'reject'; today:string; colors:Palette; close:()=>void; done:()=>void;
}) {
  const approval = row.checkout_status === 'approving' ? row.approval : undefined;
  const [start,setStart] = useState(approval?.starts_on ?? today);
  const [member,setMember] = useState(approval?.member_id ?? '');
  const [matches,setMatches] = useState<Member[]>([]);
  const [reason,setReason] = useState('');
  const [pending,setPending] = useState(false);
  const [error,setError] = useState('');

  useEffect(() => {
    if (action !== 'approve' || approval) return;
    let active = true;
    const query = '/members?branch=' + encodeURIComponent(row.branch_id) + '&q=' + encodeURIComponent(row.contact.slice(0,100));
    void api.get<{items:Member[]}>(query).then(result => {
      if (active) setMatches(result.items.filter(item => item.status === 'active' || item.status === 'trial'));
    }, cause => {if (active) setError(cause instanceof Error ? cause.message : 'Couldn’t look up existing members.');});
    return () => {active = false;};
  }, [action,approval,row.branch_id,row.contact]);

  async function submit() {
    setError('');
    setPending(true);
    try {
      await api.post('/membership-requests/' + encodeURIComponent(row.id) + '/decision', action === 'approve'
        ? {action,starts_on:start,member_id:member && member !== row.id ? member : undefined} : {action,reason:reason.trim()});
      done();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The decision couldn’t be saved.');
    } finally {setPending(false);}
  }

  const invalid = action === 'approve' && !/^\d{4}-\d{2}-\d{2}$/.test(start);
  return <View style={styles.group}>
    {action === 'approve' ? <>
      <Text style={{color:colors.text}}>Start date (YYYY-MM-DD)</Text>
      <TextInput accessibilityLabel="Start date" value={start} editable={!approval && !pending} maxLength={10} onChangeText={setStart}
        style={[styles.input,{color:colors.text,borderColor:colors.border}]}/>
      {!approval && matches.length > 0 && <>
        <Text style={{color:colors.muted}}>Use an existing member or create one from the request.</Text>
        <View style={styles.row}><Action title="Create member" colors={colors} primary={!member} onPress={() => setMember('')}/>
          {matches.map(item => <Action key={item.id} title={item.name} colors={colors} primary={item.id === member} onPress={() => setMember(item.id)}/>)}
        </View>
      </>}
    </> : <>
      <Text style={{color:colors.text}}>Reason (optional)</Text>
      <TextInput accessibilityLabel="Reason" maxLength={300} value={reason} onChangeText={setReason}
        style={[styles.input,{color:colors.text,borderColor:colors.border}]}/>
    </>}
    {!!error && <Text accessibilityRole="alert" style={{color:colors.text}}>{error}</Text>}
    <View style={styles.row}>
      <Action title="Cancel" onPress={close} colors={colors} disabled={pending}/>
      <Action title={pending ? 'Saving…' : action === 'approve' ? 'Approve and schedule' : 'Reject request'}
        onPress={() => void submit()} colors={colors} primary disabled={pending || invalid}/>
    </View>
  </View>;
}

function Action({title,onPress,colors,primary=false,disabled=false}: {
  title:string; onPress:()=>void; colors:Palette; primary?:boolean; disabled?:boolean;
}) {
  return <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled}
    style={[styles.button,{borderColor:colors.border,backgroundColor:primary ? colors.accent : colors.panel,opacity:disabled ? .5 : 1}]}>
    <Text style={{color:primary ? '#241d12' : colors.text,fontWeight:'700'}}>{title}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  group:{gap:9},
  heading:{fontSize:24,fontWeight:'800',letterSpacing:-.7},
  row:{flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:8},
  card:{padding:14,borderRadius:15,borderWidth:1,gap:7},
  name:{fontSize:17,fontWeight:'700'},
  button:{minHeight:44,justifyContent:'center',paddingHorizontal:12,paddingVertical:7,borderRadius:10,borderWidth:1},
  input:{minHeight:47,borderWidth:1,borderRadius:9,paddingHorizontal:12,fontSize:16},
});
