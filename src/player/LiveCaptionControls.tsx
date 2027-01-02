import React, {useEffect, useRef, useState} from 'react';
import {DeviceEventEmitter, NativeModules, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import {type captionContext, captionLanguage, type Language} from './liveCaptions';
import type {PlayerTrack} from './trackFingerprint';

const api = NativeModules.VideoPlayerManager;
let sequence = 0;
const label = (row: Language) => row.name + (row.code.includes('-') ? ' · ' + row.code : '');

type Props = {
  Button: React.ComponentType<any>; active?: string; prompt?: string; track?: PlayerTrack;
  select: (code: string, followAudio: boolean, rows: Language[]) => void;
  disable: () => void;
};

export function CaptionMenu({Button, active, prompt, track, select, disable}: Props) {
  const [expanded, expand] = useState(false);
  const [rows, setRows] = useState<Language[]>([]);
  const [choice, choose] = useState<string>();
  const [picker, showPicker] = useState(false);
  const [busy, setBusy] = useState('');
  const [failed, setFailed] = useState('');
  const [progress, setProgress] = useState('');
  const request = useRef('');
  const suggested = captionLanguage(rows, track);
  const chosen = choice ? rows.find(row => row.code === choice) : suggested;

  useEffect(() => {
    const listener = DeviceEventEmitter.addListener('CAPTION_PROGRESS', ({id, body}) => {
      if (id !== request.current) return;
      const [received, total] = JSON.parse(body);
      setProgress(total > 0 ? Math.min(99, Math.floor(received * 100 / total)) + '%' :
        (received / 1048576).toFixed(1) + ' MiB');
    });
    return () => {
      listener.remove();
      if (request.current) api.cancelCaptionDownload();
      request.current = '';
    };
  }, []);

  const cancel = () => {
    if (!rows.length) expand(false);
    request.current = '';
    api.cancelCaptionDownload();
    setBusy('');
    setFailed('');
  };
  const load = async (action: string, target = chosen, follow = !choice): Promise<void> => {
    const id = request.current = String(++sequence);
    setBusy(action);
    setProgress('');
    setFailed('');
    try {
      const result: Language[] = await api.captionModels(action, target?.code || '', id);
      if (request.current !== id) return;
      setRows(result);
      const automatic = captionLanguage(result, track);
      const selected = result.find(l => l.code === (active || choice));
      if (action === 'install' && target && result.some(l => l.ready && l.code === target.code)) {
        if (target.code !== active) select(target.code, follow, result);
      } else if (action === 'list' || action === 'refresh') {
        const manual = active || (action === 'refresh' ? choice : undefined);
        const row = manual ? selected : automatic;
        choose(manual);
        showPicker(!row);
        if (row?.update) await load('install', row, !manual);
        else if (action === 'list' && !active && row?.ready) select(row.code, true, result);
      }
    } catch {
      if (request.current === id) setFailed(action);
    } finally {
      if (request.current === id) {
        request.current = '';
        setBusy('');
      }
    }
  };
  useEffect(() => {
    if (prompt) {
      expand(true);
      load('list');
    }
  }, [prompt]);

  const transfer = chosen?.update ? 'Updating ' + chosen.name : 'Downloading';
  const button = (title: string, onPress: () => void, selected = false, key = title) =>
    <Button key={key} catalog touchScaleOnly accessibilityRole="button" accessibilityState={{selected}}
      style={[styles.row, selected && styles.selected]} onPress={onPress}>
      <Text style={[styles.label, selected && styles.bold]}>{selected ? '✓  ' : ''}{title}</Text>
    </Button>;
  return <>
    {button('AI Live Captions (Beta)', () => {
      if (expanded) cancel();
      else load('list');
      expand(!expanded);
    }, !!active)}
    {expanded && <View style={styles.panel}>
      {busy ? button((busy === 'install' ? transfer + ' ' + progress : 'Preparing…') + ' · Cancel', cancel, false, 'cancel')
        : failed ? button('Couldn’t prepare captions · Retry', () => load(failed))
        : <>
          {chosen && !picker && button(chosen.update ? 'Update ' + label(chosen) :
            chosen.ready ? 'Use ' + label(chosen) :
            'Download ' + label(chosen) + ' + voice detection (~32–40 MiB)',
            () => chosen.ready && !chosen.update ? select(chosen.code, !choice, rows) : load('install'), chosen.code === active)}
          {chosen?.ready && chosen.update && !picker && !active &&
            button('Use installed ' + label(chosen), () => select(chosen.code, !choice, rows))}
          {button(picker ? 'Close languages' : 'Choose language', () => showPicker(!picker))}
          {picker && [...rows].sort((a, b) => a.name.localeCompare(b.name)).map(row =>
            button(label(row) + (row.update ? ' · Update' : row.ready ? ' · Installed' : ''), () => {
              choose(row.code);
              showPicker(false);
              if (row.update) load('install', row, false);
              else if (row.ready) select(row.code, false, rows);
            }, row.code === chosen?.code, row.code))}
          {!picker && button('Refresh languages', () => load('refresh'))}
          {!picker && button('Clear downloaded packs', () => {
            if (active) disable();
            load('clear');
          })}
        </>}
    </View>}
  </>;
}

export function LiveCaptionOverlay({code, external, size, bottom, failure, context}: {
  context?: ReturnType<typeof captionContext>;
  code: string; external: boolean; size: number; bottom: number; failure: () => void;
}) {
  const {characters = '', actors = '', titles = ''} = context || {};
  const [cue, setCue] = useState<string>();
  const {width} = useWindowDimensions();
  const [available, measure] = useState(width);
  const onFailure = useRef(failure);
  onFailure.current = failure;
  useEffect(() => {
    const token = String(++sequence);
    setCue(undefined);
    const listener = DeviceEventEmitter.addListener('CAPTION_EVENTS', ({id, body}) => {
      if (id !== token) return;
      if (body === 'error') {
        setCue(undefined);
        return onFailure.current();
      }
      // The native player clock selects the active final and clears it at endMs.
      const next = JSON.parse(body);
      if (next === null) setCue(undefined);
      else if (typeof next.text === 'string' && Number.isFinite(next.startMs) && next.endMs > next.startMs) {
        setCue(next.text);
      }
    });
    api.setLiveCaptions(code, external, token, characters, actors, titles);
    return () => {
      listener.remove();
      api.setLiveCaptions('', false, token, '', '', '');
    };
  }, [code, external, characters, actors, titles]);

  const fontSize = Math.min(size, Math.max(12, available / 12));
  return <View testID="live-captions" pointerEvents="none" style={[styles.overlay, {bottom}]}
    onLayout={e => measure(e.nativeEvent.layout.width)}>
    {cue && <Text style={[styles.caption, {fontSize}]} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.5}>
      {cue}
    </Text>}
  </View>;
}

const styles = StyleSheet.create({
  panel: {marginHorizontal: 6, borderLeftWidth: 1, borderColor: 'rgba(255,255,255,0.1)', paddingLeft: 6},
  row: {minHeight: 46, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12},
  selected: {backgroundColor: 'rgba(255,255,255,0.08)'},
  label: {color: '#FFFFFF', fontFamily: 'PlusJakartaSans', fontSize: 14, fontVariant: ['tabular-nums']},
  bold: {fontFamily: 'PlusJakartaSans-Bold'},
  overlay: {position: 'absolute', left: 24, right: 24, alignItems: 'center'},
  caption: {color: '#FFFFFF', fontFamily: 'PlusJakartaSans-Bold', textAlign: 'center',
    backgroundColor: 'transparent',
    textShadowColor: '#07080C', textShadowOffset: {width: 0, height: 1}, textShadowRadius: 3},
});
