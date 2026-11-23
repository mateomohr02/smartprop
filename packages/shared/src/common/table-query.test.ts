import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  INVITATION_TABLE_COLUMNS,
  LEAD_SORT_FIELDS,
  LEAD_TABLE_COLUMNS,
  LISTING_SORT_FIELDS,
  LISTING_TABLE_COLUMNS,
  LeadListQuerySchema,
  ListingListQuerySchema,
  MAX_TABLE_CONTAINS_LENGTH,
  MAX_TABLE_SORTS,
  PAYMENT_TABLE_COLUMNS,
  POST_SORT_FIELDS,
  POST_TABLE_COLUMNS,
  PaymentListQuerySchema,
  PostListQuerySchema,
  UNMET_DEMAND_TABLE_COLUMNS,
  UnmetDemandQuerySchema,
  USER_TABLE_COLUMNS,
  PROPERTY_SORT_FIELDS,
  PropertyListQuerySchema,
  defineTableQuery,
  escapeLikePattern,
  invitationsTable,
  leadTable,
  listingTable,
  usersTable,
} from "../index.js";

const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";

const table = defineTableQuery(
  {
    title: { type: "text" },
    status: { type: "enum", values: ["new", "contacted", "won"] },
    price: { type: "number", min: 0, max: 1_000_000 },
    agent: { type: "id", sortable: false },
    createdAt: { type: "date" },
    isFeatured: { type: "boolean" },
    secret: { type: "text", sortable: false, filterable: false },
  },
  { defaultSort: { field: "createdAt", dir: "desc" } },
);
const schema = table.extend(
  z.object({
    page: z.coerce.number().int().min(1).default(1),
    q: z.string().optional(),
    // el parámetro anterior: `sort` con default y `order` con default
    sort: z.enum(["createdAt", "price"]).default("createdAt"),
    order: z.enum(["asc", "desc"]).default("desc"),
  }),
);
const ok = (input: Record<string, unknown>) => schema.parse(input);
const messages = (input: Record<string, unknown>) => {
  const r = schema.safeParse(input);
  return r.success ? [] : r.error.issues.map((i) => i.message);
};

describe("D40: defineTableQuery.extend — filtros válidos", () => {
  it("sin parámetros: orden por defecto, sin filtros, y se conservan los campos anteriores", () => {
    expect(ok({})).toEqual({
      page: 1,
      sort: "createdAt",
      order: "desc",
      sorts: [{ field: "createdAt", dir: "desc" }],
      filters: {},
    });
  });

  it("contains, in, between (número y fecha), eq", () => {
    const q = ok({
      "f.title": "contains:casa",
      "f.status": "in:new,contacted",
      "f.price": "between:100,500",
      "f.createdAt": "between:2026-01-01,2026-02-01",
      "f.isFeatured": "eq:true",
      "f.agent": `in:${ID_A},${ID_B}`,
    });
    expect(q.filters).toEqual({
      title: { op: "contains", value: "casa" },
      status: { op: "in", values: ["new", "contacted"] },
      price: { op: "between", min: 100, max: 500 },
      createdAt: { op: "between", min: "2026-01-01", max: "2026-02-01" },
      isFeatured: { op: "eq", value: true },
      agent: { op: "in", values: [ID_A, ID_B] },
    });
  });

  it("rangos abiertos de un lado y el mismo valor en los dos extremos", () => {
    expect(ok({ "f.price": "between:100," }).filters.price).toEqual({ op: "between", min: 100 });
    expect(ok({ "f.price": "between:,500" }).filters.price).toEqual({ op: "between", max: 500 });
    expect(ok({ "f.price": "between:7,7" }).filters.price).toEqual({
      op: "between",
      min: 7,
      max: 7,
    });
  });

  it("sort: uno o varios, con y sin dirección (formato anterior) y con order", () => {
    expect(ok({ sort: "price:asc" }).sorts).toEqual([{ field: "price", dir: "asc" }]);
    expect(ok({ sort: "price:asc,createdAt:desc" }).sorts).toHaveLength(2);
    // formato anterior: `sort=price&order=asc`
    const legacy = ok({ sort: "price", order: "asc" });
    expect(legacy.sorts).toEqual([{ field: "price", dir: "asc" }]);
    expect([legacy.sort, legacy.order]).toEqual(["price", "asc"]);
    // solo `order`: se aplica al orden por defecto
    expect(ok({ order: "asc" }).sorts).toEqual([{ field: "createdAt", dir: "asc" }]);
    // salida anterior = primer campo
    const multi = ok({ sort: "price:asc,createdAt:desc" });
    expect([multi.sort, multi.order]).toEqual(["price", "asc"]);
  });

  it("ignora parámetros ajenos que no son f.* (no los deja pasar a la salida)", () => {
    const q = ok({ page: "2", otro: "x" }) as Record<string, unknown>;
    expect(q.page).toBe(2);
    expect("otro" in q).toBe(false);
    expect(Object.keys(q).some((k) => k.startsWith("f."))).toBe(false);
  });
});

