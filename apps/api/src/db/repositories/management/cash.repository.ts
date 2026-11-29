import type { CashAccountKind, CashCustody, ManagementCurrency } from "@smartprop/shared";
import { QueryTypes, UniqueConstraintError, type Sequelize } from "sequelize";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * Acceso SQL de cajas y bancos (D47, GM4-03; modelo-datos §8.3.1). SQL crudo permitido solo aca. Todo corre en la transaccion del
 * contexto que recibe (este repositorio nunca abre ni cierra una) y lleva `tenantId = $1` explicito, ademas de RLS. Nada del usuario
 * se interpola: todo viaja como parametro. El saldo NO se lee aca: lo da el libro (`ledger.cashAccountBalances`).
 */

export interface CashAccountRecord {
  id: string;
  name: string;
  kind: CashAccountKind;
  custody: CashCustody;
  currency: ManagementCurrency;
  bankName: string | null;
  accountLast4: string | null;
  isActive: boolean;
  createdAt: Date;
}

export interface NewCashAccount {
  name: string;
  kind: CashAccountKind;
  custody: CashCustody;
  currency: ManagementCurrency;
  bankName: string | null;
  accountLast4: string | null;
}

const COLUMNS = `c."id", c."name", c."kind", c."custody", c."currency", c."bankName", c."accountLast4", c."isActive", c."createdAt"`;

function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("Las cajas solo se usan desde el contexto de un tenant");
  }
  return ctx.tenantId;
}

export function createCashRepository(sequelize: Sequelize) {
  async function select<T extends object>(
    ctx: TenancyContext,
    sql: string,
    bind: unknown[],
  ): Promise<T[]> {
    return sequelize.query<T>(sql, { bind, transaction: ctx.transaction, type: QueryTypes.SELECT });
  }

  return {
    /** Todas las cajas del tenant: primero las activas, por nombre. */
    async list(ctx: TenancyContext): Promise<CashAccountRecord[]> {
      return select<CashAccountRecord>(
        ctx,
        `SELECT ${COLUMNS} FROM "CashAccount" c WHERE c."tenantId" = $1 ORDER BY c."isActive" DESC, lower(c."name"), c."id"`,
        [tenantOf(ctx)],
      );
    },

    /** `lock: true` toma `FOR UPDATE`: la desactivacion espera a quien cobra (`FOR SHARE`) y lee el saldo despues (D48 O-45). */
    async findById(
      ctx: TenancyContext,
      id: string,
      options: { lock?: boolean } = {},
    ): Promise<CashAccountRecord | null> {
      const rows = await select<CashAccountRecord>(
        ctx,
        `SELECT ${COLUMNS} FROM "CashAccount" c WHERE c."tenantId" = $1 AND c."id" = $2${options.lock ? ` FOR UPDATE OF c` : ""}`,
        [tenantOf(ctx), id],
      );
      return rows[0] ?? null;
    },

    /** `true` si hay OTRA caja activa con ese nombre (el indice parcial distingue mayusculas, igual que aca). */
    async activeNameTaken(
      ctx: TenancyContext,
      name: string,
      exceptId: string | null,
    ): Promise<boolean> {
      const rows = await select<{ id: string }>(
        ctx,
        `SELECT c."id" FROM "CashAccount" c
          WHERE c."tenantId" = $1 AND c."isActive" AND c."name" = $2 AND ($3::uuid IS NULL OR c."id" <> $3::uuid)
          LIMIT 1`,
        [tenantOf(ctx), name, exceptId],
      );
      return rows.length > 0;
    },

    /** Inserta la caja. Con un nombre activo repetido NO falla ni aborta la transaccion: devuelve `null`. */
    async insert(ctx: TenancyContext, input: NewCashAccount): Promise<CashAccountRecord | null> {
      const rows = await select<CashAccountRecord>(
        ctx,
        `INSERT INTO "CashAccount" AS c ("tenantId","name","kind","custody","currency","bankName","accountLast4")
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT ("tenantId","name") WHERE "isActive" DO NOTHING
         RETURNING ${COLUMNS}`,
        [
          tenantOf(ctx),
          input.name,
          input.kind,
          input.custody,
          input.currency,
          input.bankName,
          input.accountLast4,
        ],
      );
      return rows[0] ?? null;
    },

    /**
     * Cambia nombre y/o estado (lo unico que el trigger admite). Devuelve `null` si un choque de nombre concurrente rompe el
     * indice unico: la transaccion queda abortada y el llamador responde 409 (se revierte entera).
     */
    async update(
      ctx: TenancyContext,
      id: string,
      changes: { name?: string | undefined; isActive?: boolean | undefined },
    ): Promise<CashAccountRecord | null> {
      try {
        const rows = await select<CashAccountRecord>(
          ctx,
          `UPDATE "CashAccount" AS c
              SET "name" = COALESCE($3::text, c."name"), "isActive" = COALESCE($4::boolean, c."isActive"), "updatedAt" = now()
            WHERE c."tenantId" = $1 AND c."id" = $2
          RETURNING ${COLUMNS}`,
          [tenantOf(ctx), id, changes.name ?? null, changes.isActive ?? null],
        );
        return rows[0] ?? null;
      } catch (error) {
        if (error instanceof UniqueConstraintError) return null;
        throw error;
      }
    },
  };
}

export type CashRepository = ReturnType<typeof createCashRepository>;
