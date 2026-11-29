import type { AuthHarness } from "../../test-utils/auth-harness.js";

/**
 * Comprobador de los invariantes de liquidaciones, gastos, traspasos y cobertura de `docs/modelo-datos.md` §8 (INV-07, INV-12 y las
 * identidades del libro que salen de ellos) para las pruebas de propiedades de GM5-11. Lee la base como `migrator` (solo lectura) y
 * compara contra OTRO calculo hecho aca a partir del documento, NUNCA llamando a las funciones del codigo bajo prueba
 * (`computeSettlement`, `computeCoverage`, `splitByShares`). Devuelve las violaciones como texto (vacio = todo bien).
 */

export interface SettlementsBookInput {
  tenantId: string;
  /** Propietarios (ids de persona) de los contratos de la corrida. */
  ownerIds: readonly string[];
  /** Texto que identifica la corrida y el paso en cada violacion. */
  label: string;
}

const big = (value: string | number | bigint | null | undefined): bigint => BigInt(value ?? 0);

interface QueryRunner {
  query<T extends object>(sql: string, params?: unknown[]): Promise<T[]>;
}

export const runnerOf = (h: AuthHarness): QueryRunner => ({
  query: async <T extends object>(sql: string, params: unknown[] = []) =>
    (await h.migrator.query(sql, params)).rows as T[],
});

/** Coberturas de una moneda calculadas A MANO desde el libro: Σ cajas de terceros y Σ de las partes positivas de 2.1, 2.3, 2.4 y 2.7. */
export async function coverageFromLedger(
  db: QueryRunner,
  tenantId: string,
  currency: "ARS" | "USD" = "ARS",
): Promise<{ thirdPartyCash: bigint; liabilities: bigint; surplus: bigint }> {
  const cash = await db.query<{ total: string }>(
    `SELECT COALESCE(sum(b."balance"), 0)::text AS total
       FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
       JOIN "CashAccount" c ON c."id" = a."cashAccountId" AND c."tenantId" = a."tenantId"
      WHERE b."tenantId" = $1 AND b."currency" = $2 AND c."custody" = 'third_party'`,
    [tenantId, currency],
  );
  const liabilities = await db.query<{ total: string }>(
    `SELECT COALESCE(sum(b."balance") FILTER (WHERE b."balance" > 0), 0)::text AS total
       FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
      WHERE b."tenantId" = $1 AND b."currency" = $2 AND a."code" IN ('2.1','2.3','2.4','2.7')`,
    [tenantId, currency],
  );
  const thirdPartyCash = big(cash[0]!.total);
  const liability = big(liabilities[0]!.total);
  return { thirdPartyCash, liabilities: liability, surplus: thirdPartyCash - liability };
}

interface SettlementRow {
  id: string;
  ownerPersonId: string;
  status: string;
  number: number | null;
  grossAmount: string;
  lateFeeAmount: string;
  feeAmount: string;
  expenseAmount: string;
  carryoverAmount: string;
  netAmount: string;
  carriedIntoSettlementId: string | null;
  currency: string;
}
interface LineRow {
  settlementId: string;
  kind: string;
  referenceType: string;
  referenceId: string;
  amount: string;
}
interface PayShareRow {
  id: string;
  ownerPersonId: string;
  kind: string;
  grossAmount: string;
  lateFeeAmount: string;
  feeAmount: string;
  settlementId: string | null;
  voidedAt: string | null;
}
interface ExpShareRow {
  id: string;
  ownerPersonId: string;
  amount: string;
  settlementId: string | null;
  voidedAt: string | null;
}

/**
 * Comprueba el libro de liquidaciones tras una operacion. Cada violacion lleva la regla (INV-12, partida doble, identidad de
 * liquidado + pendiente) y el dato que la rompe.
 */
