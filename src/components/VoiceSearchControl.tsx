import React, {useLayoutEffect, useRef, useState} from 'react';
import {DeviceEventEmitter, Keyboard, NativeModules, PermissionsAndroid, StyleSheet, Text, View} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {biasTitles, matchVoice, type VoiceResult, type VoiceTitle} from './voiceSearch';

type Phase = 'idle' | 'checking' | 'prompt' | 'download' | 'starting' | 'listening' | 'processing' | 'error';
type Props = React.PropsWithChildren<{
  Button: React.ComponentType<any>;
  enabled: boolean;
  library: () => VoiceTitle[];
  onResult: (result: VoiceResult) => void;
}>;
let sequence = 0;

const errors: Record<string, string> = {
  VOICE_PERMISSION: 'Mic permission denied. Allow it in Settings.',
  VOICE_EMPTY: 'No speech detected. Try again.',
  VOICE_MIC: 'Microphone unavailable. Try again.',
  VOICE_UNAVAILABLE: 'Voice search unsupported on this device.',
  CAPTION_UNAVAILABLE: 'Voice search unsupported on this device.',
  CAPTION_PACK: 'Download failed. Tap the mic to retry.',
};

export function VoiceSearchControl({Button, enabled, library, onResult, children}: Props) {
  const api = NativeModules.VideoPlayerManager;
  const [phase, setPhase] = useState<Phase>('idle');
  const [message, setMessage] = useState('');
  const [meter, setMeter] = useState({speech: false, level: 0});
  const current = useRef<{id: string; download?: boolean; started?: boolean; stopping?: boolean} | null>(null);
  const latest = useRef({library, onResult});
  useLayoutEffect(() => { latest.current = {library, onResult}; });

  const abort = () => {
    const request = current.current;
    current.current = null;
    if (request?.download) api.cancelCaptionDownload();
    if (request?.started) api.stopVoiceSearch(request.id, true);
  };
  useLayoutEffect(() => {
    if (!enabled) { setPhase('idle'); return; }
    const levels = DeviceEventEmitter.addListener('VOICE_SEARCH_LEVEL', ({id, speech, level}) => {
      const request = current.current;
      if (!request?.started || request.stopping || request.id !== id) return;
      setPhase('listening');
      setMeter({speech, level});
    });
    const progress = DeviceEventEmitter.addListener('CAPTION_PROGRESS', ({id, body}) => {
      if (current.current?.id !== id || !current.current?.download) return;
      const [done, total] = JSON.parse(body);
      if (total) setMessage('Downloading ' + Math.floor(done * 100 / total) + '%');
    });
    return () => { levels.remove(); progress.remove(); abort(); };
  }, [enabled]);

  const cancel = () => { abort(); setPhase('idle'); };
  const begin = async (download: boolean) => {
    if (current.current || !enabled) return;
    Keyboard.dismiss();
    const id = 'voice-' + ++sequence;
    current.current = {id, download};
    setPhase(download ? 'download' : 'checking');
    setMessage(download ? 'Downloading…' : 'Checking voice pack…');
    try {
      if (!api?.supportsLiveCaptions || !api?.voiceSearchReady) throw {code: 'VOICE_UNAVAILABLE'};
      if (download) {
        await api.captionModels('install', 'en', id);
        if (current.current?.id !== id) return;
        current.current.download = false;
      }
      const ready = await api.voiceSearchReady();
      if (current.current?.id !== id) return;
      if (!ready) {
        if (download) throw {code: 'CAPTION_PACK'};
        setPhase('prompt');
        return;
      }
      setMessage('Allow microphone access…');
      const permission = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
      if (current.current?.id !== id) return;
      if (permission !== PermissionsAndroid.RESULTS.GRANTED) throw {code: 'VOICE_PERMISSION'};
      setPhase('starting');
      setMessage('Starting microphone…');
      const titles = biasTitles(latest.current.library());
      current.current.started = true;
      const text: string = await api.startVoiceSearch(id, titles);
      if (current.current?.id !== id) return;
      const result = matchVoice(text, latest.current.library());
      if (!result.query) throw {code: 'VOICE_EMPTY'};
      setPhase('idle');
      latest.current.onResult(result);
    } catch (error: any) {
      if (current.current?.id !== id) return;
      setPhase('error');
      setMessage(errors[error?.code] || 'Voice search unavailable. Try again.');
    } finally {
      if (current.current?.id === id) current.current = null;
    }
  };
  const stop = () => {
    const request = current.current;
    if (!request?.started || request.stopping) return;
    request.stopping = true;
    setPhase('processing');
    setMessage('Recognizing…');
    api.stopVoiceSearch(request.id, false);
  };
  const idle = phase === 'idle';
  const prompt = phase === 'prompt';
  const listening = phase === 'listening';
  const retry = phase === 'error';
  const action = prompt ? 'Download English and VAD, about 36 MiB, and listen'
    : listening ? 'Stop listening' : idle || retry ? 'Voice search' : 'Cancel voice search';
  return <>
    <View style={idle ? styles.input : styles.hidden}>{children}</View>
    {!idle && !prompt && <View style={styles.status}>
      <Text accessibilityLiveRegion="polite" style={styles.text}>
        {listening ? (meter.speech ? 'Speech detected' : 'Listening…') : message}
      </Text>
      {listening && <View style={styles.track}>
        <View testID="voice-level" style={[styles.bar, {width: `${meter.level * 100}%`}]} />
      </View>}
    </View>}
    <Button catalog isHeaderControl focusId="search_mic" accessibilityLabel={action}
      style={prompt ? styles.prompt : styles.button}
      onPress={idle || retry || prompt ? () => begin(prompt) : listening ? stop : cancel}>
      {prompt ? <Text style={styles.text}>Download English + VAD{'\n'}~36 MiB · then listen</Text>
        : <Icon name={listening ? 'stop' : idle || retry ? 'mic' : 'cancel'} size={23} color="#FFFFFF" />}
    </Button>
    {(prompt || listening || retry) && <Button catalog isHeaderControl focusId="search_voice_cancel"
      accessibilityLabel="Cancel voice search" style={styles.button} onPress={cancel}>
      <Icon name="cancel" size={21} color="#FFFFFF" />
    </Button>}
  </>;
}

const styles = StyleSheet.create({
  input: {flex: 1, flexDirection: 'row', alignItems: 'center'},
  hidden: {display: 'none'},
  status: {flex: 1, paddingHorizontal: 10, paddingVertical: 6},
  text: {fontFamily: 'PlusJakartaSans', color: '#FFFFFF', fontSize: 13},
  track: {height: 3, backgroundColor: '#FFFFFF19', marginTop: 5, borderRadius: 2},
  bar: {height: 3, backgroundColor: '#FFFFFF', borderRadius: 2},
  prompt: {flex: 1, minHeight: 46, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 14, backgroundColor: '#FFFFFF14'},
  button: {width: 46, height: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 23},
});
