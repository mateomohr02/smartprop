/** Resultado que la accion de servidor devuelve al formulario. La interfaz decide por `kind`, nunca por texto de la API. */
export type InquiryActionResult =
  | { ok: true }
  | { ok: false; kind: "validation"; fieldErrors: Record<string, string> }
  | { ok: false; kind: "limited"; retryAfterSeconds: number }
  | { ok: false; kind: "unavailable" };
