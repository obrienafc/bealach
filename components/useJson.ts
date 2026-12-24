'use client';

import { useCallback, useEffect, useState } from 'react';

/** Loads JSON from one of the app's API routes; null `url` loads nothing. `every` refreshes it while visible. */
export function useJson<T>(url: string | null, every?: number) {
  const [state, setState] = useState<{ url: string | null; data: T | null; error: string | null; at: Date | null }>({
    url: null,
    data: null,
    error: null,
    at: null,
  });
  const [tries, setTries] = useState(0);
  const retry = useCallback(() => setTries((n) => n + 1), []);

  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      clearTimeout(timer);
      try {
        const res = await fetch(url, { signal: controller.signal });
        const body = (await res.json()) as T & { error?: string };
        if (!res.ok || body?.error) throw new Error(body?.error ?? 'Couldn’t load this.');
        setState({ url, data: body, error: null, at: new Date() });
      } catch (err) {
        if (controller.signal.aborted) return;
        const error = err instanceof TypeError ? 'You appear to be offline.' : (err as Error).message;
        // Keep showing what was there; the caller can say it's old.
        setState((s) => (s.url === url ? { ...s, error } : { url, data: null, error, at: null }));
      }
      if (every && !controller.signal.aborted) timer = setTimeout(load, every);
    };
    const onVisible = () => every && document.visibilityState === 'visible' && load();
    load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [url, every, tries]);

  const current = state.url === url && url !== null;
  return { data: current ? state.data : null, error: current ? state.error : null, at: current ? state.at : null, retry };
}
