import type { Client } from "pg";

/**
 * Liquidaciones EMITIDAS de prueba (D47, migracion 067). Desde la 067, `PaymentOwnerShare.settlementId` lleva FK compuesta a
 * `OwnerSettlement` y un disparador diferido exige que una parte marcada tenga su linea en una liquidacion emitida (INV-12): una prueba
 * que necesita «una parte que ya entro a una liquidacion» ya no puede inventar un uuid. Estos helpers hacen el flujo del servicio de
 * liquidaciones (borrador con sus lineas, numero de la secuencia sin saltos, emision y marca de las partes) con el cliente `migrator`
 * (dueño con BYPASSRLS), en UNA transaccion. Solo siembra: las aserciones se hacen con el rol `app`.
 */

export interface IssuedSettlementRef {
  /** Liquidacion emitida. */
  settlementId: string;
  ownerPersonId: string;
  number: number;
}

interface ShareRow {
  id: string;
  ownerPersonId: string;
  kind: string;
  gross: number;
  late: number;
  fee: number;
}

/**
 * Emite una liquidacion por propietario con TODAS las partes (vigentes y sin liquidar) del cobro `paymentId`, y las marca. Devuelve la
 * liquidacion de cada propietario. El estado `paid` no se siembra: lo decide el servicio de liquidaciones.
 */
export async function issueSettlementsForPayment(
  migrator: Client,
  options: {
    tenantId: string;
    paymentId: string;
    userId: string;
  },
): Promise<IssuedSettlementRef[]> {
  const { tenantId, paymentId, userId } = options;
  await migrator.query("BEGIN");
  try {
    const info = (
      await migrator.query<{ contractId: string; propertyId: string; currency: string }>(
        `SELECT p."contractId", c."propertyId", c."currency" FROM "LeasePayment" p
           JOIN "LeaseContract" c ON c."id" = p."contractId" AND c."tenantId" = p."tenantId"
          WHERE p."id" = $1 AND p."tenantId" = $2`,
        [paymentId, tenantId],
      )
    ).rows[0]!;
    const shares = (
      await migrator.query<ShareRow>(
        `SELECT "id", "ownerPersonId", "kind", "grossAmount"::int AS gross, "lateFeeAmount"::int AS late, "feeAmount"::int AS fee
           FROM "PaymentOwnerShare"
          WHERE "paymentId" = $1 AND "tenantId" = $2 AND "settlementId" IS NULL AND "voidedAt" IS NULL
          ORDER BY "id"`,
        [paymentId, tenantId],
      )
    ).rows;
    const owners = [...new Set(shares.map((s) => s.ownerPersonId))];
    const issued: IssuedSettlementRef[] = [];
    for (const ownerPersonId of owners) {
      const mine = shares.filter((s) => s.ownerPersonId === ownerPersonId);
      const lines: { kind: string; referenceId: string; amount: number }[] = [];
      for (const s of mine) {
        if (s.gross !== 0) {
          lines.push({
            kind: s.kind === "collection" ? "collection" : "reversal",
            referenceId: s.id,
            amount: s.gross,
          });
        }
        if (s.late !== 0) lines.push({ kind: "late_fee", referenceId: s.id, amount: s.late });
        if (s.fee !== 0) lines.push({ kind: "fee", referenceId: s.id, amount: -s.fee });
      }
      const sum = (kinds: string[]): number =>
        lines.filter((l) => kinds.includes(l.kind)).reduce((total, l) => total + l.amount, 0);
      const gross = sum(["collection", "reversal"]);
      const lateFee = sum(["late_fee"]);
      const fee = -sum(["fee"]);
      const net = gross + lateFee - fee;
      const settlementId = (
        await migrator.query<{ id: string }>(
          `INSERT INTO "OwnerSettlement"
             ("tenantId","ownerPersonId","currency","cutoffDate","grossAmount","lateFeeAmount","feeAmount","netAmount","createdBy")
           VALUES ($1,$2,$3,CURRENT_DATE,$4,$5,$6,$7,$8) RETURNING "id"`,
          [tenantId, ownerPersonId, info.currency, gross, lateFee, fee, net, userId],
        )
      ).rows[0]!.id;
      for (const [index, line] of lines.entries()) {
        await migrator.query(
          `INSERT INTO "SettlementLine"
             ("tenantId","settlementId","position","kind","referenceType","referenceId","contractId","propertyId","amount")
           VALUES ($1,$2,$3,$4,'payment_owner_share',$5,$6,$7,$8)`,
          [
            tenantId,
            settlementId,
            index + 1,
            line.kind,
            line.referenceId,
            info.contractId,
            info.propertyId,
            line.amount,
          ],
        );
      }
      const number = (
        await migrator.query<{ lastValue: number }>(
          `INSERT INTO "ManagementSequence" ("tenantId","name","lastValue") VALUES ($1,'settlement',1)
           ON CONFLICT ("tenantId","name") DO UPDATE SET "lastValue" = "ManagementSequence"."lastValue" + 1
           RETURNING "lastValue"`,
          [tenantId],
        )
      ).rows[0]!.lastValue;
      await migrator.query(
        `UPDATE "OwnerSettlement" SET "status" = 'issued', "number" = $3, "issuedOn" = CURRENT_DATE, "issuedBy" = $4,
                "updatedAt" = now() WHERE "id" = $1 AND "tenantId" = $2`,
        [settlementId, tenantId, number, userId],
      );
      await migrator.query(
        `UPDATE "PaymentOwnerShare" SET "settlementId" = $2, "updatedAt" = now() WHERE "id" = ANY($1::uuid[])`,
        [mine.map((s) => s.id), settlementId],
      );
      issued.push({ settlementId, ownerPersonId, number });
    }
    await migrator.query("COMMIT");
    return issued;
  } catch (error) {
    await migrator.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}