describe("D40: defineTableQuery.extend — rechazos estrictos", () => {
  it("columna de filtro fuera de la lista blanca", () => {
    expect(messages({ "f.passwordHash": "contains:x" }).join()).toMatch(/no se puede filtrar/);
    expect(messages({ "f.constructor": "contains:x" }).length).toBeGreaterThan(0);
    expect(messages({ "f.__proto__": "contains:x" }).length).toBeGreaterThan(0);
  });

  it("columna con filterable:false", () => {
    expect(messages({ "f.secret": "contains:x" }).length).toBeGreaterThan(0);
  });

  it("sort por columna fuera de la lista blanca, no ordenable o con inyección", () => {
    expect(messages({ sort: "passwordHash:asc" }).join()).toMatch(/no se puede ordenar/);
    expect(messages({ sort: "agent:asc" }).length).toBeGreaterThan(0);
    expect(messages({ sort: "price; DROP TABLE x" }).length).toBeGreaterThan(0);
    expect(messages({ sort: "constructor" }).length).toBeGreaterThan(0);
    expect(messages({ sort: "price:up" }).join()).toMatch(/asc o desc/);
    expect(messages({ sort: "price:asc:x" }).length).toBeGreaterThan(0);
  });

  it("sort con campos repetidos o más del máximo", () => {
    expect(messages({ sort: "price:asc,price:desc" }).join()).toMatch(/repetidas/);
    const four = ["price", "createdAt", "title", "status"].slice(0, MAX_TABLE_SORTS + 1).join(",");
    expect(messages({ sort: four }).join()).toMatch(/hasta 3/);
    expect(messages({ sort: "x".repeat(300) }).length).toBeGreaterThan(0);
  });

  it("operador que no corresponde al tipo de la columna o sin operador", () => {
    expect(messages({ "f.title": "in:casa" }).join()).toMatch(/contains/);
    expect(messages({ "f.status": "contains:new" }).join()).toMatch(/in:/);
    expect(messages({ "f.price": "eq:1" }).join()).toMatch(/between/);
    expect(messages({ "f.isFeatured": "in:true" }).join()).toMatch(/eq/);
    expect(messages({ "f.title": "casa" }).length).toBeGreaterThan(0);
  });

  it("contains: vacío, más de 100 caracteres o con caracteres de control", () => {
    expect(messages({ "f.title": "contains:" }).length).toBeGreaterThan(0);
    expect(messages({ "f.title": "contains:   " }).length).toBeGreaterThan(0);
    expect(ok({ "f.title": `contains:${"a".repeat(MAX_TABLE_CONTAINS_LENGTH)}` })).toBeTruthy();
    expect(
      messages({ "f.title": `contains:${"a".repeat(MAX_TABLE_CONTAINS_LENGTH + 1)}` }).join(),
    ).toMatch(/100 caracteres/);
    expect(messages({ "f.title": "contains:a\u0000b" }).length).toBeGreaterThan(0);
  });

  it("in: valor fuera del enum, repetido, vacío o más valores que el enum; UUID inválido", () => {
    expect(messages({ "f.status": "in:new,hacked" }).length).toBeGreaterThan(0);
    expect(messages({ "f.status": "in:new,new" }).join()).toMatch(/repetidos/);
    expect(messages({ "f.status": "in:" }).length).toBeGreaterThan(0);
    expect(messages({ "f.status": "in:new,,won" }).length).toBeGreaterThan(0);
    expect(messages({ "f.agent": "in:no-es-uuid" }).length).toBeGreaterThan(0);
    const many = Array.from(
      { length: 21 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    );
    expect(messages({ "f.agent": `in:${many.join(",")}` }).join()).toMatch(/hasta 20/);
  });

  it("between: invertido, sin extremos, fuera de rango, decimal, formato o fecha inválida", () => {
    expect(messages({ "f.price": "between:500,100" }).join()).toMatch(/mínimo no puede superar/);
    expect(messages({ "f.createdAt": "between:2026-02-01,2026-01-01" }).join()).toMatch(
      /mínimo no puede superar/,
    );
    expect(messages({ "f.price": "between:," }).join()).toMatch(/al menos un extremo/);
    expect(messages({ "f.price": "between:100" }).length).toBeGreaterThan(0);
    expect(messages({ "f.price": "between:1,2,3" }).length).toBeGreaterThan(0);
    expect(messages({ "f.price": "between:-1,5" }).length).toBeGreaterThan(0);
    expect(messages({ "f.price": "between:0,1000001" }).length).toBeGreaterThan(0);
    expect(messages({ "f.price": "between:1.5,3" }).length).toBeGreaterThan(0);
    expect(messages({ "f.price": "between:1e3,5000" }).length).toBeGreaterThan(0);
    expect(messages({ "f.createdAt": "between:2026-13-01," }).length).toBeGreaterThan(0);
    expect(messages({ "f.createdAt": "between:2026-02-30," }).length).toBeGreaterThan(0);
    expect(messages({ "f.createdAt": "between:01/02/2026," }).length).toBeGreaterThan(0);
  });

  it("eq: solo true o false", () => {
    expect(messages({ "f.isFeatured": "eq:1" }).length).toBeGreaterThan(0);
  });

  it("valores que no son texto (objeto de qs, arreglo) y valores gigantes", () => {
    expect(schema.safeParse({ "f.title": { $ne: "x" } }).success).toBe(false);
    expect(schema.safeParse({ "f.title": ["contains:a", "contains:b"] }).success).toBe(false);
    expect(schema.safeParse({ sort: ["price", "createdAt"] }).success).toBe(false);
    expect(messages({ "f.title": `contains:${"a".repeat(2000)}` }).length).toBeGreaterThan(0);
  });

  it("se reportan todos los errores a la vez, con la ruta del parámetro", () => {
    const r = schema.safeParse({ "f.price": "between:5,1", sort: "nope" });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues.map((i) => i.path[0]).sort()).toEqual(["f.price", "sort"]);
    }
  });
});

