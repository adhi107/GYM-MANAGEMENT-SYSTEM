import {useEffect,useState} from 'react';
import {ActivityIndicator,Keyboard,Linking,Pressable,StyleSheet,Text,TextInput,View} from 'react-native';
import {adultBmi,adultBmiCategories,adultBmiUrl,bmiWeightComparison,portionAmount,portionLabel,portionPresets,
  portionSummary,usdaFoodUrl,validPortion} from '@formline/shared-types/health-tools';
import type {FoodDetail,FoodSearch} from '@formline/shared-types/health-tools';
import type {AssignedEquipment,CatalogueEquipment,EquipmentGuide} from '@formline/shared-types/equipment';
import {api} from './client';

type Colors = {text:string;muted:string;border:string;background:string;panel:string;accent:string};
const bmiTones = ['#8fbad3','#a6c977','#dec281','#dc9e66','#d58c87','#c97a88'];
const panelColors = (colors:Colors) => ({backgroundColor:colors.panel,borderColor:colors.border});

function useReference<T>(path:string|null) {
  const [value,setValue] = useState<{path:string;data?:T;error?:string}>();
  useEffect(() => {
    if (!path) return;
    let current = true;
    void api.get<T>(path).then(data => {if (current) setValue({path,data});}, cause => {
      if (current) setValue({path,error:cause instanceof Error ? cause.message : 'Could not load this information.'});
    });
    return () => {current = false;};
  },[path]);
  return value?.path === path ? {...value,loading:false} : {loading:Boolean(path),data:undefined,error:undefined};
}

function Choice({label,description,onPress,colors,selected,disabled}: {
  label:string;description?:string;onPress:()=>void;colors:Colors;selected?:boolean;disabled?:boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{selected,disabled}} disabled={disabled} onPress={onPress}
    style={[styles.choice,{borderColor:selected ? colors.accent : colors.border,backgroundColor:colors.panel,opacity:disabled ? .5 : 1}]}>
    <Text style={[styles.choiceLabel,{color:colors.text}]}>{label}</Text>
    {description && <Text style={[styles.note,{color:colors.muted}]}>{description}</Text>}
  </Pressable>;
}

function Measure({label,value,onChange,colors,placeholder,numeric=false}: {
  label:string;value:string;onChange:(value:string)=>void;colors:Colors;placeholder?:string;numeric?:boolean;
}) {
  return <View style={styles.field}>
    <Text style={[styles.choiceLabel,{color:colors.text}]}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} keyboardType={numeric ? 'decimal-pad' : 'default'}
      autoCorrect={!numeric} maxLength={numeric ? 12 : 100} placeholder={placeholder} placeholderTextColor={colors.muted}
      style={[styles.choice,styles.input,{borderColor:colors.border,backgroundColor:colors.background,color:colors.text}]}/>
  </View>;
}

