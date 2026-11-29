import { createHash, randomUUID } from "node:crypto";
import {
  BILLING_CYCLES,
  PLAN_FEATURES,
  PLAN_NAMES,
  PLAN_SELLABLE_AT_LAUNCH,
  PLAN_SLUGS,
  buildFeaturesSnapshot,
  emptyImportSummary,
  paymentApplyIdempotencyKey,
} from "@smartprop/shared";
import type { Client } from "pg";
import { defaultSiteConfig } from "../src/db/seeds/data/default-site-config.js";
import { TEST_PLAN_PRICES, TEST_SETUP_PRICES, testCyclePrice } from "../src/db/seeds/seed-plans.js";

export interface SeededTenant {
  id: string;
  slug: string;
  ownerId: string;
  ownerEmail: string;
  agentId: string;
  agentEmail: string;
  refreshTokenId: string;
  refreshTokenHash: string;
  invitationId: string;
  invitationHash: string;
  resetId: string;
  resetHash: string;
  auditId: string;
  errorLogId: string;
  outboxId: string;
  siteKey: string;
  /** Dominio propio y nombre comercial del sitio publicado (M4-02): identifican al tenant en las respuestas publicas. */
  domain: string;
  brandName: string;
  /** Inventario sembrado (M3-02): una propiedad con sus hijos y una publicacion publicada con su historial. */
  propertyId: string;
  mediaId: string;
  roomId: string;
  listingId: string;
  translationId: string;
  translationSlug: string;
  historyId: string;
  /** Metricas sembradas (M6-02): un evento crudo, un contador de rechazos y una busqueda. */
  metricEventId: string;
  /** Campania del resumen sembrado (M6-03): texto unico por tenant, marcador de fuga en el panel de metricas. */
  metricCampaign: string;
  metricRejectionId: string;
  searchEventId: string;
  /**
   * CRM sembrado (M5-02): un contacto con su consentimiento, un lead con una consulta y una visita. Los valores de
   * texto son UNICOS por tenant y largos: `tenantMarkers` los busca como marcadores de fuga entre tenants.
   */
  contactId: string;
  contactName: string;
  contactEmail: string;
  consentId: string;
  leadId: string;
  leadActivityId: string;
  leadMessage: string;
  visitId: string;
  /**
   * Plan y cobro sembrados (M8-02): A en Premium (ES+PT), B en Base (ES), como los tenants de los E2E. Una suscripcion
   * activa con su snapshot, un pago aprobado y un add-on. Los ids del proveedor son UNICOS por tenant (marcadores de fuga).
   */
  planSlug: "premium" | "base";
  /** D43: configuracion pagada sembrada (un `Charge` `setup` `paid` con su preferencia, unica por tenant). */
  chargeId: string;
  chargePreferenceId: string;
  subscriptionId: string;
  providerSubscriptionId: string;
  paymentId: string;
  providerPaymentId: string;
  tenantFeatureKey: string;
  /** Exportacion a pedido sembrada (M8-04): un pedido `ready` con su archivo (clave unica por tenant). */
  exportId: string;
  exportKey: string;
  /**
   * Gestion sembrada (D47, GM1-02): una caja, sus cuentas contables (caja 1.1 y honorarios 4.1), un asiento balanceado con sus dos
   * movimientos, los ajustes y un contador de numeracion. El monto del asiento es distinto por tenant (marcador de fuga).
   */
  cashAccountId: string;
  ledgerAccountId: string;
  ledgerTransactionId: string;
  ledgerAmount: number;
  /**
   * Personas y contratos sembrados (D47, GM2-02): un propietario, un inquilino y un garante, el titular del inmueble sembrado, un
   * contrato ACTIVO sobre ese inmueble con su propietario al firmar, su garante y un cargo programado, y un documento disponible del
   * contrato. Nombre, documento, CBU y nombre de archivo son UNICOS por tenant (marcadores de fuga).
   */
  ownerPersonId: string;
  ownerPersonName: string;
  ownerPersonDocument: string;
  ownerPersonCbu: string;
  lesseePersonId: string;
  lesseePersonName: string;
  guarantorPersonId: string;
  guarantorPersonName: string;
  propertyOwnerId: string;
  contractId: string;
  contractOwnerId: string;
  contractGuarantorId: string;
  lineTemplateId: string;
  lineTemplateDescription: string;
  documentId: string;
  documentFileName: string;
  /**
   * Cuotas, ajustes y alertas sembrados (D47, GM3-02, migracion 065), sobre el contrato activo: una cuota EMITIDA con dos lineas
   * (alquiler y expensas del cargo programado), una cuota en BORRADOR con una linea sin monto (O-36), un ajuste `proposed` y una
   * alerta de mora. Montos y descripcion de linea son UNICOS por tenant (marcadores de fuga).
   */
  installmentId: string;
  installmentTotal: number;
  installmentLineId: string;
  installmentLineDescription: string;
  draftInstallmentId: string;
  adjustmentId: string;
  adjustmentNewAmount: number;
  alertId: string;
  alertDedupeKey: string;
  /**
   * Cobro sembrado (D47, GM4-02, migracion 066), sobre la cuota emitida: un cobro `posted` con su asiento, una imputacion a la linea de
   * alquiler, la parte del propietario y el recibo numero 1. El monto y la clave de idempotencia son UNICOS por tenant (marcadores).
   */
  leasePaymentId: string;
  leasePaymentAmount: number;
  leasePaymentIdempotencyKey: string;
  paymentAllocationId: string;
  paymentOwnerShareId: string;
  receiptId: string;
  /**
   * Gasto, liquidacion y traspaso sembrados (D47, GM5-02, migracion 067): un gasto REGISTRADO a cargo del propietario (con su proveedor y
   * su parte), una liquidacion ANULADA que nunca se emitio (sin numero ni partes marcadas, para no ocupar el unico borrador del
   * propietario ni la secuencia; con dos lineas sobre la parte de cobro sembrada) y un traspaso entre la caja sembrada y una cuenta
   * bancaria nueva. Montos y descripcion son UNICOS por tenant (marcadores de fuga).
   */
  supplierPersonId: string;
  expenseId: string;
  expenseAmount: number;
  expenseDescription: string;
  expenseOwnerShareId: string;
  ownerSettlementId: string;
  settlementLineId: string;
  bankCashAccountId: string;
  cashTransferId: string;
  cashTransferAmount: number;
  /**
   * Importacion y conteos sembrados (D47, GM6-02, migracion 069): una importacion VALIDADA con una fila valida y una fila con error
   * (la hoja `people`; la fila lleva datos personales: `importRowName` es UNICO por tenant, marcador de fuga) y la fila de
   * `ManagementStats` (el conteo de personas es distinto por tenant).
   */
  importJobId: string;
  importJobSha256: string;
  importRowId: string;
  importErrorRowId: string;
  importRowName: string;
  managementStatsPeopleCount: number;
  /**
   * Blog sembrado (M7-02): una nota PUBLICADA con su traduccion en espanol y una mencion a la publicacion sembrada. Titulo y
   * slug son UNICOS por tenant y largos: `tenantMarkers` los busca como marcadores de fuga entre tenants.
   */
  postId: string;
  postTitle: string;
  postSlug: string;
}

/** Ids de los planes sembrados por slug. */
export type SeededPlans = Record<"base" | "premium" | "pro" | "full", string>;

/**
 * Catalogo de planes de D5 (idempotente: otras siembras pueden haberlo creado). Precios de PRUEBA (`TEST_PLAN_PRICES`);
 * si el plan ya existe conserva el suyo. Los planes no se vacian entre pruebas: son un catalogo global.
 */
