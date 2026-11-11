/** Fallos que la UI sabe mostrar. La interfaz decide por `kind`, nunca por el texto de la API. */
export type ActionFailureKind =
  "invalid" | "validation" | "locked" | "conflict" | "expired" | "unavailable";

export type ActionResult<T = null> =
  | { ok: true; data: T }
  | {
      ok: false;
      kind: ActionFailureKind;
      message: string;
      /** Solo con `locked`. */
      retryAfterSeconds?: number;
    };
