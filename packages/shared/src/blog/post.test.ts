import { describe, expect, it } from "vitest";
import {
  BeaconEventSchema,
  CacheTagSchema,
  CreatePostSchema,
  FEATURE_KEYS,
  IdempotencyKeySchema,
  MetricsOverviewDtoSchema,
  POST_STATUSES,
  POST_TRANSITIONS,
  PUBLIC_RESOURCE_TAGS,
  PostDetailDtoSchema,
  PostListDtoSchema,
  PostListQuerySchema,
  PostMediaSignRequestSchema,
  PostPublishValidationFailedSchema,
  PostRevalidatePayloadSchema,
  PostSchema,
  PostListingSchema,
  PostTranslationSchema,
  PostTransitionSchema,
  PublicPostCardDtoSchema,
  PublicPostDetailDtoSchema,
  PublicPostsPageDtoSchema,
  PublicPostsQuerySchema,
  SitemapDtoSchema,
  UpdatePostSchema,
  buildHreflangAlternates,
  buildPostRevalidationTags,
  cacheTags,
  checkPostTransition,
  makePostBodySchemas,
  parseCacheTag,
  postRevalidateIdempotencyKey,
  postRevalidateTags,
  resolvePublicPostAccess,
  validatePostPublishable,
  type PostStatus,
} from "../index.js";
import { validSiteInput } from "../site/site.fixtures.js";
import {
  COVER_ID,
  LISTING_ID,
  NOW,
  OTHER_TENANT_ID,
  POST_ID,
  TENANT_ID,
  USER_ID,
  publishableDoc,
  publishableTranslation,
  validDoc,
} from "./blog.fixtures.js";

const issuePaths = (r: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) =>
  (r.error?.issues ?? []).map((i) => i.path.join("."));

describe("enums del blog", () => {
  it("PostStatus: draft, published y archived (una sola definición)", () => {
    expect([...POST_STATUSES]).toEqual(["draft", "published", "archived"]);
  });

  it("la feature `blog` ya existía y no se duplicó", () => {
    expect(FEATURE_KEYS.filter((k) => k === "blog")).toHaveLength(1);
  });
});

describe("entidades Post, PostTranslation y PostListing", () => {
  const post = {
    id: POST_ID,
    tenantId: TENANT_ID,
    authorId: USER_ID,
    status: "draft",
    coverCloudinaryId: COVER_ID,
    publishedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };

  it("Post válido; estado, ids y fechas inválidos se rechazan", () => {
    expect(PostSchema.safeParse(post).success).toBe(true);
    expect(PostSchema.safeParse({ ...post, status: "active" }).success).toBe(false);
    expect(PostSchema.safeParse({ ...post, status: "drafted" }).success).toBe(false);
    expect(PostSchema.safeParse({ ...post, tenantId: "x" }).success).toBe(false);
    expect(PostSchema.safeParse({ ...post, publishedAt: "ayer" }).success).toBe(false);
  });

  it("PostTranslation válida; locale, slug y topes inválidos se rechazan", () => {
    const t = {
      postId: POST_ID,
      tenantId: TENANT_ID,
      locale: "es",
      slug: "como-calcular-el-valor-de-tu-casa",
      title: "Cómo calcular el valor de tu casa",
      excerpt: "Resumen",
      metaTitle: null,
      metaDescription: "Descripción SEO",
      coverAlt: "Frente de una casa",
      contentJson: validDoc(),
      status: "approved",
    };
    expect(PostTranslationSchema.safeParse(t).success).toBe(true);
    expect(PostTranslationSchema.safeParse({ ...t, locale: "fr" }).success).toBe(false);
    expect(PostTranslationSchema.safeParse({ ...t, slug: "Con Espacios" }).success).toBe(false);
    expect(PostTranslationSchema.safeParse({ ...t, metaTitle: "a".repeat(71) }).success).toBe(
      false,
    );
    expect(
      PostTranslationSchema.safeParse({ ...t, metaDescription: "a".repeat(161) }).success,
    ).toBe(false);
    expect(
      PostTranslationSchema.safeParse({
        ...t,
        contentJson: { type: "doc", content: [{ type: "script" }] },
      }).success,
    ).toBe(false);
  });

  it("PostListing válida e inválida", () => {
    const l = { postId: POST_ID, tenantId: TENANT_ID, listingId: LISTING_ID };
    expect(PostListingSchema.safeParse(l).success).toBe(true);
    expect(PostListingSchema.safeParse({ ...l, listingId: "x" }).success).toBe(false);
  });
});

