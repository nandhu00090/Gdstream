import React, {useMemo} from 'react';
import {Animated, Platform, StyleSheet, View} from 'react-native';
import {GlassSurface} from './GlassSurface';

export function DetailHeaderGlass({scrollY, active = false}: {scrollY: Animated.Value; active?: boolean}) {
  const opacity = useMemo(() => scrollY.interpolate({
    inputRange: [16, 48], outputRange: [0, 1], extrapolate: 'clamp',
  }), [scrollY]);
  return <View pointerEvents="none" style={StyleSheet.absoluteFill}>
    <Animated.View pointerEvents="none" testID="detail-header-glass" style={[styles.scrim, {opacity}]}>
      <GlassSurface active={active}/>
      {Platform.isTV && <View style={styles.tvShade}/>}
    </Animated.View>
  </View>;
}

const styles = StyleSheet.create({
  scrim: {...StyleSheet.absoluteFill, backgroundImage: 'linear-gradient(180deg, rgba(7,8,12,0.5), transparent)'},
  tvShade: {...StyleSheet.absoluteFill, backgroundColor: 'rgba(7,8,12,0.55)'},
});
