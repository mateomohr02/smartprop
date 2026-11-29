import { QueryTypes, type Sequelize } from "sequelize";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * Conteos de gestion de UN tenant (D47.5, GM6-05; modelo-datos §8.3.8, SEC-19). SQL crudo permitido solo aca. Todo corre en la
 * transaccion del contexto que recibe (la del job de UN tenant: este repositorio NUNCA abre ni cierra una) y lleva `tenantId = $1`
 * explicito con el del contexto, ademas de RLS. Devuelve SOLO enteros y una marca de tiempo: ni nombres, ni montos, ni ids de personas,
 * contratos o asientos. Los valores viajan como parametros; nada del usuario se interpola.
 *
 * Que se cuenta (decision GM6-05, conservadora; el diseno no lo define con mas detalle):
 *  - `peopleCount`: todas las filas de `Person` del tenant (archivadas y anonimizadas incluidas: siguen existiendo en sus datos);
 *  - `managedPropertiesCount`: inmuebles con al menos un titular cargado (`PropertyOwner`), el mismo criterio de `/properties/managed`;
 *  - `activeContractsCount`: `LeaseContract` en estado `active`;
 *  - `documentsCount`: `Document` `available` (no los `pending` ni los `deleted`);
 *  - `ledgerTransactionsCount` y `lastLedgerActivityAt`: asientos del libro (los de reversa incluidos) y la marca del ultimo.
 */
export interface ManagementStatsCounts {
  peopleCount: number;
  managedPropertiesCount: number;
  activeContractsCount: number;
  documentsCount: number;
  ledgerTransactionsCount: number;
  lastLedgerActivityAt: Date | null;
}

export interface ManagementStatsRow extends ManagementStatsCounts {
  refreshedAt: Date;
}

interface RawCounts {
  people: string;
  properties: string;
  contracts: string;
  documents: string;
  ledger: string;
  lastLedger: Date | null;
}

/** Tenant del contexto: solo se usa desde el contexto de un tenant (jamas `system` ni `superadmin`). */
function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError(
      "Los conteos de gestion solo se calculan desde el contexto de un tenant",
    );
  }
  return ctx.tenantId;
}

export function createManagementStatsRepository(sequelize: Sequelize) {
  return {
    /** Fila actual del tenant (la del contexto) o `null` si el job todavia no calculo ninguna. */
    async find(ctx: TenancyContext): Promise<ManagementStatsRow | null> {
      const rows = await sequelize.query<ManagementStatsRow>(
        `SELECT "peopleCount", "managedPropertiesCount", "activeContractsCount", "documentsCount",
                "ledgerTransactionsCount", "lastLedgerActivityAt", "refreshedAt"
           FROM "ManagementStats" WHERE "tenantId" = $1`,
        { bind: [tenantOf(ctx)], transaction: ctx.transaction, type: QueryTypes.SELECT },
      );
      return rows[0] ?? null;
    },

    /** Cuenta las tablas de gestion del tenant del contexto (siempre filtra por su `tenantId`). */
    async compute(ctx: TenancyContext): Promise<ManagementStatsCounts> {
      const rows = await sequelize.query<RawCounts>(
        `SELECT
           (SELECT count(*) FROM "Person" WHERE "tenantId" = $1)::text AS "people",
           (SELECT count(*) FROM "Property" p WHERE p."tenantId" = $1
              AND EXISTS (SELECT 1 FROM "PropertyOwner" o
                           WHERE o."tenantId" = $1 AND o."propertyId" = p."id"))::text AS "properties",
           (SELECT count(*) FROM "LeaseContract"
             WHERE "tenantId" = $1 AND "status" = 'active')::text AS "contracts",
           (SELECT count(*) FROM "Document"
             WHERE "tenantId" = $1 AND "status" = 'available')::text AS "documents",
           (SELECT count(*) FROM "LedgerTransaction" WHERE "tenantId" = $1)::text AS "ledger",
           (SELECT max("createdAt") FROM "LedgerTransaction" WHERE "tenantId" = $1) AS "lastLedger"`,
        { bind: [tenantOf(ctx)], transaction: ctx.transaction, type: QueryTypes.SELECT },
      );
      const row = rows[0]!;
      return {
        peopleCount: Number(row.people),
        managedPropertiesCount: Number(row.properties),
        activeContractsCount: Number(row.contracts),
        documentsCount: Number(row.documents),
        ledgerTransactionsCount: Number(row.ledger),
        lastLedgerActivityAt: row.lastLedger,
      };
    },

    /** UPSERT de la unica fila del tenant (PK `tenantId`): correrlo dos veces con los mismos datos deja lo mismo. */
    async upsert(ctx: TenancyContext, counts: ManagementStatsCounts, now: Date): Promise<void> {
      await sequelize.query(
        `INSERT INTO "ManagementStats"
           ("tenantId", "peopleCount", "managedPropertiesCount", "activeContractsCount", "documentsCount",
            "ledgerTransactionsCount", "lastLedgerActivityAt", "refreshedAt", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $8)
         ON CONFLICT ("tenantId") DO UPDATE SET
           "peopleCount" = EXCLUDED."peopleCount",
           "managedPropertiesCount" = EXCLUDED."managedPropertiesCount",
           "activeContractsCount" = EXCLUDED."activeContractsCount",
           "documentsCount" = EXCLUDED."documentsCount",
           "ledgerTransactionsCount" = EXCLUDED."ledgerTransactionsCount",
           "lastLedgerActivityAt" = EXCLUDED."lastLedgerActivityAt",
           "refreshedAt" = EXCLUDED."refreshedAt",
           "updatedAt" = EXCLUDED."updatedAt"
         WHERE "ManagementStats"."tenantId" = $1`,
        {
          bind: [
            tenantOf(ctx),
            counts.peopleCount,
            counts.managedPropertiesCount,
            counts.activeContractsCount,
            counts.documentsCount,
            counts.ledgerTransactionsCount,
            counts.lastLedgerActivityAt,
            now,
          ],
          transaction: ctx.transaction,
          type: QueryTypes.INSERT,
        },
      );
    },
  };
}

export type ManagementStatsRepository = ReturnType<typeof createManagementStatsRepository>;
