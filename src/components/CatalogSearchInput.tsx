import {isDebugCommand} from '../utils/debugMode';
import React, {useEffect, useRef, useState} from 'react';
import {Animated, StyleSheet, TextInput, type TextInputProps} from 'react-native';

export const CatalogSearchInput = React.memo(function CatalogSearchInput({initial, apply, inputRef, onDebugCommand, ...props}: TextInputProps & {
  onDebugCommand: () => void; initial: string; apply: (text: string) => void; inputRef: React.RefObject<React.ComponentRef<typeof TextInput> | null>;
}) {
  const [text, setText] = useState(initial);
  const pending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(pending.current), []);
  return <TextInput {...props} ref={inputRef} value={text} onChangeText={next => {
    setText(next);
    clearTimeout(pending.current);
    if (isDebugCommand(next)) return;
    if (next) pending.current = setTimeout(() => apply(next), 175);
    else apply('');
  }} onSubmitEditing={event => {
    clearTimeout(pending.current);
    if (isDebugCommand(event?.nativeEvent?.text ?? text)) {
      setText('');
      apply('');
      onDebugCommand();
      return;
    }
    apply(text);
    props.onSubmitEditing?.(event);
  }} />;
});

export function SearchFocusRing({focused, instant}: {focused: boolean; instant: boolean}) {
  const phase = useRef(new Animated.Value(focused ? 1 : 0)).current;
  useEffect(() => {
    const toValue = focused ? 1 : 0;
    if (instant) { phase.setValue(toValue); return; }
    const reveal = Animated.timing(phase, {toValue, duration: 120, useNativeDriver: true, isInteraction: false});
    reveal.start();
    return () => reveal.stop();
  }, [phase, focused, instant]);
  return <Animated.View pointerEvents="none" testID="search-focus-ring" style={[StyleSheet.absoluteFill, {
    borderRadius: 14, borderWidth: 1, borderColor: '#FFFFFF80', opacity: phase,
  }]}/>;
}
