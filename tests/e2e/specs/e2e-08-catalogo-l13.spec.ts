import {
  CatalogReviewListDtoSchema,
  CatalogReviewResultDtoSchema,
  CreateNeighborhoodResponseSchema,
  MergeCatalogItemsResponseSchema,
  type CatalogReviewItemDto,
} from "@smartprop/shared";
import { expect, test } from "../fixtures";
import { envelope, type Api } from "../support/api";
import {
  adminAction,
  adminLogin,
  alertJobs,
  catalogFingerprint,
  expectFail,
  findLocality,
  loginAs,
  neighborhoodRow,
  neighborhoodsIn,
  propose,
  REVIEWS,
  search,
} from "../support/catalog";
import { unknownId } from "../support/tokens";
import type { World } from "../support/world";

/**
 * E2E-08 · L13 · alta de una ubicacion nueva, por la API real (Postgres real con RLS, API con el rol `app`,
 * sesiones reales; el superadmin entra con 2FA). Es API y no navegador porque las pantallas de catalogo (P3 y
 * B3) todavia no existen (M3/M9). Tenants A, B y C: A es quien propone en casi todas; B comprueba que NO ve
 * lo de A y, cuando B escribe, que A no cambia.
 *
 * PENDIENTE DE M3 (no se prueba aca): "la publicacion queda en el barrio correcto" tras la fusion. Necesita
 * `Property`/`Listing` (M3) y el job por tenant que reasigna sus referencias bajo RLS. Se deja constancia en
 * la matriz (🟧); no hay `test.fail` que lo oculte.
 *
 * Corre en el proyecto `catalogo` (despues del resto) y en orden dentro del archivo: escribe en el tenant B.
 */
test.describe.configure({ mode: "default" });

/** Cada prueba usa su propia localidad: ningun barrio de una interfiere con la busqueda de otra. */
const LOCALITIES = {
  alta: ["Crespo", "Entre Ríos"],
  aprobar: ["Rafaela", "Santa Fe"],
  centro: ["Concepción del Uruguay", "Entre Ríos"],
  corregir: ["Oberá", "Misiones"],
  fusion: ["Gualeguaychú", "Entre Ríos"],
  fusionOtra: ["Victoria", "Entre Ríos"],
  roles: ["Villaguay", "Entre Ríos"],
} as const;

async function locality(api: Api, token: string, key: keyof typeof LOCALITIES) {
  const [name, province] = LOCALITIES[key];
  return findLocality(api, token, name, province);
}

async function sessions(api: Api, world: World) {
  const { A, B, C } = world.tenants;
  return {
    agentA: await loginAs(api, world, A.agent!),
    ownerA: await loginAs(api, world, A.owner),
    adminA: await loginAs(api, world, A.admin!),
    agentB: await loginAs(api, world, B.agent!),
    ownerB: await loginAs(api, world, B.owner),
    agentC: await loginAs(api, world, C.agent!),
    ownerC: await loginAs(api, world, C.owner),
  };
}

const created = (result: Awaited<ReturnType<typeof propose>>) =>
  CreateNeighborhoodResponseSchema.parse(envelope(result).data);

/** La bandeja completa (todos los pendientes de la corrida caben en una pagina de 100). */
async function pendingInbox(api: Api, admin: string): Promise<CatalogReviewItemDto[]> {
  const result = await api.get(`${REVIEWS}?pageSize=100`, { token: admin });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  return CatalogReviewListDtoSchema.parse(envelope(result).data).items;
}

