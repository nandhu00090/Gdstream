import React from 'react';
import {StyleSheet, View, useWindowDimensions} from 'react-native';
import {CatalogArtMotion, ShimmerBlock} from '../../components/ObsidianShimmer';

export function ProfileSkeleton() {
  const {width} = useWindowDimensions();
  const size = Math.max(68, Math.min(104, (width - 60) / 3 - 20));
  return <View testID="profile-hydration" pointerEvents="none" accessible accessibilityRole="progressbar"
    accessibilityLabel="Loading profiles" style={s.page}>
    <CatalogArtMotion active>
      <ShimmerBlock style={s.heading}/>
      <View style={s.tiles}>
        {[0, 1, 2].map(index => <View key={index} style={s.tile}>
          <ShimmerBlock testID="profile-avatar-skeleton" style={{width: size, height: size, borderRadius: size / 2}}/>
          <ShimmerBlock style={{width: size * .65, height: 12}}/>
        </View>)}
      </View>
    </CatalogArtMotion>
  </View>;
}

const s = StyleSheet.create({
  page: {...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', paddingTop: 30},
  heading: {width: 202, height: 24, marginBottom: 30},
  tiles: {flexDirection: 'row', gap: 20},
  tile: {alignItems: 'center', gap: 12},
});
