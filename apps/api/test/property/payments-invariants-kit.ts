import { expect } from "vitest";
import type { AuthHarness } from "../../test-utils/auth-harness.js";

/**
 * Comprobador de los invariantes de cobranzas de `docs/modelo-datos.md` §8 (INV-05, INV-10, INV-11 e INV-13, mas las identidades del libro
 * que salen de ellos: O-43, INV-06 y la cobertura de INV-07). Lee la base como `migrator` (solo lectura) y compara contra OTRO calculo
 * hecho aca a partir del documento, NUNCA llamando a las funciones del codigo bajo prueba (`computeFee`, `splitByShares`, `allocatePayment`).
 * Lo usan las pruebas de propiedades de cobros y de concurrencia.
 */

export interface TrackedContract {
  id: string;
  /** Propietarios (los ids de persona; el reparto sale de `LeaseContractOwner`). */
  ownerIds: string[];
  adminFeeBp: number;
  adminFeeBase: "rent" | "owner_collected";
  lateFeeDestination: "owner" | "agency";
}

export interface BookInput {
  tenantId: string;
  contracts: TrackedContract[];
  /** Caja de terceros donde entran TODOS los cobros de estos contratos (una caja nueva por corrida). */
  cashAccountId: string;
  /** Saldos de `2.7` y `4.4` del tenant ANTES de empezar (siembra comun incluida). */
  baseline: { fees: bigint; agency: bigint };
  /**
   * Contratos donde se revirtio un cobro que NO era el ultimo (decision O-50: los honorarios ya retenidos no se devuelven y pueden
   * diferir de `redondeo(base x bp)` por redondeo). Ahi INV-13 se acepta con una tolerancia de 1 centavo por cobro.
   */
  looseFees: ReadonlySet<string>;
  label: string;
  /**
   * Que hacer con las violaciones de O-43 (el reparto de una cuota cancelada cierra exacto contra el asiento A): `assert` (por defecto)
   * falla en el acto; `collect` las devuelve para que la prueba las afirme aparte (hallazgo GM4-10-H1).
   */
  closing?: "assert" | "collect";
}

const big = (value: string | number | bigint): bigint => BigInt(value);

/** `redondeo(x * bp / 10000)` mitad hacia arriba, escrito de nuevo a partir del documento. */
const roundedBp = (base: bigint, bp: number): bigint => (base * BigInt(bp) + 5_000n) / 10_000n;

/**
 * Reparto de `amount` entre propietarios (ordenados por `personId`) acumulado por prefijos: el i-esimo recibe
 * `floor(x * C_i / 10000) - floor(x * C_(i-1) / 10000)` (`docs/modelo-datos.md` §8.3.6). Escrito de nuevo a partir del documento.
 */
function prefixSplit(
  amount: bigint,
  owners: { personId: string; shareBp: number }[],
): Map<string, bigint> {
  const sorted = [...owners].sort((a, b) => (a.personId < b.personId ? -1 : 1));
  const out = new Map<string, bigint>();
  let prefix = 0n;
  let previous = 0n;
  for (const owner of sorted) {
    prefix += BigInt(owner.shareBp);
    const upTo = (amount * prefix) / 10_000n;
    out.set(owner.personId, upTo - previous);
    previous = upTo;
  }
  return out;
}

interface PaymentRow {
  id: string;
  contractId: string;
  amount: string;
  principalAmount: string;
  lateFeeAmount: string;
  status: string;
  cashAccountId: string;
}
interface AllocRow {
  paymentId: string;
  installmentId: string;
  kind: string;
  amount: string;
  lineKind: string | null;
}
interface ShareRow {
  paymentId: string;
  ownerPersonId: string;
  kind: string;
  grossAmount: string;
  lateFeeAmount: string;
  feeAmount: string;
  voided: boolean;
}
interface InstallmentRow {
  id: string;
  contractId: string;
  status: string;
  totalAmount: string;
  paidAmount: string;
  lateFeeUnpaid: string;
  issuedAt: string | null;
}