test.describe("E2E-08 · L13 · búsqueda", () => {
  test("E2E-08 · L13 · rama «buscar existente»: tolera tildes, mayúsculas y tipeos y devuelve el camino de cada resultado", async ({
    api,
    world,
  }) => {
    const { agentA, agentB } = await sessions(api, world);

    // Sin tildes ni mayúsculas: provincia, departamento y localidad, ordenados por parecido.
    const cordoba = await search(api, agentA, "cordoba");
    expect(cordoba.length).toBeGreaterThanOrEqual(2);
    const scores = cordoba.map((hit) => hit.similarity);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
    expect(cordoba.find((hit) => hit.kind === "province")?.path).toEqual(["Córdoba", "Argentina"]);
    expect(cordoba.find((hit) => hit.kind === "locality")?.path).toEqual([
      "Córdoba",
      "Capital",
      "Córdoba",
      "Argentina",
    ]);
    for (const hit of cordoba) expect(hit.reviewStatus).toBe("approved");

    // Varias palabras, sin tilde.
    const concepcion = await search(api, agentA, "concepcion del uruguay");
    expect(concepcion[0]).toMatchObject({
      kind: "locality",
      name: "Concepción del Uruguay",
      path: ["Concepción del Uruguay", "Uruguay", "Entre Ríos", "Argentina"],
    });

    // Con un tipeo (falta una letra) y con la letra cambiada.
    expect((await search(api, agentA, "concepcion del urugay"))[0]?.name).toBe(
      "Concepción del Uruguay",
    );
    const parana = await search(api, agentA, "PARANA", { kind: "locality" });
    expect(parana.map((hit) => hit.path)).toContainEqual([
      "Paraná",
      "Paraná",
      "Entre Ríos",
      "Argentina",
    ]);
    expect((await search(api, agentA, "paranna", { kind: "department" }))[0]?.name).toBe("Paraná");

    // El catalogo geografico es global: el agente de B ve lo mismo.
    expect((await search(api, agentB, "concepcion del uruguay"))[0]?.id).toBe(concepcion[0]?.id);

    // Entradas invalidas y sin sesion.
    const tooShort = await api.get("/api/v1/catalog/locations?q=a", { token: agentA });
    expectFail(tooShort, 422, "VALIDATION_ERROR");
    expectFail(await api.get("/api/v1/catalog/locations?q=cordoba"), 401, "UNAUTHORIZED");
  });
});