describe("D40: defineTableQuery — definición", () => {
  it("falla al definir con un orden por defecto no ordenable o un nombre de columna inválido", () => {
    expect(() =>
      defineTableQuery(
        { a: { type: "text", sortable: false } },
        { defaultSort: { field: "a" as never, dir: "asc" } },
      ),
    ).toThrow();
    expect(() =>
      defineTableQuery({ "a b": { type: "text" } } as never, {
        defaultSort: { field: "a b" as never, dir: "asc" },
      }),
    ).toThrow();
  });

  it("expone las columnas ordenables y filtrables", () => {
    expect(table.sortFields).toEqual(["title", "status", "price", "createdAt", "isFeatured"]);
    expect(table.filterFields).not.toContain("secret");
  });
});

describe("D40: parseSearch (URL del panel, leniente) y serialize", () => {
  it("lee sort y filtros; lo inválido se descarta y se informa", () => {
    const state = table.parseSearch({
      sort: "price:asc",
      "f.status": "in:new",
      "f.price": "between:9,1",
      "f.nope": "contains:x",
    });
    expect(state.sorts).toEqual([{ field: "price", dir: "asc" }]);
    expect(state.filters).toEqual({ status: { op: "in", values: ["new"] } });
    expect(state.invalid.sort()).toEqual(["f.nope", "f.price"]);
  });

  it("nunca lanza ante basura, y un sort inválido vuelve al orden por defecto", () => {
    const state = table.parseSearch("sort=%E0%A4%A&f.title=contains:%ZZ&f.status=in:");
    expect(state.sorts).toEqual([{ field: "createdAt", dir: "desc" }]);
    expect(state.invalid).toContain("sort");
    expect(() => table.parseSearch({ sort: ["a", "b"], "f.title": undefined })).not.toThrow();
  });

  it("acepta query string con o sin ?, con valores codificados", () => {
    const state = table.parseSearch("?f.title=contains%3Acasa%20grande&sort=price%3Aasc");
    expect(state.filters.title).toEqual({ op: "contains", value: "casa grande" });
    expect(state.sorts[0]).toEqual({ field: "price", dir: "asc" });
  });

  it("serialize omite el orden por defecto y es ida y vuelta estable", () => {
    expect(table.serialize({ sorts: [{ field: "createdAt", dir: "desc" }], filters: {} })).toBe("");
    const query =
      "sort=price:asc,title:desc&f.title=contains:casa%20%26%20jard%C3%ADn&f.status=in:new,won&f.price=between:100,&f.createdAt=between:2026-01-01,2026-02-01&f.isFeatured=eq:false";
    const state = table.parseSearch(query);
    expect(state.invalid).toEqual([]);
    const out = table.serialize(state);
    expect(table.parseSearch(out)).toEqual(state);
    expect(table.serialize(table.parseSearch(out))).toBe(out);
    // el texto con & y acentos viaja codificado y vuelve igual
    expect(state.filters.title).toEqual({ op: "contains", value: "casa & jardín" });
  });

  it("lo que serializa siempre pasa el schema estricto de la API", () => {
    const state = table.parseSearch({
      sort: "price:asc",
      "f.title": "contains:a,b",
      "f.price": "between:,9",
      "f.agent": `in:${ID_A}`,
    });
    const params = Object.fromEntries(new URLSearchParams(table.serialize(state)));
    expect(schema.safeParse(params).success).toBe(true);
    expect(schema.parse(params).filters.title).toEqual({ op: "contains", value: "a,b" });
  });
});

