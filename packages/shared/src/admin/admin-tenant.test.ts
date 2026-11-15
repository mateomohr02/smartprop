import { describe, expect, it } from "vitest";
import { firstIssue } from "../collect-keys.fixtures.js";
import {
  ACTIVATION_BLOCKERS,
  ADMIN_SETTABLE_STATUSES,
  ADMIN_STATUS_CHANGES,
  AdminChangeTenantStatusSchema,
  AdminTenantDetailDtoSchema,
  AdminTenantListQuerySchema,
  AdminTenantListItemDtoSchema,
  CreateAdminTenantSchema,
  CuitSchema,
  EmailFromNameSchema,
  NewTenantSlugSchema,
  SetEmailDomainStatusSchema,
  TENANT_STATUSES,
  TenantDomainSchema,
  UpdateAdminTenantSchema,
  UpdateTenantEmailSenderSchema,
  activationBlockersToFieldErrors,
  buildAdminTenantFeaturesDto,
  buildFeaturesSnapshot,
  checkAdminStatusChange,
  checkEmailSenderDomain,
  checkTenantActivation,
  computeTenantHealth,
  cuitCheckDigit,
  domainUniquenessKey,
  emailStatusAfterSenderChange,
  initialOnboardingSteps,
  isEmailInTenantDomain,
  isForbiddenTenantDomain,
  reasonForAdminStatus,
} from "../index.js";
import {
  T_ID,
  allChecklistDone,
  allStepsSucceeded,
  passingOnboardingSmoke,
  passingReleaseSmoke,
  validTenantDetail,
  validTenantListItem,
} from "./admin.fixtures.js";

describe("TenantDomainSchema (Tenant.domain: SiteHostSchema + reglas de cliente)", () => {
  it.each([
    "inmobiliariamohr.com.ar",
    "www.mohr.com.ar",
    "mohr.com.ar",
    "xn--mhr-sna.com.ar",
    "mohr.test",
  ])("acepta %s", (host) => {
    expect(TenantDomainSchema.safeParse(host).success).toBe(true);
  });

  it("normaliza mayúsculas y espacios de los bordes", () => {
    expect(TenantDomainSchema.parse("  Mohr.COM.ar ")).toBe("mohr.com.ar");
  });

  it.each([
    ["con esquema", "https://mohr.com.ar"],
    ["con puerto", "mohr.com.ar:8080"],
    ["con ruta", "mohr.com.ar/propiedades"],
    ["con usuario", "admin@mohr.com.ar"],
    ["con consulta", "mohr.com.ar?x=1"],
    ["IP literal", "192.168.0.1"],
    ["IPv6", "[::1]"],
    ["sin punto", "localhost"],
    ["punto final", "mohr.com.ar."],
    ["guion al inicio", "-mohr.com.ar"],
    ["punto doble", "mohr..com.ar"],
    ["unicode sin punycode", "ñandú.com.ar"],
    ["con espacio", "mohr .com.ar"],
    ["comodín", "*.mohr.com.ar"],
    ["salto de línea en medio", "mohr.com.ar\nevil.com"],
    ["vacío", ""],
  ])("rechaza %s", (_caso, host) => {
    expect(TenantDomainSchema.safeParse(host).success).toBe(false);
  });

  it.each([
    ["el dominio de la plataforma", "smartbusiness.ar"],
    ["un subdominio de la plataforma", "app.smartbusiness.ar"],
    ["vercel.app", "vercel.app"],
    ["un proyecto de vercel.app", "piloto2.vercel.app"],
    [".local", "intranet.local"],
    [".internal", "api.internal"],
    [".localhost", "mohr.localhost"],
    [".invalid", "mohr.invalid"],
  ])("rechaza %s (no es un dominio propio de un cliente)", (_caso, host) => {
    const r = TenantDomainSchema.safeParse(host);
    expect(r.success).toBe(false);
    expect(firstIssue(r)?.message).toMatch(/dominio/i);
  });

  it("un dominio que solo se parece al de la plataforma sí es válido", () => {
    expect(TenantDomainSchema.safeParse("evilsmartbusiness.ar").success).toBe(true);
    expect(isForbiddenTenantDomain("evilsmartbusiness.ar")).toBe(false);
  });

  it("domainUniquenessKey: con y sin www es el mismo dominio", () => {
    expect(domainUniquenessKey("www.Mohr.com.ar")).toBe("mohr.com.ar");
    expect(domainUniquenessKey("mohr.com.ar")).toBe("mohr.com.ar");
    expect(domainUniquenessKey("wwwmohr.com.ar")).toBe("wwwmohr.com.ar");
  });
});

