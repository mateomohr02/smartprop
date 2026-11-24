import "server-only";
import {
  BillingOverviewDtoSchema,
  BillingSubscriptionDtoSchema,
  ChargeListDtoSchema,
  PaymentListDtoSchema,
  PlanListDtoSchema,
  type BillingOverviewDto,
  type BillingSubscriptionDto,
  type ChargeListDto,
  type PaymentListDto,
  type PlanDto,
} from "@smartprop/shared";
import { ApiError } from "@/lib/api/errors";
import { authedRequest } from "@/lib/api/server/authed";

/**
 * Lecturas de la suscripcion (Server Components) por el cliente autenticado. Las rutas `/billing/*` estan exentas del
 * bloqueo por falta de pago (son la pantalla de pago) y solo las ven el dueño y el admin: un agente recibe 403.
 * Los estados de la pantalla son resultados, no errores:
 *  - `empty`: 404, la inmobiliaria no tiene una suscripcion confirmada (hay que contratar).
 *  - `forbidden`: 403 por rol.
 *  - `error`: cualquier otro fallo de la API (la pantalla ofrece reintentar).
 */
export type BillingLoaded<T> =
  | { ok: true; data: T }
  | { ok: false; reason: "empty" | "forbidden" | "error"; statusCode: number };

/** Atrapa solo los errores de la API: un redirect (sesion, pago) tiene que seguir de largo. */
async function load<T>(read: () => Promise<T>): Promise<BillingLoaded<T>> {
  try {
    return { ok: true, data: await read() };
  } catch (error) {
    if (error instanceof ApiError) {
      const reason =
        error.statusCode === 404 ? "empty" : error.statusCode === 403 ? "forbidden" : "error";
      return { ok: false, reason, statusCode: error.statusCode };
    }
    throw error;
  }
}

export function loadSubscription(returnTo: string): Promise<BillingLoaded<BillingSubscriptionDto>> {
  return load(() =>
    authedRequest("/billing/subscription", {
      schema: BillingSubscriptionDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

/**
 * `GET /billing/charges`: cobros propios (configuracion y prorrateos). Es lo que lee P8 para saber el estado de la
 * configuracion antes de que exista la suscripcion (`GET /billing/subscription` es 404 hasta el primer pago).
 */
export function loadCharges(returnTo: string): Promise<BillingLoaded<ChargeListDto>> {
  return load(() =>
    authedRequest("/billing/charges", {
      schema: ChargeListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

/**
 * `GET /billing/overview` (D45): dice si la inmobiliaria esta bonificada («sin cargo»). Si falla, la pantalla se
 * comporta como si no lo estuviera (no rompe P8): cualquier error de la API es un resultado, no una excepcion.
 */
export function loadOverview(returnTo: string): Promise<BillingLoaded<BillingOverviewDto>> {
  return load(() =>
    authedRequest("/billing/overview", {
      schema: BillingOverviewDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadPayments(
  queryString: string,
  returnTo: string,
): Promise<BillingLoaded<PaymentListDto>> {
  return load(() =>
    authedRequest(`/billing/payments${queryString}`, {
      schema: PaymentListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadPlans(returnTo: string): Promise<BillingLoaded<PlanDto[]>> {
  return load(async () => {
    const list = await authedRequest("/billing/plans", {
      schema: PlanListDtoSchema,
      context: "render",
      returnTo,
    });
    return list.items;
  });
}
