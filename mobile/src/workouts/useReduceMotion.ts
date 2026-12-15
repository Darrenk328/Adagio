import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/** True when the runner has turned on Reduce Motion in iOS Settings. Updates live. */
export function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduce).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => sub.remove();
  }, []);
  return reduce;
}
