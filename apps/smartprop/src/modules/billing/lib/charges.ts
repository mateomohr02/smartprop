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
 * "En acreditacion": el link ya vencio pero el cobro sigue `pending`. La API no lo cierra mientras Mercado Pago
 * tiene un pago en proceso (Rapipago, Pago Facil); si no hubiera pago, el cron lo pasa a `expired`. Es una deduccion
 * (el DTO no trae una marca explicita): ver el informe de huecos de contrato.
 */
export function isAwaitingCredit(charge: ChargeDto, nowMs: number): boolean {
  return (
    charge.status === "pending" &&
    charge.expiresAt !== null &&
    new Date(charge.expiresAt).getTime() <= nowMs
  );
}

/** El alta de la suscripcion exige la configuracion pagada o bonificada (D43.3). */
export function setupSatisfied(setup: SetupInfoDto | null): boolean {
  return setup !== null && (setup.status === "paid" || setup.status === "waived");
}

/** Estado de la configuracion a partir de la lista de cobros (cuando todavia no hay suscripcion). */
export function setupFromCharges(items: readonly ChargeDto[], nowMs: number): SetupInfoDto {
  const setups = items.filter((charge) => charge.kind === "setup");
  const closed = setups.find((charge) => charge.status === "paid" || charge.status === "waived");
  if (closed) return { status: closed.status === "paid" ? "paid" : "waived", charge: closed };
  const open = setups.find((charge) => charge.status === "pending");
  if (open && (usableCheckoutUrl(open, nowMs) !== null || isAwaitingCredit(open, nowMs))) {
    return { status: "pending", charge: open };
  }
  return { status: "required" };
}
