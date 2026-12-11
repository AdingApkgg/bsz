import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Local stand-in for Kumo's internal `useCopyFeedback` hook, which is not
 * exported from `@cloudflare/kumo/utils`. Flips `copied` on for `duration` ms
 * after a successful copy. An attempt counter keeps an older asynchronous copy
 * from overwriting the feedback of a newer one.
 */
export function useCopyFeedback(duration = 2000) {
  const [copied, setCopied] = useState(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attemptRef = useRef(0);

  const clearTimer = useCallback(() => {
    if (timeoutRef.current !== null) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  const reset = useCallback(() => {
    attemptRef.current += 1;
    clearTimer();
    setCopied(false);
  }, [clearTimer]);

  const runCopy = useCallback(
    async (
      operation: (isCurrent: () => boolean) => Promise<void>,
      onError?: (error: unknown) => void,
    ): Promise<boolean> => {
      const attempt = ++attemptRef.current;
      try {
        await operation(() => attemptRef.current === attempt);
        if (attemptRef.current !== attempt) return false;
        clearTimer();
        setCopied(true);
        timeoutRef.current = setTimeout(() => {
          timeoutRef.current = null;
          if (attemptRef.current === attempt) setCopied(false);
        }, duration);
        return true;
      } catch (error) {
        onError?.(error);
        return false;
      }
    },
    [clearTimer, duration],
  );

  useEffect(
    () => () => {
      attemptRef.current += 1;
      clearTimer();
    },
    [clearTimer],
  );

  return { copied, runCopy, reset };
}