async function seedPlanCatalog(client: Client): Promise<SeededPlans> {
  const ids: Partial<SeededPlans> = {};
  for (const slug of PLAN_SLUGS) {
    ids[slug] = await id(
      client,
      `INSERT INTO "Plan" ("slug","name","features","priceAmount","isSellable")
       VALUES ($1,$2,$3::jsonb,$4,$5)
       ON CONFLICT ("slug") DO UPDATE SET "name" = EXCLUDED."name", "priceAmount" = EXCLUDED."priceAmount"
       RETURNING "id"`,
      [
        slug,
        PLAN_NAMES[slug],
        JSON.stringify([...PLAN_FEATURES[slug]]),
        TEST_PLAN_PRICES[slug],
        PLAN_SELLABLE_AT_LAUNCH[slug],
      ],
    );
  }
  // D43: precios por ciclo y arancel de configuracion de PRUEBA (el mismo criterio que `seed-plans`).
  for (const slug of PLAN_SLUGS) {
    await client.query(
      `UPDATE "Plan" SET "setupCallAmount" = $2, "setupListAmount" = $3 WHERE "slug" = $1`,
      [slug, TEST_SETUP_PRICES[slug].call, TEST_SETUP_PRICES[slug].list],
    );
    for (const cycle of BILLING_CYCLES) {
      await client.query(
        `INSERT INTO "PlanPrice" ("planId","billingCycle","amount") VALUES ($1,$2,$3)
         ON CONFLICT ("planId","billingCycle") DO UPDATE SET "amount" = EXCLUDED."amount"`,
        [ids[slug], cycle, testCyclePrice(TEST_PLAN_PRICES[slug], cycle)],
      );
    }
  }
  return ids as SeededPlans;
}

/** Suscripcion activa, un pago aprobado y un add-on de un tenant (M8-02). */
async function seedBilling(
  client: Client,
  key: "a" | "b",
  tenantId: string,
  plans: SeededPlans,
): Promise<
  Pick<
    SeededTenant,
    | "planSlug"
    | "chargeId"
    | "chargePreferenceId"
    | "subscriptionId"
    | "providerSubscriptionId"
    | "paymentId"
    | "providerPaymentId"
    | "tenantFeatureKey"
  >
> {
  const planSlug = key === "a" ? "premium" : "base";
  const providerSubscriptionId = `mp-sub-${key}-semilla`;
  const providerPaymentId = `mp-pay-${key}-semilla`;
  const price = TEST_PLAN_PRICES[planSlug];
  const snapshot = buildFeaturesSnapshot(planSlug, PLAN_FEATURES[planSlug]);
  const subscriptionId = await id(
    client,
    `INSERT INTO "Subscription" ("tenantId","planId","status","featuresSnapshot","priceSnapshot","currentPeriodEnd",
       "providerSubscriptionId")
     VALUES ($1,$2,'active',$3::jsonb,$4,(now() AT TIME ZONE 'UTC')::date + 20,$5) RETURNING "id"`,
    [tenantId, plans[planSlug], JSON.stringify(snapshot), price, providerSubscriptionId],
  );
  const paymentId = await id(
    client,
    `INSERT INTO "Payment" ("tenantId","subscriptionId","providerPaymentId","status","amount","appliedKey","paidAt")
     VALUES ($1,$2,$3,'approved',$4,$5,now()) RETURNING "id"`,
    [
      tenantId,
      subscriptionId,
      providerPaymentId,
      price,
      paymentApplyIdempotencyKey(providerPaymentId, "approved"),
    ],
  );
  // D43: la configuracion de este tenant ya esta pagada (unica por tenant: marcadores de fuga).
  const chargePreferenceId = `pref-${key}-semilla`;
  const chargeId = await id(
    client,
    `INSERT INTO "Charge" ("tenantId","kind","status","planId","billingCycle","amount","priceVariant",
       "providerPreferenceId","checkoutUrl","expiresAt","paidAt")
     VALUES ($1,'setup','paid',$2,'monthly',$3,'list',$4,$5,now() + interval '7 days',now()) RETURNING "id"`,
    [
      tenantId,
      plans[planSlug],
      TEST_SETUP_PRICES[planSlug].list,
      chargePreferenceId,
      `https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=${chargePreferenceId}`,
    ],
  );
  // Add-on sembrado: una clave reservada (sin verificacion en el MVP-A) distinta por tenant.
  const tenantFeatureKey = key === "a" ? "custom.priority" : "market.report";
  await client.query(
    `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source") VALUES ($1,$2,true,$3)`,
    [tenantId, tenantFeatureKey, key === "a" ? "custom" : "addon"],
  );
  return {
    planSlug,
    chargeId,
    chargePreferenceId,
    subscriptionId,
    providerSubscriptionId,
    paymentId,
    providerPaymentId,
    tenantFeatureKey,
  };
}

/** Blog de un tenant (M7-02): una nota publicada con traduccion en espanol (titulo y slug unicos) que menciona la publicacion sembrada. */
async function seedBlog(
  client: Client,
  key: "a" | "b",
  tenantId: string,
  authorId: string,
  listingId: string,
): Promise<Pick<SeededTenant, "postId" | "postTitle" | "postSlug">> {
  const postTitle = `Nota reservada ${key.toUpperCase()} del blog semilla`;
  const postSlug = `nota-reservada-${key}-del-blog-semilla`;
  const postId = await id(
    client,
    `INSERT INTO "Post" ("tenantId","authorId","coverCloudinaryId") VALUES ($1,$2,$3) RETURNING "id"`,
    [tenantId, authorId, `smartprop/${tenantId}/blog/semilla`],
  );
  await client.query(
    `INSERT INTO "PostTranslation" ("postId","tenantId","locale","slug","title","excerpt","coverAlt","contentJson")
     VALUES ($1,$2,'es',$3,$4,$5,$6,$7::jsonb)`,
    [
      postId,
      tenantId,
      postSlug,
      postTitle,
      `Resumen reservado de la nota ${key.toUpperCase()}`,
      "Portada de la nota semilla",
      JSON.stringify({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: `Contenido reservado de la nota ${key.toUpperCase()}.` },
            ],
          },
        ],
      }),
    ],
  );
  await client.query(
    `INSERT INTO "PostListing" ("postId","listingId","tenantId") VALUES ($1,$2,$3)`,
    [postId, listingId, tenantId],
  );
  // Una nota nace borrador (trigger de la 024); se publica con la transicion.
  await client.query(
    `UPDATE "Post" SET "status" = 'published', "publishedAt" = '2026-11-10T12:00:00Z' WHERE "id" = $1`,
    [postId],
  );
  return { postId, postTitle, postSlug };
}

/** CRM de un tenant (M5-02): contacto con consentimiento, lead asignado al agente sobre la publicacion sembrada, consulta y visita. */
async function seedCrm(
  client: Client,
  key: "a" | "b",
  tenantId: string,
  agentId: string,
  listingId: string,
): Promise<
  Pick<
    SeededTenant,
    | "contactId"
    | "contactName"
    | "contactEmail"
    | "consentId"
    | "leadId"
    | "leadActivityId"
    | "leadMessage"
    | "visitId"
  >
