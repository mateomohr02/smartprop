import { describe, expect, it } from "vitest";
import { collectKeys, firstIssue } from "../collect-keys.fixtures.js";
import {
  CacheTagSchema,
  CreateSitePreviewRequestSchema,
  ExchangeSitePreviewRequestSchema,
  IdempotencyKeySchema,
  PREVIEW_CLOCK_SKEW_SECONDS,
  PREVIEW_TOKEN_MAX_TTL_SECONDS,
  PREVIEW_TOKEN_SCOPE,
  PREVIEW_TOKEN_TTL_SECONDS,
  PreviewTokenClaimsSchema,
  PreviewTokenSchema,
  PublicSitePreviewDtoSchema,
  PublishSiteRequestSchema,
  RollbackSiteRequestSchema,
  SaveSiteDraftSchema,
  SITE_VERSION_STATUSES,
  SiteDraftDtoSchema,
  SitePreviewDtoSchema,
  SitePublishResultDtoSchema,
  SiteVersionListQuerySchema,
  SiteVersionParamSchema,
  TenantSiteSchema,
  TenantSiteVersionDetailDtoSchema,
  TenantSiteVersionDtoSchema,
  buildPreviewClaims,
  buildSitePublishRevalidation,
  buildSiteRevalidationTags,
  checkPreviewClaims,
  checkSiteRollback,
  checkTenantSiteFeatures,
  parseCacheTag,
  siteConfigIssuesToFieldErrors,
  siteRevalidateIdempotencyKey,
  toPublicSiteDto,
} from "../index.js";
import { validSiteInput } from "../site/site.fixtures.js";
import { JTI, NOW, NOW_ISO, T_ID, T_ID_B, USER_ID } from "./admin.fixtures.js";

const config = () => TenantSiteSchema.parse(validSiteInput());

const version = (patch: Record<string, unknown> = {}) => ({
  version: 7,
  status: "published",
  isCurrent: true,
  restoredFromVersion: null,
  authorId: USER_ID,
  createdAt: NOW_ISO,
  publishedAt: NOW_ISO,
  note: null,
  ...patch,
});

describe("borrador del sitio (L07)", () => {
  const draft = () => ({
    config: config(),
    basedOnVersion: 7,
    publishedVersion: 7,
    updatedAt: NOW_ISO,
    updatedBy: USER_ID,
    hasUnpublishedChanges: true,
    featureIssues: [],
  });

  it("DTO válido; sin versiones publicadas todavía también", () => {
    expect(SiteDraftDtoSchema.safeParse(draft()).success).toBe(true);
    expect(
      SiteDraftDtoSchema.safeParse({ ...draft(), basedOnVersion: null, publishedVersion: null })
        .success,
    ).toBe(true);
  });

  it("el borrador se valida con TenantSiteSchema (una config inválida no entra)", () => {
    const broken = { ...config(), sections: [...config().sections, ...config().sections] };
    expect(SiteDraftDtoSchema.safeParse({ ...draft(), config: broken }).success).toBe(false);
    expect(SaveSiteDraftSchema.safeParse({ config: broken }).success).toBe(false);
  });

  it("PATCH del borrador: estricto (sin tenantId), con control de concurrencia opcional", () => {
    expect(SaveSiteDraftSchema.safeParse({ config: config() }).success).toBe(true);
    expect(
      SaveSiteDraftSchema.safeParse({ config: config(), expectedUpdatedAt: NOW_ISO }).success,
    ).toBe(true);
    expect(SaveSiteDraftSchema.safeParse({ config: config(), tenantId: T_ID }).success).toBe(false);
    expect(
      SaveSiteDraftSchema.safeParse({ config: config(), expectedUpdatedAt: "ayer" }).success,
    ).toBe(false);
    expect(SaveSiteDraftSchema.safeParse({}).success).toBe(false);
  });

  it("los problemas de plan salen como errores de campo del sobre (422)", () => {
    const issues = checkTenantSiteFeatures(
      TenantSiteSchema.parse({
        ...validSiteInput(),
        locales: { default: "es", enabled: ["es", "pt"] },
      }),
      [],
    );
    const errors = siteConfigIssuesToFieldErrors(issues);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]).toMatchObject({ code: "FEATURE_NOT_AVAILABLE" });
    expect(SiteDraftDtoSchema.safeParse({ ...draft(), featureIssues: issues }).success).toBe(true);
  });
});

