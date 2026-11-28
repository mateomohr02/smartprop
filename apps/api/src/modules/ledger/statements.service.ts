import {
  formatReceiptNumber,
  type AccountStatementDto,
  type LesseeStatementDto,
  type LesseeStatementQuery,
  type OwnerStatementDto,
  type OwnerStatementQuery,
  type StatementSectionDto,
} from "@smartprop/shared";
import type { StatementsRepository } from "../../db/repositories/management/statements.repository.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import { notFound } from "../../shared/http/errors.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";
import type { LedgerService } from "./ledger.service.js";
import { statementLineLabel, type StatementLabelContext } from "./statements.labels.js";

/**
 * Cuentas corrientes del inquilino y del propietario (FUN-32, D47 GM4-07). Son una LECTURA del libro: el extracto lo arma
 * `ledger` (saldo inicial, movimientos con su saldo posterior y saldo final por cuenta) y este servicio le suma el contrato del
 * panel (`LesseeStatementDto`, `OwnerStatementDto`): los datos de quien se consulta y una etiqueta por fila, unidas al leer bajo RLS.
 * Un contrato o una persona de otro tenant no existe para la consulta: 404, igual que uno inexistente. Un saldo por moneda: la
 * cuenta del inquilino lleva la moneda del contrato; la del propietario, la de la consulta.
 */

export interface StatementsServiceDeps {
  ledger: LedgerService;
  repository: StatementsRepository;
  clock: Clock;
}

export function createStatementsService({ ledger, repository, clock }: StatementsServiceDeps) {
  async function todayOf(ctx: TenancyContext): Promise<string> {
    const timezone = await repository.findTimezone(ctx);
    if (!timezone) throw notFound();
    return localDay(clock.now(), timezone);
  }

  /** Rango de un extracto sin cuentas (nada que leer): mismos valores por defecto que el del libro. */
  async function emptyRange(
    ctx: TenancyContext,
    range: { from?: string | undefined; to?: string | undefined },
  ): Promise<{ from: string; to: string }> {
    const to = range.to ?? (await todayOf(ctx));
    const from = range.from ?? to;
    return { from: from > to ? to : from, to };
  }

  /** Une el texto de cada fila: periodo de la cuota, recibo del cobro y, para el propietario, honorarios y punitorios. */
  async function labelled(
    ctx: TenancyContext,
    statement: AccountStatementDto,
    ownerPersonId: string | null,
  ): Promise<StatementSectionDto[]> {
    const lines = statement.sections.flatMap((section) => section.lines);
    const ids = (type: "installment" | "lease_payment"): string[] => [
      ...new Set(lines.filter((l) => l.source.type === type).map((l) => l.source.id)),
    ];
    const paymentIds = ids("lease_payment");
    const [periods, receiptRows, shares] = await Promise.all([
      repository.installmentPeriods(ctx, ids("installment")),
      repository.receiptRefs(ctx, paymentIds),
      ownerPersonId
        ? repository.ownerShareFlags(ctx, ownerPersonId, paymentIds)
        : Promise.resolve(new Map<string, { hasFee: boolean; hasLateFee: boolean }>()),
    ]);
    const receipts = new Map<string, string>();
    for (const [paymentId, row] of receiptRows) {
      if (row.pointOfSale !== null && row.number !== null) {
        receipts.set(paymentId, formatReceiptNumber(row.pointOfSale, row.number));
      }
    }
    const context: StatementLabelContext = {
      installmentPeriods: periods,
      receipts,
      ownerShares: shares,
    };
    return statement.sections.map((section) => ({
      ...section,
      lines: section.lines.map((line) => ({
        ...line,
        label: statementLineLabel(line, section.account.code, context),
      })),
    }));
  }

  return {
    /** `GET /ledger/statements/lessee/:contractId`. Un contrato sin cuota emitida devuelve el extracto vacio. */
    async lessee(
      ctx: TenancyContext,
      contractId: string,
      query: LesseeStatementQuery,
    ): Promise<LesseeStatementDto> {
      const contract = await repository.findContract(ctx, contractId);
      if (!contract) throw notFound();
      const statement = await ledger.lesseeStatement(ctx, contractId, query);
      const sections = statement ? await labelled(ctx, statement, null) : [];
      const range = statement ?? (await emptyRange(ctx, query));
      return {
        from: range.from,
        to: range.to,
        currency: contract.currency,
        contract: {
          id: contract.id,
          number: contract.number,
          property: { id: contract.propertyId, address: contract.propertyAddress },
          lessee: { id: contract.lesseeId, name: contract.lesseeName },
        },
        sections,
        balanceDue: sections.find((s) => s.account.code === "1.4")?.closingBalance ?? 0,
      };
    },

    /** `GET /ledger/statements/owner/:personId?currency`. Una persona sin cuentas en esa moneda devuelve el extracto vacio. */
    async owner(
      ctx: TenancyContext,
      personId: string,
      query: OwnerStatementQuery,
    ): Promise<OwnerStatementDto> {
      const person = await repository.findPerson(ctx, personId);
      if (!person) throw notFound();
      const statement = await ledger.ownerStatement(ctx, personId, query);
      const sections = await labelled(ctx, statement, personId);
      return {
        from: statement.from,
        to: statement.to,
        currency: query.currency,
        owner: { id: person.id, name: person.name },
        sections,
        payable: sections.find((s) => s.account.code === "2.1")?.closingBalance ?? 0,
      };
    },
  };
}

export type StatementsService = ReturnType<typeof createStatementsService>;
