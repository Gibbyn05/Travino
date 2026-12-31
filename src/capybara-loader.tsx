import { AccessibilityInfo, Image, StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { useEffect, useState } from 'react';

const SPINNER_IMAGE = require('@/assets/travino_capybara_u_spinner.png');

type CapybaraLoaderProps = {
  size?: number;
  active?: boolean;
  label?: string;
};

/** A calm, rigid mascot loader for content that is genuinely being fetched. */
export function CapybaraLoader({ size = 64, active = true, label = 'Loading' }: CapybaraLoaderProps) {
  const rotation = useSharedValue(0);
  const reducedMotion = useReducedMotion();
  const [systemReducedMotion, setSystemReducedMotion] = useState(false);
  const innerSize = size / Math.sqrt(2);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (mounted) setSystemReducedMotion(value);
    }).catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener?.('reduceMotionChanged', setSystemReducedMotion);
    return () => {
      mounted = false;
      subscription?.remove?.();
    };
  }, []);

  useEffect(() => {
    if (!active || reducedMotion || systemReducedMotion) {
      rotation.value = 0;
      return;
    }
    rotation.value = withRepeat(
      withTiming(360, { duration: 2000, easing: Easing.linear }),
      -1,
      false,
    );
    return () => {
      rotation.value = 0;
    };
  }, [active, reducedMotion, rotation, systemReducedMotion]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }],
  }));

  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={[styles.outer, { width: size, height: size }]}>
      <Animated.View style={[styles.inner, { width: innerSize, height: innerSize }, animatedStyle]}>
        <Image source={SPINNER_IMAGE} resizeMode="contain" style={styles.image} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: { alignItems: 'center', justifyContent: 'center', overflow: 'visible' },
  inner: { alignItems: 'center', justifyContent: 'center' },
  image: { width: '100%', height: '100%' },
});
