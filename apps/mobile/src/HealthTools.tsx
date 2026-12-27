import {useEffect,useState} from 'react';
import {ActivityIndicator,Linking,Pressable,StyleSheet,Text,TextInput,View} from 'react-native';
import {adultBmi,adultBmiCategories,adultBmiUrl,bmiWeightComparison,portionAmount,portionLabel,portionPresets,
  portionSummary,usdaFoodUrl,validPortion} from '@formline/shared-types/health-tools';
import type {FoodDetail,FoodSearch} from '@formline/shared-types/health-tools';
import type {AssignedEquipment,CatalogueEquipment,EquipmentGuide} from '@formline/shared-types/equipment';
import {api} from './client';

type Colors = {text:string;muted:string;border:string;background:string;panel:string;accent:string};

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

function Choice({label,onPress,colors,selected,disabled}: {
  label:string;onPress:()=>void;colors:Colors;selected?:boolean;disabled?:boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{selected,disabled}} disabled={disabled} onPress={onPress}
    style={[styles.choice,{borderColor:selected ? colors.accent : colors.border,backgroundColor:colors.panel,opacity:disabled ? .5 : 1}]}>
    <Text style={{color:colors.text,fontWeight:'700'}}>{label}</Text>
  </Pressable>;
}

function Measure({label,value,onChange,colors,numeric=false}: {
  label:string;value:string;onChange:(value:string)=>void;colors:Colors;numeric?:boolean;
}) {
  return <View style={styles.stack}>
    <Text style={{color:colors.text}}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} keyboardType={numeric ? 'decimal-pad' : 'default'}
      autoCorrect={!numeric} maxLength={numeric ? 12 : 100}
      style={[styles.choice,{borderColor:colors.border,backgroundColor:colors.background,color:colors.text}]}/>
  </View>;
}

function FoodTool({colors}: {colors:Colors}) {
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
    <Choice label="Back to food list" colors={colors} onPress={() => {setSelection(undefined);setShowAll(false);}}/>
    {detail.loading && <ActivityIndicator color={colors.accent}/>}
    {detail.error && <Text accessibilityRole="alert" style={{color:colors.text}}>{detail.error}</Text>}
    {food && <>
      <Text accessibilityRole="header" style={[styles.heading,{color:colors.text}]}>{food.name}</Text>
      <Text style={{color:colors.muted}}>{food.dataset} · USDA FoodData Central</Text>
      <View style={styles.row}>{portionPresets.map(value => <Choice key={value} label={portionLabel(value)} colors={colors}
        selected={grams === value} onPress={() => setPortion(String(value))}/>)}</View>
      <Measure label="Portion weight (g)" value={portion} onChange={setPortion} colors={colors} numeric/>
      {validPortion(grams) ? <>
        {portionSummary(food,grams).map(row => <Text key={row.label} style={{color:colors.text}}>{row.label} · {row.amount}</Text>)}
        <Choice label={showAll ? 'Hide nutrient breakdown' : 'All reported nutrients'} colors={colors} onPress={() => setShowAll(!showAll)}/>
        {showAll && food.nutrients.map(row => <Text key={row.id} style={{color:colors.text}}>{row.name} · {portionAmount(row,grams)}</Text>)}
      </> : <Text style={{color:colors.text}}>Enter a portion from 0.1 to 10,000 g.</Text>}
      <Text style={{color:colors.muted}}>Select the preparation that matches what you weighed. Recipes and brands may vary.</Text>
      <Choice label="View USDA food record" colors={colors} onPress={() => {void Linking.openURL(usdaFoodUrl(food.id));}}/>
    </>}
  </View>;
  return <View style={styles.stack}>
    <Measure label="Food name" value={query} onChange={setQuery} colors={colors}/>
    <Choice label="Search foods" colors={colors} onPress={() => {setSubmitted(query.trim());setOffset(0);}}/>
    {results.loading && <ActivityIndicator color={colors.accent}/>}
    {results.error && <Text accessibilityRole="alert" style={{color:colors.text}}>{results.error}</Text>}
    {results.data?.total === 0 && <Text style={{color:colors.text}}>No matching USDA foods.</Text>}
    {results.data?.items.map(item => <Choice key={item.id} label={item.name+' · '+item.dataset} colors={colors}
      onPress={() => setSelection(item.id)}/>)}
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
    <Measure label="Height (cm)" value={height} onChange={setHeight} colors={colors} numeric/>
    <Measure label="Weight (kg)" value={weight} onChange={setWeight} colors={colors} numeric/>
    <Pressable accessibilityRole="checkbox" accessibilityState={{checked:adult}} onPress={() => setAdult(!adult)}
      style={[styles.choice,{borderColor:colors.border,backgroundColor:colors.panel}]}>
      <Text style={{color:colors.text}}>{adult ? '☑' : '☐'} I am 20 or older</Text>
    </Pressable>
    {result && <View accessibilityLiveRegion="polite" style={styles.stack}>
      <Text style={[styles.heading,{color:colors.text}]}>BMI {result.bmi.toFixed(2)} kg/m² · {result.category.label}</Text>
      <Text style={{color:colors.text}}>Healthy BMI weight range at this height is {result.minimumKg.toFixed(1)} kg to under {result.upperBoundaryKg.toFixed(1)} kg.</Text>
      <Text style={{color:colors.text}}>{bmiWeightComparison(result.relativeKg)}</Text>
    </View>}
    {adultBmiCategories.map(category => <Text key={category.label} style={{color:colors.text}}>{category.label} · {category.range}</Text>)}
    <Text style={{color:colors.muted}}>BMI is an adult screening measure. Measurements entered here stay on this device.</Text>
    <Choice label="CDC adult BMI guidance" colors={colors} onPress={() => {void Linking.openURL(adultBmiUrl);}}/>
  </View>;
}

export function HealthTools({colors}: {colors:Colors}) {
  const [bmi,setBmi] = useState(false);
  return <View style={styles.stack}>
    <View style={styles.row}>
      <Choice label="Food lookup" colors={colors} selected={!bmi} onPress={() => setBmi(false)}/>
      <Choice label="BMI calculator" colors={colors} selected={bmi} onPress={() => setBmi(true)}/>
    </View>
    {bmi ? <BmiTool colors={colors}/> : <FoodTool colors={colors}/>}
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
  stack:{gap:8},row:{flexDirection:'row',flexWrap:'wrap',gap:8},
  choice:{minHeight:42,paddingHorizontal:12,paddingVertical:10,borderWidth:1,borderRadius:9,justifyContent:'center'},
  heading:{fontSize:17,fontWeight:'700'},
});