> {
  const contactName = `Persona reservada ${key.toUpperCase()} Semilla`;
  const contactEmail = `persona-reservada-${key}@example.com`;
  const leadMessage = `Mensaje reservado del lead ${key.toUpperCase()}`;
  const contactId = await id(
    client,
    `INSERT INTO "Contact" ("tenantId","name","emailNorm","phoneE164") VALUES ($1,$2,$3,$4) RETURNING "id"`,
    [tenantId, contactName, contactEmail, key === "a" ? "+5493434000001" : "+5493434000002"],
  );
  const consentId = await id(
    client,
    `INSERT INTO "Consent" ("tenantId","contactId","textVersion") VALUES ($1,$2,1) RETURNING "id"`,
    [tenantId, contactId],
  );
  const leadId = await id(
    client,
    `INSERT INTO "Lead" ("tenantId","contactId","listingId","assignedUserId","source","channel","locale","seenAt")
     VALUES ($1,$2,$3,$4,'form','direct','es', now()) RETURNING "id"`,
    [tenantId, contactId, listingId, agentId],
  );
  const leadActivityId = await id(
    client,
    `INSERT INTO "LeadActivity" ("tenantId","leadId","type","body","data") VALUES ($1,$2,'inquiry',$3,'{"source":"form"}'::jsonb) RETURNING "id"`,
    [tenantId, leadId, leadMessage],
  );
  const visitId = await id(
    client,
    `INSERT INTO "Visit" ("tenantId","leadId","listingId","agentId","scheduledAt")
     VALUES ($1,$2,$3,$4, now() + interval '30 days') RETURNING "id"`,
    [tenantId, leadId, listingId, agentId],
  );
  return {
    contactId,
    contactName,
    contactEmail,
    consentId,
    leadId,
    leadActivityId,
    leadMessage,
    visitId,
  };
}

/** Filas de los catalogos globales que usa el inventario sembrado (compartidas por A y B). */
export interface SeededCatalog {
  propertyTypeId: string;
  amenityId: string;
  roomTypeId: string;
}

export interface SeedResult {
  a: SeededTenant;
  b: SeededTenant;
  catalog: SeededCatalog;
  /** Ids del catalogo de planes (M8-02). */
  plans: SeededPlans;
  superadminId: string;
  superadminEmail: string;
  superadminRefreshHash: string;
}

async function id(client: Client, sql: string, params: unknown[]): Promise<string> {
  const { rows } = await client.query<{ id: string }>(sql, params);
  return rows[0]!.id;
}

/** Catalogos globales minimos (idempotente: otras siembras pueden haberlos creado). */
async function seedCatalog(client: Client): Promise<SeededCatalog> {
  const ensure = async (table: string, slug: string, name: string): Promise<string> => {
    await client.query(
      `INSERT INTO "${table}" ("slug","name") VALUES ($1,$2) ON CONFLICT ("slug") DO NOTHING`,
      [slug, name],
    );
    return id(client, `SELECT "id" FROM "${table}" WHERE "slug" = $1`, [slug]);
  };
  return {
    propertyTypeId: await ensure("PropertyType", "seed-tipo", "Tipo de prueba"),
    amenityId: await ensure("Amenity", "seed-comodidad", "Comodidad de prueba"),
    roomTypeId: await ensure("RoomType", "seed-ambiente", "Ambiente de prueba"),
  };
}

/** Inventario de un tenant: propiedad con medio, ambiente y comodidad, y una publicacion con traduccion e historial. */
async function seedInventory(
  client: Client,
  tenantId: string,
  agentId: string,
  catalog: SeededCatalog,
): Promise<
  Pick<
    SeededTenant,
    | "propertyId"
    | "mediaId"
    | "roomId"
    | "listingId"
    | "translationId"
    | "translationSlug"
    | "historyId"
  >
> {
  const propertyId = await id(
    client,
    `INSERT INTO "Property" ("tenantId","propertyTypeId","address","lat","lng","coveredM2","totalM2","bedrooms")
     VALUES ($1,$2,'San Martin 123',-32.03,-60.31,80,120,3) RETURNING "id"`,
    [tenantId, catalog.propertyTypeId],
  );
  const mediaId = await id(
    client,
    `INSERT INTO "PropertyMedia" ("tenantId","propertyId","type","cloudinaryId","position","altByLocale")
     VALUES ($1,$2,'image',$3,0,'{"es":"Frente de la casa"}'::jsonb) RETURNING "id"`,
    [tenantId, propertyId, `smartprop/${tenantId}/properties/${propertyId}/foto_1`],
  );
  const roomId = await id(
    client,
    `INSERT INTO "PropertyRoom" ("tenantId","propertyId","roomTypeId","quantity")
     VALUES ($1,$2,$3,3) RETURNING "id"`,
    [tenantId, propertyId, catalog.roomTypeId],
  );
  await client.query(
    `INSERT INTO "PropertyAmenity" ("tenantId","propertyId","amenityId") VALUES ($1,$2,$3)`,
    [tenantId, propertyId, catalog.amenityId],
  );
  const listingId = await id(
    client,
    `INSERT INTO "Listing" ("tenantId","propertyId","operation","status","priceAmount","priceCurrency","agentId")
     VALUES ($1,$2,'sale','draft',14500000,'USD',$3) RETURNING "id"`,
    [tenantId, propertyId, agentId],
  );
  // Una publicacion nace como borrador (trigger de la 015); se publica con la transicion.
  await client.query(
    `UPDATE "Listing" SET "status" = 'published', "publishedAt" = now() WHERE "id" = $1`,
    [listingId],
  );
  // Mismo slug en A y B a proposito: es unico por tenant + idioma, no global.
  const translationSlug = "casa-con-pileta";
  const translationId = await id(
    client,
    `INSERT INTO "ListingTranslation" ("tenantId","listingId","locale","slug","title","description")
     VALUES ($1,$2,'es',$3,'Casa con pileta','Hermosa casa de prueba.') RETURNING "id"`,
    [tenantId, listingId, translationSlug],
  );
  const historyId = await id(
    client,
    `INSERT INTO "ListingStatusHistory" ("tenantId","listingId","fromStatus","toStatus")
     VALUES ($1,$2,'draft','published') RETURNING "id"`,
    [tenantId, listingId],
  );
  return { propertyId, mediaId, roomId, listingId, translationId, translationSlug, historyId };
}

