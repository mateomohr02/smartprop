import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startGoldenWorld, type GoldenWorld } from "../../test-utils/golden-world.js";
import { validCbu } from "../../test-utils/management-iso.js";
import { createPrng, type Prng } from "../../test-utils/prng.js";
import { MGMT } from "../golden/payments-golden-kit.js";

/**
 * PROPIEDAD INV-14 (GM6-09; SEC-30, SEC-08, SEC-38): para cualquier secuencia aleatoria de altas, ediciones, archivados y bajas de
 * personas con datos personales ALEATORIOS (nombres, documentos, emails, telefonos, domicilios, CBU y alias de cada corrida), ni el
 * `AuditLog`, ni el outbox, ni el `ErrorLog` contienen NINGUN valor del conjunto de prueba. Semillas fijas: una corrida que falla se
 * reproduce con el numero de semilla del nombre. Es el barrido de datos al azar; el barrido de punta a punta de todos los flujos de
 * gestion (cobros, liquidaciones, importacion, logs) vive en `test/isolation/management-pii.iso.test.ts`.
 */
const SEEDS = [3, 99, 2027, 65_537, 1_234_567] as const;

function personData(prng: Prng, seed: number, n: number) {
  const token = `tk${String(seed)}x${String(n)}${prng.int(100, 999)}`;
  const digits = (length: number): string =>
    Array.from({ length }, () => String(prng.int(0, 9))).join("");
  const dni = String(prng.int(20_000_000, 59_999_999));
  const phoneDigits = `351${String(prng.int(4_000_000, 7_999_999))}`;
  const cbu = validCbu(digits(13));
  return {
    name: `Nombre${token} Apellido${token}`,
    document: dni,
    email: `${token}.persona@example.com`,
    phone: `+54 9 ${phoneDigits.slice(0, 3)} ${phoneDigits.slice(3, 6)}-${phoneDigits.slice(6)}`,
    phoneDigits: `549${phoneDigits}`,
    address: `Calle ${token} ${String(prng.int(1, 9999))}`,
    alias: `al.${token}`.slice(0, 20),
    cbu,
    token,
  };
}

describe("INV-14 · ningun dato personal aleatorio llega al AuditLog, al outbox ni al ErrorLog", () => {
  let g: GoldenWorld;

  beforeAll(async () => {
    g = await startGoldenWorld();
  }, 300_000);
  afterAll(async () => {
    await g?.close();
  });

  const api = (method: "post" | "put", path: string, body: object) =>
    request(g.app)[method](`${MGMT}${path}`).set(g.as("ownerA")).send(body);

  for (const seed of SEEDS) {
    it(`semilla ${String(seed)} · altas, ediciones, archivado y desarchivado con datos personales al azar no dejan rastro en los sumideros`, async () => {
      const prng = createPrng(seed);
      const known = new Set(
        (await g.q<{ id: string }>(`SELECT "id" FROM "AuditLog"`)).map((row) => row.id),
      );
      const planted: string[] = [];
      let created = 0;
      const total = prng.int(4, 7);
      for (let n = 0; n < total; n += 1) {
        const d = personData(prng, seed, n);
        const role = prng.pick(["owner", "lessee", "guarantor", "supplier"] as const);
        const withFinance = role === "owner" && prng.chance(0.7);
        const body = {
          kind: "natural",
          name: d.name,
          roles: [role],
          documentType: "dni",
          documentNumber: d.document,
          ...(prng.chance(0.8) ? { email: d.email } : {}),
          ...(prng.chance(0.8) ? { phone: d.phone } : {}),
          ...(prng.chance(0.8) ? { address: d.address } : {}),
          ...(withFinance ? { cbu: d.cbu, cbuAlias: d.alias } : {}),
        };
        const res = await api("post", "/people", body);
        expect(res.status, res.text).toBe(201);
        created += 1;
        const id = res.body.data.id as string;
        planted.push(d.name, d.document, d.email, d.phone, d.phoneDigits, d.address, d.token);
        if (withFinance) planted.push(d.cbu, d.alias);
        // Edicion al azar de uno o varios campos (con valores NUEVOS, tambien sensibles).
        if (prng.chance(0.7)) {
          const e = personData(prng, seed + 1000, n);
          const edit = await api("put", `/people/${id}`, {
            ...(prng.chance(0.7) ? { name: e.name } : {}),
            ...(prng.chance(0.7) ? { email: e.email } : {}),
            ...(prng.chance(0.7) ? { address: e.address } : {}),
            ...(prng.chance(0.5) ? { phone: e.phone } : {}),
          });
          expect(edit.status, edit.text).toBe(200);
          planted.push(e.name, e.email, e.address, e.phone, e.phoneDigits, e.token);
        }
        if (prng.chance(0.5)) {
          expect((await api("post", `/people/${id}/archive`, {})).status).toBe(200);
          if (prng.chance(0.5)) {
            expect((await api("post", `/people/${id}/unarchive`, {})).status).toBe(200);
          }
        }
      }
      expect(created).toBe(total);

      const audit = (
        await g.q<{ row: string }>(
          `SELECT to_jsonb(t)::text AS row FROM "AuditLog" t WHERE t."id" <> ALL($1::uuid[])`,
          [[...known]],
        )
      ).map((r) => r.row);
      expect(audit.length, "los flujos dejaron auditoria").toBeGreaterThanOrEqual(total);
      const outbox = (
        await g.q<{ row: string }>(`SELECT to_jsonb(t)::text AS row FROM "OutboxJob" t`)
      ).map((r) => r.row);
      const errors = (
        await g.q<{ row: string }>(`SELECT to_jsonb(t)::text AS row FROM "ErrorLog" t`)
      ).map((r) => r.row);
      for (const [name, rows] of [
        ["AuditLog", audit],
        ["OutboxJob", outbox],
        ["ErrorLog", errors],
      ] as const) {
        const text = rows.join("\n");
        for (const value of planted) {
          expect(text, `${name} contiene ${value}`).not.toContain(value);
        }
      }
    });
  }
});
