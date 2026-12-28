import {useState} from 'react';
import {Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import type {Exercise, WorkoutProgram, WorkoutTemplate} from '@formline/shared-types';
import {workoutCadences,workoutLevels} from '@formline/shared-types/form-options';
import type {WorkoutCadence} from '@formline/shared-types/form-options';
import {ExerciseChoices} from './ExerciseChoices';
import {api} from './client';

type Palette = {background:string;panel:string;text:string;muted:string;border:string;accent:string};
type DraftExercise = Omit<Exercise,'sets'|'reps'|'load_kg'|'minutes'> & {sets:string;reps:string;load_kg:string;minutes:string};
const blankExercise:DraftExercise = {title:'',day:1,sets:'3',reps:'10',load_kg:'0',minutes:'0',notes:''};

export default function WorkoutEditor({routine,colors,onClose,onSaved}: {
  routine:WorkoutProgram|WorkoutTemplate;colors:Palette;onClose:()=>void;onSaved:()=>void;
}) {
  const program = 'template_id' in routine ? routine : undefined;
  const [title,setTitle] = useState(routine.title);
  const [focus,setFocus] = useState(routine.focus);
  const [level,setLevel] = useState(routine.level);
  const [notes,setNotes] = useState(routine.notes);
  const [ends,setEnds] = useState(program?.ends_on ?? '');
  const [cadence,setCadence] = useState(routine.cadence ?? 'daily');
  const [exercises,setExercises] = useState<DraftExercise[]>(() => routine.exercises.map(item => ({
    ...item,sets:String(item.sets),reps:String(item.reps),minutes:String(item.minutes),load_kg:String(item.load_kg),
  })));
  const [error,setError] = useState('');
  const [saving,setSaving] = useState(false);
  const [selectedDay,setSelectedDay] = useState(1);
  const [moving,setMoving] = useState<number>();
  const cycle = workoutCadences[cadence];
  const day = Math.min(selectedDay,cycle.days);
  const visible = exercises.map((item,index) => ({item,index})).filter(({item}) => (item.day ?? 1) === day);
  const overflow = exercises.filter(item => (item.day ?? 1) > cycle.days).length;
  const dayCounts = Array.from({length:cycle.days},(_,index) => exercises.filter(item => (item.day ?? 1) === index+1).length);
  function update(index:number,fields:Partial<DraftExercise>) {
    setExercises(items => items.map((item,i) => i === index ? {...item,...fields} : item));
  }
  function field(label:string,value:string,onChange:(value:string)=>void,numeric = false) {
    return <View key={label} style={styles.field}>
      <Text style={{color:colors.muted}}>{label}</Text>
      <TextInput accessibilityLabel={label} style={[styles.input,{color:colors.text,borderColor:colors.border}]}
        keyboardType={numeric ? 'decimal-pad' : 'default'} value={value} onChangeText={onChange}/>
    </View>;
  }
  function chip(label:string,onPress:()=>void,selected = false,disabled = false,key = label) {
    return <Pressable key={key} accessibilityRole="button" accessibilityState={{selected}} onPress={onPress} disabled={disabled}
      style={[styles.chip,{backgroundColor:selected ? colors.accent : colors.panel,borderColor:colors.border,opacity:disabled ? .5 : 1}]}>
      <Text style={{color:selected ? '#17200e' : colors.text,fontWeight:'700'}}>{label}</Text>
    </Pressable>;
  }
  async function save() {
    setSaving(true);
    setError('');
    try {
      const payload = {title,focus,level,notes,cadence,version:routine.version ?? 0,exercises:exercises.map(item => ({
        ...item,sets:Number(item.sets),reps:Number(item.reps),minutes:Number(item.minutes),load_kg:Number(item.load_kg.replace(',','.')),
      }))};
      if (program) await api.put('/workouts/programs/'+program.id,{...payload,ends_on:ends.trim() || null});
      else await api.put('/workouts/templates/'+routine.id,payload);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save the workout.');
      return;
    } finally {
      setSaving(false);
    }
    onSaved();
  }
  const heading = program ? 'Edit assigned workout' : 'Edit workout template';
  function label(value:string) {return <Text style={{color:colors.muted}}>{value}</Text>;}
  return <Modal visible onRequestClose={() => {if (!saving) onClose();}} animationType="slide">
    <SafeAreaView style={[styles.screen,{backgroundColor:colors.background}]}>
      <View style={[styles.toolbar,{borderColor:colors.border}]}>
        <Text accessibilityRole="header" style={[styles.heading,{color:colors.text}]}>{heading}</Text>
        {chip('Cancel',onClose,false,saving)}
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
        {program ? label('Changes apply to upcoming sessions and preserve completed workouts.') :
          routine.built_in ? label('Save a version of this starter template for your gym.') : null}
        {field('Workout name',title,setTitle)}
        {field('Focus',focus,setFocus)}
        {label('Level')}
        <View style={styles.row}>{[...new Set([...workoutLevels,level])].map(value => chip(value,() => setLevel(value),value === level))}</View>
        {field('Trainer instructions',notes,setNotes)}
        {program && field('End date (YYYY-MM-DD)',ends,setEnds)}
        {label('Schedule')}
        <View style={styles.row}>{(Object.keys(workoutCadences) as WorkoutCadence[]).map(option =>
          chip(workoutCadences[option].label,() => {setCadence(option);setMoving(undefined);},cadence === option))}</View>
        {label(cycle.description)}
        {overflow > 0 && <>{label(`${overflow} ${overflow === 1 ? 'exercise falls' : 'exercises fall'} outside this schedule.`)}
          {chip(`Move to day ${day}`,() => setExercises(items => items.map(item => (item.day ?? 1) > cycle.days ? {...item,day} : item)),false,visible.length+overflow > 20)}</>}
        {cycle.days > 1 && <ScrollView horizontal contentContainerStyle={styles.dayStrip} showsHorizontalScrollIndicator>
          {dayCounts.map((count,index) => {
            const number = index+1;
            return chip(`Day ${number}${count ? '' : ' · Rest'}`,() => {setSelectedDay(number);setMoving(undefined);},day === number);
          })}
        </ScrollView>}
        {label(cycle.days > 1 ? `Day ${day} exercises` : 'Daily exercises')}
        {!visible.length && label('Rest day. Add an exercise to schedule training.')}
        {visible.map(({item,index},position) => <View key={index} style={[styles.exercise,{borderColor:colors.border,backgroundColor:colors.panel}]}>
          {field('Exercise '+(position+1)+' name',item.title,value => update(index,{title:value}))}
          <ExerciseChoices value={item.title} colors={colors} onSelect={value => update(index,{title:value})}/>
          <View style={styles.row}>
            {(['sets','reps','minutes','load_kg'] as const).map((key,i) => field(['Sets','Reps','Minutes','Load (kg)'][i],
              item[key],value => update(index,{[key]:value}),true))}
          </View>
          {field('Exercise notes',item.notes,value => update(index,{notes:value}))}
          <View style={styles.row}>
            {cycle.days > 1 && chip(moving === index ? 'Cancel move' : 'Move exercise',() => setMoving(moving === index ? undefined : index))}
            {exercises.length > 1 && chip('Remove exercise',() => {setMoving(undefined);setExercises(items => items.filter((_,i) => i !== index));})}
          </View>
          {moving === index && <ScrollView horizontal contentContainerStyle={styles.dayStrip}>
            {dayCounts.map((count,i) => chip(`Move to day ${i+1}`,() => {
              update(index,{day:i+1});
              setSelectedDay(i+1);
              setMoving(undefined);
            },false,i+1 === day || count >= 20))}
          </ScrollView>}
        </View>)}
        {error !== '' && <Text accessibilityRole="alert" style={{color:colors.text}}>{error}</Text>}
        <View style={styles.row}>
          {chip('Add exercise',() => setExercises(items => [...items,{...blankExercise,day}]),false,exercises.length >= 112 || visible.length >= 20)}
          {chip(saving ? 'Saving…' : 'Save workout',() => void save(),true,saving || !!overflow || !exercises.length || !title.trim() || exercises.some(item => !item.title.trim()))}
        </View>
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}

const styles = StyleSheet.create({
  screen:{flex:1},
  toolbar:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:10,padding:14,borderBottomWidth:1},
  heading:{fontSize:20,fontWeight:'700',flexShrink:1},
  body:{padding:18,gap:16},
  row:{flexDirection:'row',flexWrap:'wrap',gap:8},
  dayStrip:{gap:8,paddingBottom:8},
  field:{gap:5,flexGrow:1},
  input:{paddingHorizontal:10,paddingVertical:8,minHeight:44,borderWidth:1,borderRadius:8},
  chip:{paddingHorizontal:12,minHeight:44,borderWidth:1,borderRadius:10,justifyContent:'center',alignItems:'center'},
  exercise:{padding:12,borderWidth:1,borderRadius:12,gap:8},
});