test.describe("E2E-08 · L13 · alta, uso inmediato y aislamiento de pendientes", () => {
  test("E2E-08 · L13 · crear nueva → pending_review, usable de inmediato, idempotente, y el tenantId del body se ignora", async ({
    api,
    world,
    db,
  }) => {
    const { A, B } = world.tenants;
    const { agentA, ownerA } = await sessions(api, world);
    const beforeB = await catalogFingerprint(db, B.id);
    const crespo = await locality(api, agentA, "alta");

    // La busqueda previa no lo encuentra (rama "No" de C).
    expect(await neighborhoodsIn(api, agentA, "Villa Alta Qa", crespo.name)).toEqual([]);

    // Alta: 201 y pending_review. Un `tenantId`/`createdByTenantId` del body se ignora: el creador sale de la sesion.
    const first = await propose(api, agentA, crespo.id, "Villa Alta Qa", {
      tenantId: B.id,
      createdByTenantId: B.id,
    });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const body = created(first);
    expect(body.neighborhood).toMatchObject({
      name: "Villa Alta Qa",
      reviewStatus: "pending_review",
      isOwn: true,
      locality: { id: crespo.id, name: "Crespo" },
    });
    const id = body.neighborhood.id;
    expect(JSON.stringify(first.body)).not.toContain("createdByTenantId");
    const row = await neighborhoodRow(db, id);
    expect(row).toMatchObject({
      reviewStatus: "pending_review",
      createdByTenantId: A.id,
      aliasOfId: null,
    });

    // Uso inmediato: aparece en la busqueda de SU creador y de otro usuario de su misma inmobiliaria.
    for (const token of [agentA, ownerA]) {
      const hits = await neighborhoodsIn(api, token, "Villa Alta Qa", crespo.name);
      expect(hits).toHaveLength(1);
      expect(hits[0]).toMatchObject({
        id,
        kind: "neighborhood",
        name: "Villa Alta Qa",
        reviewStatus: "pending_review",
        path: ["Villa Alta Qa", "Crespo", "Paraná", "Entre Ríos", "Argentina"],
      });
    }

    // Idempotente: repetir (incluso con otras mayusculas y sin tildes) devuelve el mismo, 200, sin crear.
    for (const again of ["Villa Alta Qa", "VILLA ALTA QA", "villa alta qa "]) {
      const repeat = await propose(api, ownerA, crespo.id, again);
      expect(repeat.status, again).toBe(200);
      expect(created(repeat).neighborhood.id).toBe(id);
    }
    expect(
      await db.count(`SELECT 1 FROM "Neighborhood" WHERE "localityId" = $1 AND "nameNorm" = $2`, [
        crespo.id,
        "villa alta qa",
      ]),
    ).toBe(1);

    // Validacion del alta: localidad inexistente y nombre invalido.
    expectFail(await propose(api, agentA, unknownId(), "Barrio Fantasma"), 422, "VALIDATION_ERROR");
    expectFail(await propose(api, agentA, crespo.id, "<b>x</b>"), 422, "VALIDATION_ERROR");
    expectFail(await propose(api, agentA, crespo.id, "x"), 422, "VALIDATION_ERROR");
    expectFail(
      await api.post("/api/v1/catalog/neighborhoods", {
        data: { localityId: crespo.id, name: "Sin Sesion" },
      }),
      401,
      "UNAUTHORIZED",
    );

    // B no cambio: ni barrios ni avisos suyos.
    expect(await catalogFingerprint(db, B.id)).toBe(beforeB);
  });

  test("E2E-08 · L13 · FUN-08 · SEC-01 · el pendiente de A es invisible para B y C, y B puede proponer el mismo nombre sin pistas", async ({
    api,
    world,
    db,
  }) => {
    const { A, B } = world.tenants;
    const { agentA, ownerB, agentB, ownerC } = await sessions(api, world);
    const crespo = await locality(api, agentA, "alta");

    const mine = created(await propose(api, agentA, crespo.id, "Barrio Reservado Qa"));
    const idA = mine.neighborhood.id;
    const rowA = await neighborhoodRow(db, idA);

    // B y C no lo ven ni por busqueda exacta ni aproximada, ni en los parecidos de un alta cercana.
    for (const token of [ownerB, agentB, ownerC]) {
      for (const q of ["Barrio Reservado Qa", "barrio reservado", "reservado qa", "Reservdo"]) {
        const hits = await neighborhoodsIn(api, token, q, crespo.name);
        expect(
          hits.map((hit) => hit.id),
          `busqueda "${q}"`,
        ).not.toContain(idA);
      }
    }

    // B propone el MISMO nombre: 201 (no 409), su propio pendiente, sin pista de que A lo tiene.
    const rejected = await propose(api, ownerB, crespo.id, "Barrio Reservado Qa");
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(201);
    const theirs = created(rejected);
    expect(theirs.neighborhood.id).not.toBe(idA);
    expect(theirs.neighborhood.isOwn).toBe(true);
    expect(theirs.similar.map((hit) => hit.id)).not.toContain(idA);
    for (const secret of [idA, A.id, A.slug, A.owner.email]) {
      expect(JSON.stringify(rejected.body)).not.toContain(secret);
    }
    // Y una propuesta cercana de B ("Barrio Reservado Qb") tampoco recibe a A entre los parecidos.
    const near = created(await propose(api, ownerB, crespo.id, "Barrio Reservado Qb"));
    expect(near.similar.map((hit) => hit.id)).not.toContain(idA);

    // Cada uno ve el suyo y solo el suyo.
    const exact = async (token: string) =>
      (await neighborhoodsIn(api, token, "Barrio Reservado Qa", crespo.name))
        .filter((hit) => hit.name === "Barrio Reservado Qa")
        .map((hit) => hit.id);
    expect(await exact(agentA)).toEqual([idA]);
    expect(await exact(agentB)).toEqual([theirs.neighborhood.id]);

    // Lo de A no cambio por lo de B; cada fila tiene a su creador.
    expect(await neighborhoodRow(db, idA)).toEqual(rowA);
    expect((await neighborhoodRow(db, theirs.neighborhood.id)).createdByTenantId).toBe(B.id);
  });

  test("E2E-08 · L13 · el aviso al superadmin: un admin_alert por alta (solo ids) y la bandeja lo muestra con el creador solo como slug", async ({
    api,
    world,
    db,
  }) => {
    const { A, B } = world.tenants;
    const { agentA, ownerA } = await sessions(api, world);
    const admin = await adminLogin(api, world, "alta");
    const crespo = await locality(api, agentA, "alta");
    const beforeB = await catalogFingerprint(db, B.id);

    const alta = await propose(api, agentA, crespo.id, "Barrio Aviso Qa");
    expect(alta.status).toBe(201);
    const id = created(alta).neighborhood.id;
    // Repetir el alta NO duplica el aviso (misma clave de idempotencia).
    expect((await propose(api, ownerA, crespo.id, "Barrio Aviso Qa")).status).toBe(200);

    const jobs = await alertJobs(db, id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      tenantId: A.id,
      idempotencyKey: `${A.id}:neighborhood:${id}:pending-review`,
      payload: { neighborhoodId: id, event: "neighborhood.pending_review" },
    });
    // El outbox solo guarda IDs y etiquetas: ninguna clave con forma de dato personal.
    expect(Object.keys(jobs[0]!.payload).sort()).toEqual(["event", "neighborhoodId"]);
    expect(JSON.stringify(jobs[0]!.payload)).not.toContain(A.owner.email);

    // El superadmin lo ve en la bandeja, con el creador SOLO como slug.
    const result = await api.get(`${REVIEWS}?pageSize=100`, { token: admin });
    expect(result.status).toBe(200);
    const list = CatalogReviewListDtoSchema.parse(envelope(result).data);
    const item = list.items.find((candidate) => candidate.neighborhood.id === id);
    expect(item).toBeDefined();
    expect(item).toMatchObject({
      createdByTenant: { slug: A.slug },
      neighborhood: { name: "Barrio Aviso Qa", reviewStatus: "pending_review", aliasOfId: null },
      path: ["Crespo", "Paraná", "Entre Ríos", "Argentina"],
    });
    expect(Object.keys(item!.createdByTenant ?? {})).toEqual(["slug"]);
    expect(list.total).toBeGreaterThanOrEqual(1);
    // Ningun id de tenant, usuario ni email en la bandeja (D20: el superadmin no lee datos de los tenants).
    for (const secret of [
      A.id,
      A.owner.id,
      A.agent!.id,
      A.owner.email,
      "createdByTenantId",
      "tenantId",
    ]) {
      expect(result.body && JSON.stringify(result.body)).not.toContain(secret);
    }
    // Auditoria del alta: del tenant creador, sin datos personales.
    const audit = await db.rows<{ tenantId: string | null; after: Record<string, unknown> }>(
      `SELECT "tenantId","after" FROM "AuditLog" WHERE "entityId" = $1 AND "action" = 'catalog.neighborhood.propose'`,
      [id],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]!.tenantId).toBe(A.id);
    expect(JSON.stringify(audit[0]!.after)).not.toContain(A.owner.email);

    expect(await catalogFingerprint(db, B.id)).toBe(beforeB);
  });
});

