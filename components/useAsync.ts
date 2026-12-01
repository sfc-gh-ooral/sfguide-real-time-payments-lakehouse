'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** Loads async data, reloads when deps change, and optionally polls every `everyMs`.
 * Polling keeps the previous data on screen while the next load runs. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[], everyMs?: number) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean; at?: number }>({ loading: true });
  const fnRef = useRef(fn);
  useEffect(() => { fnRef.current = fn; });
  const load = useCallback((keep: boolean) => fnRef.current().then(
    (data) => setState({ data, loading: false, at: Date.now() }),
    (e) => setState((s) => ({ data: keep ? s.data : undefined, error: String(e?.message ?? e), loading: false, at: Date.now() })),
  ), []);
  useEffect(() => {
    let alive = true;
    load(false); // state updates happen in the promise callbacks, not synchronously here
    const id = everyMs ? window.setInterval(() => { if (alive) load(true); }, everyMs) : undefined;
    return () => { alive = false; if (id) window.clearInterval(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, everyMs]);
  return { ...state, reload: () => load(true) };
}