function FoodTool({colors,onNavigate}: {colors:Colors;onNavigate:()=>void}) {
  const [query,setQuery] = useState('');
  const [submitted,setSubmitted] = useState('');
  const [offset,setOffset] = useState(0);
  const [selection,setSelection] = useState<number>();
  const [portion,setPortion] = useState('100');
  const [showAll,setShowAll] = useState(false);
  const results = useReference<FoodSearch>('/nutrition/foods?q='+encodeURIComponent(submitted)+'&offset='+offset);
  const detail = useReference<FoodDetail>(selection ? '/nutrition/foods/'+selection : null);
  const grams = Number(portion);
  const food = detail.data;
  if (selection) return <View style={styles.stack}>
    <Choice label="Back to food list" colors={colors} onPress={() => {setSelection(undefined);setShowAll(false);onNavigate();}}/>
    {detail.loading && <ActivityIndicator color={colors.accent}/>}
    {detail.error && <Text accessibilityRole="alert" style={{color:colors.text}}>{detail.error}</Text>}
    {food && <View style={[styles.panel,panelColors(colors)]}>
      <Text accessibilityRole="header" style={[styles.heading,{color:colors.text}]}>{food.name}</Text>
      <Text style={[styles.note,{color:colors.muted}]}>{food.dataset} · USDA FoodData Central</Text>
      <View style={styles.row}>{portionPresets.map(value => <Choice key={value} label={portionLabel(value)} colors={colors}
        selected={grams === value} onPress={() => setPortion(String(value))}/>)}</View>
      <Measure label="Portion weight (g)" value={portion} onChange={setPortion} colors={colors} numeric/>
      {validPortion(grams) ? <>
        <View style={styles.row}>{portionSummary(food,grams).map((row,index) =>
          <View key={row.label} style={[styles.nutrient,index === 0 && styles.energy,{borderColor:index === 0 ? colors.accent : colors.border,backgroundColor:colors.background}]}>
            <Text style={[styles.note,{color:colors.muted}]}>{row.label}</Text>
            <Text style={[index === 0 ? styles.heading : styles.reading,{color:colors.text}]}>{row.amount}</Text>
          </View>)}</View>
        <Choice label={showAll ? 'Hide nutrient breakdown' : 'All reported nutrients'} colors={colors} onPress={() => setShowAll(!showAll)}/>
        {showAll && food.nutrients.map(row => <View key={row.id} style={[styles.referenceRow,{borderColor:colors.border}]}>
          <Text style={[styles.note,styles.referenceLabel,{color:colors.text}]}>{row.name}</Text>
          <Text style={[styles.note,{color:colors.muted}]}>{portionAmount(row,grams)}</Text>
        </View>)}
      </> : <Text style={{color:colors.text}}>Enter a portion from 0.1 to 10,000 g.</Text>}
      <Text style={[styles.note,{color:colors.muted}]}>Select the preparation that matches what you weighed. Recipes and brands may vary.</Text>
      <Choice label="View USDA food record" colors={colors} onPress={() => {void Linking.openURL(usdaFoodUrl(food.id));}}/>
    </View>}
  </View>;
  return <View style={styles.stack}>
    <View style={[styles.panel,panelColors(colors)]}>
      <Text accessibilityRole="header" style={[styles.heading,{color:colors.text}]}>Find a food</Text>
      <Measure label="Food name" value={query} onChange={setQuery} colors={colors} placeholder="e.g. cooked rice"/>
      <Choice label="Search foods" colors={colors} onPress={() => {Keyboard.dismiss();setSubmitted(query.trim());setOffset(0);}}/>
    </View>
    {results.loading && <ActivityIndicator color={colors.accent}/>}
    {results.error && <Text accessibilityRole="alert" style={{color:colors.text}}>{results.error}</Text>}
    {results.data?.total === 0 && <Text style={{color:colors.text}}>No matching USDA foods.</Text>}
    {results.data?.items.map(item => <Choice key={item.id} label={item.name} description={item.dataset} colors={colors}
      onPress={() => {setSelection(item.id);onNavigate();}}/>)}
    {!!results.data?.total && <View style={styles.row}>
      <Choice label="Previous foods" colors={colors} disabled={offset === 0} onPress={() => setOffset(offset-24)}/>
      <Choice label="Next foods" colors={colors} disabled={offset+24 >= results.data.total} onPress={() => setOffset(offset+24)}/>
    </View>}
  </View>;
}

function BmiTool({colors}: {colors:Colors}) {
  const [height,setHeight] = useState('');
  const [weight,setWeight] = useState('');
  const [adult,setAdult] = useState(false);
  const result = adult ? adultBmi(Number(height),Number(weight)) : null;
  return <View style={styles.stack}>
    <View style={[styles.panel,panelColors(colors)]}>
      <Text accessibilityRole="header" style={[styles.heading,{color:colors.text}]}>Adult BMI</Text>
      <View style={styles.row}>
        <Measure label="Height (cm)" value={height} onChange={setHeight} colors={colors} placeholder="175" numeric/>
        <Measure label="Weight (kg)" value={weight} onChange={setWeight} colors={colors} placeholder="70" numeric/>
      </View>
      <Pressable accessibilityRole="checkbox" accessibilityState={{checked:adult}} onPress={() => setAdult(!adult)}
        style={[styles.choice,{borderColor:colors.border,backgroundColor:colors.background}]}>
        <Text style={[styles.choiceLabel,{color:colors.text}]}>{adult ? '☑' : '☐'} I am 20 or older</Text>
      </Pressable>
      {result && <View accessibilityLiveRegion="polite" style={[styles.panel,{backgroundColor:colors.background,borderColor:colors.border}]}>
        <Text style={[styles.note,{color:colors.muted}]}>Your BMI</Text>
        <Text style={[styles.bmiScore,{color:colors.text}]}>{result.bmi.toFixed(2)} kg/m²</Text>
        <Text style={[styles.reading,{color:colors.text}]}>{result.category.label}</Text>
        <Text style={[styles.note,{color:colors.muted}]}>Healthy weight range at this height</Text>
        <Text style={[styles.reading,{color:colors.text}]}>{result.minimumKg.toFixed(1)} kg to under {result.upperBoundaryKg.toFixed(1)} kg</Text>
        <Text style={[styles.note,{color:colors.muted}]}>{bmiWeightComparison(result.relativeKg)}</Text>
      </View>}
      <Text style={[styles.note,{color:colors.muted}]}>Your measurements stay on this device.</Text>
    </View>
    <View style={[styles.panel,panelColors(colors)]}>
      <Text accessibilityRole="header" style={[styles.heading,{color:colors.text}]}>Adult BMI categories</Text>
      {adultBmiCategories.map((category,index) => <View key={category.label} style={[styles.referenceRow,{borderColor:colors.border,
        backgroundColor:result?.category === category ? colors.background : colors.panel}]}>
        <View style={[styles.dot,{backgroundColor:bmiTones[index]}]}/>
        <Text style={[styles.note,styles.referenceLabel,{color:colors.text}]}>{category.label}</Text>
        <Text style={[styles.note,{color:colors.muted}]}>{category.range}</Text>
      </View>)}
      <Text style={[styles.note,{color:colors.muted}]}>BMI is one screening measure. A health professional can interpret it with your health history.</Text>
      <Choice label="CDC adult BMI guidance" colors={colors} onPress={() => {void Linking.openURL(adultBmiUrl);}}/>
    </View>
  </View>;
}

