import {
  type CashAccountKind,
  type CoverageLiabilityCode,
  computeCoverage,
  parseAlertData,
  type AlertData,
  type ManagementCurrency,
} from "@smartprop/shared";
import { QueryTypes, type Sequelize } from "sequelize";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * `Alert.data` de `coverage_deficit`, validado con el mismo schema que el job diario (`management-alerts/coverage.ts`): el faltante es
 * un entero seguro entre 1 y `MAX_MANAGEMENT_AMOUNT`. `null` si no cumple (un faltante fuera de rango no es un monto representable):
 * mismo criterio que el job, la alerta no se escribe en vez de guardar un `Number` sin validar en el `jsonb`.
 */
export function coverageDeficitAlertData(
  deficit: bigint,
  currency: ManagementCurrency,
): AlertData<"coverage_deficit"> | null {
  try {
    return parseAlertData("coverage_deficit", { deficitAmount: Number(deficit), currency });
  } catch {
    return null;
  }
}

/**
 * UNICA consulta de la cobertura de terceros (INV-07, D48 O-18; GM5-13). Antes habia tres lecturas (gastos, cobros y traspasos) con
 * criterios parecidos pero no iguales; ahora gastos, cobros (alerta `coverage_deficit`, O-66) y traspasos leen la misma foto.
 *
 * Criterio (modelo-datos, INV-07): fondos = cada caja con custodia `third_party` (la CAJA decide, no el codigo de su cuenta; incluidas
 * las inactivas, que pueden tener saldo tras una reversa); pasivos = cada sub-cuenta de `2.1`, `2.3`, `2.4` y `2.7`, y solo cuenta su
 * parte positiva (`computeCoverage`: el saldo negativo de un propietario no libera fondos de otro). Todo en UNA sola consulta (una sola
 * foto). Lee la vista de saldos DENTRO de la capa de datos (la unica que puede, N3). Quien decide con estos saldos debe haber tomado antes
 * el bloqueo por moneda del libro (`LedgerService.readThirdPartyFunds` / `cashAccountBalances` con `lockCurrency`).
 */

/** Saldos que la cobertura necesita, de UNA moneda: cada caja de terceros y cada sub-cuenta de pasivo (con su saldo normal). */
export interface CoverageSnapshot {
  currency: ManagementCurrency;
  cashAccounts: Array<{ id: string; name: string; kind: CashAccountKind; balance: bigint }>;
  liabilities: Record<CoverageLiabilityCode, bigint[]>;
}

/** Totales de una moneda: lo que hay en cajas de terceros y la suma de los saldos positivos de sus pasivos. */
export interface CoverageTotals {
  thirdPartyCash: bigint;
  liabilities: bigint;
  /** `computeCoverage(...).deficit`: `max(0, liabilities - thirdPartyCash)`. */
  deficit: bigint;
}

function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("La cobertura solo se lee desde el contexto de un tenant");
  }
  return ctx.tenantId;
}

