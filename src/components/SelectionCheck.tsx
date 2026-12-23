import React, {useEffect, useRef} from 'react';
import {Animated} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {nativeMotion} from './OnyxGlass';

export function SelectionCheck({selected, instant}: {selected: boolean; instant?: boolean}) {
  const phase = useRef(new Animated.Value(selected ? 1 : 0)).current;
  const previous = useRef(selected);
  useEffect(() => {
    const toValue = selected ? 1 : 0;
    const changed = previous.current !== selected;
    previous.current = selected;
    if (!changed || instant) { phase.setValue(toValue); return; }
    const reveal = Animated.timing(phase, {...nativeMotion, toValue, duration: 130});
    reveal.start();
    return () => reveal.stop();
  }, [phase, selected, instant]);
  return <Animated.View pointerEvents="none" accessible={false} style={{
    width: 16, height: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#FFFFFF', opacity: phase,
    transform: [{scale: phase.interpolate({inputRange: [0, 1], outputRange: [.8, 1]})}],
  }}>
    <Icon name="check" size={13} color="#07080C"/>
  </Animated.View>;
}
