import React, {useRef, useState} from 'react';
import {Alert, ScrollView, StyleSheet, Text, View, type ViewStyle} from 'react-native';
import {useCatalogWindow} from './CatalogWindow';
import {navigationHaptics} from '../utils/navigationHaptics';
import type {CatalogButton} from './OnyxGlass';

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
  return <ScrollView testID={id} horizontal scrollEnabled={false} focusable={false} showsHorizontalScrollIndicator={false}
    onLayout={event => setWidth(event.nativeEvent.layout.width)}
    style={style} contentContainerStyle={[s.row, {gap, opacity: ready || !labels.length ? 1 : 0}]}>
    {labels.slice(0, count).map((label, i) =>
      <View key={label} onLayout={sizes ? undefined : e => measure(i, e.nativeEvent.layout.width)}>{render(label)}</View>)}
    {!sizes && labels.length > 0 && <View pointerEvents="none" importantForAccessibility="no-hide-descendants"
      style={s.more} onLayout={e => measure(labels.length, e.nativeEvent.layout.width)}>
      <Text style={s.text}>+{labels.length}</Text>
    </View>}
    {hidden > 0 && <Button catalog focusId={id + '_more'} accessibilityRole="button"
      accessibilityLabel={'Show all attributes, ' + hidden + ' more'} focusedStyle={s.focus} style={s.more} hitSlop={{top: 8, bottom: 8, left: 4, right: 8}}
      onPress={() => { navigationHaptics.selection(); Alert.alert('All attributes', labels.join('  •  ')); }}>
      <Text style={s.text}>+{hidden}</Text>
    </Button>}
    {!labels.length && pending}
  </ScrollView>;
}

const s = StyleSheet.create({
  row: {flexDirection: 'row', flexWrap: 'nowrap', alignItems: 'center', paddingRight: 12},
  more: {paddingHorizontal: 8, minHeight: 24, justifyContent: 'center', borderRadius: 12, borderWidth: 1,
    backgroundColor: '#FFFFFF14', borderColor: '#FFFFFF26'},
  text: {color: 'white', fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums']},
  focus: {borderColor: '#FFFFFF'},
});
