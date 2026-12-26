import {useState} from 'react';
import type {ReactNode} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

type Palette = {panel:string;border:string;text:string;muted:string};

export function Pagination({page,size,total,colors,onPage,disabled}: {
  page:number;size:number;total:number;colors:Palette;onPage:(page:number)=>void;disabled?:boolean;
}) {
  const pages = Math.max(1,Math.ceil(total/size));
  const current = Math.min(page,pages-1);
  if (!page && pages <= 1) return null;
  return <View style={[styles.pagination,{borderColor:colors.border}]}>
    <Text accessibilityLiveRegion="polite" style={{color:colors.muted}}>
      {total ? (current*size+1)+'–'+Math.min((current+1)*size,total)+' of '+total : '0 results'}
    </Text>
    <View style={styles.controls}>
      {([-1,1] as const).map(step => {
        const unavailable = disabled || (step < 0 ? page === 0 : current >= pages-1);
        return <Pressable key={step} accessibilityRole="button" accessibilityLabel={step < 0 ? 'Previous page' : 'Next page'}
          disabled={unavailable} onPress={() => onPage(Math.max(0,Math.min(current+step,pages-1)))}
          style={[styles.button,{backgroundColor:colors.panel,borderColor:colors.border,opacity:unavailable ? .5 : 1}]}>
          <MaterialIcons name={step < 0 ? 'chevron-left' : 'chevron-right'} color={colors.text} size={22}/>
        </Pressable>;
      })}
    </View>
  </View>;
}

export function PaginatedList<T>({items,colors,children,size = 10}: {
  items:T[];colors:Palette;children:(items:T[])=>ReactNode;size?:number;
}) {
  const [page,setPage] = useState(0);
  const current = Math.min(page,Math.max(0,Math.ceil(items.length/size)-1));
  return <>{children(items.slice(current*size,(current+1)*size))}
    <Pagination page={current} size={size} total={items.length} colors={colors} onPage={setPage}/>
  </>;
}

const styles = StyleSheet.create({
  pagination:{flexDirection:'row',flexWrap:'wrap',alignItems:'center',justifyContent:'space-between',gap:8,borderTopWidth:1,paddingVertical:8},
  controls:{flexDirection:'row',gap:8},
  button:{minWidth:44,minHeight:44,borderRadius:10,borderWidth:1,alignItems:'center',justifyContent:'center'},
});
