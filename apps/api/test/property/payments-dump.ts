import type { AuthHarness } from "../../test-utils/auth-harness.js";

/**
 * Vuelca, en texto, lo necesario para reducir un contraejemplo: por contrato, sus propietarios (bp), cada cuota con sus lineas y lo
 * acreditado a cada propietario por su asiento A, y cada cobro (en orden de alta) con sus imputaciones y sus partes. Solo diagnostico:
 * se agrega al mensaje de una propiedad que falla.
 */
export async function dumpBook(h: AuthHarness, contractIds: string[]): Promise<string> {
  const q = async <T extends object>(sql: string, params: unknown[] = []): Promise<T[]> =>
    (await h.migrator.query(sql, params)).rows as T[];
  const out: string[] = [];
  const short = (id: string): string => id.slice(0, 4);
  for (const contractId of contractIds) {
    const owners = await q<{ personId: string; shareBp: number }>(
      `SELECT "personId","shareBp" FROM "LeaseContractOwner" WHERE "contractId" = $1 ORDER BY "personId"`,
      [contractId],
    );
    out.push(
      `contrato ${short(contractId)} propietarios ${owners.map((o) => `${short(o.personId)}=${String(o.shareBp)}bp`).join(" ")}`,
    );
    const installments = await q<{
      id: string;
      periodMonth: string;
      status: string;
      totalAmount: string;
      paidAmount: string;
    }>(
      `SELECT "id", to_char("periodMonth",'YYYY-MM') AS "periodMonth","status","totalAmount"::text AS "totalAmount","paidAmount"::text AS "paidAmount"
         FROM "Installment" WHERE "contractId" = $1 AND "issuedAt" IS NOT NULL ORDER BY "periodMonth"`,
      [contractId],
    );
    for (const i of installments) {
      const lines = await q<{ position: number; kind: string; amount: string }>(
        `SELECT "position","kind","amount"::text AS amount FROM "InstallmentLine" WHERE "installmentId" = $1 ORDER BY "position"`,
        [i.id],
      );
      const credits = await q<{ personId: string; amount: string }>(
        `SELECT a."personId", e."amount"::text AS amount FROM "LedgerTransaction" t JOIN "LedgerEntry" e ON e."transactionId" = t."id"
           JOIN "LedgerAccount" a ON a."id" = e."accountId"
          WHERE t."idempotencyKey" = $1 AND a."code" = '2.2' AND e."direction" = 'credit'`,
        [`installment:${i.id}:issue`],
      );
      out.push(
        `  cuota ${i.periodMonth} [${short(i.id)}] ${i.status} total ${i.totalAmount} cobrado ${i.paidAmount} lineas ${lines
          .map((l) => `${String(l.position)}:${l.kind}:${l.amount}`)
          .join(",")} A: ${credits.map((c) => `${short(c.personId)}=${c.amount}`).join(" ")}`,
      );
    }
    const payments = await q<{ id: string; amount: string; status: string; receivedOn: string }>(
      `SELECT "id","amount"::text AS amount,"status", to_char("receivedOn",'YYYY-MM-DD') AS "receivedOn" FROM "LeasePayment"
        WHERE "contractId" = $1 ORDER BY "createdAt","id"`,
      [contractId],
    );
    for (const p of payments) {
      const allocs = await q<{ installmentId: string; kind: string; amount: string }>(
        `SELECT "installmentId","kind","amount"::text AS amount FROM "PaymentAllocation" WHERE "paymentId" = $1 ORDER BY "createdAt","id"`,
        [p.id],
      );
      const shares = await q<{
        ownerPersonId: string;
        grossAmount: string;
        lateFeeAmount: string;
        feeAmount: string;
        voided: boolean;
      }>(
        `SELECT "ownerPersonId","grossAmount"::text AS "grossAmount","lateFeeAmount"::text AS "lateFeeAmount","feeAmount"::text AS "feeAmount",
                "voidedAt" IS NOT NULL AS voided
           FROM "PaymentOwnerShare" WHERE "paymentId" = $1 ORDER BY "ownerPersonId"`,
        [p.id],
      );
      out.push(
        `  cobro [${short(p.id)}] ${p.status} ${p.receivedOn} ${p.amount} imputa ${allocs
          .map(
            (a) =>
              `${short(a.installmentId)}/${a.kind === "late_fee" ? "mora" : "linea"}=${a.amount}`,
          )
          .join(" ")} | partes ${shares
          .map(
            (x) =>
              `${short(x.ownerPersonId)}:bruto ${x.grossAmount} mora ${x.lateFeeAmount} hon ${x.feeAmount}${x.voided ? " (anulada)" : ""}`,
          )
          .join(" ; ")}`,
      );
    }
  }
  return out.join("\n");
}
