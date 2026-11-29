import {
  alertsDigestIdempotencyKey,
  ALERTS_DIGEST_PANEL_PATH,
  LocalDaySchema,
  ManagementEmailPayloadSchema,
  type ManagementEmailPayload,
} from "@smartprop/shared";
import type { Sequelize } from "sequelize";
import type { DocumentStorage } from "../../../integrations/document-storage/index.js";
import { loadPublishedSiteConfig } from "../../../db/repositories/email-theme.repository.js";
import {
  EmailSendError,
  resolveEmailTheme,
  resolveSender,
  type EmailAddress,
  type EmailMessage,
  type EmailSender,
} from "../../../integrations/email/index.js";
import type { JobContext, JobHandler } from "../../../shared/outbox/index.js";
import { withTenantContext } from "../../../shared/tenancy/index.js";
import { recipientIdempotencyKey } from "../admin-alert.handler.js";
import { buildAlertsDigestEmail } from "./alerts-digest-content.js";
import { ManagementEmailJobError } from "./errors.js";
import { createManagementEmailRepository } from "./management-email.repository.js";
import { buildRentAdjustmentNoticeEmail } from "./rent-adjustment-notice-content.js";
import { createSettlementIssuedSender } from "./settlement-issued.js";

export interface ManagementEmailLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface ManagementEmailHandlerDeps {
  sequelize: Sequelize;
  sender: EmailSender;
  logger: ManagementEmailLogger;
  /** Remitente de SmartProp (dominio verificado): respaldo de los tenants sin dominio verificado (RT-09, D17). */
  fallbackFromAddress: string;
  /** Origen publico de `apps/smartprop` (sin ruta): base del enlace del resumen de alertas. Sin el, no lleva enlace. */
  appBaseUrl?: string | undefined;
  /** `CLOUDINARY_CLOUD_NAME`: arma el logo de la inmobiliaria en el encabezado. Sin el, solo el nombre. */
  logoCloudName?: string | undefined;
  /** Almacen privado de documentos (R2): de ahi sale el PDF que se adjunta a `settlement_issued` (GM5-07). */
  documentStorage?: DocumentStorage | undefined;
}

/** `apps/smartprop` se sirve bajo `/smartprop`; `ALERTS_DIGEST_PANEL_PATH` es relativa al origen del panel. */
export const PANEL_BASE_PATH = "/smartprop";

export { ManagementEmailJobError };

/** ¿El payload es de un email de gestion de GM3? (el job `email` lleva varias plantillas; se distinguen por su forma) */
export function isManagementEmailPayload(payload: unknown): boolean {
  return ManagementEmailPayloadSchema.safeParse(payload).success;
}

/**
 * HANDLER de los emails de gestion del job `email` (GM3-07; L16-18/19, L21-12/13). El payload trae SOLO ids y la etiqueta de la
 * plantilla (`ManagementEmailPayloadSchema`, estricto): el email, el nombre y los montos se leen al ejecutar, en la transaccion
 * del tenant del job (RLS). La llamada al proveedor ocurre FUERA de esa transaccion (no retiene una conexion).
 *
 * Idempotencia: cada envio lleva una clave derivada de la del job (`adjustment:<id>:notice`, `alerts-digest:<tenant>:<dia>`) y
 * del destinatario, asi que un reintento no duplica el email; ademas `noticeSentAt` se marca una sola vez.
 *
 * Remitente: el dominio verificado del tenant o, si falta o el proveedor lo rechaza, el de respaldo con el nombre de la
 * inmobiliaria. Ni el email, ni el nombre, ni los montos van a los logs: solo ids y conteos.
 */