test.describe("E2E-08 · L13 · revisión del superadmin", () => {
  test("E2E-08 · L13 · aprobar: otro tenant lo ve como aprobado SIN pista del creador, el creador lo sigue viendo y aprobar de nuevo da 409", async ({
    api,
    world,
    db,
  }) => {
    const { A, B } = world.tenants;
    const { agentA, agentC } = await sessions(api, world);
    const admin = await adminLogin(api, world, "aprobar");
    const rafaela = await locality(api, agentA, "aprobar");
    const beforeB = await catalogFingerprint(db, B.id);

    const id = created(await propose(api, agentA, rafaela.id, "Barrio Aprobable Qa")).neighborhood
      .id;
    // Antes de aprobar C no lo ve.
    expect(await neighborhoodsIn(api, agentC, "Barrio Aprobable Qa", rafaela.name)).toEqual([]);

    // El superadmin lo ve (con el slug de A) y lo aprueba.
    const inbox = await pendingInbox(api, admin);
    expect(inbox.find((item) => item.neighborhood.id === id)?.createdByTenant).toEqual({
      slug: A.slug,
    });
    const approve = await api.post(adminAction(id, "approve"), { token: admin });
    expect(approve.status, JSON.stringify(approve.body)).toBe(200);
    expect(CatalogReviewResultDtoSchema.parse(envelope(approve).data).neighborhood).toMatchObject({
      id,
      reviewStatus: "approved",
      aliasOfId: null,
    });

    // En la base: aprobado y SIN creador (el id del tenant que lo propuso no puede quedar legible).
    expect(await neighborhoodRow(db, id)).toMatchObject({
      reviewStatus: "approved",
      createdByTenantId: null,
      aliasOfId: null,
    });

    // C (sin relacion con A) lo ve como aprobado y nada del DTO delata a A.
    const hitsC = await neighborhoodsIn(api, agentC, "Barrio Aprobable Qa", rafaela.name);
    expect(hitsC).toHaveLength(1);
    expect(hitsC[0]).toMatchObject({ id, reviewStatus: "approved" });
    expect(JSON.stringify(hitsC)).not.toContain(A.id);
    expect(JSON.stringify(hitsC)).not.toContain(A.slug);
    // Proponerlo desde C devuelve el aprobado existente (200) y NO crea ni avisa.
    const again = await propose(api, agentC, rafaela.id, "Barrio Aprobable Qa");
    expect(again.status).toBe(200);
    expect(created(again).neighborhood).toMatchObject({ id, isOwn: false });
    expect(await alertJobs(db, id)).toHaveLength(1);

    // A lo sigue viendo, ahora aprobado.
    const hitsA = await neighborhoodsIn(api, agentA, "Barrio Aprobable Qa", rafaela.name);
    expect(hitsA.map((hit) => [hit.id, hit.reviewStatus])).toEqual([[id, "approved"]]);

    // Ya no esta en la bandeja de pendientes; aprobar otra vez: 409 ALREADY_REVIEWED, sin cambios.
    expect((await pendingInbox(api, admin)).map((item) => item.neighborhood.id)).not.toContain(id);
    expectFail(
      await api.post(adminAction(id, "approve"), { token: admin }),
      409,
      "ALREADY_REVIEWED",
    );
    expect(await neighborhoodRow(db, id)).toMatchObject({
      reviewStatus: "approved",
      createdByTenantId: null,
    });

    // La auditoria del backoffice no lleva tenant, y B no cambio.
    const audit = await db.rows<{ tenantId: string | null }>(
      `SELECT "tenantId" FROM "AuditLog" WHERE "entityId" = $1 AND "action" = 'catalog.neighborhood.approve'`,
      [id],
    );
    expect(audit).toEqual([{ tenantId: null }]);
    expect(await catalogFingerprint(db, B.id)).toBe(beforeB);
  });

  test("E2E-08 · L13 · caso «Centro»: A, B y C lo proponen; se aprueba uno y se fusionan los otros, con alias y una sola búsqueda", async ({
    api,
    world,
    db,
  }) => {
    const { A, B, C } = world.tenants;
    const { agentA, ownerB, agentC } = await sessions(api, world);
    const admin = await adminLogin(api, world, "centro");
    const uruguay = await locality(api, agentA, "centro");

    // Las tres inmobiliarias proponen "Centro" (y B ademas "Microcentro"): cada una crea el suyo, sin 409.
    const idA = created(await propose(api, agentA, uruguay.id, "Centro")).neighborhood.id;
    const resB = await propose(api, ownerB, uruguay.id, "Centro");
    expect(resB.status, JSON.stringify(resB.body)).toBe(201);
    const idB = created(resB).neighborhood.id;
    const resC = await propose(api, agentC, uruguay.id, "Centro");
    expect(resC.status).toBe(201);
    const idC = created(resC).neighborhood.id;
    const idMicro = created(await propose(api, ownerB, uruguay.id, "Microcentro")).neighborhood.id;
    expect(new Set([idA, idB, idC]).size).toBe(3);

    // Antes de revisar, cada uno ve SOLO el suyo.
    for (const [token, own] of [
      [agentA, idA],
      [ownerB, idB],
      [agentC, idC],
    ] as const) {
      const hits = await neighborhoodsIn(api, token, "centro", uruguay.name);
      expect(hits.map((hit) => hit.id)).toContain(own);
      expect(hits.map((hit) => hit.id).filter((hid) => [idA, idB, idC].includes(hid))).toEqual([
        own,
      ]);
    }

    // La bandeja trae los tres, cada uno con el slug de su creador.
    const inbox = await pendingInbox(api, admin);
    const slugOf = (id: string) =>
      inbox.find((item) => item.neighborhood.id === id)?.createdByTenant?.slug;
    expect([slugOf(idA), slugOf(idB), slugOf(idC)]).toEqual([A.slug, B.slug, C.slug]);

    // Aprueba el de A y fusiona los otros dos (y Microcentro) hacia el: sin 409.
    expect((await api.post(adminAction(idA, "approve"), { token: admin })).status).toBe(200);
    for (const source of [idB, idC]) {
      const merge = await api.post(adminAction(source, "merge"), {
        token: admin,
        data: { targetId: idA },
      });
      expect(merge.status, JSON.stringify(merge.body)).toBe(200);
      expect(MergeCatalogItemsResponseSchema.parse(envelope(merge).data)).toEqual({
        targetId: idA,
        aliasId: source,
        // Todavia no hay tablas que referencien barrios (Property llega en M3).
        reassigned: {},
      });
    }
    const micro = await api.post(adminAction(idMicro, "merge"), {
      token: admin,
      data: { targetId: idA },
    });
    expect(micro.status, JSON.stringify(micro.body)).toBe(200);

    // En la base: alias aprobados del destino, sin creador. El destino sin alias.
    for (const source of [idB, idC, idMicro]) {
      expect(await neighborhoodRow(db, source)).toMatchObject({
        reviewStatus: "approved",
        aliasOfId: idA,
        createdByTenantId: null,
      });
    }
    expect(await neighborhoodRow(db, idA)).toMatchObject({
      reviewStatus: "approved",
      aliasOfId: null,
      createdByTenantId: null,
    });

    // La bandeja ya no los tiene.
    const left = (await pendingInbox(api, admin)).map((item) => item.neighborhood.id);
    for (const id of [idA, idB, idC, idMicro]) expect(left).not.toContain(id);

    // "centro" desde CUALQUIERA devuelve UN resultado (el destino), aprobado y sin alias.
    for (const token of [agentA, ownerB, agentC]) {
      const hits = await neighborhoodsIn(api, token, "centro", uruguay.name);
      const centros = hits.filter((hit) => hit.name === "Centro");
      expect(centros).toHaveLength(1);
      expect(centros[0]).toMatchObject({ id: idA, reviewStatus: "approved" });
      expect(centros[0]?.matchedAlias).toBeUndefined();
      // Ninguno de los ids de los alias aparece como resultado propio.
      for (const gone of [idB, idC, idMicro]) expect(hits.map((hit) => hit.id)).not.toContain(gone);
    }

    // La busqueda por el nombre VIEJO de un alias apunta al destino y dice por cual nombre coincidio.
    for (const token of [agentA, ownerB, agentC]) {
      const hits = await neighborhoodsIn(api, token, "microcentro", uruguay.name);
      expect(hits[0]).toMatchObject({ id: idA, name: "Centro", matchedAlias: "Microcentro" });
      expect(hits.filter((hit) => hit.id === idA)).toHaveLength(1);
    }

    // Ni A ni B ni C pueden volver a crear un duplicado: proponer "Centro" devuelve el existente.
    const retry = await propose(api, agentC, uruguay.id, "Centro");
    expect(retry.status).toBe(200);
    expect(created(retry).neighborhood.id).toBe(idA);
    // (Lo que NO se prueba aca: que una publicacion de B o C quede en el barrio destino. Es M3.)
    expect(B.id).not.toBe(C.id);
  });

  test("E2E-08 · L13 · fusionar: destino pendiente, de otra localidad, alias o inexistente, y reintentos, dan el error correcto y no cambian nada", async ({
    api,
    world,
    db,
  }) => {
    const { agentA } = await sessions(api, world);
    const admin = await adminLogin(api, world, "fusion");
    const gualeguaychu = await locality(api, agentA, "fusion");
    const victoria = await locality(api, agentA, "fusionOtra");

    const make = async (localityId: string, name: string) =>
      created(await propose(api, agentA, localityId, name)).neighborhood.id;
    const p1 = await make(gualeguaychu.id, "Barrio Uno Qa");
    const p2 = await make(gualeguaychu.id, "Barrio Dos Qa");
    const p3 = await make(gualeguaychu.id, "Barrio Tres Qa");
    const otra = await make(victoria.id, "Barrio Lejano Qa");
    expect((await api.post(adminAction(otra, "approve"), { token: admin })).status).toBe(200);

    const merge = (source: string, targetId: string) =>
      api.post(adminAction(source, "merge"), { token: admin, data: { targetId } });
    const unchanged = async (id: string) =>
      expect(await neighborhoodRow(db, id)).toMatchObject({
        reviewStatus: "pending_review",
        aliasOfId: null,
        createdByTenantId: world.tenants.A.id,
      });

    // Destino todavia pendiente: 409 MERGE_CONFLICT.
    expectFail(await merge(p2, p1), 409, "MERGE_CONFLICT");
    // Destino de otra localidad: 409 MERGE_CONFLICT.
    expectFail(await merge(p2, otra), 409, "MERGE_CONFLICT");
    // Consigo mismo y destino inexistente: 422. Origen inexistente o no UUID: 404.
    expectFail(await merge(p2, p2), 422, "VALIDATION_ERROR");
    expectFail(await merge(p2, unknownId()), 422, "VALIDATION_ERROR");
    expectFail(await merge(unknownId(), p1), 404);
    expectFail(await api.post(adminAction("no-es-uuid", "merge"), { token: admin }), 404);
    await unchanged(p2);

    // Con el destino aprobado, la fusion entra; repetirla es 409 ALREADY_REVIEWED (ya es alias).
    expect((await api.post(adminAction(p1, "approve"), { token: admin })).status).toBe(200);
    expect((await merge(p2, p1)).status).toBe(200);
    expectFail(await merge(p2, p1), 409, "ALREADY_REVIEWED");
    expectFail(
      await api.post(adminAction(p2, "approve"), { token: admin }),
      409,
      "ALREADY_REVIEWED",
    );
    // Un alias no sirve de destino: hay que fusionar con el barrio al que apunta.
    expectFail(await merge(p3, p2), 409, "MERGE_CONFLICT");
    await unchanged(p3);
    expect((await merge(p3, p1)).status).toBe(200);

    // La busqueda por el nombre viejo de cada alias apunta al destino.
    for (const [q, alias] of [
      ["Barrio Dos Qa", "Barrio Dos Qa"],
      ["barrio tres", "Barrio Tres Qa"],
    ] as const) {
      const hits = await neighborhoodsIn(api, agentA, q, gualeguaychu.name);
      expect(hits[0]).toMatchObject({ id: p1, matchedAlias: alias });
    }
  });

  test("E2E-08 · L13 · rama «corregir»: cambia el nombre, sigue pendiente, conflicta con un aprobado y luego se puede aprobar", async ({
    api,
    world,
    db,
  }) => {
    const { A, B } = world.tenants;
    const { agentA, ownerB } = await sessions(api, world);
    const admin = await adminLogin(api, world, "corregir");
    const obera = await locality(api, agentA, "corregir");
    const beforeB = await catalogFingerprint(db, B.id);

    const existing = created(await propose(api, agentA, obera.id, "Barrio Qa Existente"));
    expect(
      (await api.post(adminAction(existing.neighborhood.id, "approve"), { token: admin })).status,
    ).toBe(200);
    const idBad = created(await propose(api, agentA, obera.id, "Barrio Qa Mal Escrito"))
      .neighborhood.id;

    // Corregir: nuevo nombre, sigue pendiente, mismo creador; A lo busca por el nombre corregido.
    const fix = await api.post(adminAction(idBad, "correct"), {
      token: admin,
      data: { name: "Barrio Qa Corregido" },
    });
    expect(fix.status, JSON.stringify(fix.body)).toBe(200);
    expect(CatalogReviewResultDtoSchema.parse(envelope(fix).data).neighborhood).toMatchObject({
      id: idBad,
      name: "Barrio Qa Corregido",
      reviewStatus: "pending_review",
    });
    expect(await neighborhoodRow(db, idBad)).toMatchObject({
      name: "Barrio Qa Corregido",
      reviewStatus: "pending_review",
      createdByTenantId: A.id,
    });
    const found = await neighborhoodsIn(api, agentA, "Barrio Qa Corregido", obera.name);
    expect(found[0]).toMatchObject({ id: idBad, reviewStatus: "pending_review" });
    // B sigue sin verlo (corregir no lo publica).
    expect(
      (await neighborhoodsIn(api, ownerB, "Barrio Qa Corregido", obera.name)).map((hit) => hit.id),
    ).not.toContain(idBad);

    // Corregir hacia el nombre de un aprobado (otras mayusculas): 409 MERGE_CONFLICT y no cambia.
    expectFail(
      await api.post(adminAction(idBad, "correct"), {
        token: admin,
        data: { name: "barrio QA existente" },
      }),
      409,
      "MERGE_CONFLICT",
    );
    expect((await neighborhoodRow(db, idBad)).name).toBe("Barrio Qa Corregido");
    // Nombre invalido: 422. Un aprobado ya no se corrige.
    expectFail(
      await api.post(adminAction(idBad, "correct"), { token: admin, data: { name: "x" } }),
      422,
      "VALIDATION_ERROR",
    );
    expectFail(
      await api.post(adminAction(existing.neighborhood.id, "correct"), {
        token: admin,
        data: { name: "Otro Nombre Qa" },
      }),
      409,
      "ALREADY_REVIEWED",
    );

    // Y despues se puede aprobar.
    expect((await api.post(adminAction(idBad, "approve"), { token: admin })).status).toBe(200);
    expect(await neighborhoodRow(db, idBad)).toMatchObject({
      reviewStatus: "approved",
      createdByTenantId: null,
    });
    expect(await catalogFingerprint(db, B.id)).toBe(beforeB);
  });
});