describe("versiones del sitio (TenantSiteVersion)", () => {
  it("estados definidos una sola vez: draft, published, rolled_back", () => {
    expect([...SITE_VERSION_STATUSES]).toEqual(["draft", "published", "rolled_back"]);
  });

  it("válidas: publicada, rollback (con la versión restaurada) y borrador", () => {
    expect(TenantSiteVersionDtoSchema.safeParse(version()).success).toBe(true);
    expect(
      TenantSiteVersionDtoSchema.safeParse(
        version({ version: 9, status: "rolled_back", restoredFromVersion: 5 }),
      ).success,
    ).toBe(true);
    expect(
      TenantSiteVersionDtoSchema.safeParse(
        version({ status: "draft", isCurrent: false, publishedAt: null }),
      ).success,
    ).toBe(true);
  });

  it.each([
    ["rollback sin versión restaurada", { status: "rolled_back", restoredFromVersion: null }],
    [
      "rollback que restaura una versión igual o posterior",
      { status: "rolled_back", restoredFromVersion: 7 },
    ],
    ["publicación normal que restaura otra", { restoredFromVersion: 3 }],
    ["publicada sin fecha de publicación", { publishedAt: null }],
    ["borrador con fecha de publicación", { status: "draft", isCurrent: false }],
    ["borrador marcado como vigente", { status: "draft", publishedAt: null, isCurrent: true }],
    ["estado desconocido", { status: "archived" }],
    ["versión 0", { version: 0 }],
    ["versión decimal", { version: 1.5 }],
    ["autor que no es un id", { authorId: "Ana García" }],
    ["fecha inválida", { createdAt: "ayer" }],
    ["nota con caracteres de control", { note: "a\u0000b" }],
  ])("rechaza %s", (_caso, patch) => {
    expect(TenantSiteVersionDtoSchema.safeParse(version(patch)).success).toBe(false);
  });

  it("el autor es un id: ni nombre ni email viajan en la versión", () => {
    const keys = collectKeys(TenantSiteVersionDtoSchema);
    expect(keys).toContain("authorId");
    expect(keys).not.toContain("authorEmail");
    expect(keys).not.toContain("authorName");
  });

  it("autor nulo (versión creada por el script de onboarding)", () => {
    expect(TenantSiteVersionDtoSchema.safeParse(version({ authorId: null })).success).toBe(true);
  });

  it("detalle: la versión más su configuración completa", () => {
    expect(
      TenantSiteVersionDetailDtoSchema.safeParse({ ...version(), config: config() }).success,
    ).toBe(true);
    expect(TenantSiteVersionDetailDtoSchema.safeParse(version()).success).toBe(false);
    expect(
      TenantSiteVersionDetailDtoSchema.safeParse({
        ...version({ restoredFromVersion: 2 }),
        config: config(),
      }).success,
    ).toBe(false);
  });

  it("versión en la ruta: llega como texto, entero positivo y acotado", () => {
    expect(SiteVersionParamSchema.parse({ version: "3" })).toEqual({ version: 3 });
    for (const bad of ["0", "-1", "1.5", "abc", "", "100001"]) {
      expect(SiteVersionParamSchema.safeParse({ version: bad }).success).toBe(false);
    }
  });

  it("listado: defaults (más nueva primero) y filtro por estado", () => {
    const q = SiteVersionListQuerySchema.parse({});
    expect(q).toMatchObject({ page: 1, order: "desc" });
    expect(SiteVersionListQuerySchema.safeParse({ status: "rolled_back" }).success).toBe(true);
    expect(SiteVersionListQuerySchema.safeParse({ status: "live" }).success).toBe(false);
  });
});

