import {
  ALERT_SEVERITIES,
  ALERT_TYPES,
  type AlertSeverity,
  type AlertType,
  type LeaseIndexType,
  type ManagementCurrency,
} from "@smartprop/shared";
import { Op } from "sequelize";
import {
  AlertModel,
  DocumentModel,
  LeaseContractModel,
  ManagementSettingsModel,
  OwnerSettlementModel,
  PersonModel,
  RentAdjustmentModel,
  TenantModel,
  UserModel,
} from "../../../db/models/index.js";
import type { TenantSender } from "../../../integrations/email/index.js";
import { localDay as localDayOf } from "../../../shared/clock/index.js";
import { requireContext } from "../../../shared/tenancy/index.js";

/**
 * Lecturas y la unica escritura de los emails de gestion (GM3-07). Todo corre en la transaccion del tenant del job
 * (`app.tenant_id` + RLS) y con `tenantId` en cada `where` (guard del ORM): el dato de otra inmobiliaria nunca aparece. El outbox
 * solo trae ids; el email, el nombre y los montos salen de aca, al ejecutar.
 */

export interface ManagementEmailTenant extends TenantSender {
  timezone: string;
}

export interface RentAdjustmentNoticeData {
  tenant: ManagementEmailTenant;
  adjustment: {
    status: string;
    source: "index" | "manual";
    effectivePeriod: string;
    previousAmount: bigint;
    newAmount: bigint | null;
    startIndexE6: bigint | null;
    endIndexE6: bigint | null;
    noticeSentAt: Date | null;
  };
  contract: {
    currency: ManagementCurrency;
    indexType: LeaseIndexType;
    notifyLesseeOfAdjustments: boolean;
  };
  lessee: { name: string; emailNorm: string | null; anonymizedAt: Date | null };
}

export interface AlertsDigestData {
  tenant: ManagementEmailTenant;
  /** `ManagementSettings.alertDigestEnabled` (por defecto `true`: la fila se crea al primer uso). */
  digestEnabled: boolean;
  /** Alertas abiertas que aparecieron en el dia local pedido. */
  newAlertsCount: number;
  bySeverity: Record<AlertSeverity, number>;
  byType: Record<AlertType, number>;
  /** Dueño y administradores ACTIVOS. */
  recipients: { id: string; email: string }[];
}

export interface SettlementIssuedData {
  tenant: ManagementEmailTenant;
  settlement: {
    status: string;
    number: number | null;
    currency: ManagementCurrency;
    cutoffDate: string;
    netAmount: bigint;
  };
  owner: { name: string; emailNorm: string | null; anonymizedAt: Date | null };
  /** El PDF vigente de la liquidacion (`documentId`); `null` si no tiene uno disponible de esa liquidacion. */
  pdf: { storageKey: string } | null;
}

async function loadTenant(tenantId: string): Promise<ManagementEmailTenant> {
  const { transaction } = requireContext();
  const tenant = await TenantModel.findOne({
    where: { id: tenantId },
    attributes: [
      "id",
      "slug",
      "legalName",
      "domain",
      "emailFromAddress",
      "emailFromName",
      "emailReplyTo",
      "emailDomainStatus",
      "timezone",
    ],
    transaction,
  });
  if (!tenant) throw new Error("tenant inexistente");
  return {
    slug: tenant.slug,
    legalName: tenant.legalName,
    domain: tenant.domain,
    emailFromAddress: tenant.emailFromAddress,
    emailFromName: tenant.emailFromName,
    emailReplyTo: tenant.emailReplyTo,
    emailDomainStatus: tenant.emailDomainStatus,
    timezone: tenant.timezone,
  };
}

