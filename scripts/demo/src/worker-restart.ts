import { createHash } from "node:crypto";
import type { DemoProc } from "./state.js";

/** Huella corta y estable de `DEMO_REVALIDATE_MAP` (dominios + puertos; no contiene secretos). */
export function mapFingerprint(map: string): string {
  return createHash("sha256").update(map).digest("hex").slice(0, 16);
}

/**
 * El worker toma `DEMO_REVALIDATE_MAP` UNA vez, al arrancar. Si quedo vivo de una corrida anterior a que existiera un
 * tenant (por ejemplo Altos del Valle), sigue con el mapa viejo: revalidaba a `https://<dominio ficticio>`, fallaba
 * 5 veces y la home del sitio quedaba sin cache actualizada.
 *
 * Se reinicia si esta vivo y su huella no coincide con la actual. Un proceso sin huella (lanzado por una version
 * anterior del CLI) se considera desactualizado: se reinicia una vez y desde entonces queda registrada.
 */
export function workerNeedsRestart(
  proc: DemoProc | undefined,
  isAlive: boolean,
  currentFingerprint: string,
): boolean {
  return proc !== undefined && isAlive && proc.fingerprint !== currentFingerprint;
}