describe("publicar y rollback con versión", () => {
  it("la invalidación de caché usa los tags de L07 y todos son válidos", () => {
    const { tags, idempotencyKey } = buildSitePublishRevalidation(T_ID, 8);
    expect(tags).toEqual(buildSiteRevalidationTags(T_ID));
    expect(tags).toContain(`tenant:${T_ID}:site`);
    for (const tag of tags) {
      expect(CacheTagSchema.safeParse(tag).success).toBe(true);
      const parsed = parseCacheTag(tag);
      expect(parsed?.scope === "tenant" && parsed.tenantId).toBe(T_ID);
    }
    expect(IdempotencyKeySchema.safeParse(idempotencyKey).success).toBe(true);
  });

  it("clave de idempotencia: estable por versión, distinta entre versiones y entre tenants", () => {
    expect(siteRevalidateIdempotencyKey(T_ID, 8)).toBe(siteRevalidateIdempotencyKey(T_ID, 8));
    expect(siteRevalidateIdempotencyKey(T_ID, 8)).not.toBe(siteRevalidateIdempotencyKey(T_ID, 9));
    expect(siteRevalidateIdempotencyKey(T_ID, 8)).not.toBe(siteRevalidateIdempotencyKey(T_ID_B, 8));
  });

  it("los tags del tenant A nunca invalidan al B", () => {
    const tagsA = buildSitePublishRevalidation(T_ID, 8).tags;
    expect(tagsA.some((t) => t.includes(T_ID_B))).toBe(false);
  });

  it("publicar y rollback: requests estrictos", () => {
    expect(PublishSiteRequestSchema.safeParse({}).success).toBe(true);
    expect(
      PublishSiteRequestSchema.safeParse({ note: "Nuevo hero", expectedUpdatedAt: NOW_ISO })
        .success,
    ).toBe(true);
    expect(PublishSiteRequestSchema.safeParse({ tenantId: T_ID }).success).toBe(false);
    expect(PublishSiteRequestSchema.safeParse({ publishedConfig: {} }).success).toBe(false);
    expect(RollbackSiteRequestSchema.parse({}).discardDraft).toBe(false);
    expect(RollbackSiteRequestSchema.safeParse({ discardDraft: true }).success).toBe(true);
    expect(RollbackSiteRequestSchema.safeParse({ discardDraft: "si" }).success).toBe(false);
    expect(RollbackSiteRequestSchema.safeParse({ version: 3 }).success).toBe(false);
  });

  it("rollback solo a una versión anterior a la vigente", () => {
    expect(checkSiteRollback({ currentVersion: 8, targetVersion: 5 })).toEqual({ ok: true });
    expect(checkSiteRollback({ currentVersion: 8, targetVersion: 7 })).toEqual({ ok: true });
    expect(checkSiteRollback({ currentVersion: 8, targetVersion: 8 })).toMatchObject({
      ok: false,
      code: "INVALID_TRANSITION",
      reason: "not_previous",
    });
    expect(checkSiteRollback({ currentVersion: 8, targetVersion: 9 })).toMatchObject({
      ok: false,
      reason: "not_previous",
    });
    expect(checkSiteRollback({ currentVersion: null, targetVersion: 1 })).toMatchObject({
      ok: false,
      reason: "nothing_published",
    });
  });

  const result = (patch: Record<string, unknown> = {}) => ({
    version: 9,
    status: "rolled_back",
    previousVersion: 8,
    restoredFromVersion: 5,
    publishedAt: NOW_ISO,
    revalidation: buildSitePublishRevalidation(T_ID, 9),
    ...patch,
  });

  it("resultado: el rollback crea una versión NUEVA (el historial no se reescribe)", () => {
    expect(SitePublishResultDtoSchema.safeParse(result()).success).toBe(true);
    expect(
      SitePublishResultDtoSchema.safeParse(
        result({ status: "published", restoredFromVersion: null, version: 8, previousVersion: 7 }),
      ).success,
    ).toBe(true);
  });

  it.each([
    ["rollback sin versión restaurada", { restoredFromVersion: null }],
    ["publicación que restaura", { status: "published" }],
    ["versión anterior igual a la nueva", { previousVersion: 9 }],
    ["sin tags", { revalidation: { tags: [], idempotencyKey: "site:x:v1:revalidate" } }],
    [
      "tag desconocido",
      { revalidation: { tags: ["todo"], idempotencyKey: "site:x:v1:revalidate" } },
    ],
    [
      "más tags que el tope",
      { revalidation: { tags: Array(51).fill(`tenant:${T_ID}:site`), idempotencyKey: "k" } },
    ],
  ])("rechaza resultado con %s", (_caso, patch) => {
    expect(SitePublishResultDtoSchema.safeParse(result(patch)).success).toBe(false);
  });
});

