import React, {useRef, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View, type ViewStyle} from 'react-native';
import {useCatalogWindow} from './CatalogWindow';
import {navigationHaptics} from '../utils/navigationHaptics';
import {ChoiceModal, useChoiceModal} from './ChoiceModal';
import {useReducedMotion, type CatalogButton} from './OnyxGlass';

export function fitBadges(widths: number[], available: number, gap: number, moreWidth: number) {
  const limit = available - 12;
  const total = widths.reduce((sum, w, i) => sum + Math.ceil(w) + (i ? gap : 0), 0);
  if (total <= limit) return widths.length;
  let used = Math.ceil(moreWidth);
  let count = 0;
  for (const w of widths) {
    used += Math.ceil(w) + gap;
    if (used > limit) break;
    count++;
  }
  return count;
}

type Props = {
  id: string; labels: string[]; render: (label: string) => React.ReactNode;
  Button: CatalogButton; style: ViewStyle; gap: number; pending?: React.ReactNode;
};

export function MetadataBadges(props: Props) {
  const {fontScale} = useCatalogWindow();
  return <MeasuredRow key={JSON.stringify([props.labels, fontScale])} {...props}/>;
}

function MeasuredRow({id, labels, render, Button, style, gap, pending}: Props) {
  const modal = useChoiceModal();
  const reduced = useReducedMotion();
  const [target, setTarget] = useState<{rating?: string; origin: {x: number; y: number}}>();
  const [focused, setFocused] = useState(false);
  function show(event?: {nativeEvent?: {pageX?: number; pageY?: number}}, rating?: string) {
    navigationHaptics.selection();
    setTarget({rating, origin: {x: event?.nativeEvent?.pageX ?? 0, y: event?.nativeEvent?.pageY ?? 0}});
    modal.show();
  }
  const [width, setWidth] = useState(0);
  const [sizes, setSizes] = useState<number[]>();
  const measurements = useRef<number[]>([]);
  // Measure actual glyphs once at the current system font scale, including
  // the widest possible count. Subsequent viewport changes need only arithmetic.
  function measure(i: number, value: number) {
    const values = measurements.current;
    values[i] = value;
    if (values.filter(Boolean).length === labels.length + 1) setSizes(values.slice());
  }
  const ready = sizes && width > 0;
  const count = ready ? fitBadges(sizes.slice(0, -1), width, gap, sizes[labels.length]) : labels.length;
  const hidden = labels.length - count;
  return <><ScrollView testID={id} horizontal scrollEnabled={false} focusable={false} showsHorizontalScrollIndicator={false}
    onLayout={event => setWidth(event.nativeEvent.layout.width)}
    style={style} contentContainerStyle={[s.row, {gap, opacity: ready || !labels.length ? 1 : 0}]}>
    {labels.slice(0, count).map((label, i) =>
      <View key={label} onLayout={sizes ? undefined : e => measure(i, e.nativeEvent.layout.width)}>
        {label.startsWith('★') ? <Button catalog focusId={id + '_rating'} accessibilityRole="button"
          accessibilityLabel={'Rating ' + label.slice(1).trim() + ' out of 10'} focusedStyle={s.ratingFocus}
          onPress={(event: any) => show(event, label)}>{render(label)}</Button> : render(label)}
      </View>)}
    {!sizes && labels.length > 0 && <View pointerEvents="none" importantForAccessibility="no-hide-descendants"
      style={s.more} onLayout={e => measure(labels.length, e.nativeEvent.layout.width)}>
      <Text style={s.text}>+{labels.length}</Text>
    </View>}
    {hidden > 0 && <Button catalog focusId={id + '_more'} accessibilityRole="button"
      accessibilityLabel={'Show all attributes, ' + hidden + ' more'} focusedStyle={s.focus} style={s.more} hitSlop={{top: 8, bottom: 8, left: 4, right: 8}}
      onPress={(event: any) => show(event)}>
      <Text style={s.text}>+{hidden}</Text>
    </Button>}
    {!labels.length && pending}
  </ScrollView>
    {modal.visible && target && <ChoiceModal control={modal} origin={target.origin} instant={reduced} cardStyle={s.surface}>
      <View style={s.header}>
        <Text accessibilityRole="header" style={s.title}>{target.rating ? 'Rating' : 'All attributes'}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" hasTVPreferredFocus
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onPress={modal.close}
          style={[s.close, focused && s.focus]}><Text style={s.title}>✕</Text></Pressable>
      </View>
      <ScrollView focusable={false} contentContainerStyle={s.chips}>
        {(target.rating ? [target.rating + ' / 10'] : labels).map(label =>
          <View key={label} style={s.more}><Text style={s.text}>{label}</Text></View>)}
      </ScrollView>
    </ChoiceModal>}
  </>;
}

const s = StyleSheet.create({
  surface: {backgroundColor: '#12141B', borderColor: '#FFFFFF24', borderWidth: StyleSheet.hairlineWidth},
  header: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12},
  title: {fontFamily: 'PlusJakartaSans-Bold', color: 'white', fontSize: 17},
  close: {width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: '#FFFFFF22', alignItems: 'center', justifyContent: 'center'},
  ratingFocus: {borderRadius: 8, backgroundColor: '#FFFFFF33'},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  row: {flexDirection: 'row', flexWrap: 'nowrap', alignItems: 'center', paddingRight: 12},
  more: {paddingHorizontal: 8, minHeight: 24, justifyContent: 'center', borderRadius: 12, borderWidth: 1,
    backgroundColor: '#FFFFFF14', borderColor: '#FFFFFF26'},
  text: {color: 'white', fontSize: 12, fontFamily: 'PlusJakartaSans-Bold', fontVariant: ['tabular-nums']},
  focus: {borderColor: '#FFFFFF'},
});
