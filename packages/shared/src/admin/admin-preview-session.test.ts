import { describe, expect, it } from "vitest";
import { collectKeys } from "../collect-keys.fixtures.js";
import {
  ExchangeSitePreviewDtoSchema,
  ExchangeSitePreviewResponseSchema,
  PREVIEW_SESSIONS_MAX_PER_TENANT,
  PREVIEW_SESSION_ID_REGEX,
  PREVIEW_SESSION_TTL_SECONDS,
  PreviewSessionIdSchema,
  PreviewSessionParamSchema,
  PreviewSessionResponseSchema,
  PublicNotFoundResponseSchema,
  PublicSitePreviewDtoSchema,
  TenantSiteSchema,
  checkPreviewSessionAccess,
  isPreviewSessionAlive,
  previewSessionExpiresAt,
  previewSessionRemainingSeconds,
  previewSessionsToEvict,
  toPublicSiteDto,
} from "../index.js";
import { validSiteInput } from "../site/site.fixtures.js";
import { NOW, NOW_ISO, T_ID, T_ID_B } from "./admin.fixtures.js";

/** 32 bytes en base64url sin relleno = 43 caracteres. */
const SID = "A".repeat(43);
const HEX = "0123456789abcdef".repeat(4);

const draft = () =>
  toPublicSiteDto(TenantSiteSchema.parse(validSiteInput()), {
    version: 8,
    canonicalHost: "inmobiliariamohr.com.ar",
    features: [],
  });
const preview = () => ({ ...draft(), preview: true as const });
const exchange = (patch: Record<string, unknown> = {}) => ({
  ...preview(),
  sessionId: SID,
  sessionExpiresAt: NOW_ISO,
  ...patch,
});

describe("constantes de la sesión de vista previa", () => {
  it("TTL de 900 s (mayor que el del token, que es de un solo uso) y tope por tenant", () => {
    expect(PREVIEW_SESSION_TTL_SECONDS).toBe(900);
    expect(PREVIEW_SESSIONS_MAX_PER_TENANT).toBeGreaterThan(0);
  });
});

describe("sessionId: opaco, de al menos 256 bits", () => {
  it.each([SID, HEX, "a-b_c".repeat(9).slice(0, 43), "Z".repeat(64)])("acepta %s", (id) => {
    expect(PreviewSessionIdSchema.safeParse(id).success).toBe(true);
    expect(PREVIEW_SESSION_ID_REGEX.test(id)).toBe(true);
  });

  it.each([
    ["42 caracteres (< 256 bits)", "A".repeat(42)],
    ["65 caracteres", "A".repeat(65)],
    ["vacío", ""],
    ["con punto (path traversal)", `${"A".repeat(41)}..`],
    ["con barra", `${"A".repeat(40)}/../`],
    ["con porcentaje", `${"A".repeat(40)}%2e%2e`],
    ["con relleno base64", `${"A".repeat(42)}=`],
    ["con espacio", `${"A".repeat(42)} `],
    ["con salto de línea", `${"A".repeat(43)}\n`],
    ["con caracteres no ASCII", `${"A".repeat(42)}ñ`],
    ["con base64 estándar (+ y /)", `${"A".repeat(41)}+/`],
    ["número", 123],
    ["nulo", null],
  ])("rechaza %s", (_caso, id) => {
    expect(PreviewSessionIdSchema.safeParse(id).success).toBe(false);
  });

  it("params de la ruta: estrictos (el tenant sale de la firma, no del path)", () => {
    expect(PreviewSessionParamSchema.safeParse({ sessionId: SID }).success).toBe(true);
    expect(PreviewSessionParamSchema.safeParse({ sessionId: SID, tenantId: T_ID }).success).toBe(
      false,
    );
    expect(PreviewSessionParamSchema.safeParse({}).success).toBe(false);
  });
});

describe("respuesta del canje: el borrador de siempre + sessionId (expand)", () => {
  it("válida con el sobre; la lee también quien solo conoce el DTO anterior", () => {
    expect(ExchangeSitePreviewDtoSchema.safeParse(exchange()).success).toBe(true);
    expect(
      ExchangeSitePreviewResponseSchema.safeParse({ status: "success", data: exchange() }).success,
    ).toBe(true);
    const old = PublicSitePreviewDtoSchema.parse(exchange());
    expect(old).toEqual(preview());
    expect(old).not.toHaveProperty("sessionId");
  });

  it("el DTO anterior sigue válido y sin sessionId NO es una respuesta de canje nueva", () => {
    expect(PublicSitePreviewDtoSchema.safeParse(preview()).success).toBe(true);
    expect(ExchangeSitePreviewDtoSchema.safeParse(preview()).success).toBe(false);
  });

  it.each([
    ["sin sessionId", { sessionId: undefined }],
    ["sessionId corto", { sessionId: "abc" }],
    ["sessionId con path traversal", { sessionId: "../../etc/passwd" }],
    ["vencimiento inválido", { sessionExpiresAt: "mañana" }],
    ["sin preview:true", { preview: false }],
  ])("rechaza %s", (_caso, patch) => {
    expect(ExchangeSitePreviewDtoSchema.safeParse(exchange(patch)).success).toBe(false);
  });

  it("no expone tenantId, jti, token ni secretos", () => {
    const keys = collectKeys(ExchangeSitePreviewDtoSchema);
    for (const k of ["tenantId", "jti", "token", "revalidateSecretEnc", "siteApiKeyEnc", "email"]) {
      expect(keys).not.toContain(k);
    }
    const parsed = ExchangeSitePreviewDtoSchema.parse(
      exchange({ tenantId: T_ID, jti: "x", token: "t" }),
    );
    expect(parsed).not.toHaveProperty("tenantId");
    expect(parsed).not.toHaveProperty("jti");
    expect(parsed).not.toHaveProperty("token");
  });
});