export function createManagementEmailHandler(deps: ManagementEmailHandlerDeps): JobHandler {
  const { sequelize, sender, logger } = deps;
  const repository = createManagementEmailRepository();
  const panelBase = deps.appBaseUrl?.replace(/\/+$/, "");

  async function sendWithFallback(
    message: Omit<EmailMessage, "from">,
    from: EmailAddress,
    usedFallback: boolean,
    fallbackFrom: EmailAddress,
    jobId: string,
  ): Promise<void> {
    try {
      await sender.send({ ...message, from });
    } catch (error) {
      if (usedFallback || !(error instanceof EmailSendError) || error.code !== "rejected") {
        throw error;
      }
      logger.warn(
        { jobId },
        "el proveedor rechazo el remitente del tenant: se reintenta con el de respaldo",
      );
      await sender.send({
        ...message,
        from: fallbackFrom,
        idempotencyKey: recipientIdempotencyKey(message.idempotencyKey, "fallback"),
      });
    }
  }

  async function rentAdjustmentNotice(
    job: JobContext,
    tenantId: string,
    adjustmentId: string,
  ): Promise<void> {
    const base = { jobId: job.id, template: "rent_adjustment_notice" as const };
    const { data, siteConfig } = await withTenantContext(sequelize, tenantId, async () => ({
      data: await repository.loadRentAdjustmentNotice(tenantId, adjustmentId),
      siteConfig: await loadPublishedSiteConfig(tenantId),
    }));
    if (!data) throw new ManagementEmailJobError("ajuste inexistente");
    const { adjustment, contract, lessee } = data;

    // Cada salida sin envio termina el job `done` (no se reintenta): L16-19.
    if (adjustment.noticeSentAt !== null) {
      logger.info({ ...base }, "aviso omitido: ya se envio");
      return;
    }
    if (adjustment.status !== "applied" || adjustment.newAmount === null) {
      logger.info({ ...base }, "aviso omitido: el ajuste ya no esta aplicado");
      return;
    }
    if (!contract.notifyLesseeOfAdjustments) {
      logger.info({ ...base }, "aviso omitido: desactivado en el contrato");
      return;
    }
    if (lessee.anonymizedAt !== null || lessee.emailNorm === null) {
      logger.info({ ...base }, "aviso omitido: el inquilino no tiene email");
      return;
    }

    const resolved = resolveSender(data.tenant, { fallbackFromAddress: deps.fallbackFromAddress });
    const brand = resolved.from.name;
    const built = buildRentAdjustmentNoticeEmail({
      brand,
      lesseeName: lessee.name,
      currency: contract.currency,
      previousAmount: adjustment.previousAmount,
      newAmount: adjustment.newAmount,
      effectivePeriod: adjustment.effectivePeriod,
      source: adjustment.source,
      indexType: contract.indexType,
      startIndexE6: adjustment.startIndexE6,
      endIndexE6: adjustment.endIndexE6,
      theme: resolveEmailTheme({
        publishedConfig: siteConfig,
        tenantId,
        fallbackName: brand,
        cloudName: deps.logoCloudName,
      }),
    });
    await sendWithFallback(
      {
        to: [lessee.emailNorm],
        ...(resolved.replyTo ? { replyTo: resolved.replyTo } : {}),
        subject: built.subject,
        text: built.text,
        html: built.html,
        idempotencyKey: recipientIdempotencyKey(job.idempotencyKey, "lessee"),
        signal: job.signal,
      },
      resolved.from,
      resolved.usedFallback,
      { address: deps.fallbackFromAddress, name: brand },
      job.id,
    );
    // Despues del envio: si el proceso cae aca, el reintento reenvia con la misma clave (el proveedor no duplica) y marca.
    const marked = await withTenantContext(sequelize, tenantId, () =>
      repository.markNoticeSent(tenantId, adjustmentId, job.clock.now()),
    );
    logger.info(
      { ...base, usedFallback: resolved.usedFallback, marked },
      "aviso de ajuste enviado",
    );
  }

  async function alertsDigest(job: JobContext, tenantId: string): Promise<void> {
    const base = { jobId: job.id, template: "alerts_digest" as const };
    // El dia local sale de la clave del job (`alerts-digest:<tenant>:<dia>`): el payload no lleva nada mas que la etiqueta.
    // `enqueue` la guarda con el prefijo del tenant (`<tenant>:alerts-digest:<tenant>:<dia>`, BUG-GM312-1): se quita antes de leerla.
    const prefix = `${tenantId}:`;
    const key = job.idempotencyKey.startsWith(prefix)
      ? job.idempotencyKey.slice(prefix.length)
      : job.idempotencyKey;
    const localDay = LocalDaySchema.safeParse(key.split(":")[2]);
    if (!localDay.success || key !== alertsDigestIdempotencyKey(tenantId, localDay.data)) {
      throw new ManagementEmailJobError("clave del resumen de alertas invalida");
    }
    const { data, siteConfig } = await withTenantContext(sequelize, tenantId, async () => ({
      data: await repository.loadAlertsDigest(tenantId, localDay.data),
      siteConfig: await loadPublishedSiteConfig(tenantId),
    }));
    if (!data.digestEnabled) {
      logger.info({ ...base }, "resumen omitido: desactivado");
      return;
    }
    const total = Object.values(data.bySeverity).reduce((sum, n) => sum + n, 0);
    if (total === 0) {
      logger.info({ ...base }, "resumen omitido: no hay alertas abiertas");
      return;
    }
    if (data.recipients.length === 0) {
      throw new ManagementEmailJobError("sin destinatarios para el resumen");
    }

    const resolved = resolveSender(data.tenant, { fallbackFromAddress: deps.fallbackFromAddress });
    const brand = resolved.from.name;
    const built = buildAlertsDigestEmail({
      localDay: localDay.data,
      newAlertsCount: data.newAlertsCount,
      bySeverity: data.bySeverity,
      byType: data.byType,
      ...(panelBase
        ? { panelUrl: `${panelBase}${PANEL_BASE_PATH}${ALERTS_DIGEST_PANEL_PATH}` }
        : {}),
      theme: resolveEmailTheme({
        publishedConfig: siteConfig,
        tenantId,
        fallbackName: brand,
        cloudName: deps.logoCloudName,
      }),
    });
    for (const recipient of data.recipients) {
      await sendWithFallback(
        {
          to: [recipient.email],
          subject: built.subject,
          text: built.text,
          html: built.html,
          idempotencyKey: recipientIdempotencyKey(job.idempotencyKey, recipient.id),
          signal: job.signal,
        },
        resolved.from,
        resolved.usedFallback,
        { address: deps.fallbackFromAddress, name: brand },
        job.id,
      );
    }
    logger.info(
      { ...base, usedFallback: resolved.usedFallback, recipients: data.recipients.length },
      "resumen de alertas enviado",
    );
  }

  // --- GM5-07 ---
  const settlementIssued = createSettlementIssuedSender({
    sequelize,
    repository,
    storage: deps.documentStorage,
    sendWithFallback,
    fallbackFromAddress: deps.fallbackFromAddress,
    logoCloudName: deps.logoCloudName,
    logger,
  });
  // --- /GM5-07 ---

  return async (job: JobContext) => {
    const tenantId = job.tenantId;
    if (tenantId === null)
      throw new ManagementEmailJobError("email de gestion exige un job de tenant");
    const parsed = ManagementEmailPayloadSchema.safeParse(job.payload);
    if (!parsed.success) throw new ManagementEmailJobError("payload de email de gestion invalido");
    const payload: ManagementEmailPayload = parsed.data;
    if (payload.template === "rent_adjustment_notice") {
      await rentAdjustmentNotice(job, tenantId, payload.adjustmentId);
    } else if (payload.template === "settlement_issued") {
      await settlementIssued(job, tenantId, payload.settlementId);
    } else {
      await alertsDigest(job, tenantId);
    }
  };
}
