import type { ChargeKind, ChargeStatus, SetupPriceVariant } from "@smartprop/shared";
import type { CallFailureKind } from "@/lib/api/server/action-call";
import { failureText } from "./messages";

/** Textos del cobro de configuracion en el backoffice (B1, D43). */

export const CHARGE_KIND_LABELS: Record<ChargeKind, string> = {
  setup: "Configuración",
  proration: "Prorrateo",
};

export const CHARGE_STATUS_LABELS: Record<ChargeStatus, string> = {
  pending: "Pendiente",
  paid: "Pagado",
  expired: "Vencido",
  canceled: "Cancelado",
  waived: "Bonificado",
};

export const CHARGE_STATUS_TONES: Record<
  ChargeStatus,
  "ok" | "warn" | "muted" | "neutral" | "err"
> = {
  pending: "warn",
  paid: "ok",
  expired: "muted",
  canceled: "muted",
  waived: "neutral",
};

export const VARIANT_LABELS: Record<SetupPriceVariant, string> = {
  list: "Lista",
  call: "En llamada",
};

export const CHARGES = {
  generate: {
    title: "Generar link de configuración",
    intro:
      "Elegí el plan y cómo se cotizó. El monto sale del plan en el servidor: no se escribe a mano.",
    plan: "Plan",
    planPlaceholder: "Elegí un plan",
    noPlans: "No hay planes a la venta para elegir.",
    plansError: "No pudimos cargar los planes. Recargá la pantalla para reintentar.",
    variant: "Cómo se cotizó",
    amount: "Monto a cobrar",
    amountMissing:
      "Este plan no tiene arancel de configuración cargado para esa variante: no se puede generar el link.",
    expires: "Vigencia del link",
    expiresHours: (hours: number) =>
      hours >= 72 && hours % 24 === 0 ? `${String(hours / 24)} días` : `${String(hours)} horas`,
    replaceWarning:
      "Generar un link nuevo cancela el anterior: el que ya se compartió deja de valer.",
    submit: "Generar link",
    submitting: "Generando…",
    doneTitle: "Link generado",
    doneAmount: "Monto",
    doneExpires: "Vence el",
    linkLabel: "Link de pago",
    copy: "Copiar link",
    copied: "Link copiado.",
    copyFailed: "No pudimos copiar. Seleccioná el link y copialo a mano.",
    invalidLink: "La API no devolvió un link de pago válido de Mercado Pago. No se muestra.",
    alreadyClosed:
      "La configuración ya está pagada o bonificada, o el estado cambió. Recargá la pantalla.",
    planGone: "Ese plan no está disponible para generar el link. Recargá la pantalla y elegí otro.",
  },
  waive: {
    title: "Bonificar configuración",
    intro:
      "La inmobiliaria no paga la configuración y puede contratar su plan. Queda registrado quién y cuándo.",
    reason: "Motivo",
    reasonHint:
      "Entre 3 y 200 caracteres. No incluyas datos personales (nombres, emails ni teléfonos).",
    submit: "Bonificar configuración",
    submitting: "Bonificando…",
    confirmTitle: "Bonificar la configuración",
    confirmText:
      "La configuración deja de cobrarse y esto no se puede deshacer desde acá. Si había un link de pago pendiente, deja de valer.",
    confirm: "Sí, bonificar",
    done: "Configuración bonificada.",
  },
  complimentary: {
    title: "Bonificación de la suscripción",
    intro:
      "Una inmobiliaria bonificada no paga la suscripción por acuerdo: su panel muestra «Sin cargo» y no le ofrece contratar. Queda registrado quién y cuándo.",
    off: "Esta inmobiliaria no está bonificada.",
    on: "Esta inmobiliaria está bonificada.",
    reasonLabel: "Motivo",
    since: "Desde",
    reasonHint:
      "Entre 3 y 200 caracteres. No incluyas datos personales (nombres, emails ni teléfonos).",
    set: "Bonificar suscripción",
    setting: "Bonificando…",
    setConfirmTitle: "Bonificar la suscripción",
    setConfirmText:
      "El panel de la inmobiliaria va a mostrar «Sin cargo» y no va a poder contratar ni cambiar de plan hasta que quites la bonificación.",
    setConfirm: "Sí, bonificar",
    setDone: "Suscripción bonificada.",
    clear: "Quitar bonificación",
    clearing: "Quitando…",
    clearConfirmTitle: "Quitar la bonificación",
    clearConfirmText:
      "La inmobiliaria vuelve al flujo normal: va a poder contratar un plan y pagarlo con Mercado Pago.",
    clearConfirm: "Sí, quitar",
    clearDone: "Bonificación quitada.",
    subscriptionActive:
      "La inmobiliaria ya paga una suscripción: no se puede bonificar. Para dejarla sin cargo, primero hay que dar de baja su suscripción.",
    invalidTransition:
      "No se puede bonificar una inmobiliaria dada de baja. Recargá la pantalla para ver su estado.",
  },
  list: {
    title: "Cobros",
    empty: "Todavía no hay cobros para esta inmobiliaria.",
    caption: "Cobros de la inmobiliaria",
    kind: "Tipo",
    status: "Estado",
    amount: "Monto",
    variant: "Variante",
    expires: "Vence",
    paid: "Pagado",
    none: "—",
    error: "No pudimos cargar los cobros de la inmobiliaria.",
  },
} as const;

/** Texto de una falla del cobro: lo propio por codigo y, si no, el general del backoffice. */
export function chargeFailureText(
  kind: CallFailureKind,
  code: string | undefined,
  apiMessage: string,
): string {
  if (kind === "conflict" && code === "CONFLICT") return CHARGES.generate.alreadyClosed;
  if (code === "INVALID_TRANSITION") return CHARGES.complimentary.invalidTransition;
  if (code === "SUBSCRIPTION_ACTIVE") return CHARGES.complimentary.subscriptionActive;
  if (code === "PLAN_NOT_FOUND" || code === "PLAN_NOT_SELLABLE") return CHARGES.generate.planGone;
  return failureText(kind, code, apiMessage);
}
