import {useState} from 'react';
import {Pressable,ScrollView,StyleSheet,Text,TextInput,View} from 'react-native';
import {exerciseNames} from '@formline/shared-types/form-options';

export function ExerciseChoices({value,onSelect,colors}: {
  value:string;onSelect:(value:string)=>void;colors:{background:string;panel:string;text:string;border:string;accent:string};
}) {
  const [open,setOpen] = useState(false);
  const [search,setSearch] = useState('');
  const options = exerciseNames.filter(name => name.toLowerCase().includes(search.trim().toLowerCase()));
  return <View style={styles.group}>
    <Pressable accessibilityRole="button" accessibilityState={{expanded:open}} onPress={() => setOpen(!open)}
      style={[styles.option,{borderColor:colors.border,backgroundColor:colors.panel}]}>
      <Text style={{color:colors.text}}>{open ? 'Hide exercise list' : 'Choose an exercise'}</Text>
    </Pressable>
    {open && <>
      <TextInput accessibilityLabel="Search exercise list" value={search} onChangeText={setSearch} maxLength={120}
        style={[styles.option,{borderColor:colors.border,backgroundColor:colors.background,color:colors.text}]}/>
      <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" style={styles.results}>
        {options.map(name => <Pressable accessibilityRole="radio" accessibilityState={{checked:value === name}} key={name}
          style={[styles.option,{borderColor:value === name ? colors.accent : colors.border,backgroundColor:colors.panel}]}
          onPress={() => {onSelect(name);setOpen(false);setSearch('');}}>
          <Text style={{color:colors.text}}>{name}</Text>
        </Pressable>)}
        {!options.length && <Text style={{color:colors.text}}>No matching exercises</Text>}
      </ScrollView>
    </>}
  </View>;
}

const styles = StyleSheet.create({
  group:{gap:6},results:{maxHeight:220},option:{padding:10,minHeight:42,borderWidth:1,borderRadius:8},
});
