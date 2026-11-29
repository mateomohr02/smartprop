import {
  cashAccountLedgerCode,
  type CashAccountCreate,
  type CashAccountDto,
  type CashAccountListDto,
  type CashAccountUpdate,
  type CashMovementListDto,
  type CashMovementsQuery,
  type UserRole,
} from "@smartprop/shared";
import type { CashRepository } from "../../db/repositories/management/cash.repository.js";
import { ManagementSettingsModel } from "../../db/models/management-settings.model.js";
import { forbidden, notFound } from "../../shared/http/errors.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";
import type { LedgerService } from "../ledger/ledger.service.js";
import { CASH_AUDIT_ACTIONS, writeCashAudit } from "./cash.audit.js";
import { cashHasBalance, cashNameTaken } from "./cash.errors.js";
import { toCashAccountDto } from "./cash.mapper.js";

export interface CashServiceDeps {
  repository: CashRepository;
  ledger: LedgerService;
}

export interface CashActor {
  userId: string;
}

/** Quien lee la lista: el `agent` solo con `ManagementSettings.agentsCanCollect` y solo ve las cajas activas (D48 O-47). */
export interface CashReader {
  role: UserRole;
}

/**
 * Cajas y bancos (D47, GM4-03). Corre en la transaccion del contexto (la del request): la caja, su cuenta del libro y el `AuditLog`
 * se confirman juntos o ninguno. El `tenantId` sale del contexto; una caja de otro tenant no se ve (RLS + `tenantId` explicito): 404.
 * El saldo nunca se guarda: lo lee del libro. Traspasos, retiros y cobertura son de GM5.
 */
export function createCashService(deps: CashServiceDeps) {
  const { repository, ledger } = deps;

  /** `ManagementSettings.agentsCanCollect` del tenant del contexto (sin fila: `false`, el valor por defecto). */
  async function agentsCanCollect(ctx: TenancyContext): Promise<boolean> {
    if (ctx.kind !== "tenant" || !ctx.tenantId) return false;
    const row = await ManagementSettingsModel.findOne({
      where: { tenantId: ctx.tenantId },
      transaction: ctx.transaction,
    });
    return row?.agentsCanCollect ?? false;
  }

  return {
    /**
     * Todas las cajas con su saldo (activas primero). El `agent` (D48 O-47) solo entra si el dueño activo `agentsCanCollect`
     * (si no, 403 antes de leer ninguna caja) y recibe unicamente las activas, para elegir donde entra el cobro.
     */
    async list(ctx: TenancyContext, reader: CashReader): Promise<CashAccountListDto> {
      if (reader.role === "agent" && !(await agentsCanCollect(ctx))) throw forbidden();
      const all = await repository.list(ctx);
      const rows = reader.role === "agent" ? all.filter((row) => row.isActive) : all;
      const balances = await ledger.cashAccountBalances(
        ctx,
        rows.map((row) => row.id),
      );
      return rows.map((row) => toCashAccountDto(row, balances.get(row.id) ?? 0));
    },

    /** Alta: crea la caja y su cuenta del libro (`1.1`, `1.2` o `1.3`). 409 `CONFLICT` si hay una activa con el mismo nombre. */
    async create(
      ctx: TenancyContext,
      actor: CashActor,
      input: CashAccountCreate,
    ): Promise<CashAccountDto> {
      const row = await repository.insert(ctx, {
        name: input.name,
        kind: input.kind,
        custody: input.custody,
        currency: input.currency,
        bankName: input.bankName ?? null,
        accountLast4: input.accountLast4 ?? null,
      });
      if (!row) throw cashNameTaken();
      await ledger.ensureAccount(ctx, {
        code: cashAccountLedgerCode(row.kind, row.custody),
        currency: row.currency,
        cashAccountId: row.id,
      });
      await writeCashAudit({
        action: CASH_AUDIT_ACTIONS.created,
        userId: actor.userId,
        entityId: row.id,
        after: {
          kind: row.kind,
          custody: row.custody,
          currency: row.currency,
          isActive: row.isActive,
        },
      });
      return toCashAccountDto(row, 0);
    },

    /**
     * Cambia el nombre y/o el estado. 404 si no es de este tenant. 409 `CONFLICT` si el nombre ya lo tiene otra caja activa (tambien
     * al reactivar) o si se desactiva una caja con saldo distinto de cero (D48 O-45). Sin cambios reales, no escribe nada.
     */
    async update(
      ctx: TenancyContext,
      actor: CashActor,
      id: string,
      input: CashAccountUpdate,
    ): Promise<CashAccountDto> {
      // Al desactivar, la fila de la caja se bloquea `FOR UPDATE` ANTES de leer el saldo: un cobro en curso (que la tiene `FOR SHARE`)
      // termina primero y su asiento ya cuenta en el saldo; uno posterior ve la caja inactiva. Orden: caja -> moneda del libro.
      const current = await repository.findById(ctx, id, { lock: input.isActive === false });
      if (!current) throw notFound();

      const nameChanged = input.name !== undefined && input.name !== current.name;
      const stateChanged = input.isActive !== undefined && input.isActive !== current.isActive;
      const deactivating = stateChanged && input.isActive === false;
      const willBeActive = stateChanged ? input.isActive === true : current.isActive;

      // Al desactivar, el saldo se lee con el bloqueo por moneda del libro: ningun asiento se cuela entre la lectura y la baja.
      const balances = await ledger.cashAccountBalances(
        ctx,
        [id],
        deactivating ? { lockCurrency: current.currency } : {},
      );
      const balance = balances.get(id) ?? 0;
      if (deactivating && balance !== 0) throw cashHasBalance();

      if (!nameChanged && !stateChanged) return toCashAccountDto(current, balance);

      const targetName = nameChanged ? (input.name as string) : current.name;
      if (willBeActive && (await repository.activeNameTaken(ctx, targetName, id))) {
        throw cashNameTaken();
      }
      const updated = await repository.update(ctx, id, {
        name: nameChanged ? input.name : undefined,
        isActive: stateChanged ? input.isActive : undefined,
      });
      if (!updated) throw cashNameTaken();

      await writeCashAudit({
        action: CASH_AUDIT_ACTIONS.updated,
        userId: actor.userId,
        entityId: id,
        before: { isActive: current.isActive },
        after: { isActive: updated.isActive, nameChanged },
      });
      return toCashAccountDto(updated, balance);
    },

    /** Movimientos de una caja, paginados (por defecto, los mas nuevos primero). 404 si no es de este tenant. */
    async movements(
      ctx: TenancyContext,
      id: string,
      query: CashMovementsQuery,
    ): Promise<CashMovementListDto> {
      return ledger.cashAccountMovements(ctx, id, query);
    },
  };
}

export type CashService = ReturnType<typeof createCashService>;