describe("alta y edición: POST /posts y PUT /posts/:id", () => {
  const body = (over: Record<string, unknown> = {}) => ({
    coverCloudinaryId: COVER_ID,
    listingIds: [LISTING_ID],
    translations: [publishableTranslation("es", { contentJson: validDoc() })],
    ...over,
  });

  it("el update sin status no lo inventa; con status lo respeta; el create sin status es draft", () => {
    const tr = { locale: "es", title: "Mi nota", contentJson: validDoc() };
    const upd = UpdatePostSchema.safeParse({ translations: [tr] });
    expect(upd.success, JSON.stringify(upd.error?.issues)).toBe(true);
    if (upd.success) expect(upd.data.translations?.[0]).not.toHaveProperty("status");
    const withStatus = UpdatePostSchema.safeParse({
      translations: [{ ...tr, status: "approved" }],
    });
    expect(withStatus.success && withStatus.data.translations?.[0]?.status).toBe("approved");
    expect(
      UpdatePostSchema.safeParse({ translations: [{ ...tr, status: "published" }] }).success,
    ).toBe(false);
    const created = CreatePostSchema.parse({ translations: [tr] });
    expect(created.translations[0]?.status).toBe("draft");
  });

  it("alta válida; completa defaults (draft, sin SEO, sin menciones)", () => {
    const r = CreatePostSchema.safeParse({
      translations: [{ locale: "es", title: "Mi nota", contentJson: validDoc() }],
    });
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
    if (r.success) {
      expect(r.data.coverCloudinaryId).toBeNull();
      expect(r.data.listingIds).toEqual([]);
      expect(r.data.translations[0]).toMatchObject({
        excerpt: "",
        metaTitle: null,
        metaDescription: null,
        coverAlt: null,
        status: "draft",
      });
    }
    expect(CreatePostSchema.safeParse(body()).success).toBe(true);
  });

  it("alta: exige la traducción en español y al menos una, sin idiomas repetidos", () => {
    expect(CreatePostSchema.safeParse(body({ translations: [] })).success).toBe(false);
    const onlyEn = CreatePostSchema.safeParse(
      body({ translations: [publishableTranslation("en")] }),
    );
    expect(onlyEn.success).toBe(false);
    expect(onlyEn.error?.issues[0]?.message).toBe("Falta la traducción en español");
    const dup = CreatePostSchema.safeParse(
      body({ translations: [publishableTranslation("es"), publishableTranslation("es")] }),
    );
    expect(dup.error?.issues.some((i) => i.message === "Hay idiomas repetidos")).toBe(true);
    expect(
      CreatePostSchema.safeParse(
        body({
          translations: [
            publishableTranslation("es"),
            publishableTranslation("en"),
            publishableTranslation("pt"),
          ],
        }),
      ).success,
    ).toBe(true);
  });

  it("título: obligatorio, acotado y con letras o números; los textos opcionales vacíos pasan a null", () => {
    for (const title of ["", "   ", "!!!", "a".repeat(151), 5]) {
      const r = CreatePostSchema.safeParse(
        body({ translations: [publishableTranslation("es", { title })] }),
      );
      expect(r.success, String(title)).toBe(false);
    }
    const r = CreatePostSchema.parse(
      body({
        translations: [
          publishableTranslation("es", { metaTitle: "  ", coverAlt: "", metaDescription: "" }),
        ],
      }),
    );
    expect(r.translations[0]).toMatchObject({
      metaTitle: null,
      coverAlt: null,
      metaDescription: null,
    });
    expect(
      CreatePostSchema.safeParse(
        body({ translations: [publishableTranslation("es", { excerpt: "a".repeat(301) })] }),
      ).success,
    ).toBe(false);
  });

  it("el cuerpo hostil se rechaza con la ruta exacta", () => {
    const bad = CreatePostSchema.safeParse(
      body({
        translations: [
          publishableTranslation("es", {
            contentJson: { type: "doc", content: [{ type: "paragraph", attrs: { onclick: "x" } }] },
          }),
        ],
      }),
    );
    expect(bad.success).toBe(false);
    expect(issuePaths(bad)[0]).toBe("translations.0.contentJson.content.0.attrs.onclick");
  });

  it("portada: debe ser del blog; null la quita; menciones sin repetir y acotadas", () => {
    expect(
      CreatePostSchema.safeParse(body({ coverCloudinaryId: "https://x.com/a.png" })).success,
    ).toBe(false);
    expect(
      CreatePostSchema.safeParse(
        body({ coverCloudinaryId: `smartprop/${TENANT_ID}/properties/p/x` }),
      ).success,
    ).toBe(false);
    expect(CreatePostSchema.safeParse(body({ coverCloudinaryId: null })).success).toBe(true);
    expect(CreatePostSchema.safeParse(body({ listingIds: [LISTING_ID, LISTING_ID] })).success).toBe(
      false,
    );
    expect(CreatePostSchema.safeParse(body({ listingIds: ["x"] })).success).toBe(false);
    const eleven = Array.from(
      { length: 11 },
      (_, i) => `6c5e1f4b-8a7d-4e9b-8d0f-4a5b6c7d8e${String(i).padStart(2, "0")}`,
    );
    expect(CreatePostSchema.safeParse(body({ listingIds: eleven })).success).toBe(false);
  });

  it("no acepta el estado, el autor ni el tenant en el body (siguen sin existir: salen de la sesión)", () => {
    const r = CreatePostSchema.parse({
      ...body(),
      status: "published",
      authorId: USER_ID,
      tenantId: OTHER_TENANT_ID,
    });
    expect(r).not.toHaveProperty("status");
    expect(r).not.toHaveProperty("authorId");
    expect(r).not.toHaveProperty("tenantId");
  });

  it("con tenant (sesión): portada e imágenes del cuerpo tienen que ser de SU carpeta", () => {
    const { create, update } = makePostBodySchemas(TENANT_ID);
    expect(create.safeParse(body()).success).toBe(true);
    const foreign = `smartprop/${OTHER_TENANT_ID}/blog/portada`;
    expect(create.safeParse(body({ coverCloudinaryId: foreign })).success).toBe(false);
    expect(update.safeParse({ coverCloudinaryId: foreign }).success).toBe(false);
    const foreignImage = {
      type: "doc",
      content: [{ type: "image", attrs: { cloudinaryId: foreign, alt: "x" } }],
    };
    expect(
      create.safeParse(
        body({ translations: [publishableTranslation("es", { contentJson: foreignImage })] }),
      ).success,
    ).toBe(false);
  });

  it("edición: al menos un campo; cada parte es opcional", () => {
    expect(UpdatePostSchema.safeParse({}).success).toBe(false);
    expect(UpdatePostSchema.safeParse({ coverCloudinaryId: null }).success).toBe(true);
    expect(UpdatePostSchema.safeParse({ listingIds: [] }).success).toBe(true);
    expect(
      UpdatePostSchema.safeParse({ translations: [publishableTranslation("en")] }).success,
    ).toBe(true);
    expect(UpdatePostSchema.safeParse({ translations: [] }).success).toBe(false);
    expect(UpdatePostSchema.safeParse({ coverCloudinaryId: 5 }).success).toBe(false);
  });

  it("firma de subida del blog: solo imágenes", () => {
    const img = { type: "image", contentType: "image/png", sizeBytes: 1000 };
    expect(PostMediaSignRequestSchema.safeParse(img).success).toBe(true);
    expect(
      PostMediaSignRequestSchema.safeParse({
        type: "video",
        contentType: "video/mp4",
        sizeBytes: 1000,
      }).success,
    ).toBe(false);
    expect(PostMediaSignRequestSchema.safeParse({ ...img, contentType: "image/gif" }).success).toBe(
      false,
    );
    expect(
      PostMediaSignRequestSchema.safeParse({ ...img, sizeBytes: 11 * 1024 * 1024 }).success,
    ).toBe(false);
  });
});