async function seedTenant(
  client: Client,
  key: "a" | "b",
  catalog: SeededCatalog,
  plans: SeededPlans,
): Promise<SeededTenant> {
  const slug = `inmo-${key}`;
  const siteKey = `enc:site-key-${key}`;
  const domain = `${slug}.example.com`;
  const tenantId = await id(
    client,
    `INSERT INTO "Tenant" ("slug","timezone","status","siteApiKeyEnc","domain")
     VALUES ($1,'America/Argentina/Cordoba','active',$2,$3) RETURNING "id"`,
    [slug, siteKey, domain],
  );
  // Sitio publicado (M4-02): A con espanol y portugues, B solo espanol (como los tenants de los E2E).
  const brandName = `Inmobiliaria ${key.toUpperCase()} de prueba`;
  await client.query(
    `INSERT INTO "TenantSite" ("tenantId","draftConfig","publishedConfig","publishedVersion","publishedAt")
     VALUES ($1,$2::jsonb,$2::jsonb,1,'2026-11-10T12:00:00Z')`,
    [
      tenantId,
      JSON.stringify(
        defaultSiteConfig({ brandName, locales: key === "a" ? ["es", "pt"] : ["es"] }),
      ),
    ],
  );
  // Backoffice y editor del sitio (M9-02): version 1 publicada, corrida de onboarding terminada con un item de la
  // checklist, un despliegue y un `jti` de vista previa canjeado (todos sin datos personales).
  await client.query(
    `INSERT INTO "TenantSiteVersion" ("tenantId","version","status","config","publishedAt")
     SELECT "tenantId", 1, 'published', "publishedConfig", "publishedAt" FROM "TenantSite" WHERE "tenantId" = $1`,
    [tenantId],
  );
  await client.query(
    `INSERT INTO "OnboardingRun" ("tenantId","steps","runs") VALUES ($1,'{}'::jsonb,1)`,
    [tenantId],
  );
  await client.query(
    `INSERT INTO "OnboardingChecklistItem" ("tenantId","item","status","completedAt")
     VALUES ($1,'dns_access','done', now())`,
    [tenantId],
  );
  await client.query(
    `INSERT INTO "Deployment" ("tenantId","version","wave","status","finishedAt")
     VALUES ($1,'abc1234',1,'succeeded', now())`,
    [tenantId],
  );
  await client.query(
    `INSERT INTO "SitePreviewUse" ("tenantId","jti","expiresAt") VALUES ($1, gen_random_uuid(), now() + interval '5 minutes')`,
    [tenantId],
  );
  await client.query(
    `INSERT INTO "SitePreviewSession" ("tenantId","sessionHash","draft","expiresAt")
     VALUES ($1, encode(sha256(gen_random_uuid()::text::bytea), 'hex'), '{"preview":true}'::jsonb, now() + interval '15 minutes')`,
    [tenantId],
  );
  const user = (role: string, email: string) =>
    id(
      client,
      `INSERT INTO "User" ("tenantId","role","email","emailNorm","name","passwordHash")
       VALUES ($1,$2,$3,$3,$5,$4) RETURNING "id"`,
      [tenantId, role, email, `hash-de-prueba-${key}`, `Usuario ${role} ${key}`],
    );
  const ownerEmail = `owner-${key}@example.com`;
  const agentEmail = `owner-${key}2@example.com`;
  const ownerId = await user("owner", ownerEmail);
  const agentId = await user("agent", agentEmail);

  const refreshTokenHash = `rt-hash-${key}`;
  const refreshTokenId = await id(
    client,
    `INSERT INTO "RefreshToken" ("userId","tenantId","tokenHash","familyId","expiresAt")
     VALUES ($1,$2,$3,gen_random_uuid(), now() + interval '30 days') RETURNING "id"`,
    [ownerId, tenantId, refreshTokenHash],
  );
  const invitationHash = `inv-hash-${key}`;
  const invitationId = await id(
    client,
    `INSERT INTO "Invitation" ("tenantId","emailNorm","name","role","tokenHash","expiresAt")
     VALUES ($1,$2,$4,'agent',$3, now() + interval '7 days') RETURNING "id"`,
    [tenantId, `invitado-${key}@example.com`, invitationHash, `Invitado ${key}`],
  );
  const resetHash = `reset-hash-${key}`;
  const resetId = await id(
    client,
    `INSERT INTO "PasswordResetToken" ("tenantId","userId","tokenHash","expiresAt")
     VALUES ($1,$2,$3, now() + interval '30 minutes') RETURNING "id"`,
    [tenantId, ownerId, resetHash],
  );
  const auditId = await id(
    client,
    `INSERT INTO "AuditLog" ("tenantId","userId","entity","entityId","action")
     VALUES ($1,$2,'User',$2,'create') RETURNING "id"`,
    [tenantId, ownerId],
  );
  const errorLogId = await id(
    client,
    `INSERT INTO "ErrorLog" ("fingerprint","source","errorType","message","tenantId")
     VALUES ($1,'api','Error','mensaje filtrado',$2) RETURNING "id"`,
    [`fp-${key}`, tenantId],
  );
  const outboxId = await id(
    client,
    `INSERT INTO "OutboxJob" ("tenantId","type","idempotencyKey","payload")
     VALUES ($1,'revalidate',$2,'{}'::jsonb) RETURNING "id"`,
    [tenantId, `seed:${key}:revalidate`],
  );
  const inventory = await seedInventory(client, tenantId, agentId, catalog);
  const metrics = await seedMetrics(client, tenantId, key, inventory.listingId);
  const crm = await seedCrm(client, key, tenantId, agentId, inventory.listingId);
  const billing = await seedBilling(client, key, tenantId, plans);
  const exportId = randomUUID();
  const exportKey = `smartprop/${tenantId}/exports/${exportId}.zip`;
  await client.query(
    // D25: ya con las 3 descargas entregadas (no cuenta como pedido activo del tenant: las pruebas piden exportaciones nuevas).
    `INSERT INTO "DataExport" ("id","tenantId","status","datasets","storageKey","readyAt","expiresAt","downloadCount")
     VALUES ($1,$2,'ready',ARRAY['properties','leads'],$3, now(), now() + interval '7 days', 3)`,
    [exportId, tenantId, exportKey],
  );
  const blog = await seedBlog(client, key, tenantId, ownerId, inventory.listingId);
  const management = await seedManagement(client, tenantId, key);
  const peopleContracts = await seedPeopleContracts(
    client,
    tenantId,
    key,
    inventory.propertyId,
    ownerId,
  );
  const installments = await seedInstallments(client, tenantId, key, {
    contractId: peopleContracts.contractId,
    templateId: peopleContracts.lineTemplateId,
    ledgerTransactionId: management.ledgerTransactionId,
  });
  const payments = await seedPayments(client, tenantId, key, {
    contractId: peopleContracts.contractId,
    cashAccountId: management.cashAccountId,
    ledgerTransactionId: management.ledgerTransactionId,
    installmentId: installments.installmentId,
    installmentLineId: installments.installmentLineId,
    ownerPersonId: peopleContracts.ownerPersonId,
    userId: ownerId,
  });
  const settlements = await seedSettlementsCash(client, tenantId, key, {
    propertyId: inventory.propertyId,
    contractId: peopleContracts.contractId,
    ownerPersonId: peopleContracts.ownerPersonId,
    cashAccountId: management.cashAccountId,
    ledgerTransactionId: management.ledgerTransactionId,
    paymentOwnerShareId: payments.paymentOwnerShareId,
    leasePaymentAmount: payments.leasePaymentAmount,
    userId: ownerId,
  });
  const imports = await seedImportStats(client, tenantId, key, ownerId);
  return {
    ...inventory,
    ...management,
    ...peopleContracts,
    ...installments,
    ...payments,
    ...settlements,
    ...imports,
    ...metrics,
    ...crm,
    ...billing,
    exportId,
    exportKey,
    ...blog,
    id: tenantId,
    slug,
    ownerId,
    ownerEmail,
    agentId,
    agentEmail,
    refreshTokenId,
    refreshTokenHash,
    invitationId,
    invitationHash,
    resetId,
    resetHash,
    auditId,
    errorLogId,
    outboxId,
    siteKey,
    domain,
    brandName,
  };
}

/**
 * Metricas de un tenant (M6-02). `occurredAt` es el `now()` de la base de pruebas: la migracion 020 ya creo la
 * particion de hoy, asi que no hace falta preparar particiones para sembrar.
 */
async function seedMetrics(
  client: Client,
  tenantId: string,
  key: string,
  listingId: string,
): Promise<
  Pick<SeededTenant, "metricEventId" | "metricRejectionId" | "searchEventId" | "metricCampaign">
