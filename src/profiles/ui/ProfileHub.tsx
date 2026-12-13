import React, {useEffect, useRef, useState} from 'react';
import {Animated, NativeModules, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {homeHeaderTop} from '../../components/OnyxHeaderBrand';
import {DetailHeaderGlass} from '../../components/DetailHeaderGlass';
import type {StudioPage} from '../../components/StudioDiagnostics';
import {checkTranscoderHealth, loadTranscoderSettings, saveTranscoderSettings,
  defaultTranscoder, type TranscoderSettings} from '../../services/cloudTranscoder';
import {navigationHaptics} from '../../utils/navigationHaptics';
import {MAX_PROFILES, type Profile} from '../profileModel';
import {useProfiles} from '../ProfileContext';
import {Portrait, theme} from './ProfileControls';
import type {ProfileNavigation} from './ProfileExperience';
import {ProfileOverlay} from './ProfileOverlay';
import type {AvatarRef} from './ProfileSwitchTransition';

type Props = {
  debugModeEnabled: boolean; disableDebug: () => void; nav: ProfileNavigation; version: string;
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

function HeaderAction({back, press}: {back?: boolean; press: () => void}) {
  const [focused, setFocused] = useState(false);
  return <Pressable accessibilityLabel={back ? 'Back' : 'Manage'} accessibilityRole="button"
    focusable hasTVPreferredFocus={!!back && Platform.isTV}
    onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
    onPress={() => { navigationHaptics.selection(); press(); }}
    style={({pressed}) => [s.headerAction, focused && s.focused, pressed && s.pressed]}>
    {back ? <Icon name="arrow-back" size={23} color="#FFFFFF"/> : <Text style={s.manage}>Manage</Text>}
  </Pressable>;
}

function Row({label, subtitle, icon, press, checked}: {
  label: string; subtitle: string; icon: string; press?: () => void; checked?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const toggle = checked !== undefined;
  return <Pressable accessibilityRole={toggle ? 'switch' : 'button'} accessibilityLabel={label}
    accessibilityHint={subtitle} accessibilityState={{checked, disabled: !press}} disabled={!press} focusable={!!press}
    onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
    onPress={() => { navigationHaptics.selection(); press?.(); }}
    style={({pressed}) => [s.row, focused && s.focused, pressed && s.pressed, !press && {opacity: .65}]}>
    <Icon name={icon} color={focused ? '#FFFFFF' : '#C9CBD5'} size={22}/>
    <View style={s.copy}>
      <Text style={s.text}>{label}</Text>
      <Text style={s.subtitle}>{subtitle}</Text>
    </View>
    {toggle ? <View style={[s.track, checked && s.on]}><View style={[s.knob, checked && s.checked]}/></View>
      : <Icon name="chevron-right" color={focused ? '#FFFFFF' : '#888C9C'} size={21}/>}
  </Pressable>;
}

export function CloudSettings() {
  const [settings, setSettings] = useState<TranscoderSettings>();
  const [focused, setFocused] = useState('');
  const [status, setStatus] = useState('');
  const [checking, setChecking] = useState(false);
  const revision = useRef(0);
  useEffect(() => {
    let live = true;
    loadTranscoderSettings().then(value => { if (live) setSettings(value); }).catch(() => {
      if (live) {
        setSettings(defaultTranscoder);
        setStatus('Couldn’t load cloud settings.');
      }
    });
    return () => { live = false; revision.current++; };
  }, []);

  const edit = (change: Partial<TranscoderSettings>) => {
    if (!settings) return;
    const next = {...settings, ...change};
    const id = ++revision.current;
    setSettings(next);
    setStatus('');
    setChecking(false);
    void saveTranscoderSettings(next).catch(() => {
      if (id === revision.current) setStatus('Couldn’t save cloud settings.');
    });
  };
  const test = async () => {
    if (!settings || checking) return;
    const id = ++revision.current;
    setChecking(true);
    setStatus('');
    try {
      const result = await checkTranscoderHealth(settings.baseUrl, settings.apiKey);
      if (id === revision.current) setStatus('Connected • ' +
        (result.nvenc ? 'GPU NVENC' : result.mode === 'gpu' ? 'CPU fallback' : 'CPU Mode'));
    } catch (err) {
      if (id === revision.current) setStatus(err instanceof Error ? err.message : 'Connection failed.');
    } finally {
      if (id === revision.current) setChecking(false);
    }
  };

  return <View style={s.group}>
    <Text style={s.section} accessibilityRole="header">Cloud Transcoder (Beta)</Text>
    <Row icon="cloud-queue" label="Enable Cloud Transcoder" checked={settings?.enabled ?? false}
      subtitle="Choose a lower quality in the player. Only use a server you trust with your media links."
      press={settings && (() => edit({enabled: !settings.enabled}))}/>
    {settings && <>
      {(['baseUrl', 'apiKey'] as const).map(field => {
        const label = field === 'baseUrl' ? 'Transcoder Base URL' : 'API Key';
        return <View key={field} style={s.field}>
          <Text style={s.subtitle}>{label}</Text>
          <TextInput accessibilityLabel={label} value={settings[field]} autoCapitalize="none"
            autoCorrect={false} autoComplete="off" secureTextEntry={field === 'apiKey'}
            keyboardType={field === 'baseUrl' ? 'url' : 'default'}
            onFocus={() => setFocused(field)} onBlur={() => setFocused('')}
            style={[s.input, focused === field && s.focused]}
            onChangeText={value => edit(field === 'baseUrl' ? {baseUrl: value, apiKey: ''} : {apiKey: value})}/>
        </View>;
      })}
      <Row icon="network-check" label="Test Connection" subtitle={checking ? 'Connecting…' : 'Check server availability'}
        press={checking ? undefined : test}/>
    </>}
    {!!status && <Text accessibilityLiveRegion="polite" style={s.subtitle}>{status}</Text>}
  </View>;
}

export function ProfileHub({debugModeEnabled, disableDebug, nav, version, close, show, check, refresh}: Props) {
  const {profiles, activeProfile, rememberLastProfile, store} = useProfiles();
  const {bottom} = useSafeAreaInsets();
  const scroll = useRef(new Animated.Value(0)).current;
  const [logoutFocused, setLogoutFocused] = useState(false);
  const [error, setError] = useState(false);
  const [installed, setInstalled] = useState('');
  useEffect(() => {
    let live = true;
    NativeModules.AppUpdater?.getInstalledVersion?.().then(({versionName, versionCode}: {
      versionName: string; versionCode: number;
    }) => {
      if (live && versionName && versionCode) setInstalled(versionName + ' (' + versionCode + ')');
    }).catch(() => {}); // Retain the version already available to the updater.
    return () => { live = false; };
  }, []);
  return <ProfileOverlay close={close} underSystemBars>
    <View testID="profile-hub" style={s.page}>
      <Animated.ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[s.body, !Platform.isTV && {paddingBottom: Math.max(72, bottom + 24)}]} scrollEventThrottle={16}
        onScroll={Animated.event([{nativeEvent: {contentOffset: {y: scroll}}}], {useNativeDriver: true})}>
        <Text style={s.section} accessibilityRole="header">Profiles</Text>
        <ScrollView horizontal style={s.rail} showsHorizontalScrollIndicator={false} contentContainerStyle={s.profiles}>
          {profiles.map(p => <Medal key={p.id} profile={p} active={p.id === activeProfile?.id}
            hidden={nav.isolatedId === p.id} press={source => {
              if (p.id === activeProfile?.id) { navigationHaptics.selection(); close(); }
              else nav.switchProfile(p, source, close);
            }}/>)}
          {profiles.length < MAX_PROFILES && <Medal press={() => { navigationHaptics.selection(); close(); nav.addProfile(); }}/>}
        </ScrollView>
        <View style={s.group}>
          <Text style={s.section} accessibilityRole="header">Preferences</Text>
          <Row icon="person-outline" label="Remember last profile on launch" subtitle="Skip profile picker when opening Onyx"
            checked={rememberLastProfile} press={() => {
              setError(false);
              void store.setRememberLastProfile(!rememberLastProfile).catch(() => setError(true));
            }}/>
          {error && <Text accessibilityLiveRegion="polite" style={s.subtitle}>Couldn’t save this setting.</Text>}
        </View>
        <View style={s.group}>
          <Text style={s.section} accessibilityRole="header">Library &amp; System</Text>
          <Row icon="sync" label="Sync Catalog" subtitle="Refresh movies &amp; series from Drive" press={refresh}/>
          <Row icon="devices" label="Device &amp; Display Specs" subtitle="Dolby Vision, HDR10 &amp; hardware decoders"
            press={() => show('specs')}/>
          <Row icon="system-update" label="Check for Updates" subtitle="Check for the latest Onyx release" press={check}/>
        </View>
        <CloudSettings/>
        {debugModeEnabled && <View style={s.group}>
          <Text style={s.section} accessibilityRole="header">Developer</Text>
          <Row icon="terminal" label="Debug Logs" subtitle="View, copy &amp; save logs to Download/Gdstream" press={() => show('logs')}/>
          <Row icon="bug-report" label="Disable Debug Mode" subtitle="Stop saving logs and hide developer tools" press={disableDebug}/>
        </View>}
        <View style={s.footer}>
          <Pressable accessibilityRole="button" accessibilityLabel="Log Out" focusable
            onFocus={() => setLogoutFocused(true)} onBlur={() => setLogoutFocused(false)}
            onPress={() => { navigationHaptics.selection(); show('logout'); }}
            style={({pressed}) => [s.logout, logoutFocused && s.focused, pressed && s.pressed]}>
            <Icon name="logout" color="#F6F6FA" size={21}/><Text style={s.text}>Log Out</Text>
          </Pressable>
          <Text style={s.version}>{'Version: ' + (installed || version || '—')}</Text>
        </View>
      </Animated.ScrollView>
      <View style={s.header}>
        <DetailHeaderGlass scrollY={scroll} active/>
        <HeaderAction back press={close}/>
        <Text style={s.heading} numberOfLines={1} adjustsFontSizeToFit>Profile &amp; Settings</Text>
        <HeaderAction press={() => { close(); nav.openProfiles(true); }}/>
      </View>
    </View>
  </ProfileOverlay>;
}

const s = StyleSheet.create({
  page: {flex: 1, backgroundColor: '#07080C'},
  header: {position: 'absolute', top: 0, left: 0, right: 0, paddingTop: homeHeaderTop, paddingHorizontal: 10,
    paddingBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 6},
  headerAction: {height: 44, minWidth: 44, paddingHorizontal: 9, alignItems: 'center', justifyContent: 'center', borderRadius: 22},
  manage: {fontFamily: theme.bold, fontSize: 14, color: '#FFFFFF'},
  body: {width: '100%', maxWidth: 760, alignSelf: 'center', paddingHorizontal: 20, paddingTop: homeHeaderTop + 72,
    paddingBottom: 32, flexGrow: 1},
  heading: {color: '#FFFFFF', fontFamily: theme.bold, fontSize: 20, flex: 1},
  section: {color: '#9498AA', fontFamily: theme.bold, fontSize: 13, letterSpacing: .4, marginBottom: 7},
  group: {borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.08)', paddingTop: 21, paddingBottom: 15},
  field: {gap: 6, marginTop: 12},
  input: {backgroundColor: '#FFFFFF0C', borderRadius: 12, borderWidth: 1, borderColor: '#FFFFFF1A',
    minHeight: 48, color: '#FFFFFF', paddingHorizontal: 14, fontFamily: theme.font},
  rail: {flexGrow: 0, flexShrink: 0},
  profiles: {gap: 10, paddingTop: 7, paddingBottom: 24},
  medal: {width: 86, alignItems: 'center', gap: 8},
  name: {fontSize: 13, fontFamily: theme.font, color: theme.silver},
  circle: {width: 76, height: 76, borderRadius: 38, borderWidth: 1, borderColor: '#FFFFFF32', alignItems: 'center', justifyContent: 'center'},
  add: {borderStyle: 'dashed', backgroundColor: '#FFFFFF0B'},
  badge: {position: 'absolute', bottom: 1, right: 0, borderRadius: 12, backgroundColor: '#232530', width: 23, height: 23,
    alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#FFFFFF90'},
  active: {backgroundColor: '#BB1741'},
  row: {flexDirection: 'row', alignItems: 'center', minHeight: 70, gap: 15, paddingVertical: 13, paddingHorizontal: 5, borderRadius: 12},
  copy: {flex: 1, gap: 4},
  text: {color: '#FFFFFF', fontSize: 15, fontFamily: theme.bold},
  subtitle: {fontSize: 12.5, lineHeight: 18, color: '#9EA1B0', fontFamily: theme.font},
  track: {width: 40, height: 23, borderRadius: 12, padding: 3, backgroundColor: '#383A47'},
  on: {backgroundColor: '#FFFFFF', alignItems: 'flex-end'},
  knob: {width: 17, height: 17, borderRadius: 9, backgroundColor: '#E5E6EF'},
  checked: {backgroundColor: '#12141B'},
  footer: {marginTop: 'auto', paddingTop: 24, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.08)',
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10},
  logout: {flexDirection: 'row', alignItems: 'center', minHeight: 46, paddingHorizontal: 5, gap: 11, borderRadius: 12},
  version: {color: '#9295A4', fontFamily: theme.font, fontSize: 12, textAlign: 'right', flexShrink: 1, fontVariant: ['tabular-nums']},
  pressed: {opacity: .7, backgroundColor: '#FFFFFF0D', transform: [{scale: .98}]},
  focused: {outlineColor: '#FFFFFF', outlineWidth: 2, backgroundColor: '#FFFFFF15'},
});
