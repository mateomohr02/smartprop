import { randomUUID } from "node:crypto";
import {
  ManagedPropertyListDtoSchema,
  PersonDtoSchema,
  PersonDuplicateFailSchema,
  PersonListDtoSchema,
  PropertyOwnersDtoSchema,
  cbuCheckDigits,
  type PersonDto,
} from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PEOPLE_CREATES_PER_AGENT_PER_HOUR } from "../../src/modules/people/index.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import {
  prepareInventoryWorld,
  UUID_NOT_FOUND,
  type InventoryWorld,
} from "../../test-utils/inventory-fixtures.js";

/**
 * Modulo `people` (GM2-04, D47): personas, roles, «convertir contacto», titulares del inmueble e inmuebles administrados. Postgres
 * real con RLS y dos tenants (A y B). Cubre L14-01..05 y L14-18, SEC-29 (parcial: permisos por rol de estas rutas), SEC-30
 * (ningun dato personal en `AuditLog`), SEC-38 (CBU) y FUN-33 (titulares). El aislamiento generico (SEC-01) lo repite la suite de
 * `test/isolation` con los casos de `management-cases.ts`.
 */

/** CBU valido (22 digitos con sus dos digitos verificadores) a partir de la cuenta. */
function validCbu(account: string): string {
  const data20 = `0170099${account.padStart(13, "0")}`;
  const { branch, account: accountDigit } = cbuCheckDigits(data20);
  return `${data20.slice(0, 7)}${branch}${data20.slice(7)}${accountDigit}`;
}

const CBU = validCbu("1234567890123");
const CBU_2 = validCbu("9876543210987");
const CUIT = "20123456786";
const PEOPLE = "/api/v1/management/people";
const PROPERTIES = "/api/v1/management/properties";

