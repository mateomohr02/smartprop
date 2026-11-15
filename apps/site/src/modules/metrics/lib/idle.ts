/**
 * Ejecuta `task` cuando la pagina ya cargo y el navegador esta ocioso: el beacon nunca compite con el LCP ni suma
 * al TBT de la carga. Devuelve la funcion que cancela. Corre solo en el navegador.
 */
export function whenIdle(task: () => void): () => void {
  let cancelled = false;
  let idleHandle: number | undefined;
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;

  const run = () => {
    if (cancelled) return;
    if (typeof window.requestIdleCallback === "function") {
      idleHandle = window.requestIdleCallback(() => !cancelled && task(), { timeout: 3_000 });
    } else {
      timeoutHandle = setTimeout(() => !cancelled && task(), 300);
    }
  };

  if (document.readyState === "complete") run();
  else window.addEventListener("load", run, { once: true });

  return () => {
    cancelled = true;
    window.removeEventListener("load", run);
    if (idleHandle !== undefined) window.cancelIdleCallback?.(idleHandle);
    clearTimeout(timeoutHandle);
  };
}