describe("NewTenantSlugSchema (slug de un tenant nuevo)", () => {
  it.each(["mohr", "inmo-mohr", "abc", "inmo-123"])("acepta %s", (slug) => {
    expect(NewTenantSlugSchema.safeParse(slug).success).toBe(true);
  });

  it.each([
    ["empieza con guion", "-mohr"],
    ["termina con guion", "mohr-"],
    ["opción de CLI", "--help"],
    ["guiones consecutivos", "in--mo"],
    ["reservado: admin", "admin"],
    ["reservado: www", "www"],
    ["reservado: smartprop", "smartprop"],
    ["mayúsculas", "Mohr"],
    ["muy corto", "ab"],
    ["inyección de shell", "mohr;rm"],
  ])("rechaza %s", (_caso, slug) => {
    expect(NewTenantSlugSchema.safeParse(slug).success).toBe(false);
  });
});

describe("CuitSchema (dígito verificador)", () => {
  it("acepta con y sin guiones y devuelve 11 dígitos", () => {
    expect(CuitSchema.parse("20-12345678-6")).toBe("20123456786");
    expect(CuitSchema.parse("20123456786")).toBe("20123456786");
    expect(CuitSchema.parse(" 30-71234567-1 ")).toBe("30712345671");
  });

  it.each([
    ["dígito verificador incorrecto", "20123456787"],
    ["prefijo inexistente", "10123456786"],
    ["10 dígitos", "2012345678"],
    ["12 dígitos", "201234567860"],
    ["letras", "20-1234567A-6"],
    ["guiones mal puestos", "2-01234567-86"],
    ["vacío", ""],
    ["sin dígito posible (resto 10)", "20000000010"],
  ])("rechaza %s", (_caso, v) => {
    expect(CuitSchema.safeParse(v).success).toBe(false);
  });

  it("cuitCheckDigit: resto 11 -> 0 y resto 10 -> sin dígito", () => {
    expect(cuitCheckDigit("2012345678")).toBe(6);
    expect(cuitCheckDigit("2000000001")).toBeNull();
  });
});

