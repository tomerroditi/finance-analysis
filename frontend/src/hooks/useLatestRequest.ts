import { useCallback, useRef } from "react";

/**
 * Tells the latest of several overlapping requests from the ones it replaced.
 *
 * Call the returned function as a request starts; what it hands back answers,
 * once the reply is in, whether nothing newer has started since.
 */
export function useLatestRequest(): () => () => boolean {
  const latest = useRef(0);
  return useCallback(() => {
    latest.current += 1;
    const request = latest.current;
    return () => request === latest.current;
  }, []);
}
