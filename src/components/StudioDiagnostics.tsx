import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {Animated, Easing, FlatList, NativeModules, Platform, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type {DeviceHdrCaps} from '../../hdrRouting';
import {previewIntroSound, readStartupSoundEnabled, setStartupSoundEnabled} from '../startupSound';
import {ChoiceModal, type useChoiceModal} from './ChoiceModal';

export type StudioPage = 'logs' | 'specs' | 'logout' | 'exit';

const border = 'rgba(255,255,255,0.08)';
const emerald = '#83DDB1';

type ActionProps = {
  focusId: string; label: string; onPress: () => void; icon?: string; text?: string;
  tone?: 'destructive' | 'destructivePrimary' | 'primary' | 'success'; preferred?: boolean; pill?: boolean;
};

function Action({focusId, label, onPress, icon, text, tone, preferred, pill}: ActionProps) {
  const [focused, setFocused] = useState(false);
  const color = tone === 'success' ? emerald : tone === 'destructive' ? '#FFACB5' : tone === 'primary' ? (pill ? '#08080B' : '#101218') : '#F0F1F5';
  return <Pressable nativeID={focusId} accessibilityRole="button" accessibilityLabel={label}
    focusable hasTVPreferredFocus={Platform.isTV && preferred}
    onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onPress={onPress}
    style={({pressed}) => [styles.action, tone === 'destructive' && styles.destructive, tone === 'destructivePrimary' && styles.destructivePrimary,
      tone === 'primary' && styles.primary,
      pill && styles.exitButton, pill && tone === 'primary' && styles.exitPrimary,
      focused && (pill ? styles.pillFocus : styles.focus), pressed && styles.dimmed]}>
    {icon && <Icon name={icon} size={19} color={color} />}
    {text && <Text accessibilityLiveRegion={tone === 'success' ? 'polite' : 'none'} style={[styles.actionText, pill && styles.exitButtonText, {color}]}>{text}</Text>}
  </Pressable>;
}

function LogLine({line}: {line: string}) {
  const parts = /^(\[\d{4}-\d\d-\d\d [\d:.]+\]\s*)?(\[[\w.-]+\])\s?(.*)$/.exec(line);
  if (!parts) return <Text selectable style={styles.line}>{line}</Text>;
  const [, stamp, tag, message] = parts;
  const color = /ERR|FAIL|CRASH/i.test(tag) ? '#F1A5AE' : /WARN/i.test(tag) ? '#E0C18E' : '#9FC5D8';
  return <Text selectable style={styles.line}>{stamp && <Text style={styles.timestamp}>{stamp}</Text>}
    <Text style={{color}}>{tag}</Text>{message ? ' ' + message : ''}</Text>;
}

function StartupSound() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [focused, setFocused] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const mounted = useRef(false);
  const writing = useRef(false);
  const thumb = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    mounted.current = true;
    void readStartupSoundEnabled().then(value => {
      if (mounted.current) {
        thumb.setValue(value ? 1 : 0);
        setEnabled(value);
      }
    });
    return () => { mounted.current = false; thumb.stopAnimation(); };
  }, [thumb]);

  async function toggle() {
    if (enabled === null || writing.current) return;
    const next = !enabled;
    writing.current = true;
    setSaveFailed(false);
    setEnabled(next);
    Animated.timing(thumb, {toValue: next ? 1 : 0, duration: 150, useNativeDriver: true}).start();
    try {
      await setStartupSoundEnabled(next);
    } catch {
      if (mounted.current) {
        thumb.setValue(enabled ? 1 : 0);
        setEnabled(enabled);
        setSaveFailed(true);
      }
    } finally {
      writing.current = false;
    }
  }

  return <View style={[styles.inset, styles.soundCard]}>
    <View style={styles.soundRow}>
      <Pressable accessibilityLabel="Startup Sound" accessibilityHint="Play Onyx intro on fresh launch"
        accessibilityRole="switch" accessibilityState={{checked: enabled === true, disabled: enabled === null}}
        focusable disabled={enabled === null} onPress={toggle}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        style={[styles.soundControl, focused && styles.focus]}>
        <View style={styles.soundText}>
          <Text style={styles.model}>Startup Sound</Text>
          <Text style={styles.note}>Play Onyx intro on fresh launch</Text>
        </View>
        <View style={[styles.switchTrack, enabled && styles.switchOn]}>
          <Animated.View style={[styles.switchThumb, {transform: [{translateX: thumb.interpolate({
            inputRange: [0, 1], outputRange: [0, 16],
          })}]}]} />
        </View>
      </Pressable>
      <Action focusId="sound_preview" label="Preview startup sound" text="Preview" icon="play-arrow" onPress={previewIntroSound} />
    </View>
    {saveFailed && <Text accessibilityLiveRegion="polite" style={styles.note}>Couldn’t save the change. Try again.</Text>}
  </View>;
}