> {
  const hash = createHash("sha256").update(`seed-visitor-${key}`).digest("hex");
  const metricEventId = await id(
    client,
    `INSERT INTO "MetricEvent" ("id","tenantId","day","eventType","pageType","device","locale","visitorDayHash","occurredAt")
     VALUES (gen_random_uuid(),$1,(now() AT TIME ZONE 'UTC')::date,'page_view','home','desktop','es',$2,now())
     RETURNING "id"`,
    [tenantId, hash],
  );
  const metricRejectionId = await id(
    client,
    `INSERT INTO "MetricRejection" ("tenantId","day","reason","layer","count")
     VALUES ($1,(now() AT TIME ZONE 'UTC')::date,'bot_user_agent',3,7) RETURNING "id"`,
    [tenantId],
  );
  const searchEventId = await id(
    client,
    `INSERT INTO "SearchEvent" ("tenantId","day","occurredAt","visitorDayHash","filtersKey","locale","operation","resultCount")
     VALUES ($1,(now() AT TIME ZONE 'UTC')::date,now(),$2,$3,'es','sale',0) RETURNING "id"`,
    [tenantId, hash, `seed-filters-${key}`],
  );
  const metricCampaign = `iso-campania-${key}`;
  // Resumen (M6-03): un agregado diario, uno de busquedas y el marcador del dia. La campania lleva el tenant: es el
  // marcador de fuga que la suite de aislamiento busca en las respuestas del panel.
  await client.query(
    `INSERT INTO "MetricSummary" ("tenantId","day","eventType","pageType","channel","platform","campaign","device","locale",
       "count","uniqueVisitors","entries")
     VALUES ($1,(now() AT TIME ZONE 'UTC')::date - 1,'page_view','home','organic_social','instagram',$2,'desktop','es',5,3,3)`,
    [tenantId, metricCampaign],
  );
  await client.query(
    `INSERT INTO "SearchSummary" ("tenantId","day","operation","bedroomsBucket","searches","zeroResults")
     VALUES ($1,(now() AT TIME ZONE 'UTC')::date - 1,'sale','any',4,2)`,
    [tenantId],
  );
  await client.query(
    `INSERT INTO "MetricSummaryDay" ("tenantId","day","timezone","windowStart","windowEnd","events","searches","uniqueVisitors")
     VALUES ($1,(now() AT TIME ZONE 'UTC')::date - 1,'America/Argentina/Cordoba',
             now() - interval '2 days', now() - interval '1 day', 5, 4, 3)`,
    [tenantId],
  );
  // D34: apariciones de la publicacion en resultados (ayer, cantidad distinta por tenant para detectar fugas).
  await client.query(
    `INSERT INTO "ListingImpressionDay" ("tenantId","listingId","day","count")
     VALUES ($1,$2,(now() AT TIME ZONE 'UTC')::date - 1,$3)`,
    [tenantId, listingId, key === "a" ? 111 : 222],
  );
  return { metricEventId, metricRejectionId, searchEventId, metricCampaign };
}

/**
 * Libro y caja de un tenant (D47, migracion 063). El asiento se inserta con sus movimientos en UNA transaccion: el balance se
 * verifica al COMMIT (trigger diferido), asi que el encabezado solo no se puede confirmar.
 */
async function seedManagement(
  client: Client,
  tenantId: string,
  key: string,
): Promise<
  Pick<SeededTenant, "cashAccountId" | "ledgerAccountId" | "ledgerTransactionId" | "ledgerAmount">
