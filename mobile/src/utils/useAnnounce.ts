import { useEffect, useRef } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * Speaks a message with VoiceOver, when one is running. Use it for one-off
 * events (a button that moved something). For text that is on screen, use
 * useAnnounce below.
 */
export function announce(message: string) {
  AccessibilityInfo.announceForAccessibility(message);
}

type Options = {
  /**
   * Wait this long (ms) before speaking, and drop the message if it changes
   * again first. Use it for text that changes while the runner types, so
   * VoiceOver isn't cut off on every key.
   */
  delayMs?: number;
  /** Don't speak a message that is already there when the screen opens. */
  skipFirst?: boolean;
};

/**
 * Speaks `message` with VoiceOver when it appears or changes. iOS has no live
 * regions (`accessibilityLiveRegion` is Android only, and the "alert" role
 * doesn't speak by itself), so status text and errors need this to be heard.
 * Pass null or '' when there is nothing to say.
 */
export function useAnnounce(message: string | null | undefined, { delayMs = 0, skipFirst = false }: Options = {}) {
  const skip = useRef(skipFirst);
  useEffect(() => {
    // Only the message from the very first render is skipped.
    const skipped = skip.current;
    skip.current = false;
    if (!message || skipped) return;
    if (delayMs <= 0) {
      announce(message);
      return;
    }
    const timer = setTimeout(() => announce(message), delayMs);
    return () => clearTimeout(timer);
  }, [message, delayMs]);
}

/**
 * Props that hide a visible label from VoiceOver. Spread onto a Text that
 * sits next to a control which already carries the same label, so the words
 * aren't read twice: <Text {...HIDDEN_FROM_VOICEOVER}>Name</Text>.
 */
export const HIDDEN_FROM_VOICEOVER = {
  accessible: false,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no',
} as const;