describe("vista previa protegida (token firmado, vida corta, un tenant, sin PII)", () => {
  const claims = () => buildPreviewClaims({ tenantId: T_ID, jti: JTI, now: NOW });
  const nowSeconds = Math.floor(NOW.getTime() / 1000);

  it("las claims por defecto duran 5 minutos, con el alcance de la vista previa", () => {
    const c = claims();
    expect(PreviewTokenClaimsSchema.safeParse(c).success).toBe(true);
    expect(c.exp - c.iat).toBe(PREVIEW_TOKEN_TTL_SECONDS);
    expect(c.scope).toBe(PREVIEW_TOKEN_SCOPE);
    expect(c.tenantId).toBe(T_ID);
  });

  it("la vida de las claims tiene un tope duro", () => {
    const ok = buildPreviewClaims({
      tenantId: T_ID,
      jti: JTI,
      now: NOW,
      ttlSeconds: PREVIEW_TOKEN_MAX_TTL_SECONDS,
    });
    expect(PreviewTokenClaimsSchema.safeParse(ok).success).toBe(true);
    const long = buildPreviewClaims({
      tenantId: T_ID,
      jti: JTI,
      now: NOW,
      ttlSeconds: PREVIEW_TOKEN_MAX_TTL_SECONDS + 1,
    });
    expect(PreviewTokenClaimsSchema.safeParse(long).success).toBe(false);
    const eternal = buildPreviewClaims({
      tenantId: T_ID,
      jti: JTI,
      now: NOW,
      ttlSeconds: 31_536_000,
    });
    expect(PreviewTokenClaimsSchema.safeParse(eternal).success).toBe(false);
  });

  it.each([
    ["con email (PII)", { email: "ana@mohr.com.ar" }],
    ["con nombre (PII)", { name: "Ana" }],
    ["con id de usuario", { userId: USER_ID }],
    ["con rol", { role: "superadmin" }],
    ["con más de un tenant", { tenantIds: [T_ID, T_ID_B] }],
    ["otro alcance", { scope: "admin" }],
    ["otra versión del formato", { v: 2 }],
    ["vence antes de emitirse", { exp: 1 }],
    ["tenant que no es un id", { tenantId: "*" }],
    ["jti que no es un id", { jti: "123" }],
    ["fechas no enteras", { iat: 1.5 }],
  ])("rechaza claims %s", (_caso, patch) => {
    expect(PreviewTokenClaimsSchema.safeParse({ ...claims(), ...patch }).success).toBe(false);
  });

  it("las claims no tienen campos personales", () => {
    const keys = Object.keys(PreviewTokenClaimsSchema.shape);
    expect(keys.sort()).toEqual(["exp", "iat", "jti", "scope", "tenantId", "v"]);
  });

  it("vigencia: dentro de la ventana pasa; vencido o de otro tenant no", () => {
    const c = claims();
    expect(checkPreviewClaims(c, { tenantId: T_ID, nowSeconds })).toEqual({ ok: true });
    expect(checkPreviewClaims(c, { tenantId: T_ID.toUpperCase(), nowSeconds })).toEqual({
      ok: true,
    });
    expect(checkPreviewClaims(c, { tenantId: T_ID_B, nowSeconds })).toEqual({
      ok: false,
      reason: "wrong_tenant",
    });
    expect(
      checkPreviewClaims(c, { tenantId: T_ID, nowSeconds: c.exp + PREVIEW_CLOCK_SKEW_SECONDS - 1 }),
    ).toEqual({
      ok: true,
    });
    expect(
      checkPreviewClaims(c, { tenantId: T_ID, nowSeconds: c.exp + PREVIEW_CLOCK_SKEW_SECONDS }),
    ).toEqual({
      ok: false,
      reason: "expired",
    });
    expect(
      checkPreviewClaims(c, { tenantId: T_ID, nowSeconds: c.iat - PREVIEW_CLOCK_SKEW_SECONDS }),
    ).toEqual({
      ok: true,
    });
    expect(
      checkPreviewClaims(c, { tenantId: T_ID, nowSeconds: c.iat - PREVIEW_CLOCK_SKEW_SECONDS - 1 }),
    ).toEqual({
      ok: false,
      reason: "not_yet_valid",
    });
  });

  const sig = "A".repeat(43);
  const payload = "eyJ2IjoxfQ".padEnd(40, "x");

  it("forma del token: claims.firma en base64url", () => {
    expect(PreviewTokenSchema.safeParse(`${payload}.${sig}`).success).toBe(true);
  });

  it.each([
    ["sin firma", payload],
    ["firma corta", `${payload}.abc`],
    ["firma larga", `${payload}.${sig}A`],
    ["tres partes", `${payload}.${sig}.${sig}`],
    ["caracteres fuera de base64url", `${payload}+/.${sig}`],
    ["espacios", `${payload} .${sig}`],
    ["vacío", ""],
    ["enorme", `${"a".repeat(2000)}.${sig}`],
    ["intento de path traversal", `../../etc/passwd.${sig}`],
  ])("rechaza un token %s", (_caso, token) => {
    expect(PreviewTokenSchema.safeParse(token).success).toBe(false);
  });

  it("pedir la vista previa y canjearla: estrictos; el tenant sale de la ruta o de la firma, no del body", () => {
    expect(CreateSitePreviewRequestSchema.safeParse({}).success).toBe(true);
    expect(CreateSitePreviewRequestSchema.safeParse({ tenantId: T_ID }).success).toBe(false);
    expect(ExchangeSitePreviewRequestSchema.safeParse({ token: `${payload}.${sig}` }).success).toBe(
      true,
    );
    expect(
      ExchangeSitePreviewRequestSchema.safeParse({ token: `${payload}.${sig}`, tenantId: T_ID })
        .success,
    ).toBe(false);
  });

  it("la dirección de la vista previa es https y de vida corta", () => {
    const dto = { url: "https://mohr.vercel.app/api/draft", expiresAt: NOW_ISO, ttlSeconds: 300 };
    expect(SitePreviewDtoSchema.safeParse(dto).success).toBe(true);
    expect(
      SitePreviewDtoSchema.safeParse({ ...dto, url: "http://mohr.com.ar/api/draft" }).success,
    ).toBe(false);
    expect(SitePreviewDtoSchema.safeParse({ ...dto, url: "javascript:alert(1)" }).success).toBe(
      false,
    );
    expect(SitePreviewDtoSchema.safeParse({ ...dto, ttlSeconds: 3600 }).success).toBe(false);
  });

  it("el borrador para renderizar es el sitio público más preview:true", () => {
    const dto = toPublicSiteDto(config(), {
      version: 8,
      canonicalHost: "inmobiliariamohr.com.ar",
      features: [],
    });
    expect(PublicSitePreviewDtoSchema.safeParse({ ...dto, preview: true }).success).toBe(true);
    expect(PublicSitePreviewDtoSchema.safeParse(dto).success).toBe(false);
    expect(PublicSitePreviewDtoSchema.safeParse({ ...dto, preview: false }).success).toBe(false);
  });

  it("el DTO de la vista previa no expone tenantId ni secretos", () => {
    const keys = collectKeys(PublicSitePreviewDtoSchema);
    for (const forbidden of [
      "tenantId",
      "draftConfig",
      "publishedConfig",
      "revalidateSecretEnc",
      "siteApiKeyEnc",
    ]) {
      expect(keys).not.toContain(forbidden);
    }
  });

  it("firstIssue: el mensaje de un token inválido está en español", () => {
    expect(firstIssue(PreviewTokenSchema.safeParse("x"))?.message).toBe("El token no es válido");
  });
});
