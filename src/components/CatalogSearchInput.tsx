import {isDebugCommand} from '../utils/debugMode';
import React, {useEffect, useRef, useState} from 'react';
import {Animated, StyleSheet, TextInput, type TextInputProps} from 'react-native';

export const CatalogSearchInput = React.memo(function CatalogSearchInput({initial, replacement, apply, inputRef, onDebugCommand, ...props}: TextInputProps & {
  replacement?: {query: string};
  onDebugCommand: () => void; initial: string; apply: (text: string) => void; inputRef: React.RefObject<React.ComponentRef<typeof TextInput> | null>;
}) {
  const [text, setText] = useState(initial);
  React.useLayoutEffect(() => {
    if (props.autoFocus) return;
    const frame = requestAnimationFrame(() => inputRef.current?.focus?.());
    return () => cancelAnimationFrame(frame);
  }, [inputRef, props.autoFocus]);
  const pending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useLayoutEffect(() => {
    if (!replacement) return;
    clearTimeout(pending.current);
    setText(replacement.query);
  }, [replacement]);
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

// Only the glass grows. The native editor, caret and search icon never move.
export function SearchBackdrop({instant, children}: React.PropsWithChildren<{instant: boolean}>) {
  const scale = useRef(new Animated.Value(instant ? 1 : .12)).current;
  useEffect(() => {
    if (instant) { scale.setValue(1); return; }
    const expand = Animated.timing(scale, {toValue: 1, duration: 110, useNativeDriver: true, isInteraction: false});
    expand.start();
    return () => expand.stop();
  }, [instant, scale]);
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, {borderRadius: 14,
    borderWidth: 1, borderColor: '#FFFFFF22', opacity: scale, transformOrigin: 'left center', transform: [{scaleX: scale}]}]}>
    {children}
  </Animated.View>;
}