describe("GET /public/site/preview/:sessionId: mismo DTO del borrador", () => {
  it("responde el DTO de la vista previa sin sessionId", () => {
    expect(
      PreviewSessionResponseSchema.safeParse({ status: "success", data: preview() }).success,
    ).toBe(true);
    expect(
      PreviewSessionResponseSchema.safeParse({ status: "success", data: draft() }).success,
    ).toBe(false);
  });

  it("la sesión inexistente, vencida o de otro tenant comparten el mismo 404", () => {
    const notFound = { status: "fail", message: "No encontrado", code: "NOT_FOUND" };
    expect(PublicNotFoundResponseSchema.safeParse(notFound).success).toBe(true);
    const alive = { tenantId: T_ID, expiresAt: previewSessionExpiresAt(NOW) };
    const ctx = { tenantId: T_ID, now: new Date(NOW.getTime() + 1000) };
    const missing = checkPreviewSessionAccess(null, ctx);
    const expired = checkPreviewSessionAccess(alive, {
      ...ctx,
      now: new Date(alive.expiresAt.getTime() + 1),
    });
    const foreign = checkPreviewSessionAccess(alive, { ...ctx, tenantId: T_ID_B });
    expect(missing).toEqual({ ok: false, status: 404 });
    expect(expired).toEqual(missing);
    expect(foreign).toEqual(missing);
    expect(checkPreviewSessionAccess(alive, ctx)).toEqual({ ok: true });
  });
});

describe("expiración con reloj inyectado", () => {
  it("vence 900 s después de crearse", () => {
    const exp = previewSessionExpiresAt(NOW);
    expect(exp.getTime() - NOW.getTime()).toBe(PREVIEW_SESSION_TTL_SECONDS * 1000);
    expect(previewSessionExpiresAt(NOW, 60).getTime() - NOW.getTime()).toBe(60_000);
  });

  it("viva hasta un instante antes del vencimiento; en el instante exacto ya venció", () => {
    const session = { expiresAt: previewSessionExpiresAt(NOW) };
    const ms = (n: number) => new Date(session.expiresAt.getTime() + n);
    expect(isPreviewSessionAlive(session, NOW)).toBe(true);
    expect(isPreviewSessionAlive(session, ms(-1))).toBe(true);
    expect(isPreviewSessionAlive(session, ms(0))).toBe(false);
    expect(isPreviewSessionAlive(session, ms(1))).toBe(false);
  });

  it("consultar no renueva: los segundos restantes solo bajan", () => {
    const session = { expiresAt: previewSessionExpiresAt(NOW) };
    expect(previewSessionRemainingSeconds(session, NOW)).toBe(900);
    expect(previewSessionRemainingSeconds(session, new Date(NOW.getTime() + 899_500))).toBe(1);
    expect(previewSessionRemainingSeconds(session, new Date(NOW.getTime() + 900_000))).toBe(0);
    expect(previewSessionRemainingSeconds(session, new Date(NOW.getTime() + 10_000_000))).toBe(0);
  });

  it("tope por tenant: primero se descartan las vencidas, después las más viejas", () => {
    const at = (offsetS: number) => new Date(NOW.getTime() + offsetS * 1000);
    const alive = Array.from({ length: PREVIEW_SESSIONS_MAX_PER_TENANT }, (_, i) => ({
      id: `s${String(i).padStart(2, "0")}`,
      expiresAt: at(100 + i),
    }));
    // En el tope: hay que liberar UNA para que entre la nueva.
    expect(previewSessionsToEvict(alive, NOW)).toEqual(["s00"]);
    // Con una vencida de más, alcanza con descartarla.
    const withExpired = [...alive.slice(1), { id: "viejo", expiresAt: at(-5) }];
    expect(previewSessionsToEvict(withExpired, NOW)).toEqual(["viejo"]);
    // Por debajo del tope no se descarta nada.
    expect(previewSessionsToEvict(alive.slice(0, 5), NOW)).toEqual([]);
    expect(previewSessionsToEvict([], NOW)).toEqual([]);
    // Sin repetidos y con tope chico.
    expect(previewSessionsToEvict(alive.slice(0, 3), NOW, 2)).toEqual(["s00", "s01"]);
  });
});
