import React from 'react';
import {Platform, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {ChoiceModal, useSheetInsets, type useChoiceModal} from './ChoiceModal';
import {SelectionCheck} from './SelectionCheck';
import {glass, type CatalogButton} from './OnyxGlass';
import {dockHeight} from './LiquidBottomBar';
import {onyxHaptics} from '../utils/onyxHaptics';

export type HomeFilters = {sort: 'newest' | 'az'; dv: boolean; collections: boolean};
export const defaultFilters: HomeFilters = {sort: 'newest', dv: false, collections: false};
export const hasFilters = ({sort, dv, collections}: HomeFilters) => sort !== 'newest' || dv || collections;

export function HomeFilterSheet({value, change, inset, Button, control, instant}: {
  value: HomeFilters; change: (next: HomeFilters) => void; inset: number; Button: CatalogButton;
  instant?: boolean; control: ReturnType<typeof useChoiceModal>;
}) {
  const {height} = useWindowDimensions();
  const safe = useSheetInsets();
  const bottom = Math.max(inset, safe.bottom) + dockHeight + 8;
  function apply(next: HomeFilters) {
    if (next.sort === value.sort && next.dv === value.dv && next.collections === value.collections) return;
    onyxHaptics.tick();
    change(next);
  }
  function pill(id: string, label: string, selected: boolean, next: HomeFilters) {
    return <Button catalog android_disableSound focusId={'filter_' + id} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{selected}} focusedStyle={glass.focus} style={[s.pill, selected && s.selected]}
      onPress={() => apply(next)}>
      <View testID={'filter_mark_' + id} pointerEvents="none" style={!selected && s.outgoingMark}>
        <SelectionCheck selected={selected} instant={instant}/>
      </View>
      <Text style={[s.option, selected && s.selectedText]}>{label}</Text>
    </Button>;
  }
  return <ChoiceModal instant={instant} control={control} floating staticContent cardStyle={[s.sheet, !Platform.isTV && {marginBottom: bottom,
    maxHeight: Math.max(112, height - bottom - Math.max(44, safe.top + 8))}]} dragHeader={<>
    <View style={s.handle}/><View style={s.header}><Text style={s.title}>Filter and sort</Text>
      <Button catalog focusId="filter_close" hasTVPreferredFocus={Platform.isTV} accessibilityRole="button" accessibilityLabel="Close filters" style={s.close}
        focusedStyle={glass.focus} onPress={control.close}><Icon name="close" size={20} color="#EEEFF4"/></Button>
    </View></>}>
    <Text style={s.section}>Sort</Text><View style={s.row}>
      {pill('newest', 'Newest', value.sort === 'newest', {...value, sort: 'newest'})}
      {pill('az', 'A–Z', value.sort === 'az', {...value, sort: 'az'})}
    </View>
    <View style={s.header}><Text style={s.section}>Filters</Text>
      {hasFilters(value) && <Button catalog android_disableSound focusId="filter_reset" accessibilityRole="button" accessibilityLabel="Reset"
        style={s.reset} focusedStyle={glass.focus} onPress={() => apply(defaultFilters)}><Text style={s.option}>Reset</Text></Button>}
    </View><View style={s.row}>
      {pill('dv', 'Dolby Vision', value.dv, {...value, dv: !value.dv})}
      {pill('collections', 'Collections', value.collections, {...value, collections: !value.collections})}
    </View>
  </ChoiceModal>;
}

const s = StyleSheet.create({
  sheet: {width: '92%', maxWidth: 448, borderRadius: 24, borderWidth: 1, borderTopWidth: 1,
    borderColor: '#FFFFFF1C', borderTopColor: 'rgba(255,255,255,0.14)'},
  handle: {alignSelf: 'center', width: 32, height: 3, borderRadius: 2, backgroundColor: '#FFFFFF44'},
  header: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 40},
  title: {fontFamily: 'PlusJakartaSans-Bold', fontSize: 18, color: '#FFFFFF'},
  close: {alignItems: 'center', justifyContent: 'center', width: 42, height: 42, borderRadius: 21},
  reset: {paddingHorizontal: 12, minHeight: 40, borderRadius: 16, justifyContent: 'center'},
  section: {fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 12, color: '#B8B9C8'},
  row: {flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 5},
  outgoingMark: {position: 'absolute', left: 0},
  pill: {minHeight: 42, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 4, justifyContent: 'center', borderRadius: 22,
    borderColor: '#FFFFFF24', borderWidth: 1, backgroundColor: '#FFFFFF09'},
  selected: {borderColor: '#FFFFFF88', backgroundColor: '#FFFFFF16'},
  option: {fontFamily: 'PlusJakartaSans-Medium', fontSize: 13, color: '#B7B8C7'},
  selectedText: {color: '#FFFFFF', fontFamily: 'PlusJakartaSans-SemiBold'},
});