export async function checkSettlementsBook(
  h: AuthHarness,
  input: SettlementsBookInput,
): Promise<string[]> {
  const db = runnerOf(h);
  const { tenantId, label } = input;
  const out: string[] = [];
  const fail = (rule: string, detail: string): void => {
    out.push(`[${label}] ${rule}: ${detail}`);
  };

  // --- Libro balanceado: en cada asiento y moneda, Σ debitos = Σ creditos (INV-01). -----------------------------------------------
  const unbalanced = await db.query<{ id: string; currency: string; diff: string }>(
    `SELECT t."id", e."currency",
            sum(CASE WHEN e."direction" = 'debit' THEN e."amount" ELSE -e."amount" END)::text AS diff
       FROM "LedgerTransaction" t JOIN "LedgerEntry" e ON e."transactionId" = t."id"
      WHERE t."tenantId" = $1 GROUP BY t."id", e."currency"
     HAVING sum(CASE WHEN e."direction" = 'debit' THEN e."amount" ELSE -e."amount" END) <> 0`,
    [tenantId],
  );
  for (const row of unbalanced)
    fail("libro balanceado", `asiento ${row.id} ${row.currency} difiere en ${row.diff}`);

  // --- O-67: nunca dos asientos D vigentes (sin revertir) para una misma liquidacion, y un intento guardado por cada pago. ----------
  const openPays = await db.query<{ id: string; n: number }>(
    `SELECT t."sourceId" AS id, count(*)::int AS n FROM "LedgerTransaction" t
      WHERE t."tenantId" = $1 AND t."kind" = 'settlement_payment'
        AND NOT EXISTS (SELECT 1 FROM "LedgerTransaction" r WHERE r."tenantId" = t."tenantId" AND r."reversesTransactionId" = t."id")
      GROUP BY t."sourceId" HAVING count(*) > 1`,
    [tenantId],
  );
  for (const row of openPays)
    fail(
      "reintento",
      `la liquidacion ${row.id} tiene ${String(row.n)} asientos D vigentes (pago doble)`,
    );
  // Cada intento 1..payAttempt tiene al menos una clave guardada (un intento puede tener mas de una: una clave nueva con el mismo
  // cuerpo sobre el pago vigente se anota en ese intento, O-67) y ninguna clave apunta a un intento que no existe.
  const attemptGaps = await db.query<{ id: string; pay: number; saved: number; top: number }>(
    `SELECT s."id", s."payAttempt" AS pay, count(DISTINCT a."attempt")::int AS saved, COALESCE(max(a."attempt"), 0)::int AS top
       FROM "OwnerSettlement" s LEFT JOIN "SettlementPayAttempt" a ON a."settlementId" = s."id" AND a."tenantId" = s."tenantId"
      WHERE s."tenantId" = $1 AND s."payAttempt" > 0
      GROUP BY s."id" HAVING s."payAttempt" <> count(DISTINCT a."attempt") OR s."payAttempt" <> COALESCE(max(a."attempt"), 0)`,
    [tenantId],
  );
  for (const row of attemptGaps)
    fail(
      "reintento",
      `la liquidacion ${row.id} va por el pago ${String(row.pay)} pero guarda ${String(row.saved)} intentos distintos con su clave (el ultimo es el ${String(row.top)})`,
    );

  // --- Datos de liquidaciones ---------------------------------------------------------------------------------------------------
  const settlements = await db.query<SettlementRow>(
    `SELECT "id","ownerPersonId","status","number","grossAmount"::text,"lateFeeAmount"::text,"feeAmount"::text,
            "expenseAmount"::text,"carryoverAmount"::text,"netAmount"::text,"carriedIntoSettlementId","currency"
       FROM "OwnerSettlement" WHERE "tenantId" = $1`,
    [tenantId],
  );
  const byId = new Map(settlements.map((s) => [s.id, s]));
  const lines = await db.query<LineRow>(
    `SELECT "settlementId","kind","referenceType","referenceId","amount"::text AS amount FROM "SettlementLine" WHERE "tenantId" = $1`,
    [tenantId],
  );
  const payShares = await db.query<PayShareRow>(
    `SELECT s."id", s."ownerPersonId", s."kind", s."grossAmount"::text, s."lateFeeAmount"::text, s."feeAmount"::text,
            s."settlementId", s."voidedAt"::text
       FROM "PaymentOwnerShare" s JOIN "LeasePayment" p ON p."id" = s."paymentId" AND p."tenantId" = s."tenantId" JOIN "LeaseContract" lc ON lc."id" = p."contractId" AND lc."tenantId" = p."tenantId"
      WHERE s."tenantId" = $1 AND lc."currency" = 'ARS'`,
    [tenantId],
  );
  const expShares = await db.query<ExpShareRow>(
    `SELECT s."id", s."ownerPersonId", s."amount"::text, s."settlementId", s."voidedAt"::text
       FROM "ExpenseOwnerShare" s JOIN "Expense" e ON e."id" = s."expenseId" AND e."tenantId" = s."tenantId"
      WHERE s."tenantId" = $1 AND e."currency" = 'ARS'`,
    [tenantId],
  );

  // --- INV-12 · cada parte esta en a lo sumo una liquidacion no anulada ------------------------------------------------------------
  const linesOfShare = new Map<string, Set<string>>();
  for (const line of lines) {
    if (line.referenceType === "owner_settlement") continue;
    const settlement = byId.get(line.settlementId);
    if (!settlement || settlement.status === "void") continue;
    const key = `${line.referenceType}:${line.referenceId}`;
    const set = linesOfShare.get(key) ?? new Set<string>();
    set.add(line.settlementId);
    linesOfShare.set(key, set);
  }
  for (const [key, set] of linesOfShare) {
    if (set.size > 1)
      fail("INV-12", `la parte ${key} esta en ${String(set.size)} liquidaciones no anuladas`);
  }

  // --- INV-12 · las marcas coinciden con las lineas ---------------------------------------------------------------------------------
  const linesByRefKind = new Map<string, string[]>();
  for (const line of lines) {
    const key = `${line.settlementId}|${line.referenceType}:${line.referenceId}`;
    linesByRefKind.set(key, [...(linesByRefKind.get(key) ?? []), line.kind]);
  }
  const lineAmount = (
    settlementId: string,
    refType: string,
    refId: string,
    kind: string,
  ): bigint | null => {
    const found = lines.find(
      (l) =>
        l.settlementId === settlementId &&
        l.referenceType === refType &&
        l.referenceId === refId &&
        l.kind === kind,
    );
    return found ? big(found.amount) : null;
  };
  const checkMarkedShare = (
    refType: "payment_owner_share" | "expense_owner_share",
    share: { id: string; settlementId: string | null; voidedAt: string | null },
    expectedKinds: [string, bigint][],
  ): void => {
    const name = `${refType}:${share.id}`;
    if (share.settlementId === null) {
      if (linesOfShare.has(name)) {
        const set = [...(linesOfShare.get(name) ?? [])];
        // Una parte sin marca puede figurar en un BORRADOR (vista previa); nunca en una emitida o pagada.
        for (const sid of set) {
          const st = byId.get(sid)?.status;
          if (st === "issued" || st === "paid") {
            fail("INV-12", `${name} figura en la liquidacion ${st} ${sid} pero no esta marcada`);
          }
        }
      }
      return;
    }
    const settlement = byId.get(share.settlementId);
    if (!settlement) {
      fail("INV-12", `${name} apunta a la liquidacion inexistente ${share.settlementId}`);
      return;
    }
    if (settlement.status !== "issued" && settlement.status !== "paid") {
      fail(
        "INV-12",
        `${name} esta marcada con una liquidacion ${settlement.status} (${share.settlementId})`,
      );
    }
    if (share.voidedAt !== null)
      fail("INV-12", `${name} esta anulada y sigue marcada en ${share.settlementId}`);
    for (const [kind, amount] of expectedKinds) {
      if (amount === 0n) continue;
      const got = lineAmount(share.settlementId, refType, share.id, kind);
      if (got === null) {
        fail(
          "INV-12",
          `${name} marcada en ${share.settlementId} sin su linea ${kind} (${String(amount)})`,
        );
      } else if (got !== amount) {
        fail(
          "liquidacion al centavo",
          `${name} linea ${kind}: ${String(got)} y la parte vale ${String(amount)}`,
        );
      }
    }
    const expectedSet = new Set(expectedKinds.filter(([, a]) => a !== 0n).map(([k]) => k));
    const actualKinds = linesByRefKind.get(`${share.settlementId}|${refType}:${share.id}`) ?? [];
    for (const kind of actualKinds) {
      if (!expectedSet.has(kind))
        fail("INV-12", `${name} tiene una linea ${kind} de mas en ${share.settlementId}`);
    }
  };
  for (const share of payShares) {
    const gross = big(share.grossAmount);
    checkMarkedShare("payment_owner_share", share, [
      [share.kind === "collection" ? "collection" : "reversal", gross],
      ["late_fee", big(share.lateFeeAmount)],
      ["fee", -big(share.feeAmount)],
    ]);
  }
  for (const share of expShares) {
    checkMarkedShare("expense_owner_share", share, [["expense", -big(share.amount)]]);
  }
  // Toda linea de una liquidacion emitida o pagada apunta a una parte marcada con ELLA.
  const payById = new Map(payShares.map((s) => [s.id, s]));
  const expById = new Map(expShares.map((s) => [s.id, s]));
  for (const line of lines) {
    const settlement = byId.get(line.settlementId);
    if (!settlement || (settlement.status !== "issued" && settlement.status !== "paid")) continue;
    if (line.referenceType === "payment_owner_share") {
      const share = payById.get(line.referenceId);
      if (!share || share.settlementId !== line.settlementId) {
        fail(
          "INV-12",
          `la linea ${line.kind} de ${line.settlementId} apunta a una parte que no esta marcada con ella`,
        );
      }
    } else if (line.referenceType === "expense_owner_share") {
      const share = expById.get(line.referenceId);
      if (!share || share.settlementId !== line.settlementId) {
        fail(
          "INV-12",
          `la linea ${line.kind} de ${line.settlementId} apunta a un gasto que no esta marcado con ella`,
        );
      }
    }
  }

  // --- Totales de cada liquidacion emitida o pagada = suma de sus lineas ---------------------------------------------------------------
  for (const s of settlements) {
    if (s.status !== "issued" && s.status !== "paid") continue;
    const mine = lines.filter((l) => l.settlementId === s.id);
    const sum = (kinds: string[]): bigint =>
      mine.filter((l) => kinds.includes(l.kind)).reduce((total, l) => total + big(l.amount), 0n);
    const gross = sum(["collection", "reversal"]);
    const late = sum(["late_fee"]);
    const fee = -sum(["fee"]);
    const expense = -sum(["expense"]);
    const carry = sum(["carryover"]);
    const net = gross + late - fee - expense + carry;
    const stored = [
      s.grossAmount,
      s.lateFeeAmount,
      s.feeAmount,
      s.expenseAmount,
      s.carryoverAmount,
      s.netAmount,
    ].map(big);
    const computed = [gross, late, fee, expense, carry, net];
    if (stored.some((v, i) => v !== computed[i])) {
      fail(
        "liquidacion al centavo",
        `totales de ${s.id} (${stored.join(",")}) no salen de sus lineas (${computed.join(",")})`,
      );
    }
    if (s.number === null) fail("liquidacion", `${s.id} ${s.status} sin numero`);
  }

  // --- Numeracion sin saltos entre las liquidaciones numeradas ---------------------------------------------------------------------------
  const numbers = settlements
    .map((s) => s.number)
    .filter((n): n is number => n !== null)
    .sort((a, b) => a - b);
  for (let i = 1; i < numbers.length; i += 1) {
    if (numbers[i] !== numbers[i - 1]! + 1)
      fail("numeracion", `salto entre ${String(numbers[i - 1])} y ${String(numbers[i])}`);
  }

  // --- Arrastre: cada liquidacion cerrada con neto negativo se arrastra a lo sumo una vez, a una liquidacion viva que lo lleva en una linea ----
  for (const s of settlements) {
    if (s.carriedIntoSettlementId === null) continue;
    const target = byId.get(s.carriedIntoSettlementId);
    if (!target || target.status === "void") {
      fail(
        "arrastre",
        `${s.id} se arrastro a ${s.carriedIntoSettlementId} (${target?.status ?? "inexistente"})`,
      );
      continue;
    }
    if (s.status !== "paid" || big(s.netAmount) > 0n) {
      fail("arrastre", `${s.id} (${s.status}, neto ${s.netAmount}) no deberia arrastrarse`);
    }
    if (target.ownerPersonId !== s.ownerPersonId)
      fail("arrastre", `${s.id} se arrastro al propietario equivocado`);
    if (big(s.netAmount) < 0n && (target.status === "issued" || target.status === "paid")) {
      const carry = lineAmount(target.id, "owner_settlement", s.id, "carryover");
      if (carry !== big(s.netAmount)) {
        fail(
          "arrastre",
          `la liquidacion ${target.id} lleva ${String(carry)} del arrastre de ${s.id} (neto ${s.netAmount})`,
        );
      }
    }
  }

  // --- Por propietario: liquidado + pendiente = acreditado, y el libro cuadra con eso ----------------------------------------------------------
  for (const ownerId of input.ownerIds) {
    const mineShares = payShares.filter((s) => s.ownerPersonId === ownerId && s.voidedAt === null);
    const mineExpenses = expShares.filter(
      (s) => s.ownerPersonId === ownerId && s.voidedAt === null,
    );
    const payNet = (s: PayShareRow): bigint =>
      big(s.grossAmount) + big(s.lateFeeAmount) - big(s.feeAmount);
    const credited =
      mineShares.reduce((t, s) => t + payNet(s), 0n) -
      mineExpenses.reduce((t, s) => t + big(s.amount), 0n);
    const settledShares =
      mineShares.filter((s) => s.settlementId !== null).reduce((t, s) => t + payNet(s), 0n) -
      mineExpenses.filter((s) => s.settlementId !== null).reduce((t, s) => t + big(s.amount), 0n);
    const pendingShares =
      mineShares.filter((s) => s.settlementId === null).reduce((t, s) => t + payNet(s), 0n) -
      mineExpenses.filter((s) => s.settlementId === null).reduce((t, s) => t + big(s.amount), 0n);
    // Lo liquidado segun las liquidaciones emitidas o pagadas (sin el arrastre, que es una deuda ya contada).
    const settled = settlements
      .filter(
        (s) =>
          s.ownerPersonId === ownerId &&
          s.currency === "ARS" &&
          (s.status === "issued" || s.status === "paid"),
      )
      .reduce((t, s) => t + big(s.netAmount) - big(s.carryoverAmount), 0n);
    if (settled !== settledShares) {
      fail(
        "liquidado + pendiente = acreditado",
        `propietario ${ownerId}: las liquidaciones suman ${String(settled)} sin arrastre y sus partes marcadas ${String(settledShares)}`,
      );
    }
    if (settled + pendingShares !== credited) {
      fail(
        "liquidado + pendiente = acreditado",
        `propietario ${ownerId}: liquidado ${String(settled)} + pendiente ${String(pendingShares)} != acreditado ${String(credited)}`,
      );
    }
    const cashPaid = settlements
      .filter(
        (s) =>
          s.ownerPersonId === ownerId &&
          s.currency === "ARS" &&
          s.status === "paid" &&
          big(s.netAmount) > 0n,
      )
      .reduce((t, s) => t + big(s.netAmount), 0n);
    const ledger = await db.query<{ balance: string }>(
      `SELECT COALESCE(sum(b."balance"), 0)::text AS balance FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
        WHERE b."tenantId" = $1 AND a."code" = '2.1' AND a."personId" = $2 AND b."currency" = 'ARS'`,
      [tenantId, ownerId],
    );
    const payable = big(ledger[0]!.balance);
    if (payable !== credited - cashPaid) {
      fail(
        "2.1 = acreditado - pagado",
        `propietario ${ownerId}: 2.1 vale ${String(payable)} y acreditado ${String(credited)} - pagado ${String(cashPaid)} = ${String(credited - cashPaid)}`,
      );
    }
  }

  return out;
}
