import React, {useEffect, useRef} from 'react';
import {Animated, Text} from 'react-native';

export function FitHud({label}: {label: string}) {
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const motion = Animated.sequence([
      Animated.timing(phase, {toValue: 1, duration: 130, useNativeDriver: true}),
      Animated.delay(820),
      Animated.timing(phase, {toValue: 0, duration: 150, useNativeDriver: true}),
    ]);
    motion.start();
    return () => motion.stop();
  }, [phase]);
  return <Animated.View pointerEvents="none" style={{position: 'absolute', top: 72, alignSelf: 'center',
    paddingHorizontal: 15, paddingVertical: 7, borderRadius: 24, backgroundColor: 'rgba(12,13,19,0.9)',
    borderColor: '#44434A', borderWidth: 1, opacity: phase, transform: [{scale: phase.interpolate({
      inputRange: [0, 1], outputRange: [0.94, 1]})}]}}>
    <Text style={{color: 'white', fontWeight: '600'}}>{label}</Text>
  </Animated.View>;
}