describe("gestion · personas y titulares (GM2-04)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  let app: ReturnType<AuthHarness["build"]>["app"];
  let seeded: {
    people: Set<string>;
    properties: Set<string>;
    owners: number;
    peopleA: number;
    managedA: number;
  };

  beforeAll(async () => {
    h = await startAuthHarness();
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    w = await prepareInventoryWorld(h);
    ({ app } = h.build());
    // La siembra comun deja personas, titulares y un contrato activo en A y B: las aserciones de conteo parten de esta base.
    seeded = {
      people: new Set((await rows<{ id: string }>(`SELECT "id" FROM "Person"`)).map((r) => r.id)),
      properties: new Set(
        (
          await rows<{ propertyId: string }>(`SELECT DISTINCT "propertyId" FROM "PropertyOwner"`)
        ).map((r) => r.propertyId),
      ),
      owners: (await rows(`SELECT 1 FROM "PropertyOwner"`)).length,
      peopleA: (await rows(`SELECT 1 FROM "Person" WHERE "tenantId" = $1`, [h.seed.a.id])).length,
      managedA: (
        await rows(`SELECT DISTINCT "propertyId" FROM "PropertyOwner" WHERE "tenantId" = $1`, [
          h.seed.a.id,
        ])
      ).length,
    };
    for (const tenant of ["a", "b"] as const) {
      await h.migrator.query(
        `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source") VALUES ($1,'management',true,'addon')`,
        [h.seed[tenant].id],
      );
    }
  });

  type As = "ownerA" | "adminA" | "agentA" | "ownerB";
  const get = (as: As, url: string) => request(app).get(url).set(w.as(as));
  const post = (as: As, url: string, body: object = {}) =>
    request(app).post(url).set(w.as(as)).send(body);
  const put = (as: As, url: string, body: object = {}) =>
    request(app).put(url).set(w.as(as)).send(body);

  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await h.migrator.query(sql, params)).rows as T[];

  /** Alta por la API; devuelve el DTO. */
  async function createPerson(
    as: As,
    body: Record<string, unknown>,
  ): Promise<PersonDto & Record<string, unknown>> {
    const res = await post(as, PEOPLE, { kind: "natural", roles: ["lessee"], ...body }).expect(201);
    return res.body.data;
  }

  const newProperty = (as: "ownerA" | "ownerB" = "ownerA") => w.createProperty(as);

  // -----------------------------------------------------------------------------------------------------------------------
  describe("feature, sesion y permisos por rol (SEC-29 parcial)", () => {
    it("sin la feature `management`: 403 FEATURE_NOT_AVAILABLE en todas las rutas y no se crea nada", async () => {
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "featureKey" = 'management'`);
      const property = await newProperty();
      const person = await rows<{ id: string }>(
        `INSERT INTO "Person" ("tenantId","kind","name","roles") VALUES ($1,'natural','Preexistente','{lessee}') RETURNING "id"`,
        [h.seed.a.id],
      );
      const personId = person[0]!.id;
      const calls = [
        get("ownerA", PEOPLE),
        post("ownerA", PEOPLE, { kind: "natural", name: "Nueva", roles: ["lessee"] }),
        get("ownerA", `${PEOPLE}/${personId}`),
        put("ownerA", `${PEOPLE}/${personId}`, { name: "Otra" }),
        post("ownerA", `${PEOPLE}/${personId}/archive`),
        post("ownerA", `${PEOPLE}/${personId}/unarchive`),
        post("ownerA", `${PEOPLE}/from-contact/${randomUUID()}`, { roles: ["lessee"] }),
        get("ownerA", `${PROPERTIES}/managed`),
        get("ownerA", `${PROPERTIES}/${property}/owners`),
        put("ownerA", `${PROPERTIES}/${property}/owners`, {
          owners: [{ personId, shareBp: 10000 }],
        }),
      ];
      for (const call of calls) {
        const res = await call.expect(403);
        expect(res.body.code).toBe("FEATURE_NOT_AVAILABLE");
      }
      expect(
        await rows(`SELECT 1 FROM "Person" WHERE "tenantId" = $1`, [h.seed.a.id]),
      ).toHaveLength(seeded.peopleA + 1);
      expect(await rows(`SELECT 1 FROM "PropertyOwner"`)).toHaveLength(seeded.owners);
    });

    it("sin sesion: 401 en todas las rutas", async () => {
      const id = randomUUID();
      await request(app).get(PEOPLE).expect(401);
      await request(app).post(PEOPLE).send({}).expect(401);
      await request(app).get(`${PEOPLE}/${id}`).expect(401);
      await request(app).put(`${PEOPLE}/${id}`).send({}).expect(401);
      await request(app).post(`${PEOPLE}/${id}/archive`).expect(401);
      await request(app).get(`${PROPERTIES}/managed`).expect(401);
      await request(app).put(`${PROPERTIES}/${id}/owners`).send({}).expect(401);
    });

    it("el agente: lee, crea y edita personas; NO archiva, no convierte contactos ni reemplaza titulares (403 FORBIDDEN)", async () => {
      const person = await createPerson("agentA", { name: "Creada por el agente" });
      const property = await newProperty();
      await get("agentA", PEOPLE).expect(200);
      await get("agentA", `${PEOPLE}/${person.id}`).expect(200);
      await put("agentA", `${PEOPLE}/${person.id}`, { name: "Editada por el agente" }).expect(200);
      await get("agentA", `${PROPERTIES}/managed`).expect(200);
      await get("agentA", `${PROPERTIES}/${property}/owners`).expect(200);

      const denied = [
        post("agentA", `${PEOPLE}/${person.id}/archive`),
        post("agentA", `${PEOPLE}/${person.id}/unarchive`),
        post("agentA", `${PEOPLE}/from-contact/${randomUUID()}`, { roles: ["lessee"] }),
        put("agentA", `${PROPERTIES}/${property}/owners`, {
          owners: [{ personId: person.id, shareBp: 10000 }],
        }),
      ];
      for (const call of denied) expect((await call.expect(403)).body.code).toBe("FORBIDDEN");
      // Nada cambio por los rechazos.
      expect(
        await rows(`SELECT "archivedAt", "roles" FROM "Person" WHERE "id" = $1`, [person.id]),
      ).toEqual([{ archivedAt: null, roles: ["lessee"] }]);
      expect(await rows(`SELECT 1 FROM "PropertyOwner"`)).toHaveLength(seeded.owners);
    });

    it("owner y admin hacen todo lo de gestion de personas", async () => {
      const contact = (
        await rows<{ id: string }>(
          `INSERT INTO "Contact" ("tenantId","name","emailNorm") VALUES ($1,'Contacto Admin','admin-contacto@example.com') RETURNING "id"`,
          [h.seed.a.id],
        )
      )[0]!.id;
      const property = await newProperty();
      for (const as of ["ownerA", "adminA"] as const) {
        const person = await createPerson(as, { name: `Persona de ${as}`, roles: ["owner"] });
        await post(as, `${PEOPLE}/${person.id}/archive`).expect(200);
        await post(as, `${PEOPLE}/${person.id}/unarchive`).expect(200);
        await post(as, `${PEOPLE}/from-contact/${contact}`, { roles: ["lessee"] }).expect(201);
        await put(as, `${PROPERTIES}/${property}/owners`, {
          owners: [{ personId: person.id, shareBp: 10000 }],
        }).expect(200);
      }
    });
  });

  // -----------------------------------------------------------------------------------------------------------------------
  describe("alta, detalle y datos sensibles (SEC-38, L14-03)", () => {
    it("alta valida: 201 con el DTO del contrato, datos normalizados y AuditLog sin datos personales", async () => {
      const res = await post("ownerA", PEOPLE, {
        kind: "natural",
        name: "  Marta Gómez  ",
        roles: ["lessee"],
        documentType: "dni",
        documentNumber: "30.111.222",
        email: "Marta.Gomez@Example.com",
        phone: "+54 9 343 412-3456",
        address: "Calle Falsa 123",
        cbu: CBU,
        cbuAlias: "marta.alias.uno",
      }).expect(201);
      const dto = PersonDtoSchema.parse(res.body.data);
      expect(dto).toMatchObject({
        name: "Marta Gómez",
        documentType: "dni",
        documentNumber: "30111222",
        email: "marta.gomez@example.com",
        phone: "+5493434123456",
        address: "Calle Falsa 123",
        cbu: CBU,
        cbuAlias: "marta.alias.uno",
        contactId: null,
        archivedAt: null,
        anonymizedAt: null,
      });
      expect(JSON.stringify(res.body)).not.toContain(h.seed.a.id);
      expect(res.body.data).not.toHaveProperty("tenantId");
      expect(res.body.data).not.toHaveProperty("nameNorm");
      expect(res.body.data).not.toHaveProperty("emailNorm");

      const audits = await rows(
        `SELECT * FROM "AuditLog" WHERE "action" LIKE 'management.person.%'`,
      );
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        tenantId: h.seed.a.id,
        userId: h.seed.a.ownerId,
        entity: "Person",
        entityId: dto.id,
        action: "management.person.created",
      });
      const dump = JSON.stringify(audits);
      for (const secret of [
        "Marta",
        "Gómez",
        "30111222",
        "30.111.222",
        "example.com",
        "5493434",
        CBU,
        "alias.uno",
        "Falsa",
      ]) {
        expect(dump, secret).not.toContain(secret);
      }
    });

    it("el tenant sale solo de la sesion: el tenantId del body se ignora", async () => {
      const res = await post("ownerA", PEOPLE, {
        kind: "natural",
        name: "Con tenant inyectado",
        roles: ["lessee"],
        tenantId: h.seed.b.id,
      }).expect(201);
      const [row] = await rows(`SELECT "tenantId" FROM "Person" WHERE "id" = $1`, [
        res.body.data.id,
      ]);
      expect(row).toEqual({ tenantId: h.seed.a.id });
    });

    it("rechaza lo invalido con 422 VALIDATION_ERROR: DNI, CUIT y CBU con digito verificador malo, alias, roles", async () => {
      const bad = [
        { documentType: "dni", documentNumber: "123" },
        { documentType: "cuit", documentNumber: "20123456787" },
        { documentType: "dni" },
        { cbu: "0170099000000000000000" },
        { cbu: CBU.slice(0, 21) },
        { cbuAlias: "a" },
        { roles: [] },
        { roles: ["owner", "owner"] },
        { kind: "otra" },
        { phone: "no es un telefono" },
      ];
      for (const extra of bad) {
        const res = await post("ownerA", PEOPLE, {
          kind: "natural",
          name: "Invalida",
          roles: ["lessee"],
          ...extra,
        }).expect(422);
        expect(res.body.code, JSON.stringify(extra)).toBe("VALIDATION_ERROR");
      }
      expect(await rows(`SELECT 1 FROM "Person"`)).toHaveLength(seeded.people.size);
    });

    it("SEC-38 · el agente NO ve CBU ni alias (campos ausentes) y no puede cargarlos ni editarlos (403)", async () => {
      const person = await createPerson("ownerA", {
        name: "Con CBU",
        documentType: "dni",
        documentNumber: "30111222",
        cbu: CBU,
        cbuAlias: "alias.privado.1",
      });

      // Detalle: el agente no recibe las claves; el documento va enmascarado.
      const detail = await get("agentA", `${PEOPLE}/${person.id}`).expect(200);
      PersonDtoSchema.parse(detail.body.data);
      expect(detail.body.data).not.toHaveProperty("cbu");
      expect(detail.body.data).not.toHaveProperty("cbuAlias");
      expect(detail.body.data.documentNumber).toBe("••••1222");
      expect(JSON.stringify(detail.body)).not.toContain(CBU);
      expect(JSON.stringify(detail.body)).not.toContain("alias.privado.1");

      // Lista: tampoco `cbuMasked`.
      const list = await get("agentA", `${PEOPLE}?pageSize=100`).expect(200);
      PersonListDtoSchema.parse(list.body.data);
      for (const item of list.body.data.items) expect(item).not.toHaveProperty("cbuMasked");
      expect(JSON.stringify(list.body)).not.toContain(CBU);

      // Alta y edicion con campos financieros: 403 aunque el valor sea nulo, y nada cambia.
      for (const financial of [{ cbu: CBU_2 }, { cbuAlias: "alias.nuevo.1" }, { cbu: null }]) {
        if (financial.cbu !== null) {
          await post("agentA", PEOPLE, {
            kind: "natural",
            name: "X",
            roles: ["lessee"],
            ...financial,
          }).expect(403);
        }
        const edit = await put("agentA", `${PEOPLE}/${person.id}`, {
          name: "Cambio",
          ...financial,
        }).expect(403);
        expect(edit.body.code).toBe("FORBIDDEN");
      }
      const [row] = await rows(`SELECT "name", "cbu", "cbuAlias" FROM "Person" WHERE "id" = $1`, [
        person.id,
      ]);
      expect(row).toEqual({ name: "Con CBU", cbu: CBU, cbuAlias: "alias.privado.1" });
      expect(await rows(`SELECT 1 FROM "Person"`)).toHaveLength(seeded.people.size + 1);
    });

    it("SEC-38 · owner y admin: la lista devuelve el CBU y el documento enmascarados y el detalle los devuelve completos", async () => {
      const person = await createPerson("ownerA", {
        name: "Con CBU",
        documentType: "cuit",
        documentNumber: "20-12345678-6",
        cbu: CBU,
        cbuAlias: "alias.privado.1",
      });
      for (const as of ["ownerA", "adminA"] as const) {
        const list = await get(as, `${PEOPLE}?pageSize=100`).expect(200);
        PersonListDtoSchema.parse(list.body.data);
        expect(list.body.data.items.find((p: { id: string }) => p.id === person.id)).toMatchObject({
          id: person.id,
          documentNumberMasked: "••••6786",
          cbuMasked: `••••${CBU.slice(-4)}`,
        });
        expect(JSON.stringify(list.body)).not.toContain(CBU);
        expect(JSON.stringify(list.body)).not.toContain(CUIT);
        const detail = await get(as, `${PEOPLE}/${person.id}`).expect(200);
        expect(detail.body.data).toMatchObject({
          documentNumber: CUIT,
          cbu: CBU,
          cbuAlias: "alias.privado.1",
        });
      }
    });

    it("el agente carga una persona con documento sin CBU: queda guardada y la respuesta enmascara el documento", async () => {
      const res = await post("agentA", PEOPLE, {
        kind: "natural",
        name: "Cargada por agente",
        roles: ["lessee"],
        documentType: "dni",
        documentNumber: "28111222",
      }).expect(201);
      expect(res.body.data.documentNumber).toBe("••••1222");
      const [row] = await rows(`SELECT "documentNumber", "cbu" FROM "Person" WHERE "id" = $1`, [
        res.body.data.id,
      ]);
      expect(row).toEqual({ documentNumber: "28111222", cbu: null });
    });
  });

  // -----------------------------------------------------------------------------------------------------------------------
  describe("duplicados por documento (L14-04)", () => {
    it("alta con un documento ya cargado: 409 PERSON_DUPLICATE con el id de la existente y no se crea otra", async () => {
      const first = await createPerson("ownerA", {
        name: "Primera",
        documentType: "dni",
        documentNumber: "30111222",
      });
      const res = await post("ownerA", PEOPLE, {
        kind: "natural",
        name: "Segunda",
        roles: ["lessee"],
        documentType: "dni",
        documentNumber: "30.111.222",
      }).expect(409);
      expect(PersonDuplicateFailSchema.parse(res.body)).toMatchObject({
        code: "PERSON_DUPLICATE",
        existingId: first.id,
      });
      // El mensaje no repite el documento ni el nombre.
      expect(JSON.stringify(res.body)).not.toContain("30111222");
      expect(
        await rows(`SELECT 1 FROM "Person" WHERE "tenantId" = $1`, [h.seed.a.id]),
      ).toHaveLength(seeded.peopleA + 1);
    });

    it("el mismo numero con otro tipo de documento no es duplicado", async () => {
      await createPerson("ownerA", {
        name: "Uno",
        documentType: "dni",
        documentNumber: "30111222",
      });
      await createPerson("ownerA", {
        name: "Dos",
        documentType: "other",
        documentNumber: "30111222",
      });
    });

    it("la deduplicacion es por tenant: B puede cargar el mismo documento que A", async () => {
      await createPerson("ownerA", {
        name: "En A",
        documentType: "dni",
        documentNumber: "30111222",
      });
      await createPerson("ownerB", {
        name: "En B",
        documentType: "dni",
        documentNumber: "30111222",
      });
    });

    it("editar el documento a uno que ya tiene otra persona: 409 con el existingId, sin cambios y sin romper la transaccion", async () => {
      const owner = await createPerson("ownerA", {
        name: "Titular del DNI",
        documentType: "dni",
        documentNumber: "30111222",
      });
      const other = await createPerson("ownerA", {
        name: "Otra",
        documentType: "dni",
        documentNumber: "28999888",
      });
      const res = await put("ownerA", `${PEOPLE}/${other.id}`, {
        name: "Nombre nuevo",
        documentType: "dni",
        documentNumber: "30111222",
      }).expect(409);
      expect(res.body).toMatchObject({ code: "PERSON_DUPLICATE", existingId: owner.id });
      const [row] = await rows(`SELECT "name", "documentNumber" FROM "Person" WHERE "id" = $1`, [
        other.id,
      ]);
      expect(row).toEqual({ name: "Otra", documentNumber: "28999888" });
      // Reenviar su propio documento no es un duplicado.
      await put("ownerA", `${PEOPLE}/${other.id}`, {
        documentType: "dni",
        documentNumber: "28.999.888",
        name: "Misma",
      }).expect(200);
    });
  });

  // -----------------------------------------------------------------------------------------------------------------------
  describe("el agente no enumera documentos (O-25, ampliacion de D48, SEC-38)", () => {
    it("alta del agente con un documento ya cargado: 409 PERSON_DUPLICATE SIN existingId ni id de la existente", async () => {
      const first = await createPerson("ownerA", {
        name: "Titular del DNI",
        documentType: "dni",
        documentNumber: "30111222",
      });
      const res = await post("agentA", PEOPLE, {
        kind: "natural",
        name: "Prueba del agente",
        roles: ["lessee"],
        documentType: "dni",
        documentNumber: "30111222",
      }).expect(409);
      expect(res.body.code).toBe("PERSON_DUPLICATE");
      expect(Object.keys(res.body)).not.toContain("existingId");
      expect(res.text).not.toContain(first.id);
      expect(res.text).not.toContain("30111222");
      // Control: owner y admin SI reciben el existingId.
      for (const as of ["ownerA", "adminA"] as const) {
        const manager = await post(as, PEOPLE, {
          kind: "natural",
          name: "Prueba del titular",
          roles: ["lessee"],
          documentType: "dni",
          documentNumber: "30111222",
        }).expect(409);
        expect(manager.body.existingId, as).toBe(first.id);
      }
    });

    it("el agente no cambia el tipo ni el numero de documento (403, tambien con null) y la persona no cambia; el resto si", async () => {
      const person = await createPerson("ownerA", {
        name: "Con documento",
        documentType: "dni",
        documentNumber: "30111222",
      });
      const other = await createPerson("ownerA", {
        name: "Otra con documento",
        documentType: "dni",
        documentNumber: "28999888",
      });
      // Con el schema de `packages/shared` el tipo y el numero van juntos (o ambos `null`).
      const bodies = [
        { documentType: "dni", documentNumber: "28999888", name: "Con documento" },
        { documentType: "other", documentNumber: "30111222" },
        { documentType: null, documentNumber: null },
      ];
      for (const body of bodies) {
        const res = await put("agentA", `${PEOPLE}/${person.id}`, body);
        expect(res.status, JSON.stringify(body)).toBe(403);
        expect(res.text).not.toContain(other.id);
      }
      const [row] = await rows(
        `SELECT "name", "documentType", "documentNumber" FROM "Person" WHERE "id" = $1`,
        [person.id],
      );
      expect(row).toEqual({
        name: "Con documento",
        documentType: "dni",
        documentNumber: "30111222",
      });
      await put("agentA", `${PEOPLE}/${person.id}`, { name: "Nombre editado" }).expect(200);
      // Control: el owner SI cambia el documento (y recibe el 409 con existingId si choca).
      await put("ownerA", `${PEOPLE}/${person.id}`, {
        documentType: "dni",
        documentNumber: "30111223",
      }).expect(200);
    });

    it("el agente puede dar de alta 30 personas por hora; la 31 da 429 con Retry-After; owner y admin no tienen tope", async () => {
      for (let i = 0; i < PEOPLE_CREATES_PER_AGENT_PER_HOUR; i += 1) {
        await post("agentA", PEOPLE, {
          kind: "natural",
          name: `Alta ${i}`,
          roles: ["lessee"],
        }).expect(201);
      }
      const blocked = await post("agentA", PEOPLE, {
        kind: "natural",
        name: "Alta de mas",
        roles: ["lessee"],
      }).expect(429);
      expect(blocked.body.code).toBe("RATE_LIMITED");
      expect(Number(blocked.headers["retry-after"])).toBeGreaterThanOrEqual(1);
      // El tope es por usuario: el owner de A sigue pudiendo.
      await createPerson("ownerA", { name: "Del owner" });
    });
  });

  // -----------------------------------------------------------------------------------------------------------------------
  describe("edicion, roles y archivo", () => {
    it("edicion parcial: cambia solo lo enviado, `null` vacia, y el AuditLog guarda SOLO los nombres de los campos", async () => {
      const person = await createPerson("ownerA", {
        name: "Original",
        email: "orig@example.com",
        address: "Domicilio original",
        cbu: CBU,
      });
      const res = await put("adminA", `${PEOPLE}/${person.id}`, {
        name: "Cambiada",
        address: null,
        cbu: CBU_2,
      }).expect(200);
      expect(PersonDtoSchema.parse(res.body.data)).toMatchObject({
        name: "Cambiada",
        email: "orig@example.com",
        address: null,
        cbu: CBU_2,
      });
      const audits = await rows<{ after: { fields: string[] } }>(
        `SELECT "after" FROM "AuditLog" WHERE "action" = 'management.person.updated'`,
      );
      expect(audits).toHaveLength(1);
      expect(audits[0]!.after.fields.sort()).toEqual(["address", "cbu", "name"]);
      const dump = JSON.stringify(await rows(`SELECT * FROM "AuditLog"`));
      for (const secret of ["Original", "Cambiada", "orig@example.com", "Domicilio", CBU, CBU_2]) {
        expect(dump, secret).not.toContain(secret);
      }
      // Reenviar los mismos valores no audita nada.
      await put("adminA", `${PEOPLE}/${person.id}`, { name: "Cambiada" }).expect(200);
      expect(
        await rows(`SELECT 1 FROM "AuditLog" WHERE "action" = 'management.person.updated'`),
      ).toHaveLength(1);
    });

    it("`PUT` vacio o con el par de documento incompleto: 422; se puede borrar el documento con ambos en null", async () => {
      const person = await createPerson("ownerA", {
        name: "Doc",
        documentType: "dni",
        documentNumber: "30111222",
      });
      expect((await put("ownerA", `${PEOPLE}/${person.id}`, {}).expect(422)).body.code).toBe(
        "VALIDATION_ERROR",
      );
      await put("ownerA", `${PEOPLE}/${person.id}`, { documentNumber: "30111223" }).expect(422);
      const cleared = await put("ownerA", `${PEOPLE}/${person.id}`, {
        documentType: null,
        documentNumber: null,
      }).expect(200);
      expect(cleared.body.data).toMatchObject({ documentType: null, documentNumber: null });
    });

    it("agregar un rol es libre; quitar un rol con relaciones vivas es 409 INVALID_TRANSITION", async () => {
      const person = await createPerson("ownerA", { name: "Titular", roles: ["owner"] });
      const property = await newProperty();
      await put("ownerA", `${PROPERTIES}/${property}/owners`, {
        owners: [{ personId: person.id, shareBp: 10000 }],
      }).expect(200);
      const added = await put("ownerA", `${PEOPLE}/${person.id}`, {
        roles: ["owner", "supplier"],
      }).expect(200);
      expect(added.body.data.roles.sort()).toEqual(["owner", "supplier"]);
      // Quitar `supplier` (sin relaciones) sirve; quitar `owner` (titular de un inmueble) no.
      await put("ownerA", `${PEOPLE}/${person.id}`, { roles: ["owner"] }).expect(200);
      const denied = await put("ownerA", `${PEOPLE}/${person.id}`, { roles: ["lessee"] }).expect(
        409,
      );
      expect(denied.body.code).toBe("INVALID_TRANSITION");
      const [row] = await rows(`SELECT "roles" FROM "Person" WHERE "id" = $1`, [person.id]);
      expect(row).toEqual({ roles: ["owner"] });
    });

    it("archivar y desarchivar: oculta de la lista por defecto, aparece con archived=true y cada transicion invalida es 409", async () => {
      const person = await createPerson("ownerA", { name: "Para archivar" });
      expect((await post("ownerA", `${PEOPLE}/${person.id}/unarchive`).expect(409)).body.code).toBe(
        "INVALID_TRANSITION",
      );
      const archived = await post("ownerA", `${PEOPLE}/${person.id}/archive`).expect(200);
      expect(archived.body.data.archivedAt).not.toBeNull();
      expect((await post("ownerA", `${PEOPLE}/${person.id}/archive`).expect(409)).body.code).toBe(
        "INVALID_TRANSITION",
      );
      const visible = async (): Promise<string[]> =>
        (await get("ownerA", `${PEOPLE}?pageSize=100`).expect(200)).body.data.items.map(
          (p: { id: string }) => p.id,
        );
      expect(await visible()).not.toContain(person.id);
      const onlyArchived = await get("ownerA", `${PEOPLE}?archived=true`).expect(200);
      expect(onlyArchived.body.data.items.map((p: { id: string }) => p.id)).toEqual([person.id]);
      // La ficha de una archivada se sigue pudiendo abrir.
      await get("ownerA", `${PEOPLE}/${person.id}`).expect(200);
      const restored = await post("ownerA", `${PEOPLE}/${person.id}/unarchive`).expect(200);
      expect(restored.body.data.archivedAt).toBeNull();
      expect(await visible()).toContain(person.id);
      const actions = (
        await rows<{ action: string }>(
          `SELECT "action" FROM "AuditLog" WHERE "action" LIKE 'management.person.%archived'`,
        )
      ).map((a) => a.action);
      expect(actions.sort()).toEqual([
        "management.person.archived",
        "management.person.unarchived",
      ]);
    });

    it("no se archiva a una persona con relaciones vivas (titular de un inmueble): 409 INVALID_TRANSITION", async () => {
      const person = await createPerson("ownerA", { name: "Titular", roles: ["owner"] });
      const property = await newProperty();
      await put("ownerA", `${PROPERTIES}/${property}/owners`, {
        owners: [{ personId: person.id, shareBp: 10000 }],
      }).expect(200);
      const res = await post("ownerA", `${PEOPLE}/${person.id}/archive`).expect(409);
      expect(res.body.code).toBe("INVALID_TRANSITION");
      const [row] = await rows(`SELECT "archivedAt" FROM "Person" WHERE "id" = $1`, [person.id]);
      expect(row).toEqual({ archivedAt: null });
    });

    it("una persona anonimizada no se edita ni se archiva", async () => {
      const person = await createPerson("ownerA", { name: "A anonimizar" });
      await h.migrator.query(
        `UPDATE "Person" SET "name" = 'Persona anonimizada', "anonymizedAt" = now() WHERE "id" = $1`,
        [person.id],
      );
      expect(
        (await put("ownerA", `${PEOPLE}/${person.id}`, { name: "Nuevo" }).expect(409)).body.code,
      ).toBe("INVALID_TRANSITION");
      expect((await post("ownerA", `${PEOPLE}/${person.id}/archive`).expect(409)).body.code).toBe(
        "INVALID_TRANSITION",
      );
    });
  });

  // -----------------------------------------------------------------------------------------------------------------------
  describe("lista", () => {
    it("filtra por nombre (sin acentos ni mayusculas), por rol, pagina y ordena", async () => {
      await createPerson("ownerA", { name: "José Álvarez", roles: ["owner"] });
      await createPerson("ownerA", { name: "Jose Perez", roles: ["lessee"] });
      await createPerson("ownerA", { name: "María Gómez", roles: ["owner", "guarantor"] });
      // Las personas de la siembra comun no cuentan: solo las creadas por esta prueba.
      const names = async (query: string): Promise<string[]> =>
        (
          await get("ownerA", `${PEOPLE}${query}${query ? "&" : "?"}pageSize=100`).expect(200)
        ).body.data.items
          .filter((p: { id: string }) => !seeded.people.has(p.id))
          .map((p: { name: string }) => p.name);
      expect((await names("?q=jose")).sort()).toEqual(["José Álvarez", "Jose Perez"].sort());
      expect(await names("?q=ALVAREZ")).toEqual(["José Álvarez"]);
      expect(await names("?q=100%25")).toEqual([]); // el comodin no se interpreta
      expect(await names("?q=_")).toEqual([]);
      expect((await names("?role=owner")).sort()).toEqual(["José Álvarez", "María Gómez"]);
      expect(await names("?role=guarantor")).toEqual(["María Gómez"]);
      for (const name of ["Zeta Uno", "Zeta Dos", "Zeta Tres"])
        await createPerson("ownerA", { name });
      const page = await get("ownerA", `${PEOPLE}?q=zeta&pageSize=2&page=2&order=asc`).expect(200);
      expect(page.body.data).toMatchObject({ page: 2, pageSize: 2, total: 3, totalPages: 2 });
      expect(page.body.data.items.map((p: { name: string }) => p.name)).toEqual(["Zeta Tres"]);
      await get("ownerA", `${PEOPLE}?role=otro`).expect(422);
      await get("ownerA", `${PEOPLE}?page=0`).expect(422);
    });
  });

  // -----------------------------------------------------------------------------------------------------------------------
  describe("convertir contacto (L14-03..05)", () => {
    const seedContact = async (tenant: "a" | "b", extra: Record<string, unknown> = {}) =>
      (
        await rows<{ id: string }>(
          `INSERT INTO "Contact" ("tenantId","name","emailNorm","phoneE164","anonymizedAt")
           VALUES ($1,$2,$3,$4,$5) RETURNING "id"`,
          [
            h.seed[tenant].id,
            (extra.name as string) ?? "Lucía Contacto",
            (extra.email as string | null | undefined) === undefined
              ? "lucia@example.com"
              : extra.email,
            (extra.phone as string | null | undefined) === undefined
              ? "+5493434123456"
              : extra.phone,
            extra.anonymizedAt ?? null,
          ],
        )
      )[0]!.id;

    it("crea la persona con contactId, copia nombre, email y telefono y NO modifica el contacto", async () => {
      const contactId = await seedContact("a");
      const before = await rows(`SELECT * FROM "Contact" WHERE "id" = $1`, [contactId]);
      const res = await post("ownerA", `${PEOPLE}/from-contact/${contactId}`, {
        roles: ["lessee"],
        documentType: "dni",
        documentNumber: "30111222",
        address: "Domicilio del inquilino",
      }).expect(201);
      expect(PersonDtoSchema.parse(res.body.data)).toMatchObject({
        name: "Lucía Contacto",
        email: "lucia@example.com",
        phone: "+5493434123456",
        contactId,
        roles: ["lessee"],
        documentNumber: "30111222",
      });
      expect(await rows(`SELECT * FROM "Contact" WHERE "id" = $1`, [contactId])).toEqual(before);
      const audit = await rows(
        `SELECT * FROM "AuditLog" WHERE "action" = 'management.person.from_contact'`,
      );
      expect(audit).toHaveLength(1);
      const dump = JSON.stringify(audit);
      for (const secret of ["Lucía", "lucia@example.com", "5493434", "30111222", "Domicilio"]) {
        expect(dump, secret).not.toContain(secret);
      }
    });

    it("L14-04 · el documento ya cargado: 409 PERSON_DUPLICATE con el id de la existente y no se crea otra", async () => {
      const existing = await createPerson("ownerA", {
        name: "Ya cargado",
        documentType: "dni",
        documentNumber: "30111222",
      });
      const contactId = await seedContact("a");
      const res = await post("adminA", `${PEOPLE}/from-contact/${contactId}`, {
        roles: ["lessee"],
        documentType: "dni",
        documentNumber: "30111222",
      }).expect(409);
      expect(PersonDuplicateFailSchema.parse(res.body).existingId).toBe(existing.id);
      expect(
        await rows(`SELECT 1 FROM "Person" WHERE "tenantId" = $1`, [h.seed.a.id]),
      ).toHaveLength(seeded.peopleA + 1);
    });

    it("L14-18 · un contacto de otro tenant o inexistente: 404 identico, y no se crea nada", async () => {
      const foreign = await seedContact("b");
      const a = await post("ownerA", `${PEOPLE}/from-contact/${foreign}`, {
        roles: ["lessee"],
      }).expect(404);
      const b = await post("ownerA", `${PEOPLE}/from-contact/${UUID_NOT_FOUND}`, {
        roles: ["lessee"],
      }).expect(404);
      expect(a.body).toEqual(b.body);
      expect(await rows(`SELECT 1 FROM "Person"`)).toHaveLength(seeded.people.size);
    });

    it("un contacto anonimizado no se convierte (409) y un contactId que no es UUID es 404", async () => {
      const contactId = await seedContact("a", {
        name: "Contacto anonimizado",
        email: null,
        phone: null,
        anonymizedAt: new Date(),
      });
      expect(
        (
          await post("ownerA", `${PEOPLE}/from-contact/${contactId}`, { roles: ["lessee"] }).expect(
            409,
          )
        ).body.code,
      ).toBe("INVALID_TRANSITION");
      await post("ownerA", `${PEOPLE}/from-contact/no-es-un-uuid`, { roles: ["lessee"] }).expect(
        404,
      );
    });

    it("sin roles o con un body invalido: 422", async () => {
      const contactId = await seedContact("a");
      await post("ownerA", `${PEOPLE}/from-contact/${contactId}`, {}).expect(422);
      await post("ownerA", `${PEOPLE}/from-contact/${contactId}`, { roles: [] }).expect(422);
    });
  });

  // -----------------------------------------------------------------------------------------------------------------------
  describe("titulares del inmueble (L14-01, L14-02, FUN-33)", () => {
    const owners = (property: string) =>
      rows<{ personId: string; shareBp: number }>(
        `SELECT "personId", "shareBp" FROM "PropertyOwner" WHERE "propertyId" = $1 ORDER BY "shareBp" DESC, "personId"`,
        [property],
      );

    it("un inmueble sin titulares: GET devuelve la lista vacia con total 0", async () => {
      const property = await newProperty();
      const res = await get("ownerA", `${PROPERTIES}/${property}/owners`).expect(200);
      expect(PropertyOwnersDtoSchema.parse(res.body.data)).toEqual({
        propertyId: property,
        owners: [],
        totalBp: 0,
      });
    });

    it("PUT con porcentajes que suman 10000: 200, agrega el rol `owner` en la misma transaccion y audita ids y porcentajes", async () => {
      const property = await newProperty();
      const a = await createPerson("ownerA", { name: "Copropietaria A", roles: ["lessee"] });
      const b = await createPerson("ownerA", { name: "Copropietario B", roles: ["guarantor"] });
      const res = await put("ownerA", `${PROPERTIES}/${property}/owners`, {
        owners: [
          { personId: a.id, shareBp: 6000 },
          { personId: b.id, shareBp: 4000 },
        ],
      }).expect(200);
      expect(PropertyOwnersDtoSchema.parse(res.body.data)).toEqual({
        propertyId: property,
        owners: [
          { person: { id: a.id, name: "Copropietaria A" }, shareBp: 6000 },
          { person: { id: b.id, name: "Copropietario B" }, shareBp: 4000 },
        ],
        totalBp: 10000,
      });
      const roles = await rows<{ id: string; roles: string[] }>(
        `SELECT "id","roles" FROM "Person" WHERE "id" = ANY($1::uuid[])`,
        [[a.id, b.id]],
      );
      for (const person of roles) expect(person.roles).toContain("owner");
      // Conserva el rol que ya tenia.
      expect(roles.find((p) => p.id === b.id)!.roles.sort()).toEqual(["guarantor", "owner"]);

      const again = await get("agentA", `${PROPERTIES}/${property}/owners`).expect(200);
      expect(again.body.data.totalBp).toBe(10000);
      const audit = await rows<{ before: unknown; after: { owners: unknown[] } }>(
        `SELECT "before","after" FROM "AuditLog" WHERE "action" = 'management.property_owners.replaced'`,
      );
      expect(audit).toHaveLength(1);
      expect(audit[0]!.after.owners).toHaveLength(2);
      expect(JSON.stringify(audit)).not.toContain("Copropietari");
    });

    it("L14-02 · los porcentajes que no suman 10000: 422 OWNER_SHARES_INVALID y los titulares anteriores quedan intactos", async () => {
      const property = await newProperty();
      const a = await createPerson("ownerA", { name: "Uno" });
      const b = await createPerson("ownerA", { name: "Dos" });
      await put("ownerA", `${PROPERTIES}/${property}/owners`, {
        owners: [{ personId: a.id, shareBp: 10000 }],
      }).expect(200);
      const before = await owners(property);
      const invalid = [
        {
          owners: [
            { personId: a.id, shareBp: 5000 },
            { personId: b.id, shareBp: 4999 },
          ],
        },
        {
          owners: [
            { personId: a.id, shareBp: 9000 },
            { personId: b.id, shareBp: 2000 },
          ],
        },
        {
          owners: [
            { personId: a.id, shareBp: 10000 },
            { personId: a.id, shareBp: 10000 },
          ],
        }, // repetido
        { owners: [] }, // vacia
      ];
      for (const body of invalid) {
        const res = await put("ownerA", `${PROPERTIES}/${property}/owners`, body).expect(422);
        expect(res.body.code, JSON.stringify(body)).toBe("OWNER_SHARES_INVALID");
        expect(res.body.errors?.[0]?.field).toBe("owners");
      }
      expect(await owners(property)).toEqual(before);
      // Una forma invalida del body sigue siendo VALIDATION_ERROR.
      for (const body of [
        {},
        { owners: "x" },
        { owners: [{ personId: "no-uuid", shareBp: 10000 }] },
      ]) {
        expect(
          (await put("ownerA", `${PROPERTIES}/${property}/owners`, body).expect(422)).body.code,
        ).toBe("VALIDATION_ERROR");
      }
      expect(await owners(property)).toEqual(before);
    });

    it("el reemplazo es completo: los titulares anteriores salen y el rol `owner` de quien sale se conserva", async () => {
      const property = await newProperty();
      const a = await createPerson("ownerA", { name: "Sale" });
      const b = await createPerson("ownerA", { name: "Entra" });
      await put("ownerA", `${PROPERTIES}/${property}/owners`, {
        owners: [{ personId: a.id, shareBp: 10000 }],
      }).expect(200);
      await put("ownerA", `${PROPERTIES}/${property}/owners`, {
        owners: [{ personId: b.id, shareBp: 10000 }],
      }).expect(200);
      expect(await owners(property)).toEqual([{ personId: b.id, shareBp: 10000 }]);
      const [row] = await rows(`SELECT "roles" FROM "Person" WHERE "id" = $1`, [a.id]);
      expect(row).toEqual({ roles: ["lessee", "owner"] });
    });

    it("L14-18 · inmueble o persona de otro tenant, o inexistentes: 404 identico y nada cambia", async () => {
      const property = await newProperty();
      const foreignProperty = await newProperty("ownerB");
      const mine = await createPerson("ownerA", { name: "Mia" });
      const foreignPerson = await createPerson("ownerB", { name: "Ajena" });
      const body = (personId: string) => ({ owners: [{ personId, shareBp: 10000 }] });

      const missingProperty = await put(
        "ownerA",
        `${PROPERTIES}/${UUID_NOT_FOUND}/owners`,
        body(mine.id),
      ).expect(404);
      const otherProperty = await put(
        "ownerA",
        `${PROPERTIES}/${foreignProperty}/owners`,
        body(mine.id),
      ).expect(404);
      expect(otherProperty.body).toEqual(missingProperty.body);
      const missingPerson = await put(
        "ownerA",
        `${PROPERTIES}/${property}/owners`,
        body(UUID_NOT_FOUND),
      ).expect(404);
      const otherPerson = await put(
        "ownerA",
        `${PROPERTIES}/${property}/owners`,
        body(foreignPerson.id),
      ).expect(404);
      expect(otherPerson.body).toEqual(missingPerson.body);
      expect(JSON.stringify(otherPerson.body)).not.toContain(foreignPerson.id);
      // Una persona propia mas una ajena tampoco asigna a ninguna.
      await put("ownerA", `${PROPERTIES}/${property}/owners`, {
        owners: [
          { personId: mine.id, shareBp: 5000 },
          { personId: foreignPerson.id, shareBp: 5000 },
        ],
      }).expect(404);
      const getForeign = await get("ownerA", `${PROPERTIES}/${foreignProperty}/owners`).expect(404);
      expect(getForeign.body).toEqual(
        (await get("ownerA", `${PROPERTIES}/${UUID_NOT_FOUND}/owners`).expect(404)).body,
      );

      expect(await rows(`SELECT 1 FROM "PropertyOwner"`)).toHaveLength(seeded.owners);
      const [row] = await rows(`SELECT "roles" FROM "Person" WHERE "id" = $1`, [mine.id]);
      expect(row).toEqual({ roles: ["lessee"] });
    });

    it("no se asigna una persona archivada: 422 y nada cambia", async () => {
      const property = await newProperty();
      const person = await createPerson("ownerA", { name: "Archivada" });
      await post("ownerA", `${PEOPLE}/${person.id}/archive`).expect(200);
      const res = await put("ownerA", `${PROPERTIES}/${property}/owners`, {
        owners: [{ personId: person.id, shareBp: 10000 }],
      }).expect(422);
      expect(res.body.code).toBe("VALIDATION_ERROR");
      expect(await owners(property)).toEqual([]);
    });

    it("el reemplazo es ATOMICO: si falla a mitad de camino (error de la base) no se pierden los titulares ni se agrega el rol", async () => {
      const property = await newProperty();
      const a = await createPerson("ownerA", { name: "Vigente", roles: ["owner"] });
      const b = await createPerson("ownerA", { name: "Nueva", roles: ["lessee"] });
      await put("ownerA", `${PROPERTIES}/${property}/owners`, {
        owners: [{ personId: a.id, shareBp: 10000 }],
      }).expect(200);
      // Disparador de prueba: el INSERT de un titular con 1234 bp falla DESPUES de haber borrado los anteriores y agregado el rol.
      await h.migrator.query(`
        CREATE OR REPLACE FUNCTION public.test_fail_owner_insert() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'falla de prueba'; END $$;
        CREATE TRIGGER test_fail_owner_insert BEFORE INSERT ON "PropertyOwner"
          FOR EACH ROW WHEN (NEW."shareBp" = 1234) EXECUTE FUNCTION public.test_fail_owner_insert();`);
      try {
        const res = await put("ownerA", `${PROPERTIES}/${property}/owners`, {
          owners: [
            { personId: a.id, shareBp: 8766 },
            { personId: b.id, shareBp: 1234 },
          ],
        });
        expect(res.status).toBe(500);
      } finally {
        await h.migrator.query(
          `DROP TRIGGER test_fail_owner_insert ON "PropertyOwner"; DROP FUNCTION public.test_fail_owner_insert();`,
        );
      }
      expect(await owners(property)).toEqual([{ personId: a.id, shareBp: 10000 }]);
      const [row] = await rows(`SELECT "roles" FROM "Person" WHERE "id" = $1`, [b.id]);
      expect(row).toEqual({ roles: ["lessee"] });
      expect(
        await rows(
          `SELECT 1 FROM "AuditLog" WHERE "action" = 'management.property_owners.replaced'`,
        ),
      ).toHaveLength(1);
    });
  });

  // -----------------------------------------------------------------------------------------------------------------------
  describe("inmuebles administrados", () => {
    async function activeContract(
      propertyId: string,
      lesseeId: string,
      ownerId: string,
      tenant: "a" | "b" = "a",
    ) {
      const tenantId = h.seed[tenant].id;
      await h.migrator.query("BEGIN");
      try {
        const id = (
          await h.migrator.query<{ id: string }>(
            `INSERT INTO "LeaseContract"
               ("tenantId","number","propertyId","lesseeId","regime","startDate","endDate","currency","baseRentAmount","currentRentAmount",
                "indexType","adjustEveryMonths","dueDay","lateFeeDailyBp","lateFeeDestination","adminFeeBp","adminFeeBase")
             VALUES ($1,900,$2,$3,'law27551','2026-01-01','2030-01-01','ARS',100000,100000,'icl',12,10,0,'owner',0,'rent') RETURNING "id"`,
            [tenantId, propertyId, lesseeId],
          )
        ).rows[0]!.id;
        await h.migrator.query(
          `INSERT INTO "LeaseContractOwner" ("tenantId","contractId","personId","shareBp") VALUES ($1,$2,$3,10000)`,
          [tenantId, id, ownerId],
        );
        await h.migrator.query(
          `UPDATE "LeaseContract" SET "status" = 'active', "activatedAt" = now(), "activatedBy" = $2,
             "firstInstallmentPeriod" = '2026-01-01', "adjustmentAnchor" = '2026-01-01' WHERE "id" = $1`,
          [id, h.seed[tenant].ownerId],
        );
        await h.migrator.query("COMMIT");
        return id;
      } catch (error) {
        await h.migrator.query("ROLLBACK").catch(() => undefined);
        throw error;
      }
    }

    it("lista solo los inmuebles con titulares, con sus titulares, el contrato vigente y la localidad; los de B no aparecen", async () => {
      const managed = await newProperty();
      await newProperty(); // sin titulares: no es administrado
      const foreign = await newProperty("ownerB");
      const owner = await createPerson("ownerA", { name: "Dueña Uno", roles: ["owner"] });
      const lessee = await createPerson("ownerA", { name: "Inquilino Uno", roles: ["lessee"] });
      const foreignOwner = await createPerson("ownerB", { name: "Dueño de B", roles: ["owner"] });
      await put("ownerA", `${PROPERTIES}/${managed}/owners`, {
        owners: [{ personId: owner.id, shareBp: 10000 }],
      }).expect(200);
      await put("ownerB", `${PROPERTIES}/${foreign}/owners`, {
        owners: [{ personId: foreignOwner.id, shareBp: 10000 }],
      }).expect(200);
      const contractId = await activeContract(managed, lessee.id, owner.id);

      for (const as of ["ownerA", "adminA", "agentA"] as const) {
        const res = await get(as, `${PROPERTIES}/managed?pageSize=100`).expect(200);
        const list = ManagedPropertyListDtoSchema.parse(res.body.data);
        expect(list.total).toBe(seeded.managedA + 1);
        const mine = list.items.filter((item) => !seeded.properties.has(item.propertyId));
        expect(mine).toHaveLength(1);
        expect(mine[0]).toMatchObject({
          propertyId: managed,
          totalBp: 10000,
          owners: [{ person: { id: owner.id, name: "Dueña Uno" }, shareBp: 10000 }],
          activeContract: {
            id: contractId,
            number: 900,
            lessee: { id: lessee.id, name: "Inquilino Uno" },
            endDate: "2030-01-01",
          },
        });
        expect(mine[0]!.propertyType.id).toBe(w.catalog.propertyTypeId);
        expect(JSON.stringify(res.body)).not.toContain(foreign);
        expect(JSON.stringify(res.body)).not.toContain("Dueño de B");
      }
    });

    it("un inmueble sin contrato vigente trae activeContract null; busca por direccion y por titular; pagina", async () => {
      const first = await newProperty();
      const second = await newProperty();
      await h.migrator.query(
        `UPDATE "Property" SET "address" = 'Avenida Siempreviva 742' WHERE "id" = $1`,
        [first],
      );
      const a = await createPerson("ownerA", { name: "Ramona Quiroga", roles: ["owner"] });
      const b = await createPerson("ownerA", { name: "Tomás Pérez", roles: ["owner"] });
      await put("ownerA", `${PROPERTIES}/${first}/owners`, {
        owners: [{ personId: a.id, shareBp: 10000 }],
      }).expect(200);
      await put("ownerA", `${PROPERTIES}/${second}/owners`, {
        owners: [{ personId: b.id, shareBp: 10000 }],
      }).expect(200);
      await h.migrator.query(
        `UPDATE "Property" SET "address" = 'Avenida Siempreviva 800' WHERE "id" = $1`,
        [second],
      );
      const ids = async (query: string): Promise<string[]> =>
        (
          await get(
            "ownerA",
            `${PROPERTIES}/managed${query}${query ? "&" : "?"}pageSize=100`,
          ).expect(200)
        ).body.data.items
          .map((p: { propertyId: string }) => p.propertyId)
          .filter((id: string) => !seeded.properties.has(id));
      expect((await ids("?q=siempreviva")).sort()).toEqual([first, second].sort());
      expect(await ids("?q=742")).toEqual([first]);
      expect(await ids("?q=tomas")).toEqual([second]);
      expect((await ids("")).sort()).toEqual([first, second].sort());
      expect(await ids("?q=%25")).toEqual([]);
      const page = await get(
        "ownerA",
        `${PROPERTIES}/managed?q=siempreviva&pageSize=1&page=2`,
      ).expect(200);
      expect(page.body.data).toMatchObject({ page: 2, pageSize: 1, total: 2, totalPages: 2 });
      const first1 = (
        await get("ownerA", `${PROPERTIES}/managed?pageSize=100`).expect(200)
      ).body.data.items.find((p: { propertyId: string }) => p.propertyId === first);
      expect(first1.activeContract).toBeNull();
      await get("ownerA", `${PROPERTIES}/managed?page=0`).expect(422);
    });
  });

  // -----------------------------------------------------------------------------------------------------------------------
  describe("aislamiento entre tenants (L14-18)", () => {
    it("una persona de B responde 404 identico a una inexistente en ver, editar, archivar y desarchivar; B no cambia", async () => {
      const foreign = await createPerson("ownerB", {
        name: "Persona de B",
        roles: ["lessee"],
        documentType: "dni",
        documentNumber: "30111222",
      });
      const before = await rows(`SELECT * FROM "Person" WHERE "tenantId" = $1`, [h.seed.b.id]);
      const attempts: [string, (id: string) => request.Test][] = [
        ["GET", (id) => get("ownerA", `${PEOPLE}/${id}`)],
        ["PUT", (id) => put("ownerA", `${PEOPLE}/${id}`, { name: "Robada" })],
        ["archive", (id) => post("ownerA", `${PEOPLE}/${id}/archive`)],
        ["unarchive", (id) => post("ownerA", `${PEOPLE}/${id}/unarchive`)],
      ];
      for (const [label, call] of attempts) {
        const ajena = await call(foreign.id).expect(404);
        const inexistente = await call(UUID_NOT_FOUND).expect(404);
        expect(ajena.body, label).toEqual(inexistente.body);
        expect(JSON.stringify(ajena.body), label).not.toContain("Persona de B");
      }
      expect(await rows(`SELECT * FROM "Person" WHERE "tenantId" = $1`, [h.seed.b.id])).toEqual(
        before,
      );
    });

    it("las listas de A no traen filas de B y una persona de A no choca con el documento de una de B", async () => {
      await createPerson("ownerB", {
        name: "Solo en B",
        documentType: "dni",
        documentNumber: "30111222",
      });
      await createPerson("ownerA", { name: "Solo en A" });
      const list = await get("ownerA", `${PEOPLE}?pageSize=100`).expect(200);
      expect(list.body.data.items.map((p: { name: string }) => p.name)).toContain("Solo en A");
      expect(JSON.stringify(list.body)).not.toContain("Solo en B");
      expect(list.body.data.total).toBe(seeded.peopleA + 1);
      await createPerson("ownerA", {
        name: "Mismo DNI que B",
        documentType: "dni",
        documentNumber: "30111222",
      });
    });

    it("el AuditLog de las escrituras de A queda con el tenant de A", async () => {
      await createPerson("ownerA", { name: "Auditada" });
      const audits = await rows<{ tenantId: string }>(
        `SELECT "tenantId" FROM "AuditLog" WHERE "action" LIKE 'management.person.%'`,
      );
      expect(audits.map((a) => a.tenantId)).toEqual([h.seed.a.id]);
    });
  });
});