describe("remitente de email (D17, D23)", () => {
  const sender = {
    fromAddress: "consultas@inmobiliariamohr.com.ar",
    fromName: "Inmobiliaria Mohr",
  };

  it("válido: dirección y nombre; replyTo por defecto nulo", () => {
    const r = UpdateTenantEmailSenderSchema.parse(sender);
    expect(r.replyTo).toBeNull();
    expect(r.fromAddress).toBe("consultas@inmobiliariamohr.com.ar");
  });

  it("normaliza la dirección a minúsculas", () => {
    expect(
      UpdateTenantEmailSenderSchema.parse({
        ...sender,
        fromAddress: " Consultas@InmobiliariaMohr.com.ar ",
      }).fromAddress,
    ).toBe("consultas@inmobiliariamohr.com.ar");
  });

  it.each([
    ["inyección de cabecera (CRLF)", "Mohr\r\nBcc: espia@evil.com"],
    ["formato nombre <dirección>", "Mohr <ventas@evil.com>"],
    ["comillas", '"Mohr"'],
    ["arroba", "ventas@mohr"],
    ["coma", "Mohr, Propiedades"],
    ["vacío", "   "],
    ["demasiado largo", "a".repeat(101)],
  ])("rechaza un nombre visible con %s", (_caso, name) => {
    expect(EmailFromNameSchema.safeParse(name).success).toBe(false);
  });

  it.each([
    ["con nombre", "Mohr <a@mohr.com.ar>"],
    ["sin dominio", "consultas"],
    ["sin TLD", "consultas@mohr"],
    ["con espacio", "con sultas@mohr.com.ar"],
    ["vacía", ""],
  ])("rechaza una dirección %s", (_caso, fromAddress) => {
    expect(UpdateTenantEmailSenderSchema.safeParse({ ...sender, fromAddress }).success).toBe(false);
  });

  it("solo escribe el superadmin: no acepta estado del dominio ni tenantId en el remitente", () => {
    expect(
      UpdateTenantEmailSenderSchema.safeParse({ ...sender, domainStatus: "verified" }).success,
    ).toBe(false);
    expect(UpdateTenantEmailSenderSchema.safeParse({ ...sender, tenantId: T_ID }).success).toBe(
      false,
    );
  });

  it("SetEmailDomainStatusSchema: verified/unverified; estricto", () => {
    expect(SetEmailDomainStatusSchema.safeParse({ status: "verified" }).success).toBe(true);
    expect(SetEmailDomainStatusSchema.safeParse({ status: "pending" }).success).toBe(false);
    expect(
      SetEmailDomainStatusSchema.safeParse({ status: "verified", tenantId: T_ID }).success,
    ).toBe(false);
  });

  it.each([
    ["el mismo dominio", "consultas@inmobiliariamohr.com.ar", "inmobiliariamohr.com.ar", true],
    [
      "el dominio con www",
      "consultas@inmobiliariamohr.com.ar",
      "www.inmobiliariamohr.com.ar",
      true,
    ],
    ["un subdominio", "consultas@mail.inmobiliariamohr.com.ar", "inmobiliariamohr.com.ar", true],
    [
      "un dominio parecido",
      "consultas@evilinmobiliariamohr.com.ar",
      "inmobiliariamohr.com.ar",
      false,
    ],
    ["otro dominio", "mohr@gmail.com", "inmobiliariamohr.com.ar", false],
    [
      "el dominio como prefijo",
      "x@inmobiliariamohr.com.ar.evil.com",
      "inmobiliariamohr.com.ar",
      false,
    ],
  ])("isEmailInTenantDomain: %s", (_caso, address, domain, expected) => {
    expect(isEmailInTenantDomain(address, domain)).toBe(expected);
    expect(checkEmailSenderDomain({ fromAddress: address }, domain) === null).toBe(expected);
  });

  it("emailStatusAfterSenderChange: cambiar de dominio invalida la verificación", () => {
    const base = { previousAddress: "a@mohr.com.ar", previousStatus: "verified" as const };
    expect(emailStatusAfterSenderChange({ ...base, nextAddress: "b@mohr.com.ar" })).toBe(
      "verified",
    );
    expect(emailStatusAfterSenderChange({ ...base, nextAddress: "b@otro.com.ar" })).toBe(
      "unverified",
    );
    expect(
      emailStatusAfterSenderChange({
        previousAddress: null,
        previousStatus: "verified",
        nextAddress: "b@mohr.com.ar",
      }),
    ).toBe("unverified");
  });
});

