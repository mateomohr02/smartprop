import { useState } from "react";

export interface AttemptKeys {
  /**
   * Clave de `Idempotency-Key` del envio que se esta haciendo. Mientras la operacion sea la misma (mismo `fingerprint`: que se
   * hace y con que datos) devuelve SIEMPRE la misma clave, asi un reintento tras un corte de red no duplica el asiento. Si la
   * persona cambia los datos, es otra operacion y lleva otra clave (la API rechaza una clave repetida con otro cuerpo).
   */
  keyFor(fingerprint: string): string;
  /** Cierra el intento (la operacion termino o se rechazo): el proximo envio estrena clave. */
  clear(): void;
}

export function createAttemptKeys(newKey: () => string = () => crypto.randomUUID()): AttemptKeys {
  let attempt: { fingerprint: string; key: string } | null = null;
  return {
    keyFor(fingerprint) {
      if (attempt === null || attempt.fingerprint !== fingerprint) {
        attempt = { fingerprint, key: newKey() };
      }
      return attempt.key;
    },
    clear() {
      attempt = null;
    },
  };
}

/** Una instancia de `createAttemptKeys` por pantalla (no se pierde entre renders). */
export function useAttemptKeys(): AttemptKeys {
  return useState(() => createAttemptKeys())[0];
}