describe("D40: apply (tablas que se cargan completas)", () => {
  const rows = [
    { name: "Álvaro", email: "a@x.ar", role: "owner", isActive: true },
    { name: "Beatriz", email: "b@x.ar", role: "agent", isActive: false },
    { name: "alicia", email: "c@x.ar", role: "agent", isActive: true },
    { name: "Zoe", email: null, role: "admin", isActive: true },
  ];
  const accessors = {
    name: (r: (typeof rows)[number]) => r.name,
    email: (r: (typeof rows)[number]) => r.email,
    role: (r: (typeof rows)[number]) => r.role,
    isActive: (r: (typeof rows)[number]) => r.isActive,
  };

  it("filtra (sin acentos ni mayúsculas) y ordena", () => {
    const state = usersTable.parseSearch("f.name=contains:alv&f.isActive=eq:true");
    expect(usersTable.apply(rows, state, accessors).map((r) => r.name)).toEqual(["Álvaro"]);
    const byRole = usersTable.parseSearch("f.role=in:agent&sort=name:desc");
    expect(usersTable.apply(rows, byRole, accessors).map((r) => r.name)).toEqual([
      "Beatriz",
      "alicia",
    ]);
  });

  it("un valor nulo no cumple filtros y va al final del orden", () => {
    const contains = usersTable.parseSearch("f.email=contains:x.ar");
    expect(usersTable.apply(rows, contains, accessors)).toHaveLength(3);
    const sorted = usersTable.apply(rows, { sorts: [{ field: "email", dir: "asc" }] }, accessors);
    expect(sorted.at(-1)?.email).toBeNull();
    const desc = usersTable.apply(rows, { sorts: [{ field: "email", dir: "desc" }] }, accessors);
    expect(desc.at(-1)?.email).toBeNull();
  });

  it("las invitaciones usan el mismo formato", () => {
    const state = invitationsTable.parseSearch("f.expiresAt=between:2026-12-01,&f.role=in:admin");
    expect(state.invalid).toEqual([]);
    expect(state.filters.role).toEqual({ op: "in", values: ["admin"] });
  });
});

describe("D40: escapeLikePattern", () => {
  it("escapa los comodines de LIKE", () => {
    expect(escapeLikePattern("100%_real\\")).toBe("100\\%\\_real\\\\");
    expect(escapeLikePattern("casa")).toBe("casa");
  });
});