describe("alta de tenant (B3)", () => {
  const valid = {
    slug: "mohr",
    timezone: "America/Argentina/Cordoba",
    domain: "inmobiliariamohr.com.ar",
  };

  it("válido: mínimo; la tanda por defecto es 1 (resto)", () => {
    const r = CreateAdminTenantSchema.parse(valid);
    expect(r.wave).toBe(1);
  });

  it("válido: con datos legales y remitente en el dominio", () => {
    const r = CreateAdminTenantSchema.safeParse({
      ...valid,
      wave: 0,
      legalName: "Mohr Propiedades S.R.L.",
      cuit: "30-71234567-1",
      brokerLicense: "CPI 1234",
      emailSender: {
        fromAddress: "consultas@inmobiliariamohr.com.ar",
        fromName: "Inmobiliaria Mohr",
      },
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.cuit).toBe("30712345671");
  });

  it.each([
    ["sin dominio (obligatorio, D1.5)", { domain: undefined }],
    ["dominio de vercel.app", { domain: "mohr.vercel.app" }],
    ["slug reservado", { slug: "admin" }],
    ["zona horaria inexistente", { timezone: "America/Atlantida" }],
    ["tanda 2 (liberación por tandas fuera del MVP-A)", { wave: 2 }],
    ["CUIT inválido", { cuit: "20123456787" }],
    ["estado en el body", { status: "active" }],
    ["tenantId en el body", { tenantId: T_ID }],
    ["datos del dueño (personales, SEC-15)", { owner: { name: "Ana", email: "ana@mohr.com.ar" } }],
    ["secreto en el body", { revalidateSecretEnc: "x" }],
  ])("rechaza %s", (_caso, patch) => {
    expect(CreateAdminTenantSchema.safeParse({ ...valid, ...patch }).success).toBe(false);
  });

  it("rechaza un remitente fuera del dominio del tenant, con el error en el campo", () => {
    const r = CreateAdminTenantSchema.safeParse({
      ...valid,
      emailSender: { fromAddress: "ventas@gmail.com", fromName: "Mohr" },
    });
    expect(r.success).toBe(false);
    expect(firstIssue(r)?.path).toBe("emailSender.fromAddress");
  });
});

describe("edición de tenant (B3)", () => {
  it("válido: un campo; los datos legales aceptan null para borrarse", () => {
    expect(UpdateAdminTenantSchema.safeParse({ wave: 0 }).success).toBe(true);
    expect(
      UpdateAdminTenantSchema.safeParse({ legalName: null, cuit: null, brokerLicense: null })
        .success,
    ).toBe(true);
  });

  it.each([
    ["vacío", {}],
    ["cambia el slug", { slug: "otro" }],
    ["cambia el estado por acá", { status: "blocked" }],
    ["tenantId en el body", { tenantId: T_ID }],
    ["borra el dominio", { domain: null }],
    ["dominio inválido", { domain: "https://x.com.ar" }],
    ["claves del sitio", { siteApiKeyEnc: "x" }],
    ["features por acá", { features: [] }],
  ])("rechaza %s", (_caso, body) => {
    expect(UpdateAdminTenantSchema.safeParse(body).success).toBe(false);
  });

  it("si cambia dominio y remitente juntos, el remitente debe estar en el dominio nuevo", () => {
    const ok = UpdateAdminTenantSchema.safeParse({
      domain: "nuevo.com.ar",
      emailSender: { fromAddress: "a@nuevo.com.ar", fromName: "Mohr" },
    });
    const bad = UpdateAdminTenantSchema.safeParse({
      domain: "nuevo.com.ar",
      emailSender: { fromAddress: "a@viejo.com.ar", fromName: "Mohr" },
    });
    expect(ok.success).toBe(true);
    expect(bad.success).toBe(false);
  });
});

describe("lista de tenants (B1)", () => {
  it("defaults: página 1, orden por alta descendente", () => {
    const q = AdminTenantListQuerySchema.parse({});
    expect(q.page).toBe(1);
    expect(q.sort).toBe("createdAt");
    expect(q.order).toBe("desc");
    expect(q.search).toBeUndefined();
  });

  it("válido: filtros desde la query string (llegan como texto)", () => {
    const q = AdminTenantListQuerySchema.parse({
      status: "past_due",
      planSlug: "base",
      wave: "0",
      emailDomainStatus: "unverified",
      sort: "slug",
      page: "2",
      search: "  mohr ",
    });
    expect(q).toMatchObject({
      status: "past_due",
      planSlug: "base",
      wave: 0,
      sort: "slug",
      page: 2,
      search: "mohr",
    });
  });

  it.each([
    ["estado inexistente", { status: "suspended" }],
    ["plan inexistente", { planSlug: "gold" }],
    ["tanda 5", { wave: "5" }],
    ["tanda no numérica", { wave: "x" }],
    ["orden inexistente", { sort: "password" }],
    ["página 0", { page: "0" }],
    ["tamaño enorme", { pageSize: "100000" }],
    ["búsqueda con caracteres de control", { search: "a\u0000b" }],
    ["búsqueda larguísima", { search: "a".repeat(200) }],
  ])("rechaza %s", (_caso, q) => {
    expect(AdminTenantListQuerySchema.safeParse(q).success).toBe(false);
  });

  it("fila válida; estado y tanda inválidos se rechazan", () => {
    expect(AdminTenantListItemDtoSchema.safeParse(validTenantListItem()).success).toBe(true);
    expect(
      AdminTenantListItemDtoSchema.safeParse(validTenantListItem({ status: "x" })).success,
    ).toBe(false);
    expect(AdminTenantListItemDtoSchema.safeParse(validTenantListItem({ wave: 3 })).success).toBe(
      false,
    );
    expect(
      AdminTenantListItemDtoSchema.safeParse(validTenantListItem({ deployedVersion: "ZZZ" }))
        .success,
    ).toBe(false);
  });

  it("piloto exento: sin plan", () => {
    expect(
      AdminTenantListItemDtoSchema.safeParse(validTenantListItem({ planSlug: null })).success,
    ).toBe(true);
  });
});

describe("detalle de tenant (B2)", () => {
  it("válido", () => {
    expect(AdminTenantDetailDtoSchema.safeParse(validTenantDetail()).success).toBe(true);
  });

  it("piloto exento: suscripción nula; tenant bloqueado por el superadmin", () => {
    const r = AdminTenantDetailDtoSchema.safeParse(
      validTenantDetail({
        subscription: null,
        status: "blocked",
        statusReason: "admin_action",
        access: { panel: "payment_only", site: "online", blockReason: "payment_overdue" },
      }),
    );
    expect(r.success).toBe(true);
  });

  it("inválidos: motivo de bloqueo, rama y salud desconocidos", () => {
    expect(
      AdminTenantDetailDtoSchema.safeParse(validTenantDetail({ statusReason: "porque_si" }))
        .success,
    ).toBe(false);
    expect(
      AdminTenantDetailDtoSchema.safeParse(validTenantDetail({ branch: "develop" })).success,
    ).toBe(false);
    expect(
      AdminTenantDetailDtoSchema.safeParse(
        validTenantDetail({
          health: {
            level: "bad",
            signals: [],
            openErrors: 0,
            failedJobs: 0,
            lastDeploymentStatus: null,
          },
        }),
      ).success,
    ).toBe(false);
  });

  it("descarta campos secretos o de personas que se cuelen", () => {
    const parsed = AdminTenantDetailDtoSchema.parse({
      ...validTenantDetail(),
      revalidateSecretEnc: "cifrado",
      siteApiKeyEnc: "cifrado",
      ownerEmail: "ana@mohr.com.ar",
      leads: [{ id: "x" }],
    });
    expect(parsed).not.toHaveProperty("revalidateSecretEnc");
    expect(parsed).not.toHaveProperty("siteApiKeyEnc");
    expect(parsed).not.toHaveProperty("ownerEmail");
    expect(parsed).not.toHaveProperty("leads");
  });
});

describe("features del tenant: plan + add-ons + a medida", () => {
  it("efectivas = snapshot + filas habilitadas; una fila deshabilitada no quita la del plan", () => {
    const snapshot = buildFeaturesSnapshot("premium", ["blog", "i18n"]);
    const dto = buildAdminTenantFeaturesDto(snapshot, [
      { featureKey: "management", enabled: true, source: "custom", config: {} },
      { featureKey: "blog", enabled: false, source: "addon", config: {} },
    ]);
    expect(dto.fromPlan).toEqual(["blog", "i18n"]);
    expect(dto.effective.sort()).toEqual(["blog", "i18n", "management"]);
    expect(dto.overrides).toHaveLength(2);
  });

  it("piloto exento (sin snapshot): solo las filas habilitadas", () => {
    const dto = buildAdminTenantFeaturesDto(null, [
      { featureKey: "blog", enabled: true, source: "custom", config: {} },
    ]);
    expect(dto.fromPlan).toEqual([]);
    expect(dto.effective).toEqual(["blog"]);
  });
});

describe("cambio de estado manual (motivo admin_action)", () => {
  it("válido: motivo admin_action por defecto y nota obligatoria", () => {
    const r = AdminChangeTenantStatusSchema.parse({
      to: "blocked",
      note: "Pedido del cliente por mudanza",
    });
    expect(r.reason).toBe("admin_action");
  });

  it.each([
    ["estado que mueve el pago", { to: "past_due" }],
    ["estado de retención", { to: "purged" }],
    ["estado inicial", { to: "provisioning" }],
    ["motivo de pago", { reason: "payment_overdue" }],
    ["nota corta", { note: "corta" }],
    ["nota con caracteres de control", { note: "motivo\u0000raro largo" }],
    ["nota enorme", { note: "x".repeat(501) }],
    ["tenantId en el body", { tenantId: T_ID }],
  ])("rechaza %s", (_caso, patch) => {
    const body = { to: "blocked", note: "Motivo suficientemente largo", ...patch };
    expect(AdminChangeTenantStatusSchema.safeParse(body).success).toBe(false);
  });

  it("la matriz solo apunta a estados que el superadmin puede fijar y nunca sale de purged/canceled", () => {
    for (const from of TENANT_STATUSES) {
      for (const to of ADMIN_STATUS_CHANGES[from]) {
        expect(ADMIN_SETTABLE_STATUSES).toContain(to);
        expect(to).not.toBe(from);
      }
    }
    expect(ADMIN_STATUS_CHANGES.purged).toEqual([]);
    expect(ADMIN_STATUS_CHANGES.canceled).toEqual([]);
  });

  it.each([
    ["active", "blocked", true],
    ["active", "site_suspended", true],
    ["blocked", "active", true],
    ["past_due", "blocked", true],
    ["site_suspended", "active", true],
    ["active", "canceled", true],
    ["active", "active", false],
    ["canceled", "active", false],
    ["purged", "active", false],
    ["blocked", "blocked", false],
  ] as const)("checkAdminStatusChange %s -> %s: %s", (from, to, ok) => {
    const r = checkAdminStatusChange({ from, to });
    expect(r.ok).toBe(ok);
    if (!r.ok) expect(r.code).toBe("INVALID_TRANSITION");
  });

  it("reasonForAdminStatus: admin_action al limitar, nulo al volver a active", () => {
    expect(reasonForAdminStatus("blocked")).toBe("admin_action");
    expect(reasonForAdminStatus("active")).toBeNull();
  });
});

describe("compuerta de activación: provisioning -> active", () => {
  const ready = () => ({
    domain: "inmobiliariamohr.com.ar",
    onboardingSteps: allStepsSucceeded(),
    checklist: allChecklistDone(),
    emailDomainStatus: "verified" as const,
    smoke: passingOnboardingSmoke(),
  });

  it("pasa con todo en regla", () => {
    expect(checkTenantActivation(ready())).toEqual({ ok: true });
    const r = checkAdminStatusChange({
      from: "provisioning",
      to: "active",
      activation: checkTenantActivation(ready()),
    });
    expect(r.ok).toBe(true);
  });

  it("sin la compuerta calculada, provisioning -> active queda bloqueado", () => {
    const r = checkAdminStatusChange({ from: "provisioning", to: "active" });
    expect(r).toMatchObject({ ok: false, code: "ACTIVATION_BLOCKED" });
  });

  it.each([
    ["sin dominio", { domain: null }, "domain_missing"],
    ["dominio vacío", { domain: "  " }, "domain_missing"],
    [
      "onboard sin terminar",
      { onboardingSteps: initialOnboardingSteps() },
      "onboarding_incomplete",
    ],
    ["checklist sin terminar", { checklist: [] }, "checklist_incomplete"],
    [
      "email sin verificar",
      { emailDomainStatus: "unverified" as const },
      "email_domain_unverified",
    ],
    ["sin smoke test", { smoke: null }, "smoke_not_passed"],
    [
      "smoke test de liberación (no es el de onboarding)",
      { smoke: passingReleaseSmoke() },
      "smoke_not_passed",
    ],
  ])("bloquea: %s", (_caso, patch, blocker) => {
    const r = checkTenantActivation({ ...ready(), ...patch });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.blockers).toContain(blocker);
  });

  it("smoke test en rojo bloquea", () => {
    const smoke = { ...passingOnboardingSmoke(), passed: false };
    const r = checkTenantActivation({ ...ready(), smoke });
    expect(r).toMatchObject({ ok: false });
  });

  it("el email 'no aplica' (con su nota) no bloquea la activación", () => {
    const checklist = allChecklistDone().map((r) =>
      r.item === "email_domain_verified" ? { ...r, status: "not_applicable" as const } : r,
    );
    expect(
      checkTenantActivation({ ...ready(), emailDomainStatus: "unverified", checklist }),
    ).toEqual({ ok: true });
  });

  it("lista todos los bloqueos y los convierte en errores de campo", () => {
    const r = checkTenantActivation({
      domain: null,
      onboardingSteps: initialOnboardingSteps(),
      checklist: [],
      emailDomainStatus: "unverified",
      smoke: null,
    });
    expect(r).toEqual({ ok: false, blockers: [...ACTIVATION_BLOCKERS] });
    if (!r.ok) {
      const errors = activationBlockersToFieldErrors(r.blockers);
      expect(errors).toHaveLength(ACTIVATION_BLOCKERS.length);
      expect(errors.every((e) => e.field === "status" && e.message.length > 0)).toBe(true);
    }
  });
});

