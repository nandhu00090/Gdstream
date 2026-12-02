import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {brandType, Gemstone} from './OnyxLogo';

export const OnyxHeaderBrand = React.memo(function OnyxHeaderBrand() {
  return <View style={styles.lockup}>
    <Gemstone size={28} />
    <Text allowFontScaling={false} style={[brandType.bold, styles.word]}>NYX</Text>
  </View>;
});

const styles = StyleSheet.create({
  lockup: {height: 40, flexDirection: 'row', direction: 'ltr', alignItems: 'center', gap: 5},
  word: {fontSize: 22, includeFontPadding: false, letterSpacing: 1.4, color: '#FAF7F8'},
});
