import {useEffect, useState} from 'react';
import {ActivityIndicator, Linking, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {ApiError, checkoutRequestId, publicGymPath} from '@formline/api-client';
import type {PublicCheckoutInput, PublicGymCatalogue, PublicGymPlan} from '@formline/shared-types';
import {business} from '@formline/shared-types/branding';
import {fitnessZoneFlyer} from '@formline/shared-types/fitness-zone';
import {comparePlanPrice, groupPlans, planTerm} from '@formline/shared-types/plans';
import {api} from './client';
import {PaginatedList} from './Pagination';

type Colours = {accent: string; border: string; muted: string; panel: string; text: string};
const price = (amount: number, currency: string) => new Intl.NumberFormat('en-IN', {
  style: 'currency', currency,
  minimumFractionDigits: amount % 100 ? 2 : 0, maximumFractionDigits: 2,
}).format(amount / 100);

export default function MembershipPlans({code, colors, titleFont}: {
  code: string; colors: Colours; titleFont?: string;
}) {
  const [liveCatalogue, setCatalogue] = useState<PublicGymCatalogue>();
  const [error, setError] = useState<unknown>();
  const [attempt, setAttempt] = useState(0);
  const [linkError, setLinkError] = useState(false);
  const [chosen, setChosen] = useState('');
  const isBusiness = code === business.code;
  const unavailable = error instanceof ApiError && error.status === 404;
  const disabled = unavailable && error.message === 'This gym’s public catalogue is disabled.';
  const catalogue = liveCatalogue ?? (isBusiness && !disabled ? fitnessZoneFlyer : undefined);

  useEffect(() => {
    let active = true;
    setError(undefined);
    void api.get<PublicGymCatalogue>(publicGymPath(code)).then(
      result => {if (active) setCatalogue(result);},
      cause => {if (active) setError(cause);},
    );
    return () => {active = false;};
  }, [code, attempt]);

  if (!catalogue && !error) return <ActivityIndicator accessibilityLabel="Loading membership plans" color={colors.accent}/>;

  const heading = catalogue?.name ?? (isBusiness ? business.name : 'Membership plans');
  const selected = catalogue?.plans.find(plan => plan.id === chosen);
  if (catalogue && selected) return <Checkout key={selected.id} code={code} gym={catalogue} plan={selected} colors={colors}
    titleFont={titleFont} back={() => setChosen('')} canSubmit={!!liveCatalogue} offline={!!error && !liveCatalogue}
    reload={() => setAttempt(value => value + 1)}/>;

  return <View style={styles.list}>
    <Text accessibilityRole="header" style={[styles.heading,{color:colors.text,fontFamily:titleFont}]}>{heading}</Text>
    {error && !unavailable && !catalogue ? <>
      <Text accessibilityRole="alert" style={{color:colors.text}}>Membership plans couldn’t be loaded.</Text>
      <Pressable accessibilityRole="button" onPress={() => setAttempt(value => value + 1)} style={styles.action}>
        <Text style={{color:colors.text,fontWeight:'700'}}>Try again</Text>
      </Pressable>
    </> : catalogue?.plans.length ? <PaginatedList items={groupPlans(catalogue.plans)} colors={colors} size={8}>
      {items => items.map(({key,title,options}) => <PlanCard key={key} title={title} options={options}
        gym={catalogue} colors={colors} titleFont={titleFont} choose={setChosen}/>)}
    </PaginatedList> : isBusiness ? <>
      <Text style={{color:colors.muted}}>Contact Fitness Zone Attili for current membership options and prices.</Text>
      <Pressable accessibilityRole="link" style={styles.action} onPress={() => {
        setLinkError(false);
        void Linking.openURL(business.instagram).catch(() => setLinkError(true));
      }}><Text style={{color:colors.text,fontWeight:'700'}}>Ask about pricing on Instagram ↗</Text></Pressable>
      {linkError && <Text accessibilityRole="alert" style={{color:colors.muted}}>Instagram couldn’t be opened.</Text>}
    </> : <Text style={{color:colors.muted}}>{unavailable ? 'There’s no public catalogue for this workspace code.' : 'This gym hasn’t published any membership plans yet.'}</Text>}
  </View>;
}

function PlanCard({title, options, gym, colors, titleFont, choose}: {
  title: string; options: PublicGymPlan[]; gym: PublicGymCatalogue; colors: Colours;
  titleFont?: string; choose: (id: string) => void;
}) {
  const [selected, setSelected] = useState(options[0].id);
  const plan = options.find(option => option.id === selected) ?? options[0];
  const {perMonthMinor,savingsMinor} = comparePlanPrice(plan,options);
  return <View style={[styles.plan,{backgroundColor:colors.panel,borderColor:colors.border}]}>
    <Text accessibilityRole="header" style={[styles.name,{color:colors.text,fontFamily:titleFont}]}>{title}</Text>
    {!!plan.description && <Text style={{color:colors.muted}}>{plan.description}</Text>}
    {!!plan.offer && <Text style={{color:colors.text,fontWeight:'700'}}>{plan.offer}</Text>}
    <View style={styles.options}>{options.map(option => <Pressable accessibilityRole="button"
      accessibilityState={{selected:option.id === plan.id}} key={option.id} onPress={() => setSelected(option.id)}
      style={[styles.option,{borderColor:option.id === plan.id ? colors.accent : colors.border}]}>
      <Text style={{color:colors.text}}>{planTerm(option)}</Text></Pressable>)}</View>
    <Text style={[styles.price,{color:colors.text,fontFamily:titleFont}]}>{price(plan.price_minor,gym.currency)}</Text>
    {perMonthMinor !== null && <Text style={{color:colors.muted}}>{price(perMonthMinor,gym.currency)} per month equivalent</Text>}
    {savingsMinor > 0 && <Text style={{color:colors.text}}>Save {price(savingsMinor,gym.currency)} compared with monthly plan fees</Text>}
    {plan.joining_fee_minor > 0 && <Text style={{color:colors.muted}}>+ {price(plan.joining_fee_minor,gym.currency)} joining fee</Text>}
    {plan.highlights?.map((highlight,index) => <Text key={highlight+index} style={{color:colors.text}}>✓ {highlight}</Text>)}
    {gym.checkout_available && gym.branches.length > 0 && <Pressable accessibilityRole="button" onPress={() => choose(plan.id)}
      style={[styles.primary,{backgroundColor:colors.accent}]}><Text style={styles.primaryText}>Select plan</Text></Pressable>}
  </View>;
}

function Checkout({code,gym,plan,colors,titleFont,back,canSubmit,offline,reload}: {
  code: string; gym: PublicGymCatalogue; plan: PublicGymPlan; colors: Colours; titleFont?: string;
  back: () => void; canSubmit:boolean; offline:boolean; reload: () => void;
}) {
  const [requestId] = useState(checkoutRequestId);
  const [name,setName] = useState('');
  const [contact,setContact] = useState('');
  const [branch,setBranch] = useState(gym.branches.length === 1 ? gym.branches[0].id : '');
  const [pending,setPending] = useState(false);
  const [error,setError] = useState('');
  const [reference,setReference] = useState('');
  const total = plan.price_minor + plan.joining_fee_minor;
  const blocked = pending || !canSubmit || !name.trim() || !contact.trim() || !branch;

  async function submit() {
    if (blocked) return;
    setError('');
    setPending(true);
    try {
      const input: PublicCheckoutInput = {plan_id:plan.id, branch_id:branch, name:name.trim(),contact:contact.trim(),
        quote_minor:total,request_id:requestId};
      const result = await api.post<{reference:string}>(publicGymPath(code) + '/checkout',input);
      setReference(result.reference);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The request couldn’t be sent.');
      if (cause instanceof ApiError && cause.status === 409) reload();
    } finally {setPending(false);}
  }

  return <View style={styles.list}>
    <Pressable accessibilityRole="button" onPress={back} style={styles.action}><Text style={{color:colors.text,fontWeight:'700'}}>‹ Back to plans</Text></Pressable>
    <Text accessibilityRole="header" style={[styles.heading,{color:colors.text,fontFamily:titleFont}]}>Membership checkout</Text>
    <Text style={[styles.name,{color:colors.text}]}>{plan.collection ?? plan.name} · {planTerm(plan)}</Text>
    <Text style={{color:colors.muted}}>{gym.name}</Text>
    {plan.joining_fee_minor > 0 && <Text style={{color:colors.muted}}>Includes {price(plan.joining_fee_minor,gym.currency)} joining fee</Text>}
    <Text style={[styles.price,{color:colors.text,fontFamily:titleFont}]}>{price(total,gym.currency)}</Text>
    {code === business.code && <Text style={{color:colors.muted}}>Paid fees are non-refundable.</Text>}
    {reference ? <View accessibilityLiveRegion="polite" style={styles.list}>
      <Text accessibilityRole="header" style={[styles.name,{color:colors.text}]}>Request received</Text>
      <Text style={{color:colors.text}}>Your request is waiting for the gym owner to review.</Text>
      <Text style={{color:colors.muted}}>Reference {reference}</Text>
    </View> : <>
      <Text style={{color:colors.text}}>Full name</Text>
      <TextInput accessibilityLabel="Full name" value={name} autoComplete="name" onChangeText={setName} maxLength={120}
        style={[styles.input,{color:colors.text,borderColor:colors.border}]}/>
      <Text style={{color:colors.text}}>Email or phone</Text>
      <TextInput accessibilityLabel="Email or phone" value={contact} autoCapitalize="none" onChangeText={setContact} maxLength={120}
        style={[styles.input,{color:colors.text,borderColor:colors.border}]}/>
      <Text style={{color:colors.text}}>Gym location</Text>
      <View style={styles.options}>{gym.branches.map(item => <Pressable accessibilityRole="button"
        accessibilityState={{selected:item.id === branch}} key={item.id} onPress={() => setBranch(item.id)}
        style={[styles.option,{borderColor:item.id === branch ? colors.accent : colors.border}]}>
        <Text style={{color:colors.text}}>{item.name}</Text></Pressable>)}</View>
      {!!error && <Text accessibilityRole="alert" style={{color:colors.text}}>{error}</Text>}
      {offline && <View style={styles.list}><Text style={{color:colors.muted}}>Checkout is temporarily unavailable.</Text>
        <Pressable accessibilityRole="button" onPress={reload} style={styles.action}><Text style={{color:colors.text}}>Try again</Text></Pressable></View>}
      <Pressable accessibilityRole="button" onPress={() => void submit()} disabled={blocked}
        style={[styles.primary,{backgroundColor:colors.accent,opacity:blocked ? .5 : 1}]}>
        <Text style={styles.primaryText}>{pending ? 'Sending…' : 'Request membership'}</Text></Pressable>
    </>}
  </View>;
}

const styles = StyleSheet.create({
  list:{gap:10},
  heading:{fontSize:25,fontWeight:'800',letterSpacing:-.65},
  plan:{gap:8,padding:16,borderRadius:15,borderWidth:1},
  name:{fontSize:18,fontWeight:'800'},
  price:{fontSize:29,fontWeight:'800',letterSpacing:-.9},
  action:{minHeight:44,justifyContent:'center',alignSelf:'flex-start'},
  options:{flexDirection:'row',flexWrap:'wrap',gap:6},
  option:{minHeight:44,borderWidth:1,borderRadius:9,paddingHorizontal:9,justifyContent:'center'},
  primary:{minHeight:47,borderRadius:10,justifyContent:'center',alignItems:'center',padding:10},
  primaryText:{color:'#18200d',fontWeight:'700'},
  input:{minHeight:47,borderWidth:1,borderRadius:9,paddingHorizontal:12,fontSize:16},
});
