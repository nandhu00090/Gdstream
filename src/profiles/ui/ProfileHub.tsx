import React, {useRef, useState} from 'react';
import {Animated, Platform, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {homeHeaderTop} from '../../components/OnyxHeaderBrand';
import {DetailHeaderGlass} from '../../components/DetailHeaderGlass';
import {StartupSound, type StudioPage} from '../../components/StudioDiagnostics';
import {navigationHaptics} from '../../utils/navigationHaptics';
import {MAX_PROFILES, type Profile} from '../profileModel';
import {useProfiles} from '../ProfileContext';
import {ActiveProfileCard} from './ActiveProfileCard';
import {Action, Portrait, theme} from './ProfileControls';
import type {ProfileNavigation} from './ProfileExperience';
import {ProfileOverlay} from './ProfileOverlay';
import type {AvatarRef} from './ProfileSwitchTransition';

type Props = {
  uid: string; idToken?: string; nav: ProfileNavigation; version: string;
  close: () => void; refresh: () => void; check?: () => void; show: (page: StudioPage) => void;
};

function Medal({profile, active, hidden, press}: {
  profile?: Profile; active?: boolean; hidden?: boolean; press: (source: AvatarRef) => void;
}) {
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  const [focused, setFocused] = useState(false);
  const label = profile?.name ?? 'Add Profile';
  return <Pressable focusable accessibilityRole="button" accessibilityLabel={label}
    accessibilityState={{selected: !!active}} accessibilityHint={profile?.pinHash ? 'PIN protected' : undefined}
    onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onPress={() => press(ref)}
    style={({pressed}) => [s.medal, pressed && {opacity: .8, transform: [{scale: .95}]}]}>
    <View style={[s.circle, !profile && s.add, focused && s.focused, hidden && {opacity: 0}]}>
      {profile ? <View ref={ref} collapsable={false} testID={'hub-avatar-' + profile.id}>
        <Portrait id={profile.avatarId} size={68}/>
      </View> : <Icon name="add" size={26} color="#FFFFFF"/>}
      {(active || profile?.pinHash) && <View style={[s.badge, active && s.active]}>
        <Icon name={active ? 'check' : 'lock'} color="#FFF" size={13}/>
      </View>}
    </View>
    <Text style={s.name} numberOfLines={1}>{profile ? label : 'Add'}</Text>
  </Pressable>;
}

function Row({label, icon, press, badge, danger}: {
  label: string; icon: string; press?: () => void; badge?: string; danger?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const color = danger ? '#FFABBB' : '#F5F6FA';
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={!press} focusable={!!press}
    onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
    onPress={() => { navigationHaptics.selection(); press?.(); }}
    style={({pressed}) => [s.row, focused && s.focused, (pressed || !press) && {opacity: .65}]}>
    <Icon name={icon} color={color} size={20}/>
    <Text style={[s.text, {color}]}>{label}</Text>
    {!!badge && <Text style={s.version}>{badge}</Text>}
    <Icon name="chevron-right" color="#989BAA" size={19}/>
  </Pressable>;
}

export function ProfileHub({uid, idToken, nav, version, close, show, check, refresh}: Props) {
  const {profiles, activeProfile} = useProfiles();
  const {bottom} = useSafeAreaInsets();
  const scroll = useRef(new Animated.Value(0)).current;
  const open = (manage: boolean) => { close(); nav.openProfiles(manage); };
  return <ProfileOverlay close={close} underSystemBars>
    <View testID="profile-hub" style={s.page}>
      <Animated.ScrollView contentContainerStyle={[s.body, !Platform.isTV && {paddingBottom: Math.max(72, bottom + 24)}]} scrollEventThrottle={16}
        onScroll={Animated.event([{nativeEvent: {contentOffset: {y: scroll}}}], {useNativeDriver: true})}>
        <View style={s.headingRow}>
          <Text style={s.heading} accessibilityRole="header">Profiles</Text>
          <Action label="Manage" compact icon="edit" press={() => { navigationHaptics.selection(); open(true); }}/>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.profiles}>
          {profiles.map(p => <Medal key={p.id} profile={p} active={p.id === activeProfile?.id}
            hidden={nav.isolatedId === p.id} press={source => {
              if (p.id === activeProfile?.id) { navigationHaptics.selection(); close(); }
              else nav.switchProfile(p, source, close);
            }}/>)}
          {profiles.length < MAX_PROFILES && <Medal press={() => { navigationHaptics.selection(); close(); nav.addProfile(); }}/>}
        </ScrollView>
        <ActiveProfileCard uid={uid} idToken={idToken} open={open} compact/>
        <Text style={s.section} accessibilityRole="header">App &amp; Experience</Text>
        <StartupSound/>
        <Row icon="sync" label="Sync / Refresh Catalog" press={refresh}/>
        <Text style={s.section} accessibilityRole="header">System &amp; Diagnostics</Text>
        <Row icon="devices" label="Device & Display Specs" press={() => show('specs')}/>
        <Row icon="terminal" label="Debug Logs" press={() => show('logs')}/>
        <Row icon="system-update" label="Check for Updates" badge={version && 'v' + version} press={check}/>
        <Text style={s.section} accessibilityRole="header">Session</Text>
        <Row icon="logout" label="Log Out" danger press={() => show('logout')}/>
      </Animated.ScrollView>
      <View style={s.header}>
        <DetailHeaderGlass scrollY={scroll} active/>
        <Action label="Back" preferred compact icon="arrow-back" press={close}/>
        <Text style={s.heading} numberOfLines={1} adjustsFontSizeToFit>Profile &amp; Settings</Text>
      </View>
    </View>
  </ProfileOverlay>;
}

const s = StyleSheet.create({
  page: {flex: 1, backgroundColor: '#07080C', backgroundImage: 'radial-gradient(ellipse at 40% 0%, rgba(155,33,61,0.19), transparent 44%)'},
  header: {position: 'absolute', top: 0, left: 0, right: 0, paddingTop: homeHeaderTop, paddingHorizontal: 18,
    paddingBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 14},
  body: {width: '100%', maxWidth: 760, alignSelf: 'center', paddingHorizontal: 18, paddingTop: homeHeaderTop + 66,
    paddingBottom: Platform.isTV ? 32 : 72, gap: 8},
  headingRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  heading: {color: '#FFFFFF', fontFamily: theme.bold, fontSize: 20, flexShrink: 1},
  section: {color: '#D9DBE5', fontFamily: theme.bold, fontSize: 15, marginTop: 16, marginBottom: 3},
  profiles: {gap: 8, paddingVertical: 8},
  medal: {width: 86, alignItems: 'center', gap: 8},
  name: {fontSize: 13, fontFamily: theme.font, color: theme.silver},
  circle: {width: 76, height: 76, borderRadius: 38, borderWidth: 1, borderColor: '#FFFFFF32', alignItems: 'center', justifyContent: 'center'},
  add: {borderStyle: 'dashed', backgroundColor: '#FFFFFF0B'},
  badge: {position: 'absolute', bottom: 1, right: 0, borderRadius: 12, backgroundColor: '#232530', width: 23, height: 23,
    alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#FFFFFF90'},
  active: {backgroundColor: '#BB1741'},
  row: {backgroundColor: '#FFFFFF0C', borderRadius: 16, borderWidth: 1, borderColor: '#FFFFFF18',
    paddingHorizontal: 15, paddingVertical: 15, flexDirection: 'row', alignItems: 'center', gap: 12},
  text: {flex: 1, fontSize: 14, fontFamily: theme.font},
  version: {color: '#CFD2DF', fontFamily: theme.font, backgroundColor: '#FFFFFF12', borderRadius: 9, fontSize: 12,
    fontVariant: ['tabular-nums'], paddingVertical: 4, paddingHorizontal: 9},
  focused: {borderColor: '#FFFFFF', backgroundColor: '#FFFFFF19'},
});