function Logs({openSpecs, close, profileCard}: {openSpecs: () => void; close: () => void; profileCard?: React.ReactNode}) {
  const [lines, setLines] = useState<string[]>([]);
  const [status, setStatus] = useState('Loading…');
  const [feedback, setFeedback] = useState<'idle' | 'copied' | 'error'>('idle');
  const mounted = useRef(false);
  const copying = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    mounted.current = true;
    let active = true;
    (async () => {
      try {
        const raw = await NativeModules.VideoPlayerManager?.getRecentDebugLog?.();
        if (active) {
          setLines(raw ? raw.trimEnd().split('\n') : []);
          setStatus(raw ? '' : 'No log entries available.');
        }
      } catch { if (active) setStatus('Could not read the debug log.'); }
    })();
    return () => { active = false; mounted.current = false; clearTimeout(timer.current); };
  }, []);
  const copy = async () => {
    if (copying.current) return;
    copying.current = true;
    let copied = false;
    try { copied = await NativeModules.DebugClipboard.copyAll(); } catch { /* Report inline. */ }
    copying.current = false;
    if (!mounted.current) return;
    clearTimeout(timer.current);
    setFeedback(copied ? 'copied' : 'error');
    timer.current = setTimeout(() => setFeedback('idle'), 1500);
  };
  return <>
    <View style={styles.header}>
      <Text accessibilityRole="header" style={styles.heading}>Debug Logs</Text>
      <Action focusId="diagnostics_close" label="Close" icon="close" preferred onPress={close} />
    </View>
    <FlatList focusable={Platform.isTV} style={[styles.inset, styles.scroll]} contentContainerStyle={styles.console}
      ListHeaderComponent={<View style={{gap: 10, paddingBottom: 10}}>
        {profileCard}
        <View style={styles.tools}>
          <Action focusId="logs_copy" label={feedback === 'copied' ? 'Copied' : 'Copy All'} onPress={copy}
            icon={feedback === 'copied' ? 'check' : 'content-copy'}
            text={feedback === 'copied' ? 'Copied' : 'Copy All'} tone={feedback === 'copied' ? 'success' : undefined} />
          <Action focusId="logs_device" label="Device and display specs" icon="devices" text="Device specs" onPress={openSpecs} />
        </View>
        <StartupSound />
        {feedback === 'error' && <Text accessibilityLiveRegion="polite" style={styles.note}>Could not copy the debug log.</Text>}
      </View>}
      data={lines} initialNumToRender={16} maxToRenderPerBatch={12} windowSize={5}
      keyExtractor={(_, index) => String(index)} renderItem={({item}) => <LogLine line={item} />}
      ListEmptyComponent={<Text style={styles.note}>{status}</Text>} />
  </>;
}

function Specs({caps, version, check, logout, close}: {
  caps: DeviceHdrCaps | null | undefined; version: string; check?: () => void; logout: () => void; close: () => void;
}) {
  const model = [caps?.manufacturer, caps?.model].filter(Boolean).join(' ');
  const android = [caps?.androidVersion && 'Android ' + caps.androidVersion, caps?.sdkInt && 'SDK ' + caps.sdkInt].filter(Boolean).join(' • ');
  const capabilities = caps && [
    ['Dolby Vision', caps.dv], ['HDR10', caps.hdr10], ['HDR10+', caps.hdr10Plus], ['HLG', caps.hlg],
  ] as const;
  return <>
    <View style={styles.header}>
      <Text accessibilityRole="header" style={styles.heading}>Device &amp; Display Specs</Text>
      <Action focusId="account_logout" label="Logout" text="Logout" tone="destructive" onPress={logout} />
      <Action focusId="diagnostics_close" label="Back to logs" icon="arrow-back" preferred onPress={close} />
    </View>
    <ScrollView focusable={Platform.isTV} style={styles.scroll} contentContainerStyle={styles.sections}>
      <View style={[styles.inset, styles.summary]}>
        <View style={styles.summaryHead}><Text style={styles.appName}>{version ? 'Onyx v' + version : 'Onyx'}</Text>
          {check && <Action focusId="diagnostics_update" label="Check for Updates" text="Check for Updates" onPress={check} />}
        </View>
        {!!model && <Text selectable style={styles.model}>{model}</Text>}
        {!!android && <Text style={styles.note}>{android}</Text>}
        {!caps && <Text style={styles.note}>{caps === undefined ? 'Checking display…' : 'Device information unavailable.'}</Text>}
      </View>
      {caps && <>
        <View style={styles.tiles}>{capabilities?.map(([name, supported]) =>
          <View key={name} style={[styles.tile, supported && styles.supportedTile]}>
            <Text style={styles.model}>{name}</Text>
            <View style={styles.status}><View style={[styles.indicator, supported && styles.green]} />
              <Text style={[styles.note, supported && styles.supported]}>{supported ? 'Supported' : 'Not Supported'}</Text>
            </View>
          </View>)}</View>
        <View style={styles.hdr}><Text style={styles.caption}>Reported display HDR types</Text>
          <Text selectable style={styles.badge}>{caps.displayHdrTypes?.join(' • ') || 'None reported'}</Text></View>
        <View style={[styles.inset, styles.summary]}>
          <Text style={styles.caption}>Hardware video decoders</Text>
          <Text selectable style={styles.line}>{caps.hardwareDecoders?.join('\n') || 'None reported'}</Text>
        </View>
      </>}
    </ScrollView>
  </>;
}