test.describe("E2E-08 · L13 · roles y sesión", () => {
  test("E2E-08 · L13 · SEC-04 · owner, admin y agent de cualquier tenant dan 403 en admin/catalog/*; sin token o con token inventado, 401; y nada cambia", async ({
    api,
    world,
    db,
  }) => {
    const { A, B, C } = world.tenants;
    const { agentA, ownerA } = await sessions(api, world);
    const villaguay = await locality(api, agentA, "roles");
    const pending = created(await propose(api, ownerA, villaguay.id, "Barrio Roles Qa"))
      .neighborhood.id;
    const before = await neighborhoodRow(db, pending);

    const people = [
      ...[A.owner, A.admin!, A.agent!, B.owner, B.admin!, B.agent!, C.owner, C.admin!, C.agent!],
    ];
    const calls: Array<[string, string, unknown?]> = [
      ["GET", REVIEWS],
      ["POST", adminAction(pending, "approve")],
      ["POST", adminAction(pending, "correct"), { name: "Cambiado Por Un Tenant" }],
      ["POST", adminAction(pending, "merge"), { targetId: unknownId() }],
    ];
    for (const person of people) {
      const token = await loginAs(api, world, person);
      for (const [method, path, data] of calls) {
        const result = await api.call(method, path, { token, data });
        expectFail(result, 403);
        expect(JSON.stringify(result.body), `${person.email} ${method} ${path}`).not.toContain(
          "Barrio Roles Qa",
        );
      }
    }
    for (const [method, path, data] of calls) {
      expectFail(await api.call(method, path, { data }), 401, "UNAUTHORIZED");
      expectFail(await api.call(method, path, { token: "token-inventado", data }), 401);
    }
    // El token del superadmin tampoco sirve en el panel: el alta de barrios es de los tenants (audiencia).
    const admin = await adminLogin(api, world, "roles");
    expectFail(await propose(api, admin, villaguay.id, "Barrio Del Superadmin"), 403);

    expect(await neighborhoodRow(db, pending)).toEqual(before);
  });
});
