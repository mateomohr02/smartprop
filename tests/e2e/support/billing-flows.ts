import type { PlanSlug } from "@smartprop/shared";
import { expect } from "../fixtures";
import type { Api } from "./api";
import { dataOf, subscriptionRow, type ChargeDtoLite } from "./billing-d43";
import type { TestDb } from "./db";
import { sim, type SimPayment } from "./mercadopago-sim";

/**
 * Flujos completos por la API (la parte de una prueba que no es el objeto de verificacion): cada uno hace lo que haria la persona
 * y espera por CONDICION (el webhook se procesa en otro proceso), nunca por tiempo.
 */

/** El superadmin genera el link de configuracion (el monto lo calcula el servidor): devuelve el cobro. */
export async function createSetupCharge(
  api: Api,
  token: string,
  tenantId: string,
  planId: string,
  variant: "list" | "call",
): Promise<ChargeDtoLite> {
  const result = await api.post(`/api/v1/admin/tenants/${tenantId}/setup-charge`, {
    token,
    data: { planId, variant },
  });
  expect(result.status, JSON.stringify(result.body)).toBe(201);
  return dataOf<ChargeDtoLite>(result);
}

/** El superadmin bonifica la configuracion. */
export async function waiveSetupCharge(
  api: Api,
  token: string,
  tenantId: string,
  reason = "Piloto de prueba E2E",
): Promise<void> {
  const result = await api.post(`/api/v1/admin/tenants/${tenantId}/setup-charge/waive`, {
    token,
    data: { reason },
  });
  expect(result.status, JSON.stringify(result.body)).toBeLessThan(300);
}

/** Espera por condicion a que el cobro llegue al estado dado (el webhook o el cron lo aplican en otro proceso). */
export async function waitChargeStatus(
  db: TestDb,
  chargeId: string,
  status: string,
): Promise<void> {
  await expect
    .poll(
      async () =>
        (
          await db.one<{ status: string }>(`SELECT "status" FROM "Charge" WHERE "id" = $1`, [
            chargeId,
          ])
        ).status,
      { message: `el cobro llega a ${status}` },
    )
    .toBe(status);
}

/** Paga (aprobado) el link de un cobro en el simulador y espera a que la API lo aplique. */
export async function payChargeApproved(db: TestDb, chargeId: string): Promise<SimPayment> {
  const preference = await sim.preferenceOfCharge(chargeId);
  const paid = await sim.payPreference(preference.id, { outcome: "approved" });
  expect(paid.status, JSON.stringify(paid.body)).toBe(201);
  await waitChargeStatus(db, chargeId, "paid");
  return paid.body.payment;
}

/**
 * Alta de la suscripcion por la API y primer pago aprobado en el simulador: queda `active`. La configuracion tiene que estar
 * paga o bonificada. Devuelve el id de la preaprobacion vigente.
 */
export async function activateSubscription(
  api: Api,
  token: string,
  db: TestDb,
  tenantId: string,
  planSlug: PlanSlug,
  billingCycle: "monthly" | "quarterly" = "monthly",
): Promise<string> {
  const checkout = await api.post("/api/v1/billing/checkout", {
    token,
    data: { planSlug, billingCycle },
  });
  expect(checkout.status, JSON.stringify(checkout.body)).toBe(201);
  expect(dataOf<{ kind: string }>(checkout).kind).toBe("subscription");
  const pending = (await subscriptionRow(db, tenantId))?.pendingProviderSubscriptionId;
  if (!pending) throw new Error("El alta no dejo una preaprobacion pendiente");
  const paid = await sim.payPreapproval(pending, { outcome: "approved" });
  expect(paid.status, JSON.stringify(paid.body)).toBe(201);
  await expect
    .poll(async () => (await subscriptionRow(db, tenantId))?.providerSubscriptionId, {
      message: "la suscripcion se confirma con el primer pago aprobado",
    })
    .toBe(pending);
  const row = await subscriptionRow(db, tenantId);
  return row!.providerSubscriptionId!;
}