function StudioConfirmation({logout, control, confirm, instant}: Pick<Props, 'control' | 'confirm' | 'instant'> & {logout: boolean}) {
  // Cancelling logout returns to Device Specs. Finish sliding away before changing that page.
  const [returning, setReturning] = useState(false);
  const cancel = React.useCallback(() => setReturning(true), []);
  const dismiss = logout && !Platform.isTV ? cancel : control.close;
  const content = <>
    <Text accessibilityRole="header" style={[styles.heading, !logout && styles.exitTitle]}>
      {logout ? 'Log out of Onyx?' : 'Exit Onyx?'}
    </Text>
    {logout && <Text style={styles.bodyText}>You can sign in again on this device.</Text>}
    <View style={logout ? styles.confirmActions : styles.exitActions}>
      <Action focusId="studio_cancel" pill={!logout} label={logout ? 'Cancel' : 'Stay'} text={logout ? 'Cancel' : 'Stay'}
        preferred onPress={dismiss}/>
      <Action focusId="studio_confirm" pill={!logout} label={logout ? 'Log Out' : 'Exit'} text={logout ? 'Log Out' : 'Exit'}
        tone={logout ? 'destructivePrimary' : 'primary'} onPress={confirm}/>
    </View>
  </>;
  return <ChoiceModal compact instant={instant} staticContent cardStyle={styles.confirmSize}
    control={{...control, close: dismiss, closing: returning || control.closing, onClosed: returning ? control.close : control.onClosed}}
    backdropColor={logout ? undefined : 'rgba(0,0,0,0.74)'} dragHeader={<View style={styles.handle}/>}>
    {Platform.isTV ? <ScrollView style={styles.scroll} contentContainerStyle={styles.confirmBody}>{content}</ScrollView>
      : <View style={styles.confirmBody}>{content}</View>}
  </ChoiceModal>;
}

type Props = {
  instant?: boolean; profileCard?: React.ReactNode;
  page: StudioPage; show: (page: StudioPage) => void; control: ReturnType<typeof useChoiceModal>;
  caps: DeviceHdrCaps | null | undefined; version: string; check?: () => void; confirm: () => void;
};
export function StudioDiagnostics({page, show, control, caps, version, check, confirm, profileCard, instant}: Props) {
  const previousPage = useRef(page);
  const reveal = useRef(new Animated.Value(1)).current;
  useLayoutEffect(() => {
    if (previousPage.current === page) return;
    previousPage.current = page;
    if (instant || page === 'exit' || page === 'logout') { reveal.setValue(1); return; }
    reveal.setValue(0);
    const motion = Animated.timing(reveal, {toValue: 1, duration: 160, easing: Easing.out(Easing.cubic), useNativeDriver: true});
    motion.start();
    return () => motion.stop();
  }, [page, reveal, instant]);
  if (page === 'exit' || page === 'logout') {
    return <StudioConfirmation logout={page === 'logout'} control={control} confirm={confirm} instant={instant}/>;
  }
  return <ChoiceModal control={control} cardStyle={styles.surface}>
    <Animated.View style={[styles.scroll, {opacity: reveal, transform: [{scale: reveal.interpolate({
      inputRange: [0, 1], outputRange: [0.98, 1],
    })}]}]}>
      {page === 'logs' ? <Logs profileCard={profileCard} openSpecs={() => show('specs')} close={control.close} /> :
        <Specs caps={caps} version={version} check={check} logout={() => show('logout')} close={control.close}/>}
    </Animated.View>
  </ChoiceModal>;
}

