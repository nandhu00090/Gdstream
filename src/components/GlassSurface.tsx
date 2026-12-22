import React, {useEffect, useState} from 'react';
import {AccessibilityInfo, Platform, StyleSheet, View} from 'react-native';
import {BlurView} from '@nguyenduy1412/react-native-blur';

// A live blur samples the scrolling hierarchy every frame. During playback
// keep the existing glass tint and hairlines without a second backdrop pass.
export const LiveBackdrop = React.createContext(true);
const tint = 'rgba(10, 12, 18, 0.64)';

// A decorative sibling below the controls. The native backdrop samples earlier siblings.
export function GlassSurface({radius = 0, active = true}: {radius?: number; active?: boolean}) {
  const supported = React.useContext(LiveBackdrop) && Platform.OS === 'android' && !Platform.isTV && Number(Platform.Version) >= 31;
  const [allowBlur, setAllowBlur] = useState(false);
  useEffect(() => {
    if (!supported) return;
    let live = true;
    let revision = 0;
    const refresh = () => {
      const current = ++revision;
      Promise.all([AccessibilityInfo.isReduceTransparencyEnabled(), AccessibilityInfo.isHighTextContrastEnabled()])
        .then(([reduced, contrast]) => {
          if (live && current === revision) setAllowBlur(!reduced && !contrast);
        }).catch(() => { if (live && current === revision) setAllowBlur(false); });
    };
    const contrast = AccessibilityInfo.addEventListener('highTextContrastChanged', refresh);
    refresh();
    return () => { live = false; contrast.remove(); };
  }, [supported]);

  return <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants"
    style={[StyleSheet.absoluteFill, {overflow: 'hidden', borderRadius: radius}]}>
    {supported && active && allowBlur && <BlurView mode="backdrop" intensity={100} blurRadius={16}
      saturation={1} tintColor="transparent" syncVideo={false} borderRadius={radius} style={StyleSheet.absoluteFill}/>}
    <View style={[StyleSheet.absoluteFill, {backgroundColor: tint, borderRadius: radius,
      borderColor: 'rgba(255,255,255,0.12)', borderWidth: radius ? StyleSheet.hairlineWidth : 0,
      borderBottomWidth: StyleSheet.hairlineWidth}, radius > 0 && styles.innerRim]}/>
  </View>;
}

const styles = StyleSheet.create({
  innerRim: {boxShadow: 'inset 0px 1px 2px rgba(255,255,255,0.06), inset 0px -1px 2px rgba(0,0,0,0.2)'},
});