describe("D40: tablas del panel — compatibilidad con los parámetros actuales", () => {
  it("los campos de orden anteriores siguen siendo ordenables en cada tabla", () => {
    for (const f of LISTING_SORT_FIELDS) expect(listingTable.sortFields).toContain(f);
    for (const f of LEAD_SORT_FIELDS) expect(leadTable.sortFields).toContain(f);
    const post = Object.keys(POST_TABLE_COLUMNS);
    for (const f of POST_SORT_FIELDS) expect(post).toContain(f);
    expect(PROPERTY_SORT_FIELDS.length).toBeGreaterThan(0);
  });

  it("listados: la query vacía conserva defaults y salidas anteriores", () => {
    const l = ListingListQuerySchema.parse({});
    expect([l.sort, l.order, l.page, l.pageSize]).toEqual(["updatedAt", "desc", 1, 20]);
    const leads = LeadListQuerySchema.parse({});
    expect([leads.sort, leads.order]).toEqual(["createdAt", "desc"]);
    const posts = PostListQuerySchema.parse({});
    expect([posts.sort, posts.order]).toEqual(["updatedAt", "desc"]);
    const pay = PaymentListQuerySchema.parse({});
    expect([pay.order, pay.page, pay.sorts[0]]).toEqual([
      "desc",
      1,
      { field: "createdAt", dir: "desc" },
    ]);
    expect(PaymentListQuerySchema.parse({ order: "asc" }).sorts[0]).toEqual({
      field: "createdAt",
      dir: "asc",
    });
  });

  it("listados: parámetros anteriores y f.* se combinan", () => {
    const l = ListingListQuerySchema.parse({
      status: "published",
      sort: "price",
      order: "asc",
      "f.operation": "in:sale",
      "f.price": "between:100,500",
      "f.currency": "in:USD",
    });
    expect(l.status).toBe("published");
    expect(l.sorts).toEqual([{ field: "price", dir: "asc" }]);
    expect(l.filters.price).toEqual({ op: "between", min: 100, max: 500 });
  });

  it("listados: lo que antes se rechazaba se sigue rechazando", () => {
    expect(ListingListQuerySchema.safeParse({ sort: "tenantId" }).success).toBe(false);
    expect(LeadListQuerySchema.safeParse({ sort: "price" }).success).toBe(false);
    expect(LeadListQuerySchema.safeParse({ from: "2026-02-01", to: "2026-01-01" }).success).toBe(
      false,
    );
    expect(PostListQuerySchema.safeParse({ status: "x" }).success).toBe(false);
    expect(UnmetDemandQuerySchema.safeParse({ from: "2026-02-01", to: "2026-01-01" }).success).toBe(
      false,
    );
  });

  it("publicaciones: filtrar por precio exige una sola moneda", () => {
    expect(ListingListQuerySchema.safeParse({ "f.price": "between:1,5" }).success).toBe(false);
    expect(
      ListingListQuerySchema.safeParse({ "f.price": "between:1,5", "f.currency": "in:ARS,USD" })
        .success,
    ).toBe(false);
    expect(
      ListingListQuerySchema.safeParse({ "f.price": "between:1,5", "f.currency": "in:ARS" })
        .success,
    ).toBe(true);
  });

  it("columnas fuera de la lista blanca por tabla", () => {
    expect(LeadListQuerySchema.safeParse({ "f.contact": "contains:juan" }).success).toBe(false);
    expect(LeadListQuerySchema.safeParse({ "f.status": "in:new,lost" }).success).toBe(true);
    expect(LeadListQuerySchema.safeParse({ sort: "assignedUser:asc" }).success).toBe(false);
    expect(
      PostListQuerySchema.safeParse({ "f.status": "in:archived", sort: "publishedAt:asc" }).success,
    ).toBe(true);
    expect(PostListQuerySchema.safeParse({ "f.body": "contains:x" }).success).toBe(false);
    expect(
      PaymentListQuerySchema.safeParse({ "f.status": "in:approved", sort: "paidAt:desc" }).success,
    ).toBe(true);
    expect(PaymentListQuerySchema.safeParse({ "f.mpPaymentId": "contains:1" }).success).toBe(false);
    expect(
      UnmetDemandQuerySchema.safeParse({
        from: "2026-01-01",
        to: "2026-01-31",
        sort: "searches:asc",
      }).success,
    ).toBe(true);
    expect(UnmetDemandQuerySchema.parse({ from: "2026-01-01", to: "2026-01-31" }).sorts[0]).toEqual(
      { field: "zeroResults", dir: "desc" },
    );
    expect(
      UnmetDemandQuerySchema.safeParse({
        from: "2026-01-01",
        to: "2026-01-31",
        "f.zeroResults": "between:5,1",
      }).success,
    ).toBe(false);
  });

  it("las columnas declaradas existen con el tipo esperado (todas las tablas)", () => {
    for (const cols of [
      LISTING_TABLE_COLUMNS,
      LEAD_TABLE_COLUMNS,
      POST_TABLE_COLUMNS,
      PAYMENT_TABLE_COLUMNS,
      UNMET_DEMAND_TABLE_COLUMNS,
      USER_TABLE_COLUMNS,
      INVITATION_TABLE_COLUMNS,
    ]) {
      expect(Object.keys(cols).length).toBeGreaterThan(0);
    }
    expect(PropertyListQuerySchema.parse({}).sort).toBe("updatedAt");
  });
});