> {
  const ledgerAmount = key === "a" ? 11_100 : 22_200;
  await client.query("BEGIN");
  try {
    const cashAccountId = await id(
      client,
      `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency")
       VALUES ($1,$2,'cash','third_party','ARS') RETURNING "id"`,
      [tenantId, `Caja ${key}`],
    );
    const ledgerAccountId = await id(
      client,
      `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency","cashAccountId")
       VALUES ($1,'1.1','asset','debit','ARS',$2) RETURNING "id"`,
      [tenantId, cashAccountId],
    );
    const incomeId = await id(
      client,
      `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency")
       VALUES ($1,'4.1','income','credit','ARS') RETURNING "id"`,
      [tenantId],
    );
    const ledgerTransactionId = await id(
      client,
      `INSERT INTO "LedgerTransaction" ("tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey")
       VALUES ($1,'opening_balance',CURRENT_DATE,'import_job',gen_random_uuid(),$2) RETURNING "id"`,
      [tenantId, `seed:opening:${key}`],
    );
    await client.query(
      `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
       VALUES ($1,$2,1,$3,'debit',$5,'ARS'), ($1,$2,2,$4,'credit',$5,'ARS')`,
      [tenantId, ledgerTransactionId, ledgerAccountId, incomeId, ledgerAmount],
    );
    await client.query(`INSERT INTO "ManagementSettings" ("tenantId") VALUES ($1)`, [tenantId]);
    await client.query(
      `INSERT INTO "ManagementSequence" ("tenantId","name","lastValue") VALUES ($1,'receipt',1)`,
      [tenantId],
    );
    await client.query("COMMIT");
    return { cashAccountId, ledgerAccountId, ledgerTransactionId, ledgerAmount };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

/**
 * Personas, titular del inmueble, contrato activo con sus hijos y un documento de un tenant (D47, migracion 064). Todo en UNA
 * transaccion: las sumas de porcentajes y los roles se validan al COMMIT (triggers diferidos). Los valores de texto llevan la
 * clave del tenant: son marcadores de fuga para la suite de aislamiento. Tambien deja la numeracion de contratos en 1, como si el
 * servicio hubiera asignado el numero 1.
 */
async function seedPeopleContracts(
  client: Client,
  tenantId: string,
  key: string,
  propertyId: string,
  userId: string,
): Promise<
  Pick<
    SeededTenant,
    | "ownerPersonId"
    | "ownerPersonName"
    | "ownerPersonDocument"
    | "ownerPersonCbu"
    | "lesseePersonId"
    | "lesseePersonName"
    | "guarantorPersonId"
    | "guarantorPersonName"
    | "propertyOwnerId"
    | "contractId"
    | "contractOwnerId"
    | "contractGuarantorId"
    | "lineTemplateId"
    | "lineTemplateDescription"
    | "documentId"
    | "documentFileName"
  >
> {
  const ownerPersonName = `Propietario Aislamiento ${key.toUpperCase()}`;
  const lesseePersonName = `Inquilino Aislamiento ${key.toUpperCase()}`;
  const guarantorPersonName = `Garante Aislamiento ${key.toUpperCase()}`;
  const ownerPersonDocument = key === "a" ? "30111111" : "30222222";
  const ownerPersonCbu = key === "a" ? "1".repeat(22) : "2".repeat(22);
  const lineTemplateDescription = `Expensas ordinarias aislamiento ${key}`;
  const documentFileName = `contrato-firmado-aislamiento-${key}.pdf`;
  const documentId = randomUUID();
  await client.query("BEGIN");
  try {
    const person = (name: string, role: string, extra = ""): Promise<string> =>
      id(
        client,
        `INSERT INTO "Person" ("tenantId","kind","name","roles"${extra ? ',"documentType","documentNumber","cbu"' : ""})
         VALUES ($1,'natural',$2,ARRAY['${role}']${extra ? ",'dni',$3,$4" : ""}) RETURNING "id"`,
        extra ? [tenantId, name, ownerPersonDocument, ownerPersonCbu] : [tenantId, name],
      );
    const ownerPersonId = await person(ownerPersonName, "owner", "doc");
    const lesseePersonId = await person(lesseePersonName, "lessee");
    const guarantorPersonId = await person(guarantorPersonName, "guarantor");
    const propertyOwnerId = await id(
      client,
      `INSERT INTO "PropertyOwner" ("tenantId","propertyId","personId","shareBp") VALUES ($1,$2,$3,10000) RETURNING "id"`,
      [tenantId, propertyId, ownerPersonId],
    );
    const contractId = await id(
      client,
      `INSERT INTO "LeaseContract"
         ("tenantId","number","propertyId","lesseeId","status","regime","startDate","endDate","currency","baseRentAmount",
          "currentRentAmount","indexType","adjustEveryMonths","dueDay","lateFeeDailyBp","lateFeeDestination","adminFeeBp",
          "adminFeeBase","firstInstallmentPeriod","adjustmentAnchor","activatedAt","activatedBy")
       VALUES ($1,1,$2,$3,'active','law27551','2026-01-01','2028-01-01','ARS',250000,250000,'icl',12,10,10,'owner',500,
               'rent','2026-01-01','2026-01-01',now(),$4) RETURNING "id"`,
      [tenantId, propertyId, lesseePersonId, userId],
    );
    const contractOwnerId = await id(
      client,
      `INSERT INTO "LeaseContractOwner" ("tenantId","contractId","personId","shareBp") VALUES ($1,$2,$3,10000) RETURNING "id"`,
      [tenantId, contractId, ownerPersonId],
    );
    const contractGuarantorId = await id(
      client,
      `INSERT INTO "LeaseContractGuarantor" ("tenantId","contractId","personId") VALUES ($1,$2,$3) RETURNING "id"`,
      [tenantId, contractId, guarantorPersonId],
    );
    const lineTemplateId = await id(
      client,
      `INSERT INTO "ContractLineTemplate" ("tenantId","contractId","kind","description","amount","fromPeriod")
       VALUES ($1,$2,'expenses',$3,null,'2026-01-01') RETURNING "id"`,
      [tenantId, contractId, lineTemplateDescription],
    );
    await client.query(
      `INSERT INTO "Document"
         ("id","tenantId","kind","ownerType","ownerId","fileName","mimeType","sizeBytes","storageKey","sha256","status","uploadedBy")
       VALUES ($1,$2,'contract','lease_contract',$3,$4,'application/pdf',1024,$5,$6,'available',$7)`,
      [
        documentId,
        tenantId,
        contractId,
        documentFileName,
        `tenants/${tenantId}/documents/${documentId}`,
        createHash("sha256").update(`seed-document-${key}`).digest("hex"),
        userId,
      ],
    );
    await client.query(
      `INSERT INTO "ManagementSequence" ("tenantId","name","lastValue") VALUES ($1,'contract',1)`,
      [tenantId],
    );
    await client.query("COMMIT");
    return {
      ownerPersonId,
      ownerPersonName,
      ownerPersonDocument,
      ownerPersonCbu,
      lesseePersonId,
      lesseePersonName,
      guarantorPersonId,
      guarantorPersonName,
      propertyOwnerId,
      contractId,
      contractOwnerId,
      contractGuarantorId,
      lineTemplateId,
      lineTemplateDescription,
      documentId,
      documentFileName,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

/**
 * Cuotas, ajuste y alerta de un tenant (D47, migracion 065), sobre su contrato activo. Todo en UNA transaccion: la cuota emitida
 * valida al COMMIT que tiene lineas y que su total es la suma de ellas (disparador diferido). Montos y descripcion llevan la clave
 * del tenant: son marcadores de fuga para la suite de aislamiento. El asiento de emision es el del libro sembrado (cualquiera del
 * tenant alcanza para la FK compuesta).
 */
async function seedInstallments(
  client: Client,
  tenantId: string,
  key: string,
  refs: { contractId: string; templateId: string; ledgerTransactionId: string },
): Promise<
  Pick<
    SeededTenant,
    | "installmentId"
    | "installmentTotal"
    | "installmentLineId"
    | "installmentLineDescription"
    | "draftInstallmentId"
    | "adjustmentId"
    | "adjustmentNewAmount"
    | "alertId"
    | "alertDedupeKey"
  >
> {
  const rentAmount = 250_000;
  const expensesAmount = key === "a" ? 12_345 : 23_456;
  const installmentTotal = rentAmount + expensesAmount;
  const adjustmentNewAmount = key === "a" ? 262_500 : 275_000;
  const installmentLineDescription = `Alquiler cuota aislamiento ${key}`;
  await client.query("BEGIN");
  try {
    const installmentId = await id(
      client,
      `INSERT INTO "Installment"
         ("tenantId","contractId","periodMonth","dueDate","status","totalAmount","interestFromDate","issuedAt","issueTransactionId")
       VALUES ($1,$2,'2026-01-01','2026-01-10','issued',$3,'2026-01-10',now(),$4) RETURNING "id"`,
      [tenantId, refs.contractId, installmentTotal, refs.ledgerTransactionId],
    );
    const installmentLineId = await id(
      client,
      `INSERT INTO "InstallmentLine" ("tenantId","installmentId","position","kind","description","amount")
       VALUES ($1,$2,1,'rent',$3,$4) RETURNING "id"`,
      [tenantId, installmentId, installmentLineDescription, rentAmount],
    );
    await client.query(
      `INSERT INTO "InstallmentLine" ("tenantId","installmentId","position","kind","description","amount","templateId")
       VALUES ($1,$2,2,'expenses',$3,$4,$5)`,
      [
        tenantId,
        installmentId,
        `Expensas cuota aislamiento ${key}`,
        expensesAmount,
        refs.templateId,
      ],
    );
    const draftInstallmentId = await id(
      client,
      `INSERT INTO "Installment" ("tenantId","contractId","periodMonth","dueDate","status","reviewReason")
       VALUES ($1,$2,'2026-02-01','2026-02-10','draft','variable_amount') RETURNING "id"`,
      [tenantId, refs.contractId],
    );
    await client.query(
      `INSERT INTO "InstallmentLine" ("tenantId","installmentId","position","kind","description","amount","templateId")
       VALUES ($1,$2,1,'expenses',$3,NULL,$4)`,
      [tenantId, draftInstallmentId, `Expensas borrador aislamiento ${key}`, refs.templateId],
    );
    const adjustmentId = await id(
      client,
      `INSERT INTO "RentAdjustment"
         ("tenantId","contractId","effectivePeriod","status","previousAmount","newAmount","startIndexDate","startIndexE6",
          "endIndexDate","endIndexE6")
       VALUES ($1,$2,'2027-01-01','proposed',250000,$3,'2026-01-01',100000000,'2026-12-31',$4) RETURNING "id"`,
      [tenantId, refs.contractId, adjustmentNewAmount, key === "a" ? 105_000_000 : 110_000_000],
    );
    const alertDedupeKey = `overdue:${installmentId}`;
    const alertId = await id(
      client,
      `INSERT INTO "Alert" ("tenantId","type","severity","contractId","installmentId","dedupeKey","data")
       VALUES ($1,'overdue','warning',$2,$3,$4,$5::jsonb) RETURNING "id"`,
      [
        tenantId,
        refs.contractId,
        installmentId,
        alertDedupeKey,
        JSON.stringify({
          daysOverdue: key === "a" ? 7 : 9,
          amount: installmentTotal,
          currency: "ARS",
        }),
      ],
    );
    await client.query("COMMIT");
    return {
      installmentId,
      installmentTotal,
      installmentLineId,
      installmentLineDescription,
      draftInstallmentId,
      adjustmentId,
      adjustmentNewAmount,
      alertId,
      alertDedupeKey,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

/**
 * Cobro de un tenant (D47, migracion 066) sobre su cuota emitida: el cobro (su asiento es el del libro sembrado: cualquiera del
 * tenant alcanza para la FK compuesta, y asi no cambian los saldos ni los asientos que cuentan las pruebas del libro), su imputacion
 * a la linea de alquiler, la parte del propietario y el recibo 1 (la secuencia `receipt` ya esta en 1: la sembro `seedManagement`).
 * Todo en UNA transaccion: el cobro valida al COMMIT que sus imputaciones suman sus partes (INV-11).
 */
async function seedPayments(
  client: Client,
  tenantId: string,
  key: string,
  refs: {
    contractId: string;
    cashAccountId: string;
    ledgerTransactionId: string;
    installmentId: string;
    installmentLineId: string;
    ownerPersonId: string;
    userId: string;
  },
): Promise<
  Pick<
    SeededTenant,
    | "leasePaymentId"
    | "leasePaymentAmount"
    | "leasePaymentIdempotencyKey"
    | "paymentAllocationId"
    | "paymentOwnerShareId"
    | "receiptId"
  >
> {
  const leasePaymentAmount = key === "a" ? 101_010 : 202_020;
  const leasePaymentIdempotencyKey = `seed-payment-${key}-${tenantId}`;
  const feeAmount = Math.round(leasePaymentAmount * 0.06);
  await client.query("BEGIN");
  try {
    const leasePaymentId = randomUUID();
    await client.query(
      `INSERT INTO "LeasePayment"
         ("id","tenantId","contractId","cashAccountId","amount","principalAmount","lateFeeAmount","receivedOn","method","reference",
          "idempotencyKey","requestHash","transactionId","createdBy")
       VALUES ($1,$2,$3,$4,$5,$5,0,CURRENT_DATE,'cash',NULL,$6,$7,$8,$9)`,
      [
        leasePaymentId,
        tenantId,
        refs.contractId,
        refs.cashAccountId,
        leasePaymentAmount,
        leasePaymentIdempotencyKey,
        "b".repeat(64),
        refs.ledgerTransactionId,
        refs.userId,
      ],
    );
    const paymentAllocationId = await id(
      client,
      `INSERT INTO "PaymentAllocation" ("tenantId","paymentId","installmentId","installmentLineId","kind","amount")
       VALUES ($1,$2,$3,$4,'line',$5) RETURNING "id"`,
      [tenantId, leasePaymentId, refs.installmentId, refs.installmentLineId, leasePaymentAmount],
    );
    const paymentOwnerShareId = await id(
      client,
      `INSERT INTO "PaymentOwnerShare" ("tenantId","paymentId","ownerPersonId","kind","grossAmount","lateFeeAmount","feeAmount")
       VALUES ($1,$2,$3,'collection',$4,0,$5) RETURNING "id"`,
      [tenantId, leasePaymentId, refs.ownerPersonId, leasePaymentAmount, feeAmount],
    );
    const receiptId = await id(
      client,
      `INSERT INTO "Receipt" ("tenantId","paymentId","pointOfSale","number","issuedOn")
       VALUES ($1,$2,1,1,CURRENT_DATE) RETURNING "id"`,
      [tenantId, leasePaymentId],
    );
    await client.query("COMMIT");
    return {
      leasePaymentId,
      leasePaymentAmount,
      leasePaymentIdempotencyKey,
      paymentAllocationId,
      paymentOwnerShareId,
      receiptId,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

/**
 * Gasto, liquidacion y traspaso de un tenant (D47, migracion 067). Todo en UNA transaccion: el gasto valida al COMMIT que sus partes
 * suman su monto, la liquidacion que sus totales salen de sus lineas y que no tiene partes marcadas. La liquidacion se siembra ANULADA y
 * sin numero: asi no ocupa el unico borrador del propietario ni avanza la secuencia `settlement` (las pruebas de los servicios los crean
 * ellas). Sus lineas se insertan en borrador (despues una liquidacion fuera de borrador es inmutable) y la parte de cobro sembrada
 * queda SIN marcar. Los asientos son el del libro sembrado (cualquiera del tenant alcanza para la FK compuesta, y asi no cambian los
 * saldos ni los asientos que cuentan las pruebas del libro).
 */
async function seedSettlementsCash(
  client: Client,
  tenantId: string,
  key: string,
  refs: {
    propertyId: string;
    contractId: string;
    ownerPersonId: string;
    cashAccountId: string;
    ledgerTransactionId: string;
    paymentOwnerShareId: string;
    leasePaymentAmount: number;
    userId: string;
  },
): Promise<
  Pick<
    SeededTenant,
    | "supplierPersonId"
    | "expenseId"
    | "expenseAmount"
    | "expenseDescription"
    | "expenseOwnerShareId"
    | "ownerSettlementId"
    | "settlementLineId"
    | "bankCashAccountId"
    | "cashTransferId"
    | "cashTransferAmount"
  >
> {
  const expenseAmount = key === "a" ? 33_300 : 44_400;
  const expenseDescription = `Reparacion de plomeria aislamiento ${key}`;
  const cashTransferAmount = key === "a" ? 5_500 : 6_600;
  const feeAmount = Math.round(refs.leasePaymentAmount * 0.06);
  await client.query("BEGIN");
  try {
    const supplierPersonId = await id(
      client,
      `INSERT INTO "Person" ("tenantId","kind","name","roles") VALUES ($1,'legal',$2,ARRAY['supplier']) RETURNING "id"`,
      [tenantId, `Proveedor Aislamiento ${key.toUpperCase()}`],
    );
    const expenseId = await id(
      client,
      `INSERT INTO "Expense"
         ("tenantId","chargedTo","propertyId","contractId","supplierId","category","description","amount","currency","incurredOn",
          "registerTransactionId","idempotencyKey","requestHash","createdBy")
       VALUES ($1,'owner',$2,$3,$4,'repair',$5,$6,'ARS','2026-03-01',$7,$8,$9,$10) RETURNING "id"`,
      [
        tenantId,
        refs.propertyId,
        refs.contractId,
        supplierPersonId,
        expenseDescription,
        expenseAmount,
        refs.ledgerTransactionId,
        `seed-expense-${key}-${tenantId}`,
        "c".repeat(64),
        refs.userId,
      ],
    );
    const expenseOwnerShareId = await id(
      client,
      `INSERT INTO "ExpenseOwnerShare" ("tenantId","expenseId","ownerPersonId","amount") VALUES ($1,$2,$3,$4) RETURNING "id"`,
      [tenantId, expenseId, refs.ownerPersonId, expenseAmount],
    );
    const ownerSettlementId = await id(
      client,
      `INSERT INTO "OwnerSettlement"
         ("tenantId","ownerPersonId","currency","status","cutoffDate","grossAmount","feeAmount","netAmount","createdBy")
       VALUES ($1,$2,'ARS','draft','2026-03-31',$3,$4,$5,$6) RETURNING "id"`,
      [
        tenantId,
        refs.ownerPersonId,
        refs.leasePaymentAmount,
        feeAmount,
        refs.leasePaymentAmount - feeAmount,
        refs.userId,
      ],
    );
    const settlementLineId = await id(
      client,
      `INSERT INTO "SettlementLine"
         ("tenantId","settlementId","position","kind","referenceType","referenceId","contractId","propertyId","periodMonth","amount")
       VALUES ($1,$2,1,'collection','payment_owner_share',$3,$4,$5,'2026-01-01',$6) RETURNING "id"`,
      [
        tenantId,
        ownerSettlementId,
        refs.paymentOwnerShareId,
        refs.contractId,
        refs.propertyId,
        refs.leasePaymentAmount,
      ],
    );
    await client.query(
      `INSERT INTO "SettlementLine"
         ("tenantId","settlementId","position","kind","referenceType","referenceId","contractId","propertyId","periodMonth","amount")
       VALUES ($1,$2,2,'fee','payment_owner_share',$3,$4,$5,'2026-01-01',$6)`,
      [
        tenantId,
        ownerSettlementId,
        refs.paymentOwnerShareId,
        refs.contractId,
        refs.propertyId,
        -feeAmount,
      ],
    );
    await client.query(
      `UPDATE "OwnerSettlement" SET "status" = 'void', "voidedAt" = now() WHERE "id" = $1 AND "tenantId" = $2`,
      [ownerSettlementId, tenantId],
    );
    // Un intento de pago guardado (068, O-67): lo necesita la suite de aislamiento (cada tabla de tenant tiene filas de A y de B).
    await client.query(
      `INSERT INTO "SettlementPayAttempt" ("tenantId","settlementId","attempt","idempotencyKey","requestHash","createdBy")
       VALUES ($1,$2,1,$3,$4,$5)`,
      [tenantId, ownerSettlementId, `seed-pay-${key}-${tenantId}`, "e".repeat(64), refs.userId],
    );
    const bankCashAccountId = await id(
      client,
      `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency")
       VALUES ($1,$2,'bank','third_party','ARS') RETURNING "id"`,
      [tenantId, `Banco ${key}`],
    );
    const cashTransferId = await id(
      client,
      `INSERT INTO "CashTransfer"
         ("tenantId","kind","fromCashAccountId","toCashAccountId","amount","occurredOn","idempotencyKey","requestHash","transactionId",
          "createdBy")
       VALUES ($1,'between_accounts',$2,$3,$4,CURRENT_DATE,$5,$6,$7,$8) RETURNING "id"`,
      [
        tenantId,
        refs.cashAccountId,
        bankCashAccountId,
        cashTransferAmount,
        `seed-transfer-${key}-${tenantId}`,
        "d".repeat(64),
        refs.ledgerTransactionId,
        refs.userId,
      ],
    );
    await client.query("COMMIT");
    return {
      supplierPersonId,
      expenseId,
      expenseAmount,
      expenseDescription,
      expenseOwnerShareId,
      ownerSettlementId,
      settlementLineId,
      bankCashAccountId,
      cashTransferId,
      cashTransferAmount,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

/**
 * Importacion y conteos de un tenant (D47, migracion 069). La importacion se siembra VALIDADA (sin confirmar), con una fila valida y una
 * con error en la hoja `people`; el SHA-256 y el nombre de la persona son UNICOS por tenant. `ManagementStats` lleva un conteo de
 * personas distinto por tenant. Lo siembra el `migrator`: los guardas de los disparadores no aplican.
 */
async function seedImportStats(
  client: Client,
  tenantId: string,
  key: string,
  userId: string,
): Promise<
  Pick<
    SeededTenant,
    | "importJobId"
    | "importJobSha256"
    | "importRowId"
    | "importErrorRowId"
    | "importRowName"
    | "managementStatsPeopleCount"
  >
> {
  const importJobSha256 = createHash("sha256")
    .update(`seed-import-${key}-${tenantId}`)
    .digest("hex");
  const importRowName = `Persona importada de aislamiento ${key}`;
  const managementStatsPeopleCount = key === "a" ? 17 : 29;
  const summary = emptyImportSummary();
  summary.sheets.people = { total: 2, valid: 1, error: 1, skipped: 0, applied: 0 };
  await client.query("BEGIN");
  try {
    const importJobId = await id(
      client,
      `INSERT INTO "ImportJob" ("tenantId","fileFormat","sizeBytes","fileSha256","rowsTotal","rowsError","summary","expiresAt","createdBy")
       VALUES ($1,'csv',2048,$2,2,1,$3::jsonb, now() + interval '7 days', $4) RETURNING "id"`,
      [tenantId, importJobSha256, JSON.stringify(summary), userId],
    );
    const importRowId = await id(
      client,
      `INSERT INTO "ImportRow" ("tenantId","jobId","sheet","rowNo","status","data")
       VALUES ($1,$2,'people',1,'valid',$3::jsonb) RETURNING "id"`,
      [
        tenantId,
        importJobId,
        JSON.stringify({
          nombre: importRowName,
          documento: `20${key === "a" ? "111" : "222"}33344`,
        }),
      ],
    );
    const importErrorRowId = await id(
      client,
      `INSERT INTO "ImportRow" ("tenantId","jobId","sheet","rowNo","status","data","errors")
       VALUES ($1,$2,'people',2,'error',$3::jsonb,$4::jsonb) RETURNING "id"`,
      [
        tenantId,
        importJobId,
        JSON.stringify({ nombre: `${importRowName} con error`, documento: "no-es-un-documento" }),
        JSON.stringify([{ field: "documento", code: "INVALID_DOCUMENT" }]),
      ],
    );
    await client.query(
      `INSERT INTO "ManagementStats" ("tenantId","peopleCount","managedPropertiesCount","activeContractsCount","documentsCount",
                                      "ledgerTransactionsCount","lastLedgerActivityAt","refreshedAt")
       VALUES ($1,$2,3,2,5,11, now(), now())`,
      [tenantId, managementStatsPeopleCount],
    );
    await client.query("COMMIT");
    return {
      importJobId,
      importJobSha256,
      importRowId,
      importErrorRowId,
      importRowName,
      managementStatsPeopleCount,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

/**
 * Valores de indices globales de prueba (D47.4, migracion 065): tres dias de ICL del BCRA y tres meses de IPC del INDEC, del proveedor
 * y UNO manual. Son globales (sin tenant): idempotente, porque otras siembras pueden haberlos creado y la tabla no se vacia con los
 * tenants. El valor manual lleva al superadmin sembrado.
 */
async function seedIndexValues(client: Client, superadminId: string): Promise<void> {
  const rows: [series: string, valueDate: string, valueE6: number, source: string][] = [
    ["icl", "2026-01-01", 100_000_000, "provider"],
    ["icl", "2026-06-30", 128_500_000, "provider"],
    ["icl", "2026-12-31", 155_250_000, "manual"],
    ["ipc", "2026-01-01", 7_000_000_000, "provider"],
    ["ipc", "2026-02-01", 7_140_000_000, "provider"],
    ["ipc", "2026-03-01", 7_282_800_000, "provider"],
  ];
  for (const [series, valueDate, valueE6, source] of rows) {
    await client.query(
      `INSERT INTO "IndexValue" ("series","valueDate","valueE6","source","loadedBy") VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT ("series","valueDate") DO NOTHING`,
      [series, valueDate, valueE6, source, source === "manual" ? superadminId : null],
    );
  }
}

/**
 * Siembra dos tenants completos (A y B) y un superadmin con filas sin tenant. Recibe un cliente del rol
 * `migrator` (dueño con BYPASSRLS): es el unico modo de crear filas sin tenant, y solo se usa para
 * sembrar; las aserciones de aislamiento se hacen siempre como `app`.
 */
export async function seedTwoTenants(migrator: Client): Promise<SeedResult> {
  const catalog = await seedCatalog(migrator);
  const plans = await seedPlanCatalog(migrator);
  const a = await seedTenant(migrator, "a", catalog, plans);
  const b = await seedTenant(migrator, "b", catalog, plans);

  const superadminEmail = "root@example.com";
  const superadminId = await id(
    migrator,
    `INSERT INTO "User" ("tenantId","role","email","emailNorm","name","passwordHash","totpSecretEnc")
     VALUES (NULL,'superadmin',$1,$1,'Root','hash-root','enc:totp') RETURNING "id"`,
    [superadminEmail],
  );
  await seedIndexValues(migrator, superadminId);
  const superadminRefreshHash = "rt-hash-root";
  await migrator.query(
    `INSERT INTO "RefreshToken" ("userId","tenantId","tokenHash","familyId","expiresAt","mfaVerifiedAt")
     VALUES ($1,NULL,$2,gen_random_uuid(), now() + interval '30 days', now())`,
    [superadminId, superadminRefreshHash],
  );
  // Filas fuera de tenant (D20 no define quien las lee; ver "Dudas" del reporte de M1-03).
  await migrator.query(
    `INSERT INTO "AuditLog" ("tenantId","entity","entityId","action")
     VALUES (NULL,'Tenant',gen_random_uuid(),'create')`,
  );
  await migrator.query(
    `INSERT INTO "ErrorLog" ("fingerprint","source","errorType","message")
     VALUES ('fp-null','api','Error','sin tenant')`,
  );
  await migrator.query(
    `INSERT INTO "OutboxJob" ("type","idempotencyKey") VALUES ('admin_alert','seed:null')`,
  );
  return { a, b, catalog, plans, superadminId, superadminEmail, superadminRefreshHash };
}