export function createCoverageQueries(sequelize: Sequelize) {
  /** Fotos por moneda (o de una sola con `currency`, que siempre vuelve aunque este vacia: cobertura 0). */
  async function readSnapshots(
    ctx: TenancyContext,
    currency: ManagementCurrency | null = null,
  ): Promise<CoverageSnapshot[]> {
    const rows = await sequelize.query<{
      type: "cash" | "liability";
      currency: ManagementCurrency;
      id: string | null;
      name: string | null;
      kind: CashAccountKind | null;
      code: CoverageLiabilityCode | null;
      balance: string;
    }>(
      `SELECT 'cash' AS "type", c."currency", c."id", c."name", c."kind", NULL::text AS "code",
              COALESCE(sum(b."balance"), 0)::text AS "balance"
         FROM "CashAccount" c
         LEFT JOIN "LedgerAccount" a ON a."cashAccountId" = c."id" AND a."tenantId" = c."tenantId"
         LEFT JOIN "LedgerBalance" b ON b."accountId" = a."id" AND b."tenantId" = a."tenantId"
        WHERE c."tenantId" = $1 AND c."custody" = 'third_party' AND ($2::text IS NULL OR c."currency" = $2::text)
        GROUP BY c."id"
       UNION ALL
       SELECT 'liability', b."currency", NULL::uuid, NULL::text, NULL::text, a."code", b."balance"::text
         FROM "LedgerBalance" b
         JOIN "LedgerAccount" a ON a."id" = b."accountId" AND a."tenantId" = b."tenantId"
        WHERE b."tenantId" = $1 AND a."code" IN ('2.1', '2.3', '2.4', '2.7')
          AND ($2::text IS NULL OR b."currency" = $2::text)`,
      { bind: [tenantOf(ctx), currency], transaction: ctx.transaction, type: QueryTypes.SELECT },
    );
    const byCurrency = new Map<ManagementCurrency, CoverageSnapshot>();
    const snapshotOf = (c: ManagementCurrency): CoverageSnapshot => {
      let snapshot = byCurrency.get(c);
      if (!snapshot) {
        snapshot = {
          currency: c,
          cashAccounts: [],
          liabilities: { "2.1": [], "2.3": [], "2.4": [], "2.7": [] },
        };
        byCurrency.set(c, snapshot);
      }
      return snapshot;
    };
    for (const row of rows) {
      const snapshot = snapshotOf(row.currency);
      if (row.type === "cash" && row.id && row.name && row.kind) {
        snapshot.cashAccounts.push({
          id: row.id,
          name: row.name,
          kind: row.kind,
          balance: BigInt(row.balance),
        });
      } else if (row.type === "liability" && row.code) {
        snapshot.liabilities[row.code].push(BigInt(row.balance));
      }
    }
    if (currency !== null) snapshotOf(currency);
    for (const snapshot of byCurrency.values()) {
      snapshot.cashAccounts.sort(
        (x, y) =>
          x.name.toLowerCase().localeCompare(y.name.toLowerCase()) || x.id.localeCompare(y.id),
      );
    }
    return [...byCurrency.values()];
  }

  /** Totales de UNA moneda, con la misma funcion pura (`computeCoverage`) que usa el panel. */
  async function readTotals(
    ctx: TenancyContext,
    currency: ManagementCurrency,
  ): Promise<CoverageTotals> {
    const [snapshot] = await readSnapshots(ctx, currency);
    const result = computeCoverage({
      thirdPartyCashBalances: (snapshot?.cashAccounts ?? []).map((account) => account.balance),
      liabilityBalances: snapshot?.liabilities ?? { "2.1": [], "2.3": [], "2.4": [], "2.7": [] },
    });
    return {
      thirdPartyCash: result.thirdPartyCash,
      liabilities: result.liabilitiesTotal,
      deficit: result.deficit,
    };
  }

  /**
   * UNICA vía que levanta la alerta `coverage_deficit` de una moneda fuera del job diario (O-75: reversa del owner de O-49 y gasto
   * reconocido de O-66). Criterio unico: el deficit de INV-07 de `computeCoverage` (`readTotals`), el mismo que usa el job diario; un
   * saldo negativo de `2.1` o `2.7` de una persona NO la abre por si solo. Si hay faltante: alerta critica, una por moneda
   * (`dedupeKey` unico); abierta se actualiza, resuelta se reabre, descartada no se toca. `data` lleva solo faltante y moneda (sin PII).
   * Corre en la transaccion del contexto, con la moneda ya bloqueada. Devuelve el faltante (0n si no hay).
   */
  async function raiseDeficit(
    ctx: TenancyContext,
    input: { currency: ManagementCurrency; at: Date },
  ): Promise<bigint> {
    const { deficit } = await readTotals(ctx, input.currency);
    if (deficit <= 0n) return 0n;
    const data = coverageDeficitAlertData(deficit, input.currency);
    if (data === null) return deficit;
    await sequelize.query(
      `INSERT INTO "Alert" ("tenantId","type","severity","status","dedupeKey","data","createdAt","updatedAt")
       VALUES ($1,'coverage_deficit','critical','open',$2,$3::jsonb,$4,$4)
       ON CONFLICT ("tenantId","dedupeKey") DO UPDATE
         SET "status" = 'open', "severity" = 'critical', "data" = EXCLUDED."data", "updatedAt" = EXCLUDED."updatedAt"
       WHERE "Alert"."status" <> 'dismissed'`,
      {
        bind: [tenantOf(ctx), `coverage_deficit:${input.currency}`, JSON.stringify(data), input.at],
        transaction: ctx.transaction,
        type: QueryTypes.RAW,
      },
    );
    return deficit;
  }

  return { readSnapshots, readTotals, raiseDeficit };
}

export type CoverageQueries = ReturnType<typeof createCoverageQueries>;