export function HealthTools({colors,onNavigate}: {colors:Colors;onNavigate:()=>void}) {
  const [bmi,setBmi] = useState(false);
  return <View style={styles.stack}>
    <View style={styles.row}>
      <Choice label="Food lookup" colors={colors} selected={!bmi} onPress={() => {setBmi(false);onNavigate();}}/>
      <Choice label="BMI calculator" colors={colors} selected={bmi} onPress={() => {setBmi(true);onNavigate();}}/>
    </View>
    {bmi ? <BmiTool colors={colors}/> : <FoodTool colors={colors} onNavigate={onNavigate}/>}
  </View>;
}

export function EquipmentGuides({colors,member}: {colors:Colors;member:boolean}) {
  const data = useReference<(AssignedEquipment|CatalogueEquipment)[]>(member ? '/equipment/assigned' : '/equipment/catalogue');
  const [selection,setSelection] = useState<string>();
  const selected = data.data?.find(row => row.id === selection);
  const guide:EquipmentGuide|null|undefined = selected && ('guide' in selected ? selected.guide : selected);
  return <View style={styles.stack}>
    {data.loading && <ActivityIndicator color={colors.accent}/>}
    {data.error && <Text accessibilityRole="alert" style={{color:colors.text}}>{data.error}</Text>}
    {data.data?.length === 0 && <Text style={{color:colors.text}}>No equipment assigned yet.</Text>}
    {selected ? <>
      <Choice label="Back to equipment list" colors={colors} onPress={() => setSelection(undefined)}/>
      <Text accessibilityRole="header" style={[styles.heading,{color:colors.text}]}>{selected.name}</Text>
      {'status' in selected && <Text style={{color:colors.text}}>{selected.asset_code} · {selected.status === 'service' ? 'Out for service' : selected.status}</Text>}
      {guide && <>
        <Text style={{color:colors.text}}>{guide.uses}</Text>
        {[['Set up',guide.setup],['How to use it',guide.technique],['What to watch for',guide.avoid]].map(([label,value]) =>
          <View key={label} style={styles.stack}>
            <Text style={[styles.heading,{color:colors.text}]}>{label}</Text><Text style={{color:colors.text}}>{value}</Text>
          </View>)}
        {guide.source && <Choice label="Technique reference" colors={colors} onPress={() => {if (guide.source) void Linking.openURL(guide.source);}}/>}
      </>}
      {'instructions' in selected && !!selected.instructions && <Text style={{color:colors.text}}>{selected.instructions}</Text>}
      <Text style={{color:colors.muted}}>Follow the instructions on your specific model. Ask gym staff for help with setup.</Text>
    </> : data.data?.map(row => <Choice key={row.id} label={row.name} colors={colors} onPress={() => setSelection(row.id)}/>)}
  </View>;
}

const styles = StyleSheet.create({
  stack:{gap:13},row:{flexDirection:'row',flexWrap:'wrap',gap:10},field:{gap:8,flexGrow:1,minWidth:130},
  choice:{minHeight:46,paddingHorizontal:13,paddingVertical:11,borderWidth:1,borderRadius:11,justifyContent:'center',gap:4},
  choiceLabel:{fontSize:15,lineHeight:22,fontWeight:'600'},input:{fontSize:16,lineHeight:23},
  panel:{padding:16,gap:14,borderRadius:16,borderWidth:1},
  heading:{fontSize:22,lineHeight:29,fontWeight:'700'},
  note:{fontSize:14,lineHeight:21},reading:{fontSize:17,lineHeight:24,fontWeight:'600',fontVariant:['tabular-nums']},
  nutrient:{flexBasis:'44%',flexGrow:1,padding:12,gap:5,borderRadius:12,borderWidth:1,minWidth:0},energy:{flexBasis:'100%'},
  referenceRow:{minHeight:42,flexDirection:'row',alignItems:'center',gap:9,borderTopWidth:1,paddingVertical:7},
  referenceLabel:{flex:1},dot:{width:9,height:9,borderRadius:5},
  bmiScore:{fontSize:32,lineHeight:40,fontWeight:'700',fontVariant:['tabular-nums']},
});
