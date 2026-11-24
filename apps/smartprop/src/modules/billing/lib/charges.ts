import { isMercadoPagoCheckoutUrl, type ChargeDto, type SetupInfoDto } from "@smartprop/shared";

/**
 * Reglas de presentacion de un cobro unico (configuracion o prorrateo, D43). La API solo manda el link mientras el
 * cobro esta `pending` y vigente; aca se vuelve a comprobar (segunda barrera) y el link se valida como direccion de
 * Mercado Pago antes de renderizarlo o de redirigir.
 */

/**
 * Link de pago que se puede mostrar: cobro `pending`, no vencido segun el reloj de la pantalla y con una direccion
 * que valida como Mercado Pago. En cualquier otro caso `null`: nunca se muestra el link de un cobro vencido,
 * cancelado, pagado o bonificado.
 */
export function usableCheckoutUrl(charge: ChargeDto, nowMs: number): string | null {
  if (charge.status !== "pending" || charge.checkoutUrl === null || charge.expiresAt === null) {
    return null;
  }
  if (new Date(charge.expiresAt).getTime() <= nowMs) return null;
  return isMercadoPagoCheckoutUrl(charge.checkoutUrl) ? charge.checkoutUrl : null;
}

/**
 * "En acreditacion": Mercado Pago tiene un pago en proceso para el cobro (`ChargeDto.paymentInProgress`, p. ej. un
 * ticket de Rapipago o Pago Facil sin acreditar). Solo con el cobro `pending`. Si la API es anterior y no manda la marca,
 * nunca se muestra "en acreditacion": no se deduce del vencimiento del link.
 */
export function isAwaitingCredit(charge: ChargeDto): boolean {
  return charge.status === "pending" && charge.paymentInProgress === true;
}

/** Cobro `pending` con el link vencido y sin pago en curso: se muestra como "link vencido". */
export function isLinkExpired(charge: ChargeDto, nowMs: number): boolean {
  return (
    charge.status === "pending" &&
    !isAwaitingCredit(charge) &&
    charge.expiresAt !== null &&
    new Date(charge.expiresAt).getTime() <= nowMs
  );
}

/** El alta de la suscripcion exige la configuracion pagada o bonificada (D43.3). */
export function setupSatisfied(setup: SetupInfoDto | null): boolean {
  return setup !== null && (setup.status === "paid" || setup.status === "waived");
}

/** Estado de la configuracion a partir de la lista de cobros (cuando todavia no hay suscripcion). */
export function setupFromCharges(items: readonly ChargeDto[]): SetupInfoDto {
  const setups = items.filter((charge) => charge.kind === "setup");
  const closed = setups.find((charge) => charge.status === "paid" || charge.status === "waived");
  if (closed) return { status: closed.status === "paid" ? "paid" : "waived", charge: closed };
  const open = setups.find((charge) => charge.status === "pending");
  if (open) return { status: "pending", charge: open };
  return { status: "required" };
}