const styles = StyleSheet.create({
  surface: {maxWidth: 560, maxHeight: '90%', padding: 16, backgroundColor: '#0B0D12', borderColor: border},
  confirmSize: {maxWidth: 420},
  handle: {alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: '#FFFFFF50'},
  exitTitle: {textAlign: 'center', fontSize: 22},
  exitActions: {flexDirection: 'row', gap: 12, paddingTop: 12, paddingBottom: 4},
  exitButton: {flex: 1, minHeight: 46, borderRadius: 24, backgroundColor: '#1C1C24'},
  exitPrimary: {backgroundColor: '#FFFFFF'}, exitButtonText: {fontFamily: 'PlusJakartaSans-Bold', fontSize: 14},
  pillFocus: {outlineWidth: 2, outlineColor: '#FFFFFF', outlineOffset: 2},
  header: {flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 14},
  tools: {flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10},
  heading: {flexShrink: 1, flexGrow: 1, color: '#FFFFFF', fontFamily: 'PlusJakartaSans-Bold', fontSize: 20},
  action: {minHeight: 44, minWidth: 44, paddingHorizontal: 10, flexDirection: 'row', gap: 5, alignItems: 'center',
    justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: border, borderRadius: 12},
  actionText: {fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 12},
  destructive: {backgroundColor: '#331B23', borderColor: '#59303C'}, primary: {backgroundColor: '#F3F4F6'},
  destructivePrimary: {backgroundColor: '#752B3A', borderColor: '#8C394B'},
  focus: {borderWidth: 2, borderColor: '#FFFFFF'}, dimmed: {opacity: 0.6},
  scroll: {flexShrink: 1}, sections: {gap: 12}, console: {padding: 12, gap: 5},
  inset: {backgroundColor: '#06070A', borderWidth: 1, borderColor: border, borderRadius: 14},
  line: {fontFamily: 'monospace', fontSize: 12, lineHeight: 18, color: '#DBDEE6'}, timestamp: {color: '#8990A0'},
  soundCard: {padding: 6, marginBottom: 10},
  soundRow: {flexDirection: 'row', alignItems: 'center', gap: 6},
  soundControl: {flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44,
    padding: 4, borderWidth: 2, borderColor: 'transparent', borderRadius: 9},
  soundText: {flex: 1, gap: 2},
  switchTrack: {width: 38, height: 22, padding: 3, borderRadius: 11, backgroundColor: '#34353E'},
  switchOn: {backgroundColor: '#904152'},
  switchThumb: {width: 16, height: 16, borderRadius: 8, backgroundColor: '#FFFFFF'},
  summary: {padding: 14, gap: 5}, summaryHead: {flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between'},
  appName: {fontFamily: 'PlusJakartaSans-Bold', fontSize: 16, color: '#FFF'},
  model: {fontFamily: 'PlusJakartaSans-SemiBold', fontSize: 14, color: '#ECEEF2'},
  note: {fontFamily: 'PlusJakartaSans-Medium', fontSize: 12, color: '#A8AFBC'},
  tiles: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8},
  tile: {width: '49%', padding: 11, borderRadius: 12, gap: 5, backgroundColor: '#101217', borderWidth: 1, borderColor: border},
  supportedTile: {backgroundColor: '#0D1917', borderColor: '#254037'},
  status: {flexDirection: 'row', alignItems: 'center', gap: 6}, indicator: {width: 6, height: 6, borderRadius: 3, backgroundColor: '#606570'},
  green: {backgroundColor: emerald}, supported: {color: emerald},
  hdr: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8},
  caption: {fontFamily: 'PlusJakartaSans-SemiBold', color: '#ABB2BF', fontSize: 12},
  badge: {fontFamily: 'monospace', color: '#E2E5ED', backgroundColor: '#181B23', borderRadius: 6, paddingVertical: 3, paddingHorizontal: 8},
  confirmBody: {gap: 10}, bodyText: {fontFamily: 'PlusJakartaSans-Medium', fontSize: 14, lineHeight: 21, color: '#B9BFCC'},
  confirmActions: {flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8, paddingTop: 10},
});
