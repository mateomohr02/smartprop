import { settlementPdfFileName } from "@smartprop/shared";
import type { Sequelize } from "sequelize";
import { loadPublishedSiteConfig } from "../../../db/repositories/email-theme.repository.js";
import type { DocumentStorage } from "../../../integrations/document-storage/index.js";
import {
  resolveEmailTheme,
  resolveSender,
  type EmailAddress,
  type EmailMessage,
} from "../../../integrations/email/index.js";
import type { JobContext } from "../../../shared/outbox/index.js";
import { withTenantContext } from "../../../shared/tenancy/index.js";
import { recipientIdempotencyKey } from "../admin-alert.handler.js";
import { ManagementEmailJobError } from "./errors.js";
import type { ManagementEmailRepository } from "./management-email.repository.js";
import { buildSettlementIssuedEmail } from "./settlement-issued-content.js";

/** Los cinco bytes con los que empieza todo PDF. */
const PDF_MAGIC = Buffer.from("%PDF-", "latin1");

/** Verifica por el CONTENIDO (no por el nombre ni por el tipo declarado) que el adjunto es un PDF (H7, revision de GM3). */
export function hasPdfMagicBytes(content: Buffer): boolean {
  return (
    content.length >= PDF_MAGIC.length && content.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)
  );
}

type SendWithFallback = (
  message: Omit<EmailMessage, "from">,
  from: EmailAddress,
  usedFallback: boolean,
  fallbackFrom: EmailAddress,
  jobId: string,
) => Promise<void>;

export interface SettlementIssuedDeps {
  sequelize: Sequelize;
  repository: ManagementEmailRepository;
  /** Almacen privado de documentos (R2; el falso en pruebas). Sin el, el job falla: no hay de donde leer el PDF. */
  storage: DocumentStorage | undefined;
  sendWithFallback: SendWithFallback;
  fallbackFromAddress: string;
  logoCloudName?: string | undefined;
  logger: {
    info(obj: Record<string, unknown>, msg: string): void;
  };
}

/**
 * Email de una liquidacion emitida al propietario con el PDF adjunto (`settlement_issued`; L18-10..13, FUN-23). El payload trae solo el
 * id de la liquidacion: el email, el nombre, el neto y el PDF se leen al ejecutar, en la transaccion del tenant (RLS). El PDF se baja de
 * `DocumentStorage` FUERA de esa transaccion (no retiene una conexion) y se adjunta solo si EMPIEZA con `%PDF-`.
 *
 * - Cada salida sin envio termina el job `done` y no se reintenta: liquidacion ya no emitida (anulada tras encolar) y propietario sin
 *   email (O-60, L18-11). Nada de eso lleva datos personales al log: solo ids del job y etiquetas.
 * - Falla (y se reintenta con espera creciente, L18-12): liquidacion inexistente, PDF no disponible, almacen caido, adjunto que no es
 *   un PDF (no se envia nada) o el proveedor caido. Los mensajes de error son fijos: sin claves de objeto, nombres ni emails.
 * - Idempotencia: la clave del envio deriva de la del job (`<tenant>:settlement:<id>:email`, o la del reenvio con su `nonce`) y un
 *   reintento no duplica el email; un reenvio (L18-13) tiene otra clave y sale otro email.
 */
export function createSettlementIssuedSender(deps: SettlementIssuedDeps) {
  const { sequelize, repository, storage, sendWithFallback, logger } = deps;

  return async function settlementIssued(
    job: JobContext,
    tenantId: string,
    settlementId: string,
  ): Promise<void> {
    const base = { jobId: job.id, template: "settlement_issued" as const };
    const { data, siteConfig } = await withTenantContext(sequelize, tenantId, async () => ({
      data: await repository.loadSettlementIssued(tenantId, settlementId),
      siteConfig: await loadPublishedSiteConfig(tenantId),
    }));
    if (!data) throw new ManagementEmailJobError("liquidacion inexistente");
    const { settlement, owner } = data;

    if (
      (settlement.status !== "issued" && settlement.status !== "paid") ||
      settlement.number === null
    ) {
      logger.info({ ...base }, "email omitido: la liquidacion ya no esta emitida");
      return;
    }
    if (owner.anonymizedAt !== null || owner.emailNorm === null) {
      logger.info({ ...base }, "email omitido: el propietario no tiene email");
      return;
    }
    if (data.pdf === null)
      throw new ManagementEmailJobError("la liquidacion no tiene PDF disponible");
    if (!storage) throw new ManagementEmailJobError("almacen de documentos no configurado");

    let content: Buffer;
    try {
      content = await storage.get(tenantId, data.pdf.storageKey);
    } catch {
      // El error del almacen no se propaga: podria nombrar el objeto. Se reintenta con el mensaje fijo.
      throw new ManagementEmailJobError("no se pudo leer el PDF de la liquidacion");
    }
    if (!hasPdfMagicBytes(content)) {
      throw new ManagementEmailJobError("el adjunto de la liquidacion no es un PDF");
    }

    const resolved = resolveSender(data.tenant, { fallbackFromAddress: deps.fallbackFromAddress });
    const brand = resolved.from.name;
    const pdfFileName = settlementPdfFileName(settlement.number);
    const built = buildSettlementIssuedEmail({
      brand,
      ownerName: owner.name,
      number: settlement.number,
      currency: settlement.currency,
      cutoffDate: settlement.cutoffDate,
      netAmount: settlement.netAmount,
      pdfFileName,
      theme: resolveEmailTheme({
        publishedConfig: siteConfig,
        tenantId,
        fallbackName: brand,
        cloudName: deps.logoCloudName,
      }),
    });
    await sendWithFallback(
      {
        to: [owner.emailNorm],
        ...(resolved.replyTo ? { replyTo: resolved.replyTo } : {}),
        subject: built.subject,
        text: built.text,
        html: built.html,
        // El tipo del adjunto es fijo: lo verificado es el contenido, no lo que diga el registro.
        attachments: [{ filename: pdfFileName, contentType: "application/pdf", content }],
        idempotencyKey: recipientIdempotencyKey(job.idempotencyKey, "owner"),
        signal: job.signal,
      },
      resolved.from,
      resolved.usedFallback,
      { address: deps.fallbackFromAddress, name: brand },
      job.id,
    );
    // Despues del envio: si el proceso cae aca, el reintento reenvia con la misma clave (el proveedor no duplica) y marca.
    const marked = await withTenantContext(sequelize, tenantId, () =>
      repository.markSettlementEmailed(tenantId, settlementId, job.clock.now()),
    );
    logger.info(
      { ...base, usedFallback: resolved.usedFallback, marked },
      "email de liquidacion enviado",
    );
  };
}