export async function checkBook(h: AuthHarness, input: BookInput): Promise<string[]> {
  const closingViolations: string[] = [];
  const closing = (actual: bigint, expected: bigint, message: string): void => {
    if (actual !== expected && process.env.PAYMENTS_DEBUG)
      console.error(`[O-43] ${message}: ${String(expected)} vs ${String(actual)}`);
    if (input.closing === "collect") {
      if (actual !== expected)
        closingViolations.push(
          `${message}: esperado ${String(expected)}, obtenido ${String(actual)}`,
        );
    } else {
      expect(actual, message).toBe(expected);
    }
  };
  const q = async <T extends object>(sql: string, params: unknown[] = []): Promise<T[]> =>
    (await h.migrator.query(sql, params)).rows as T[];
  const ids = input.contracts.map((c) => c.id);
  const L = input.label;

  const payments = await q<PaymentRow>(
    `SELECT "id","contractId","amount"::text AS amount,"principalAmount"::text AS "principalAmount","lateFeeAmount"::text AS "lateFeeAmount","status","cashAccountId"
       FROM "LeasePayment" WHERE "contractId" = ANY($1::uuid[]) ORDER BY "createdAt","id"`,
    [ids],
  );
  const paymentIds = payments.map((p) => p.id);
  const allocs = await q<AllocRow>(
    `SELECT a."paymentId", a."installmentId", a."kind", a."amount"::text AS amount, l."kind" AS "lineKind"
       FROM "PaymentAllocation" a LEFT JOIN "InstallmentLine" l ON l."id" = a."installmentLineId"
      WHERE a."paymentId" = ANY($1::uuid[])`,
    [paymentIds],
  );
  const shares = await q<ShareRow>(
    `SELECT "paymentId","ownerPersonId","kind","grossAmount"::text AS "grossAmount","lateFeeAmount"::text AS "lateFeeAmount",
            "feeAmount"::text AS "feeAmount", "voidedAt" IS NOT NULL AS voided
       FROM "PaymentOwnerShare" WHERE "paymentId" = ANY($1::uuid[])`,
    [paymentIds],
  );
  const installments = await q<InstallmentRow>(
    `SELECT "id","contractId","status","totalAmount"::text AS "totalAmount","paidAmount"::text AS "paidAmount",
            "lateFeeUnpaid"::text AS "lateFeeUnpaid","issuedAt"::text AS "issuedAt"
       FROM "Installment" WHERE "contractId" = ANY($1::uuid[]) AND "issuedAt" IS NOT NULL`,
    [ids],
  );
  const owners = await q<{ contractId: string; personId: string; shareBp: number }>(
    `SELECT "contractId","personId","shareBp" FROM "LeaseContractOwner" WHERE "contractId" = ANY($1::uuid[])`,
    [ids],
  );
  const receipts = await q<{ paymentId: string; number: number; voided: boolean }>(
    `SELECT "paymentId","number","voidedAt" IS NOT NULL AS voided FROM "Receipt" WHERE "tenantId" = $1 ORDER BY "number"`,
    [input.tenantId],
  );

  const contractOf = new Map(input.contracts.map((c) => [c.id, c]));
  const postedPayments = payments.filter((p) => p.status === "posted");
  const postedIds = new Set(postedPayments.map((p) => p.id));

  // ---------------------------------------------------------------------------------------------------------------
  // INV-11 e INV-05, cobro por cobro.
  // ---------------------------------------------------------------------------------------------------------------
  for (const p of payments) {
    const where = `${L} · cobro ${p.id}`;
    const mine = allocs.filter((a) => a.paymentId === p.id);
    const amount = big(p.amount);
    const principal = big(p.principalAmount);
    const lateFee = big(p.lateFeeAmount);
    const sum = (rows: AllocRow[]): bigint => rows.reduce((s, a) => s + big(a.amount), 0n);

    expect(sum(mine), `${where}: INV-11 Σ imputaciones = monto`).toBe(amount);
    expect(principal + lateFee, `${where}: capital + punitorios = monto`).toBe(amount);
    expect(sum(mine.filter((a) => a.kind === "line")), `${where}: Σ lineas = capital`).toBe(
      principal,
    );
    expect(
      sum(mine.filter((a) => a.kind === "late_fee")),
      `${where}: Σ punitorios = punitorios`,
    ).toBe(lateFee);
    expect(
      mine.every((a) => big(a.amount) > 0n),
      `${where}: toda imputacion es mayor a cero`,
    ).toBe(true);

    const myShares = shares.filter((s) => s.paymentId === p.id && s.kind === "collection");
    if (p.status === "reversed") {
      expect(
        myShares.every((s) => s.voided),
        `${where}: las partes de un cobro revertido estan anuladas`,
      ).toBe(true);
      continue;
    }
    expect(
      myShares.every((s) => !s.voided),
      `${where}: las partes de un cobro vigente no estan anuladas`,
    ).toBe(true);
    const contract = contractOf.get(p.contractId)!;
    if (principal === 0n && contract.lateFeeDestination === "agency") {
      expect(
        myShares,
        `${where}: solo punitorios de la inmobiliaria (sin capital): no hay partes de propietarios`,
      ).toEqual([]);
    }
    const gross = myShares.reduce((s, x) => s + big(x.grossAmount), 0n);
    const ownerLate = myShares.reduce((s, x) => s + big(x.lateFeeAmount), 0n);
    const fees = myShares.reduce((s, x) => s + big(x.feeAmount), 0n);
    const agencyLate = contract.lateFeeDestination === "agency" ? lateFee : 0n;
    expect(gross, `${where}: Σ bruto de los propietarios = capital cobrado`).toBe(principal);
    expect(
      ownerLate,
      `${where}: punitorios de los propietarios = punitorios si el destino es el propietario, 0 si no`,
    ).toBe(contract.lateFeeDestination === "owner" ? lateFee : 0n);
    const net = gross + ownerLate - fees;
    expect(
      net + fees + agencyLate,
      `${where}: INV-05 Σ netos + honorarios + punitorios de la inmobiliaria = monto`,
    ).toBe(amount);
    expect(
      myShares.every(
        (s) => big(s.grossAmount) >= 0n && big(s.feeAmount) >= 0n && big(s.lateFeeAmount) >= 0n,
      ),
      `${where}: ninguna parte de un cobro vigente es negativa`,
    ).toBe(true);
    expect(myShares.length, `${where}: una parte por propietario`).toBeLessThanOrEqual(
      owners.filter((o) => o.contractId === p.contractId).length,
    );
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Recibos: uno por cobro, anulado si y solo si el cobro esta revertido, numeracion del tenant sin saltos.
  // ---------------------------------------------------------------------------------------------------------------
  for (const p of payments) {
    const mine = receipts.filter((r) => r.paymentId === p.id);
    expect(mine, `${L} · cobro ${p.id}: un recibo por cobro`).toHaveLength(1);
    expect(
      mine[0]!.voided,
      `${L} · cobro ${p.id}: recibo anulado si y solo si el cobro esta revertido`,
    ).toBe(p.status === "reversed");
  }
  expect(
    receipts.map((r) => r.number),
    `${L}: recibos sin saltos ni repetidos`,
  ).toEqual(receipts.map((_, index) => index + 1));

  // ---------------------------------------------------------------------------------------------------------------
  // INV-10, cuota por cuota.
  // ---------------------------------------------------------------------------------------------------------------
  for (const i of installments) {
    const where = `${L} · cuota ${i.id}`;
    const paid = allocs
      .filter((a) => a.installmentId === i.id && a.kind === "line" && postedIds.has(a.paymentId))
      .reduce((s, a) => s + big(a.amount), 0n);
    const total = big(i.totalAmount);
    expect(
      big(i.paidAmount),
      `${where}: INV-10 paidAmount = Σ imputaciones a lineas de cobros vigentes`,
    ).toBe(paid);
    expect(
      paid >= 0n && paid <= total,
      `${where}: 0 <= cobrado <= total (${String(paid)} / ${String(total)})`,
    ).toBe(true);
    expect(big(i.lateFeeUnpaid) >= 0n, `${where}: punitorios impagos >= 0`).toBe(true);
    if (i.status !== "void") {
      const derived = paid === 0n ? "issued" : paid < total ? "partial" : "paid";
      expect(i.status, `${where}: INV-10 el estado deriva de lo cobrado y del total`).toBe(derived);
    } else {
      expect(paid, `${where}: una cuota anulada no tiene cobros vigentes`).toBe(0n);
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Por contrato: identidades del libro, O-43 e INV-13.
  // ---------------------------------------------------------------------------------------------------------------
  const balance = async (
    code: string,
    scope: { contractId?: string; personId?: string; cashAccountId?: string },
  ): Promise<bigint> =>
    big(
      (
        await q<{ balance: string }>(
          `SELECT COALESCE(sum(b."balance"), 0)::text AS balance FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
            WHERE b."tenantId" = $1 AND b."currency" = 'ARS' AND a."code" = $2
              AND ($3::uuid IS NULL OR a."contractId" = $3) AND ($4::uuid IS NULL OR a."personId" = $4)
              AND ($5::uuid IS NULL OR a."cashAccountId" = $5)`,
          [
            input.tenantId,
            code,
            scope.contractId ?? null,
            scope.personId ?? null,
            scope.cashAccountId ?? null,
          ],
        )
      )[0]!.balance,
    );

  let totalFees = 0n;
  let totalAgency = 0n;
  let totalPosted = 0n;
  let totalOwed = 0n;
  for (const contract of input.contracts) {
    const where = `${L} · contrato ${contract.id}`;
    const cOwners = owners.filter((o) => o.contractId === contract.id);
    const live = installments.filter((i) => i.contractId === contract.id && i.status !== "void");
    const issuedTotal = live.reduce((s, i) => s + big(i.totalAmount), 0n);
    const cPosted = postedPayments.filter((p) => p.contractId === contract.id);
    const principalPosted = cPosted.reduce((s, p) => s + big(p.principalAmount), 0n);

    expect(
      await balance("1.4", { contractId: contract.id }),
      `${where}: 1.4 = cuotas emitidas - capital cobrado`,
    ).toBe(issuedTotal - principalPosted);

    // A credit por propietario, leido del libro (los asientos A de las cuotas vigentes).
    const credited = new Map<string, bigint>(cOwners.map((o) => [o.personId, 0n]));
    for (const i of live) {
      const rows = await q<{ personId: string; amount: string }>(
        `SELECT a."personId", e."amount"::text AS amount FROM "LedgerTransaction" t JOIN "LedgerEntry" e ON e."transactionId" = t."id"
           JOIN "LedgerAccount" a ON a."id" = e."accountId"
          WHERE t."tenantId" = $1 AND t."idempotencyKey" = $2 AND a."code" = '2.2' AND e."direction" = 'credit'`,
        [input.tenantId, `installment:${i.id}:issue`],
      );
      for (const r of rows)
        credited.set(r.personId, (credited.get(r.personId) ?? 0n) + big(r.amount));
    }

    let sum22 = 0n;
    for (const owner of cOwners) {
      const mine = shares.filter(
        (s) =>
          s.ownerPersonId === owner.personId &&
          s.kind === "collection" &&
          !s.voided &&
          postedIds.has(s.paymentId),
      );
      const gross = mine.reduce((s, x) => s + big(x.grossAmount), 0n);
      const net = mine.reduce(
        (s, x) => s + big(x.grossAmount) + big(x.lateFeeAmount) - big(x.feeAmount),
        0n,
      );
      const fee = mine.reduce((s, x) => s + big(x.feeAmount), 0n);
      totalFees += fee;
      const b22 = await balance("2.2", { personId: owner.personId });
      sum22 += b22;
      expect(
        b22,
        `${where}: 2.2 del propietario = lo acreditado por los asientos A - su bruto cobrado`,
      ).toBe((credited.get(owner.personId) ?? 0n) - gross);
      expect(
        await balance("2.1", { personId: owner.personId }),
        `${where}: 2.1 del propietario = Σ de sus netos`,
      ).toBe(net);

      // INV-13: honorarios acumulados = redondeo(base cobrada acumulada x bp / 10000), sin importar cuantos pagos fueron.
      let base = 0n;
      for (const p of cPosted) {
        for (const a of allocs.filter((x) => x.paymentId === p.id && x.kind === "line")) {
          if (contract.adminFeeBase === "rent" && a.lineKind !== "rent") continue;
          base += prefixSplit(big(a.amount), cOwners).get(owner.personId) ?? 0n;
        }
      }
      const expectedFee = roundedBp(base, contract.adminFeeBp);
      const tolerance = input.looseFees.has(contract.id) ? BigInt(Math.max(2, cPosted.length)) : 0n;
      const diff = fee > expectedFee ? fee - expectedFee : expectedFee - fee;
      expect(
        diff <= tolerance,
        `${where}: INV-13 honorarios de ${owner.personId}: retenidos ${String(fee)} vs redondeo(base ${String(base)} x ${String(contract.adminFeeBp)} bp) = ${String(expectedFee)}`,
      ).toBe(true);
    }
    expect(sum22, `${where}: Σ 2.2 de los propietarios = 1.4 (sin residuos)`).toBe(
      issuedTotal - principalPosted,
    );

    // O-43 por cuota: una cuota cancelada cuyos cobros tocaron SOLO esa cuota cierra, por propietario, con lo acreditado por su asiento A.
    for (const i of live.filter((x) => x.status === "paid")) {
      const touching = new Set(
        allocs
          .filter((a) => a.installmentId === i.id && postedIds.has(a.paymentId))
          .map((a) => a.paymentId),
      );
      const exclusive = [...touching].every(
        (paymentId) =>
          new Set(allocs.filter((a) => a.paymentId === paymentId).map((a) => a.installmentId))
            .size === 1,
      );
      if (!exclusive) continue;
      const rows = await q<{ personId: string; amount: string }>(
        `SELECT a."personId", e."amount"::text AS amount FROM "LedgerTransaction" t JOIN "LedgerEntry" e ON e."transactionId" = t."id"
           JOIN "LedgerAccount" a ON a."id" = e."accountId"
          WHERE t."tenantId" = $1 AND t."idempotencyKey" = $2 AND a."code" = '2.2' AND e."direction" = 'credit'`,
        [input.tenantId, `installment:${i.id}:issue`],
      );
      for (const r of rows) {
        const got = shares
          .filter(
            (s) =>
              touching.has(s.paymentId) &&
              s.kind === "collection" &&
              !s.voided &&
              s.ownerPersonId === r.personId,
          )
          .reduce((s, x) => s + big(x.grossAmount), 0n);
        closing(
          got,
          big(r.amount),
          `${where}: O-43 la cuota ${i.id} cancelada reparte a ${r.personId} exactamente lo que acredito su asiento A`,
        );
      }
    }

    // O-43: con todas las cuotas vigentes canceladas, el 2.2 de cada propietario es exactamente 0.
    if (live.length > 0 && live.every((i) => i.status === "paid")) {
      expect(
        await balance("1.4", { contractId: contract.id }),
        `${where}: todo pago -> 1.4 en 0`,
      ).toBe(0n);
      for (const owner of cOwners) {
        closing(
          await balance("2.2", { personId: owner.personId }),
          0n,
          `${where}: O-43 todo pago -> 2.2 de ${owner.personId} en 0`,
        );
      }
    }

    for (const p of cPosted) {
      if (contract.lateFeeDestination === "agency") totalAgency += big(p.lateFeeAmount);
      totalPosted += big(p.amount);
    }
    totalOwed += principalPosted;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Caja de terceros, fondos propios y cobertura (INV-07 agregada).
  // ---------------------------------------------------------------------------------------------------------------
  const cashPosted = postedPayments
    .filter((p) => p.cashAccountId === input.cashAccountId)
    .reduce((s, p) => s + big(p.amount), 0n);
  const cash = await balance("1.2", { cashAccountId: input.cashAccountId });
  expect(cash, `${L}: el saldo de la caja = Σ de los cobros vigentes`).toBe(cashPosted);
  expect(cash, `${L}: todos los cobros entraron a la caja de la corrida`).toBe(totalPosted);
  expect(
    (await balance("2.7", {})) - input.baseline.fees,
    `${L}: 2.7 = Σ honorarios retenidos de cobros vigentes`,
  ).toBe(totalFees);
  expect(
    (await balance("4.4", {})) - input.baseline.agency,
    `${L}: 4.4 = Σ punitorios de la inmobiliaria cobrados y vigentes`,
  ).toBe(totalAgency);
  let owed21 = 0n;
  for (const contract of input.contracts) {
    for (const owner of owners.filter((o) => o.contractId === contract.id)) {
      owed21 += await balance("2.1", { personId: owner.personId });
    }
  }
  expect(cash, `${L}: INV-07 la caja cubre 2.1 + 2.7 (y el resto son fondos propios: 4.4)`).toBe(
    owed21 + totalFees + totalAgency,
  );
  expect(totalOwed >= 0n).toBe(true);

  // Cada asiento cuadra.
  const unbalanced = await q<{ id: string }>(
    `SELECT t."id" FROM "LedgerTransaction" t JOIN "LedgerEntry" e ON e."transactionId" = t."id"
      WHERE t."tenantId" = $1 GROUP BY t."id", e."currency"
     HAVING sum(CASE WHEN e."direction" = 'debit' THEN e."amount" ELSE -e."amount" END) <> 0`,
    [input.tenantId],
  );
  expect(unbalanced, `${L}: cada asiento cuadra`).toEqual([]);
  return closingViolations;
}