export function createManagementEmailRepository() {
  return {
    /** El ajuste con su contrato y su inquilino; `null` si no existe en este tenant (un id ajeno tampoco aparece). */
    async loadRentAdjustmentNotice(
      tenantId: string,
      adjustmentId: string,
    ): Promise<RentAdjustmentNoticeData | null> {
      const { transaction } = requireContext();
      const adjustment = await RentAdjustmentModel.findOne({
        where: { tenantId, id: adjustmentId },
        transaction,
      });
      if (!adjustment) return null;
      const contract = await LeaseContractModel.findOne({
        where: { tenantId, id: adjustment.contractId },
        transaction,
      });
      const lessee = contract
        ? await PersonModel.findOne({ where: { tenantId, id: contract.lesseeId }, transaction })
        : null;
      if (!contract || !lessee) return null;
      return {
        tenant: await loadTenant(tenantId),
        adjustment: {
          status: adjustment.status,
          source: adjustment.source,
          effectivePeriod: adjustment.effectivePeriod,
          previousAmount: adjustment.previousAmount,
          newAmount: adjustment.newAmount,
          startIndexE6: adjustment.startIndexE6,
          endIndexE6: adjustment.endIndexE6,
          noticeSentAt: adjustment.noticeSentAt,
        },
        contract: {
          currency: contract.currency,
          indexType: contract.indexType,
          notifyLesseeOfAdjustments: contract.notifyLesseeOfAdjustments,
        },
        lessee: {
          name: lessee.name,
          emailNorm: lessee.emailNorm,
          anonymizedAt: lessee.anonymizedAt,
        },
      };
    },

    /**
     * Marca `noticeSentAt` UNA sola vez (`noticeSentAt IS NULL`) en un ajuste `applied`. Devuelve `true` si esta llamada fue la que
     * lo marco. El trigger de `RentAdjustment` solo deja cambiar este campo en un ajuste aplicado.
     */
    async markNoticeSent(tenantId: string, adjustmentId: string, at: Date): Promise<boolean> {
      const { transaction } = requireContext();
      const [updated] = await RentAdjustmentModel.update(
        { noticeSentAt: at },
        {
          where: { tenantId, id: adjustmentId, status: "applied", noticeSentAt: null },
          transaction,
        },
      );
      return updated > 0;
    },

    /**
     * La liquidacion con su propietario y el registro de su PDF; `null` si no existe en este tenant (un id ajeno tampoco aparece).
     * Solo el numero, la moneda, el corte y el neto de ESA liquidacion: nunca lineas, honorarios ni datos de otros propietarios.
     */
    async loadSettlementIssued(
      tenantId: string,
      settlementId: string,
    ): Promise<SettlementIssuedData | null> {
      const { transaction } = requireContext();
      const settlement = await OwnerSettlementModel.findOne({
        where: { tenantId, id: settlementId },
        attributes: [
          "id",
          "tenantId",
          "ownerPersonId",
          "status",
          "number",
          "currency",
          "cutoffDate",
          "netAmount",
          "documentId",
        ],
        transaction,
      });
      if (!settlement) return null;
      const owner = await PersonModel.findOne({
        where: { tenantId, id: settlement.ownerPersonId },
        transaction,
      });
      if (!owner) return null;
      const document = settlement.documentId
        ? await DocumentModel.findOne({
            where: {
              tenantId,
              id: settlement.documentId,
              ownerType: "owner_settlement",
              ownerId: settlement.id,
              kind: "settlement",
              status: "available",
            },
            attributes: ["id", "tenantId", "storageKey"],
            transaction,
          })
        : null;
      return {
        tenant: await loadTenant(tenantId),
        settlement: {
          status: settlement.status,
          number: settlement.number,
          currency: settlement.currency,
          cutoffDate: settlement.cutoffDate,
          netAmount: settlement.netAmount,
        },
        owner: { name: owner.name, emailNorm: owner.emailNorm, anonymizedAt: owner.anonymizedAt },
        pdf: document ? { storageKey: document.storageKey } : null,
      };
    },

    /** Registra cuando se envio el email de la liquidacion (`emailedAt`); solo en una emitida o pagada. Devuelve `true` si cambio. */
    async markSettlementEmailed(
      tenantId: string,
      settlementId: string,
      at: Date,
    ): Promise<boolean> {
      const { transaction } = requireContext();
      const [updated] = await OwnerSettlementModel.update(
        { emailedAt: at },
        {
          where: { tenantId, id: settlementId, status: { [Op.in]: ["issued", "paid"] } },
          transaction,
        },
      );
      return updated > 0;
    },

    /** Conteos de las alertas ABIERTAS del tenant (sin nombres) y los destinatarios del resumen del dia local `localDay`. */
    async loadAlertsDigest(tenantId: string, localDay: string): Promise<AlertsDigestData> {
      const { transaction } = requireContext();
      const tenant = await loadTenant(tenantId);
      const settings = await ManagementSettingsModel.findOne({
        where: { tenantId },
        attributes: ["tenantId", "alertDigestEnabled"],
        transaction,
      });
      // Solo tipo, severidad y fecha de alta: nunca la persona, el contrato ni `data`.
      const open = await AlertModel.findAll({
        where: { tenantId, status: "open" },
        attributes: ["id", "tenantId", "type", "severity", "createdAt"],
        transaction,
      });
      const recipients = await UserModel.findAll({
        where: { tenantId, isActive: true, role: { [Op.in]: ["owner", "admin"] } },
        attributes: ["id", "tenantId", "email", "role"],
        order: [
          ["role", "ASC"],
          ["id", "ASC"],
        ],
        transaction,
      });
      const bySeverity = Object.fromEntries(ALERT_SEVERITIES.map((s) => [s, 0])) as Record<
        AlertSeverity,
        number
      >;
      const byType = Object.fromEntries(ALERT_TYPES.map((t) => [t, 0])) as Record<
        AlertType,
        number
      >;
      let newAlertsCount = 0;
      for (const alert of open) {
        bySeverity[alert.severity] += 1;
        byType[alert.type] += 1;
        // El dia es el LOCAL del tenant (no el UTC): un alta a las 22:00 en Cordoba es del dia anterior en UTC.
        if (localDayOf(alert.createdAt, tenant.timezone) === localDay) newAlertsCount += 1;
      }
      return {
        tenant,
        digestEnabled: settings?.alertDigestEnabled ?? true,
        newAlertsCount,
        bySeverity,
        byType,
        recipients: recipients.map((user) => ({ id: user.id, email: user.email })),
      };
    },
  };
}

export type ManagementEmailRepository = ReturnType<typeof createManagementEmailRepository>;