describe("consultas del panel y públicas", () => {
  it("GET /posts: filtros por estado, idioma y texto; paginación con defaults y topes", () => {
    const r = PostListQuerySchema.parse({
      status: "published",
      locale: "en",
      q: " valor ",
      page: "2",
      pageSize: "50",
    });
    expect(r).toMatchObject({
      status: "published",
      locale: "en",
      q: "valor",
      page: 2,
      pageSize: 50,
      sort: "updatedAt",
    });
    expect(PostListQuerySchema.parse({})).toMatchObject({ page: 1, pageSize: 20, order: "desc" });
    for (const bad of [
      { status: "active" },
      { locale: "fr" },
      { page: "0" },
      { pageSize: "101" },
      // D40: `title` ahora es ordenable; el cuerpo no.
      { sort: "body" },
      { q: "a".repeat(81) },
    ]) {
      expect(PostListQuerySchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("GET /public/posts: el idioma es obligatorio y la página tiene tope", () => {
    expect(PublicPostsQuerySchema.parse({ locale: "es" })).toEqual({
      locale: "es",
      page: 1,
      pageSize: 12,
    });
    expect(PublicPostsQuerySchema.safeParse({}).success).toBe(false);
    expect(PublicPostsQuerySchema.safeParse({ locale: "fr" }).success).toBe(false);
    expect(PublicPostsQuerySchema.safeParse({ locale: "es", pageSize: "25" }).success).toBe(false);
    expect(PublicPostsQuerySchema.safeParse({ locale: "es", pageSize: "24" }).success).toBe(true);
  });
});

describe("transiciones de estado", () => {
  it("aristas: borrador publica o archiva; publicada archiva; archivada vuelve a borrador", () => {
    expect(POST_TRANSITIONS).toEqual({
      draft: ["published", "archived"],
      published: ["archived"],
      archived: ["draft"],
    });
    expect(checkPostTransition("draft", "published", "agent")).toEqual({
      ok: true,
      next: "published",
    });
    expect(checkPostTransition("published", "archived", "owner")).toEqual({
      ok: true,
      next: "archived",
    });
    expect(checkPostTransition("archived", "draft", "admin")).toEqual({ ok: true, next: "draft" });
  });

  it("aristas inexistentes: INVALID_TRANSITION (aunque el rol no alcance, la arista se evalúa primero)", () => {
    const invalid: [PostStatus, PostStatus][] = [
      ["published", "draft"],
      ["published", "published"],
      ["draft", "draft"],
      ["archived", "published"],
      ["archived", "archived"],
    ];
    for (const [from, to] of invalid) {
      expect(checkPostTransition(from, to, "owner"), `${from}->${to}`).toEqual({
        ok: false,
        code: "INVALID_TRANSITION",
      });
    }
    expect(checkPostTransition("published", "draft", "superadmin")).toEqual({
      ok: false,
      code: "INVALID_TRANSITION",
    });
  });

  it("el superadmin no opera el blog de un tenant (D20); owner, admin y agent sí", () => {
    expect(checkPostTransition("draft", "published", "superadmin")).toEqual({
      ok: false,
      code: "FORBIDDEN",
    });
    for (const role of ["owner", "admin", "agent"] as const) {
      expect(checkPostTransition("draft", "archived", role).ok).toBe(true);
    }
  });

  it("el body de la transición valida el destino", () => {
    expect(PostTransitionSchema.safeParse({ to: "published" }).success).toBe(true);
    expect(PostTransitionSchema.safeParse({ to: "deleted" }).success).toBe(false);
    expect(PostTransitionSchema.safeParse({}).success).toBe(false);
  });
});

describe("publicar: validatePostPublishable", () => {
  const complete = () => ({
    coverCloudinaryId: COVER_ID,
    translations: [publishableTranslation("es")],
  });
  const codes = (p: Parameters<typeof validatePostPublishable>[0]) =>
    validatePostPublishable(p).map((e) => e.code);

  it("una nota completa es publicable", () => {
    expect(validatePostPublishable(complete())).toEqual([]);
  });

  it("sin portada: COVER_REQUIRED; con portada pero sin alt: COVER_ALT_REQUIRED", () => {
    expect(codes({ ...complete(), coverCloudinaryId: null })).toEqual(["COVER_REQUIRED"]);
    expect(codes({ ...complete(), coverCloudinaryId: "  " })).toEqual(["COVER_REQUIRED"]);
    expect(
      codes({
        coverCloudinaryId: COVER_ID,
        translations: [publishableTranslation("es", { coverAlt: null })],
      }),
    ).toEqual(["COVER_ALT_REQUIRED"]);
    expect(
      codes({
        coverCloudinaryId: COVER_ID,
        translations: [publishableTranslation("es", { coverAlt: " " })],
      }),
    ).toEqual(["COVER_ALT_REQUIRED"]);
  });

  it("título, resumen y cuerpo de la traducción principal", () => {
    const t = (over: Record<string, unknown>) => ({
      coverCloudinaryId: COVER_ID,
      translations: [publishableTranslation("es", over)],
    });
    expect(codes(t({ title: "" }))).toEqual(["TITLE_REQUIRED"]);
    expect(codes(t({ title: "Corto" }))).toEqual(["TITLE_TOO_SHORT"]);
    expect(codes(t({ excerpt: "" }))).toEqual(["EXCERPT_REQUIRED"]);
    expect(codes(t({ contentJson: { type: "doc" } }))).toEqual(["CONTENT_REQUIRED"]);
    expect(
      codes(
        t({
          contentJson: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Breve." }] }],
          },
        }),
      ),
    ).toEqual(["CONTENT_TOO_SHORT"]);
    expect(codes(t({ contentJson: { type: "doc", content: [{ type: "script" }] } }))).toEqual([
      "CONTENT_INVALID",
    ]);
    expect(codes(t({ contentJson: "<script>" }))).toEqual(["CONTENT_INVALID"]);
  });

  it("sin traducción en el idioma principal no es publicable aunque otra esté completa", () => {
    const r = validatePostPublishable({
      coverCloudinaryId: COVER_ID,
      translations: [publishableTranslation("en", { status: "approved" })],
    });
    expect(r.map((e) => e.code)).toEqual([
      "TITLE_REQUIRED",
      "EXCERPT_REQUIRED",
      "CONTENT_REQUIRED",
      "COVER_ALT_REQUIRED",
    ]);
    expect(
      validatePostPublishable(
        { coverCloudinaryId: COVER_ID, translations: [publishableTranslation("en")] },
        { defaultLocale: "en" },
      ),
    ).toEqual([]);
  });

  it("una traducción aprobada en otro idioma no puede estar a medias; un borrador sí", () => {
    const base = complete();
    const half = publishableTranslation("en", { status: "approved", excerpt: "" });
    expect(codes({ ...base, translations: [...base.translations, half] })).toEqual([
      "TRANSLATION_INCOMPLETE",
    ]);
    const draftHalf = publishableTranslation("en", { status: "draft", excerpt: "" });
    expect(codes({ ...base, translations: [...base.translations, draftHalf] })).toEqual([]);
    const okEn = publishableTranslation("en", { status: "approved" });
    expect(codes({ ...base, translations: [...base.translations, okEn] })).toEqual([]);
  });

  it("los errores traen el campo con notación de puntos y mensaje en español", () => {
    const [e] = validatePostPublishable({
      coverCloudinaryId: null,
      translations: [publishableTranslation("es")],
    });
    expect(e).toEqual({
      field: "post.coverCloudinaryId",
      code: "COVER_REQUIRED",
      message: "Elegí una imagen de portada",
    });
  });

  it("cuerpo del 422 PUBLISH_VALIDATION_FAILED", () => {
    const errors = validatePostPublishable({ coverCloudinaryId: null, translations: [] });
    const fail = {
      status: "fail",
      message: "La nota está incompleta",
      code: "PUBLISH_VALIDATION_FAILED",
      errors,
    };
    expect(PostPublishValidationFailedSchema.safeParse(fail).success).toBe(true);
    expect(PostPublishValidationFailedSchema.safeParse({ ...fail, errors: [] }).success).toBe(
      false,
    );
    expect(
      PostPublishValidationFailedSchema.safeParse({ ...fail, code: "VALIDATION_ERROR" }).success,
    ).toBe(false);
  });
});

describe("acceso público a una nota", () => {
  const locales = { default: "es", enabled: ["es", "en"] } as const;
  const tr = (locale: "es" | "en" | "pt", status: "draft" | "approved" = "draft") => ({
    locale,
    status,
    title: "Título",
    slug: "titulo",
  });
  const features = ["blog"] as const;

  it("publicada con traducción pública: ok; el idioma principal no necesita aprobación", () => {
    expect(resolvePublicPostAccess("published", [tr("es")], "es", locales, features).access).toBe(
      "ok",
    );
    expect(
      resolvePublicPostAccess(
        "published",
        [tr("es"), tr("en", "approved")],
        "en",
        locales,
        features,
      ).access,
    ).toBe("ok");
  });

  it("404 si es borrador o archivada, si no hay traducción aprobada, si el idioma no está habilitado o sin la feature blog", () => {
    const cases = [
      resolvePublicPostAccess("draft", [tr("es")], "es", locales, features),
      resolvePublicPostAccess("archived", [tr("es")], "es", locales, features),
      resolvePublicPostAccess("published", [tr("es"), tr("en", "draft")], "en", locales, features),
      resolvePublicPostAccess(
        "published",
        [tr("es"), tr("pt", "approved")],
        "pt",
        locales,
        features,
      ),
      resolvePublicPostAccess("published", [tr("es")], "es", locales, []),
      resolvePublicPostAccess("published", [tr("es")], "es", locales, ["i18n"]),
    ];
    for (const c of cases) expect(c).toEqual({ access: "not_found", translation: null });
  });
});

describe("DTOs del panel", () => {
  const cover = {
    cloudinaryId: COVER_ID,
    url: "https://res.cloudinary.com/demo/image/upload/x",
    thumbnailUrl: "https://res.cloudinary.com/demo/image/upload/c_fill,w_320/x",
  };
  const base = {
    id: POST_ID,
    status: "draft",
    cover,
    author: { id: USER_ID, name: "Laura" },
    publishedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
  const translation = {
    locale: "es",
    slug: "mi-nota",
    title: "Mi nota",
    excerpt: "Resumen",
    metaTitle: null,
    metaDescription: null,
    coverAlt: "Alt",
    contentJson: validDoc(),
    status: "draft",
  };

  it("lista paginada y detalle válidos", () => {
    const item = { ...base, title: "Mi nota", locales: [{ locale: "es", status: "draft" }] };
    expect(
      PostListDtoSchema.safeParse({ items: [item], page: 1, pageSize: 20, total: 1, totalPages: 1 })
        .success,
    ).toBe(true);
    const detail = {
      ...base,
      translations: [translation],
      listings: [{ id: LISTING_ID, title: "Casa", status: "published" }],
    };
    expect(PostDetailDtoSchema.safeParse(detail).success).toBe(true);
  });

  it("inválidos: estado, idioma, autor sin nombre, portada sin URL, documento hostil", () => {
    const detail = { ...base, translations: [translation], listings: [] };
    expect(PostDetailDtoSchema.safeParse({ ...detail, status: "active" }).success).toBe(false);
    expect(PostDetailDtoSchema.safeParse({ ...detail, author: { id: USER_ID } }).success).toBe(
      false,
    );
    expect(
      PostDetailDtoSchema.safeParse({ ...detail, cover: { cloudinaryId: COVER_ID } }).success,
    ).toBe(false);
    expect(
      PostDetailDtoSchema.safeParse({
        ...detail,
        translations: [
          { ...translation, contentJson: { type: "doc", content: [{ type: "iframe" }] } },
        ],
      }).success,
    ).toBe(false);
  });

  it("el DTO no declara tenantId ni datos del autor más que id y nombre", () => {
    const shape = PostDetailDtoSchema.shape;
    expect(Object.keys(shape)).not.toContain("tenantId");
    expect(Object.keys(shape)).not.toContain("authorId");
    const out = PostDetailDtoSchema.parse({
      ...base,
      author: { id: USER_ID, name: "Laura", email: "laura@x.com", role: "owner" },
      tenantId: TENANT_ID,
      translations: [],
      listings: [],
    });
    expect(out.author).toEqual({ id: USER_ID, name: "Laura" });
    expect(out).not.toHaveProperty("tenantId");
  });
});

describe("DTOs públicos", () => {
  const card = {
    id: POST_ID,
    locale: "es",
    slug: "mi-nota",
    title: "Mi nota",
    excerpt: "Resumen",
    cover: { cloudinaryId: COVER_ID, alt: "Alt" },
    readingMinutes: 4,
    publishedAt: NOW,
  };
  const detail = {
    ...card,
    metaTitle: "Mi nota",
    metaDescription: "Resumen",
    contentJson: validDoc(),
    listings: [],
    alternates: [{ locale: "es", slug: "mi-nota" }],
    updatedAt: NOW,
  };

  it("tarjeta, lista y detalle válidos", () => {
    expect(PublicPostCardDtoSchema.safeParse(card).success).toBe(true);
    expect(PublicPostCardDtoSchema.safeParse({ ...card, cover: null }).success).toBe(true);
    expect(
      PublicPostsPageDtoSchema.safeParse({
        items: [card],
        page: 1,
        pageSize: 12,
        total: 1,
        totalPages: 1,
      }).success,
    ).toBe(true);
    expect(PublicPostDetailDtoSchema.safeParse(detail).success).toBe(true);
  });

  it("inválidos: sin alternates, lectura en 0, idioma, documento hostil", () => {
    expect(PublicPostDetailDtoSchema.safeParse({ ...detail, alternates: [] }).success).toBe(false);
    expect(PublicPostCardDtoSchema.safeParse({ ...card, readingMinutes: 0 }).success).toBe(false);
    expect(PublicPostCardDtoSchema.safeParse({ ...card, locale: "fr" }).success).toBe(false);
    expect(
      PublicPostDetailDtoSchema.safeParse({
        ...detail,
        contentJson: { type: "doc", content: [{ type: "paragraph", attrs: { onclick: "x" } }] },
      }).success,
    ).toBe(false);
  });

  it("PROHIBIDO: no expone tenantId, autor, estado ni estado de la traducción (y descarta lo que se cuele)", () => {
    const leaky = {
      ...detail,
      tenantId: TENANT_ID,
      authorId: USER_ID,
      author: { id: USER_ID, name: "Laura" },
      status: "published",
      translationStatus: "approved",
      listingIds: [LISTING_ID],
    };
    const out = PublicPostDetailDtoSchema.parse(leaky);
    for (const key of [
      "tenantId",
      "authorId",
      "author",
      "status",
      "translationStatus",
      "listingIds",
    ]) {
      expect(out, key).not.toHaveProperty(key);
    }
    const keys = [
      ...Object.keys(PublicPostDetailDtoSchema.shape),
      ...Object.keys(PublicPostCardDtoSchema.shape),
    ];
    expect(keys.some((k) => /author|tenant|status|email|user/i.test(k))).toBe(false);
  });

  it("hreflang solo de idiomas con traducción pública (las `alternates` ya vienen filtradas)", () => {
    const r = buildHreflangAlternates(
      [
        { locale: "es", slug: "a" },
        { locale: "en", slug: "b" },
      ],
      "es",
    );
    expect(r.map((a) => a.hreflang)).toEqual(["es-AR", "en", "x-default"]);
  });
});

describe("sitemap con notas (expand)", () => {
  const site = {
    locales: { default: "es", enabled: ["es", "en"] },
    siteUpdatedAt: NOW,
    listings: [],
  };

  it("un sitemap anterior (sin `posts`) sigue siendo válido", () => {
    const r = SitemapDtoSchema.safeParse(site);
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.posts).toBeUndefined();
  });

  it("con notas: alternates sin repetir y al menos una", () => {
    const post = {
      updatedAt: NOW,
      alternates: [
        { locale: "es", slug: "mi-nota" },
        { locale: "en", slug: "my-post" },
      ],
    };
    expect(SitemapDtoSchema.safeParse({ ...site, posts: [post] }).success).toBe(true);
    expect(
      SitemapDtoSchema.safeParse({ ...site, posts: [{ ...post, alternates: [] }] }).success,
    ).toBe(false);
    expect(
      SitemapDtoSchema.safeParse({
        ...site,
        posts: [{ ...post, alternates: [post.alternates[0], post.alternates[0]] }],
      }).success,
    ).toBe(false);
  });

  it("un cliente anterior descarta la clave nueva (los objetos no son estrictos)", () => {
    const { posts: _posts, ...rest } = SitemapDtoSchema.parse({ ...site, posts: [] });
    expect(rest).toEqual(site);
  });
});

describe("tags de caché y revalidación", () => {
  it("formato: tenant:<id>:posts y post:<id>", () => {
    expect(cacheTags.tenant(TENANT_ID, "posts")).toBe(`tenant:${TENANT_ID}:posts`);
    expect(cacheTags.post(POST_ID)).toBe(`post:${POST_ID}`);
    expect(parseCacheTag(`tenant:${TENANT_ID}:posts`)).toEqual({
      scope: "tenant",
      tenantId: TENANT_ID,
      kind: "posts",
    });
    expect(parseCacheTag(`post:${POST_ID}`)).toEqual({ scope: "post", postId: POST_ID });
    expect(parseCacheTag(`POST:${POST_ID.toUpperCase()}`)).toEqual({
      scope: "post",
      postId: POST_ID,
    });
  });

  it("los tags de antes siguen siendo los mismos", () => {
    expect(parseCacheTag(`listing:${LISTING_ID}`)).toEqual({
      scope: "listing",
      listingId: LISTING_ID,
    });
    expect(parseCacheTag(`tenant:${TENANT_ID}:site`)?.scope).toBe("tenant");
  });

  it("rechaza tags de nota mal formados", () => {
    for (const bad of [
      "post:",
      "post:1",
      `post:${POST_ID}:x`,
      `post:${POST_ID}\n`,
      `posts:${POST_ID}`,
      `tenant:${TENANT_ID}:post`,
      `tenant:*:posts`,
    ]) {
      expect(CacheTagSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  it("los recursos públicos del blog usan los tags que invalida la API", () => {
    expect(PUBLIC_RESOURCE_TAGS.posts(TENANT_ID)).toEqual([`tenant:${TENANT_ID}:posts`]);
    // El detalle depende también de las publicaciones mencionadas.
    expect(PUBLIC_RESOURCE_TAGS.postDetail(TENANT_ID, POST_ID)).toEqual([
      `post:${POST_ID}`,
      `tenant:${TENANT_ID}:listings`,
    ]);
    const invalidated = new Set(buildPostRevalidationTags(TENANT_ID, POST_ID));
    for (const tag of [
      ...PUBLIC_RESOURCE_TAGS.posts(TENANT_ID),
      ...PUBLIC_RESOURCE_TAGS.sitemap(TENANT_ID),
      cacheTags.post(POST_ID),
    ]) {
      expect(invalidated.has(tag), tag).toBe(true);
    }
    for (const tag of buildPostRevalidationTags(TENANT_ID, POST_ID)) {
      expect(CacheTagSchema.safeParse(tag).success).toBe(true);
    }
  });

  it("payload del job: solo ids y evento; estricto", () => {
    const payload = { postId: POST_ID, event: "post.published" };
    expect(PostRevalidatePayloadSchema.safeParse(payload).success).toBe(true);
    expect(PostRevalidatePayloadSchema.safeParse({ ...payload, title: "Mi nota" }).success).toBe(
      false,
    );
    expect(PostRevalidatePayloadSchema.safeParse({ ...payload, tenantId: TENANT_ID }).success).toBe(
      false,
    );
    expect(
      PostRevalidatePayloadSchema.safeParse({ ...payload, event: "post.deleted" }).success,
    ).toBe(false);
    expect(
      PostRevalidatePayloadSchema.safeParse({ postId: "x", event: "post.updated" }).success,
    ).toBe(false);
    expect(postRevalidateTags(TENANT_ID, { postId: POST_ID, event: "post.updated" })).toEqual(
      buildPostRevalidationTags(TENANT_ID, POST_ID),
    );
  });

  it("la clave de idempotencia es válida y distingue los cambios", () => {
    const key = postRevalidateIdempotencyKey(
      { postId: POST_ID, event: "post.published" },
      1763000000000,
    );
    expect(key).toBe(`revalidate:post.published:${POST_ID}:1763000000000`);
    expect(IdempotencyKeySchema.safeParse(key).success).toBe(true);
    expect(postRevalidateIdempotencyKey({ postId: POST_ID, event: "post.published" }, 2)).not.toBe(
      key,
    );
  });
});

describe("eventos del beacon del blog y métricas", () => {
  const event = (type: string, extra: Record<string, unknown> = {}) => ({
    type,
    pageType: "post_detail",
    postId: POST_ID,
    locale: "es",
    ...extra,
  });

  it("lectura (post_view), interacción (post_interaction) y compartido (post_share) válidos con la nota", () => {
    for (const type of ["post_view", "post_interaction", "post_share"]) {
      expect(BeaconEventSchema.safeParse(event(type)).success, type).toBe(true);
    }
  });

  it("inválidos: sin la nota, con publicación, o la nota en un evento que no es de nota", () => {
    for (const type of ["post_view", "post_interaction", "post_share"]) {
      expect(BeaconEventSchema.safeParse(event(type, { postId: undefined })).success, type).toBe(
        false,
      );
      expect(
        BeaconEventSchema.safeParse(event(type, { listingId: LISTING_ID })).success,
        type,
      ).toBe(false);
    }
    expect(BeaconEventSchema.safeParse(event("whatsapp_click")).success).toBe(false);
    expect(BeaconEventSchema.safeParse(event("post_view", { postId: "x" })).success).toBe(false);
    expect(BeaconEventSchema.safeParse(event("post_view", { title: "Mi nota" })).success).toBe(
      false,
    );
  });

  it("el beacon sigue siendo estricto: nada de datos personales ni del texto de la nota", () => {
    for (const extra of [
      { ip: "1.2.3.4" },
      { visitorId: "v" },
      { email: "a@b.com" },
      { content: "x" },
    ]) {
      expect(BeaconEventSchema.safeParse(event("post_view", extra)).success).toBe(false);
    }
  });

  it("MetricsOverviewDto: `postInteractions` es opcional (una API anterior sigue siendo válida)", () => {
    const overview = (blog: Record<string, unknown>) => ({
      range: {
        from: "2026-11-01",
        to: "2026-11-14",
        timezone: "America/Argentina/Cordoba",
        granularity: "day",
      },
      totals: { pageViews: 10, uniqueVisitors: 5, leads: 1 },
      series: [],
      contactIntent: { whatsappClicks: 1, phoneClicks: 0, contactClicks: 0, leadSubmits: 1 },
      blog,
      topListings: [],
      access: { segmented: false, funnel: false, unmetFull: false },
    });
    const old = MetricsOverviewDtoSchema.safeParse(overview({ postViews: 3, postShares: 1 }));
    const next = MetricsOverviewDtoSchema.safeParse(
      overview({ postViews: 3, postShares: 1, postInteractions: 2 }),
    );
    const negative = MetricsOverviewDtoSchema.safeParse(
      overview({ postViews: 3, postShares: 1, postInteractions: -1 }),
    );
    expect(next.success, JSON.stringify(next.error?.issues ?? old.error?.issues)).toBe(true);
    expect(old.success).toBe(true);
    expect(negative.success).toBe(false);
  });
});

describe("compatibilidad hacia atrás", () => {
  it("un TenantSite con la sección `blog_latest` sigue válido", () => {
    expect(JSON.stringify(validSiteInput())).toContain("blog_latest");
  });

  it("la salida de la validación del documento es JSON puro (se guarda como texto)", () => {
    const r = PostTranslationSchema.shape.contentJson.parse(validDoc());
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
    expect(publishableDoc()).toBeTruthy();
  });
});
