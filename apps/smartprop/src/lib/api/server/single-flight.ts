import "server-only";
import { createHash } from "node:crypto";

export interface TransientPolicy<T> {
  /** Resultado "no se sabe que paso" (red caida, timeout, 5xx): la operacion pudo haberse ejecutado igual. */
  isTransient: (value: T) => boolean;
  /** Intentos permitidos con la misma clave mientras sigan dando resultados transitorios (el primero cuenta). */
  maxAttempts: number;
  /** Cuanto se recuerdan los intentos transitorios (ms). Vencido, la clave vuelve a empezar de cero. */
  ttlMs: number;
}

export interface SingleFlightOptions<T> {
  /** Cuanto se recuerda un resultado ya resuelto (ms). */
  ttlMs: number;
  now?: () => number;
  /** Cantidad maxima de entradas recordadas; protege la memoria. */
  maxEntries?: number;
  /**
   * Tope de reintentos tras resultados transitorios. Un refresh que agoto el tiempo pudo haber rotado el
   * token en la API: reintentar sin limite con el token viejo, pasada la ventana de gracia, la API lo
   * toma por robo y revoca toda la sesion.
   */
  transient?: TransientPolicy<T>;
  /** Cada cuanto se barren las entradas vencidas aunque nadie consulte (ms). 0 desactiva el timer. */
  sweepIntervalMs?: number;
}

interface Settled<T> {
  value: T;
  expiresAt: number;
}

interface Strikes<T> {
  count: number;
  last: T;
  expiresAt: number;
}

/**
 * Serializa una operacion por clave: mientras una esta en curso, las demas esperan ese mismo resultado.
 * El resultado ya resuelto se recuerda `ttlMs`, porque el navegador manda en paralelo pedidos con el
 * MISMO refresh token viejo y los que llegan despues de la primera renovacion no deben volver a usarlo
 * (la API trata un refresh ya rotado como robo y revoca toda la sesion).
 *
 * Alcance: una instancia del servidor. Entre instancias distintas no hay coordinacion; ahi la proteccion
 * es la ventana de gracia de la API (401 sin cookies = carrera, ver `RefreshOutcome.raced`).
 * La clave se guarda como hash: nunca queda el token en claro como clave.
 *
 * Las entradas vencidas se barren al consultar (acceso), al guardar y por un timer que no mantiene vivo el
 * proceso: un token que nadie vuelve a pedir no queda en memoria.
 */
export function createSingleFlight<T>(options: SingleFlightOptions<T>) {
  const now = options.now ?? Date.now;
  const maxEntries = options.maxEntries ?? 1000;
  const sweepIntervalMs = options.sweepIntervalMs ?? 30_000;
  const inflight = new Map<string, Promise<T>>();
  const settled = new Map<string, Settled<T>>();
  const strikes = new Map<string, Strikes<T>>();
  let timer: ReturnType<typeof setInterval> | null = null;

  function hash(key: string): string {
    return createHash("sha256").update(key).digest("hex");
  }

  function stopTimerIfEmpty(): void {
    if (timer !== null && settled.size === 0 && strikes.size === 0) {
      clearInterval(timer);
      timer = null;
    }
  }

  function sweep(): void {
    const current = now();
    for (const [key, entry] of settled) {
      if (entry.expiresAt <= current) settled.delete(key);
    }
    for (const [key, entry] of strikes) {
      if (entry.expiresAt <= current) strikes.delete(key);
    }
    while (settled.size > maxEntries) {
      const oldest = settled.keys().next().value;
      if (oldest === undefined) break;
      settled.delete(oldest);
    }
    while (strikes.size > maxEntries) {
      const oldest = strikes.keys().next().value;
      if (oldest === undefined) break;
      strikes.delete(oldest);
    }
    stopTimerIfEmpty();
  }

  function ensureTimer(): void {
    if (timer !== null || sweepIntervalMs <= 0) return;
    timer = setInterval(sweep, sweepIntervalMs);
    // No mantiene vivo el proceso (ni cuelga las pruebas).
    if (typeof timer === "object" && "unref" in timer) timer.unref();
  }

  return {
    /** Ejecuta `task` una sola vez por clave y ventana; `shouldRemember` decide si el resultado se recuerda. */
    run(
      rawKey: string,
      task: () => Promise<T>,
      shouldRemember: (value: T) => boolean = () => true,
    ): Promise<T> {
      sweep();
      const key = hash(rawKey);
      const recent = settled.get(key);
      if (recent) return Promise.resolve(recent.value);

      const pending = inflight.get(key);
      if (pending) return pending;

      const exhausted = strikes.get(key);
      if (exhausted && options.transient && exhausted.count >= options.transient.maxAttempts) {
        return Promise.resolve(exhausted.last);
      }

      const promise = task()
        .then((value) => {
          const policy = options.transient;
          if (policy && policy.isTransient(value)) {
            const previous = strikes.get(key);
            strikes.set(key, {
              count: (previous?.count ?? 0) + 1,
              last: value,
              expiresAt: now() + policy.ttlMs,
            });
            ensureTimer();
          } else {
            strikes.delete(key);
          }
          if (shouldRemember(value)) {
            settled.set(key, { value, expiresAt: now() + options.ttlMs });
            ensureTimer();
          }
          sweep();
          return value;
        })
        .finally(() => {
          inflight.delete(key);
        });
      inflight.set(key, promise);
      return promise;
    },

    /** Entradas guardadas (resultados recordados + intentos transitorios). Solo para pruebas y diagnostico. */
    size(): number {
      return settled.size + strikes.size;
    },
  };
}
