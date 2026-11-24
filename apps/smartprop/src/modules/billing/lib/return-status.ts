type SearchValue = string | string[] | undefined;

const REJECTED = new Set(["rejected"]);

function one(value: SearchValue): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === "string" ? first.toLowerCase() : null;
}

/**
 * `true` si la persona vuelve de Mercado Pago con un pago rechazado. La API arma las direcciones de retorno con
 * `?resultado=exito|pendiente|fallido` (`buildChargeBackUrls`) y Mercado Pago agrega `status` y `collection_status`.
 * Es solo una pista de pantalla: no cambia ningun estado ni se confia en ella para nada mas (la verdad la da la API:
 * el cobro sigue pendiente hasta que un pago aprobado lo cierre). Ver el hueco de contrato: `ChargeDto` no trae el
 * ultimo resultado del pago.
 */
export function isRejectedReturn(search: Record<string, SearchValue>): boolean {
  if (one(search.resultado) === "fallido") return true;
  const status = one(search.status) ?? one(search.collection_status);
  return status !== null && REJECTED.has(status);
}
