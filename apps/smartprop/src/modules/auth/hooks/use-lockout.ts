"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Bloqueo temporal tras un 429 (`Retry-After`): mientras dura, el formulario no se puede enviar.
 * Se desbloquea solo al vencer el plazo.
 */
export function useLockout(initialSeconds = 0) {
  const [until, setUntil] = useState<number | null>(() =>
    initialSeconds > 0 ? Date.now() + initialSeconds * 1000 : null,
  );

  useEffect(() => {
    if (until === null) return;
    const remaining = until - Date.now();
    if (remaining <= 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- el plazo ya vencio
      setUntil(null);
      return;
    }
    const timer = setTimeout(() => setUntil(null), remaining);
    return () => clearTimeout(timer);
  }, [until]);

  const lock = useCallback((seconds: number) => setUntil(Date.now() + seconds * 1000), []);
  const unlock = useCallback(() => setUntil(null), []);
  return { locked: until !== null, lock, unlock };
}