describe("salud del tenant", () => {
  const base = {
    tenantStatus: "active" as const,
    openErrors: 0,
    failedJobs: 0,
    lastDeploymentStatus: "succeeded" as const,
    onboardingFailed: false,
    emailDomainStatus: "verified" as const,
  };

  it("ok sin señales", () => {
    expect(computeTenantHealth(base)).toMatchObject({ level: "ok", signals: [] });
  });

  it("warning: errores abiertos, jobs agotados o email sin verificar (solo en activos)", () => {
    expect(computeTenantHealth({ ...base, openErrors: 3 })).toMatchObject({
      level: "warning",
      signals: ["open_errors"],
    });
    expect(computeTenantHealth({ ...base, failedJobs: 1 }).level).toBe("warning");
    expect(computeTenantHealth({ ...base, emailDomainStatus: "unverified" }).signals).toEqual([
      "email_unverified",
    ]);
    expect(
      computeTenantHealth({
        ...base,
        tenantStatus: "provisioning",
        emailDomainStatus: "unverified",
      }).level,
    ).toBe("ok");
  });

  it("critical: despliegue u onboarding fallidos, aunque haya otras señales", () => {
    expect(computeTenantHealth({ ...base, lastDeploymentStatus: "failed" }).level).toBe("critical");
    expect(computeTenantHealth({ ...base, onboardingFailed: true, openErrors: 2 })).toMatchObject({
      level: "critical",
      signals: ["open_errors", "onboarding_failed"],
    });
  });
});
