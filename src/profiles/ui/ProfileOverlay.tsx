import React, { useEffect, useRef } from 'react';
import { BackHandler, Modal, Platform, StyleSheet, View } from 'react-native';

// On Android the activity's ReactRootView reports IME insets. Both the profile
// host and its nested PIN prompt must share that window for its input to be observed.
export function usesActivityWindow() {
  return Platform.OS === 'android' && !Platform.isTV;
}

export function ProfileOverlay({
  children,
  close,
  onShow,
  underSystemBars,
}: React.PropsWithChildren<{
  close: () => void;
  onShow?: () => void;
  underSystemBars?: boolean;
}>) {
  const phone = usesActivityWindow();
  const back = useRef(close);
  back.current = close;
  useEffect(() => {
    if (!phone) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      back.current();
      return true;
    });
    return () => sub.remove();
  }, [phone]);

  if (phone)
    return (
      <View accessibilityViewIsModal style={styles.overlay}>
        {children}
      </View>
    );
  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent={underSystemBars}
      navigationBarTranslucent={underSystemBars}
      onShow={onShow}
      onRequestClose={close}
    >
      {children}
    </Modal>
  );
}

const styles = StyleSheet.create({ overlay: { ...StyleSheet.absoluteFill, zIndex: 1 } });
