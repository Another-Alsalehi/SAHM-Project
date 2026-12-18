import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { AccessibilityInfo, Pressable, type StyleProp, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

const PRESSED_SCALE = 0.95;
const IN_MS = 80;
const OUT_MS = 100;

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

type PressableProps = ComponentProps<typeof Pressable>;
type StyleArg = StyleProp<ViewStyle> | ((state: { pressed: boolean }) => StyleProp<ViewStyle>);

/**
 * Pressable that scales to 0.95 while the finger is down, and returns to 1.0
 * on release or when the touch slides away (onPressOut). Honours Reduce Motion.
 */
export function ScalePressable({
  children,
  style,
  onPressIn,
  onPressOut,
  ...rest
}: Omit<PressableProps, "style"> & {
  children?: ReactNode;
  style?: StyleArg;
}) {
  const [reduceMotion, setReduceMotion] = useState(false);
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (alive) setReduceMotion(value);
    });
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);

  return (
    <AnimatedPressable
      {...rest}
      onPressIn={(event) => {
        if (!reduceMotion) scale.value = withTiming(PRESSED_SCALE, { duration: IN_MS });
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        scale.value = withTiming(1, { duration: reduceMotion ? 0 : OUT_MS });
        onPressOut?.(event);
      }}
      style={
        typeof style === "function"
          ? (state: { pressed: boolean }) => [style(state), animatedStyle]
          : [style, animatedStyle]
      }
    >
      {children}
    </AnimatedPressable>
  );
}
