import { createApi, envelope, type Api } from "../support/api";
import { loginAs } from "../support/catalog";
import { expect, test } from "../fixtures";
import { createManualLead, leadFingerprint, leadRow, statusChanges } from "../support/leads";
import type { TestDb } from "../support/db";
import type { World } from "../support/world";

/**
 * E2E-03 · L04 · las 42 COMBINACIONES estado x destino del diagrama «Estados de un lead», contra la API real, Postgres con
 * RLS y dos tenants. Siete estados de origen (new, contacted, visit_scheduled, visited, negotiating, won, lost) por los seis
 * destinos distintos del propio estado = 42. La tabla esperada se escribio A MANO desde `docs/diagramas.md` L04 y NO se
 * importa de `packages/shared` (si la app cambia una arista, esta prueba la detecta en vez de seguirla):
 *
 *   new → contacted, lost · contacted → visit_scheduled, negotiating, lost · visit_scheduled → visited, contacted, lost
 *   visited → negotiating, visit_scheduled, lost · negotiating → won, lost · lost → contacted (reabrir) · won → (nada)
 *
 * Son 14 aristas validas (200, con su efecto en datos) y 28 invalidas (409 `INVALID_TRANSITION`, sin ningun cambio). Ademas:
 * el motivo de perdida es obligatorio solo para `lost` (y un motivo con otro destino se rechaza), reabrir lo borra,
 * `firstResponseAt` se fija en el PRIMER cambio de estado y nunca se pisa, y cada cambio deja una `LeadActivity`. El lead de
 * B no se mueve nunca (404 desde A) y su huella no cambia.
 *
 * Los leads de origen se preparan por la API recorriendo aristas validas (un lead por combinacion: asi cada intento parte
 * de un estado limpio). Corre en el proyecto `catalogo`.
 */
type Status = "new" | "contacted" | "visit_scheduled" | "visited" | "negotiating" | "won" | "lost";
const STATUSES: readonly Status[] = [
  "new",
  "contacted",
  "visit_scheduled",
  "visited",
  "negotiating",
  "won",
  "lost",
];

const ALLOWED: Readonly<Record<Status, readonly Status[]>> = {
  new: ["contacted", "lost"],
  contacted: ["visit_scheduled", "negotiating", "lost"],
  visit_scheduled: ["visited", "contacted", "lost"],
  visited: ["negotiating", "visit_scheduled", "lost"],
  negotiating: ["won", "lost"],
  won: [],
  lost: ["contacted"],
};

/** Camino de aristas validas desde `new` hasta cada estado de origen. */
const PATH: Readonly<Record<Status, readonly Status[]>> = {
  new: [],
  contacted: ["contacted"],
  visit_scheduled: ["contacted", "visit_scheduled"],
  visited: ["contacted", "visit_scheduled", "visited"],
  negotiating: ["contacted", "negotiating"],
  won: ["contacted", "negotiating", "won"],
  lost: ["lost"],
};

const unique = (): string => Math.random().toString(36).slice(2, 8);

async function step(api: Api, token: string, leadId: string, to: Status): Promise<void> {
  const result = await api.post(`/api/v1/leads/${leadId}/transition`, {
    token,
    data: to === "lost" ? { to, lostReason: "price" } : { to },
  });
  expect(result.status, `${leadId} → ${to}: ${JSON.stringify(result.body)}`).toBe(200);
}

async function leadIn(
  api: Api,
  token: string,
  origin: Status,
  tag: string,
): Promise<{ id: string }> {
  const lead = await createManualLead(api, token, {
    name: `L04 ${origin} ${tag}`,
    phone: `+54934341${String(Math.floor(10_000 + Math.random() * 89_999))}`,
  });
  for (const to of PATH[origin]) await step(api, token, lead.id, to);
  expect((await api.get(`/api/v1/leads/${lead.id}`, { token })).status).toBe(200);
  return lead;
}

const activityCount = (db: TestDb, leadId: string): Promise<number> =>
  db.count(`SELECT 1 FROM "LeadActivity" WHERE "leadId" = $1`, [leadId]);

test.describe("E2E-03 · L04 · matriz de transiciones (42 combinaciones)", () => {
  test.describe.configure({ timeout: 120_000 });
  let token = "";
  let tokenB = "";
  let bLeadId = "";
  let bBefore = "";

  test.beforeAll(async ({ playwright, world, db }) => {
    const api = createApi(playwright);
    token = await loginAs(api, world, world.tenants.A.owner);
    tokenB = await loginAs(api, world, world.tenants.B.owner);
    const lead = await createManualLead(api, tokenB, {
      name: `Lead B L04 ${unique()}`,
      // Unico por worker: `beforeAll` corre en cada worker de Playwright y un telefono fijo se deduplicaba contra el lead que
      // creo otro worker (le sumaba una actividad y movia la huella que esta prueba compara).
      phone: `+55119${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`,
    });
    bLeadId = lead.id;
    bBefore = await leadFingerprint(db, world.tenants.B.id, bLeadId);
  });

  for (const from of STATUSES) {
    for (const to of STATUSES) {
      if (from === to) continue;
      const valid = ALLOWED[from].includes(to);
      test(`L04 · ${from} → ${to} · ${valid ? "valida (200)" : "invalida (rechazada, sin cambios)"}`, async ({
        api,
        db,
      }) => {
        const lead = await leadIn(api, token, from, `${to} ${unique()}`);
        const before = await leadRow(db, lead.id);
        expect(before.status).toBe(from);
        const activitiesBefore = await activityCount(db, lead.id);
        const changesBefore = await statusChanges(db, lead.id);

        const result = await api.post(`/api/v1/leads/${lead.id}/transition`, {
          token,
          data: to === "lost" ? { to, lostReason: "location" } : { to },
        });
        const after = await leadRow(db, lead.id);
        if (valid) {
          expect(result.status, JSON.stringify(result.body)).toBe(200);
          expect(after.status).toBe(to);
          // Motivo: se guarda solo al perder; reabrir (lost → contacted) lo borra.
          expect(after.lostReason).toBe(to === "lost" ? "location" : null);
          // Una LeadActivity `status_change` por cambio, con el origen y el destino.
          expect(await activityCount(db, lead.id)).toBe(activitiesBefore + 1);
          expect((await statusChanges(db, lead.id)).slice(changesBefore.length)).toEqual([
            `${from}>${to}${to === "lost" ? ":location" : ""}`,
          ]);
          // Tiempo de primera respuesta: el primer cambio de estado lo fija (y nunca se pisa).
          if (from === "new") expect(after.firstResponseAt).not.toBeNull();
          else expect(after.firstResponseAt?.toString()).toBe(before.firstResponseAt?.toString());
        } else {
          // `new` no es destino de ninguna arista de L04: ni siquiera es un destino valido del contrato (422). Las demas
          // aristas inexistentes llegan a la maquina de estados y responden 409 INVALID_TRANSITION.
          if (to === "new") {
            expect(result.status, JSON.stringify(result.body)).toBe(422);
            expect(envelope(result).code).toBe("VALIDATION_ERROR");
          } else {
            expect(result.status, JSON.stringify(result.body)).toBe(409);
            expect(envelope(result).code).toBe("INVALID_TRANSITION");
          }
          expect(after, "el lead no cambia").toEqual(before);
          expect(await activityCount(db, lead.id), "ni una actividad").toBe(activitiesBefore);
        }
      });
    }
  }

  test("L04 · motivo de perdida: obligatorio solo para `lost` (sin motivo 4xx y un motivo con otro destino tambien), los seis motivos del diagrama sirven y un motivo inventado se rechaza", async ({
    api,
    db,
  }) => {
    const lead = await leadIn(api, token, "contacted", `motivo ${unique()}`);
    const noReason = await api.post(`/api/v1/leads/${lead.id}/transition`, {
      token,
      data: { to: "lost" },
    });
    expect([400, 422], JSON.stringify(noReason.body)).toContain(noReason.status);
    const withReason = await api.post(`/api/v1/leads/${lead.id}/transition`, {
      token,
      data: { to: "negotiating", lostReason: "price" },
    });
    expect([400, 422], JSON.stringify(withReason.body)).toContain(withReason.status);
    const invented = await api.post(`/api/v1/leads/${lead.id}/transition`, {
      token,
      data: { to: "lost", lostReason: "me_dio_paja" },
    });
    expect([400, 422]).toContain(invented.status);
    expect((await leadRow(db, lead.id)).status, "ninguno de los tres cambio el lead").toBe(
      "contacted",
    );

    // Motivos del diagrama: precio, ubicacion, financiacion, no respondio, opero en otro lado, otro.
    const reasons = ["price", "location", "financing", "no_response", "went_elsewhere", "other"];
    for (const reason of reasons) {
      const fresh = await leadIn(api, token, "contacted", `${reason} ${unique()}`);
      const result = await api.post(`/api/v1/leads/${fresh.id}/transition`, {
        token,
        data: { to: "lost", lostReason: reason },
      });
      expect(result.status, `${reason}: ${JSON.stringify(result.body)}`).toBe(200);
      expect((await leadRow(db, fresh.id)).lostReason).toBe(reason);
    }
  });

  test("L04 · `firstResponseAt` = primer cambio de estado (sea a contacted o a lost) y reabrir y volver a contactar no lo pisa", async ({
    api,
    db,
  }) => {
    const lead = await leadIn(api, token, "new", `primera ${unique()}`);
    expect((await leadRow(db, lead.id)).firstResponseAt).toBeNull();
    await step(api, token, lead.id, "lost");
    const first = (await leadRow(db, lead.id)).firstResponseAt;
    expect(first, "perder desde `new` es el primer cambio de estado").not.toBeNull();
    await step(api, token, lead.id, "contacted");
    expect((await leadRow(db, lead.id)).firstResponseAt?.toString()).toBe(first?.toString());
  });

  test("L04 · un id de otro tenant es 404 (nunca 403) en la transicion, el detalle y las actividades, y el lead de B no cambia", async ({
    api,
    db,
    world,
  }) => {
    for (const result of [
      await api.post(`/api/v1/leads/${bLeadId}/transition`, { token, data: { to: "contacted" } }),
      await api.get(`/api/v1/leads/${bLeadId}`, { token }),
      await api.post(`/api/v1/leads/${bLeadId}/activities`, {
        token,
        data: { type: "note", body: "intruso" },
      }),
    ])
      expect(result.status, JSON.stringify(result.body)).toBe(404);
    expect(await leadFingerprint(db, world.tenants.B.id, bLeadId), "B no cambio").toBe(bBefore);
    // Y a la inversa: B tampoco puede mover un lead de A.
    const own = await leadIn(api, token, "new", `inversa ${unique()}`);
    const reverse = await api.post(`/api/v1/leads/${own.id}/transition`, {
      token: tokenB,
      data: { to: "contacted" },
    });
    expect(reverse.status).toBe(404);
    expect((await leadRow(db, own.id)).status).toBe("new");
  });

  test("L04 · los tres roles de D10 mueven cualquier lead; sin token 401", async ({
    api,
    db,
    world,
  }) => {
    const roles = [world.tenants.A.owner, world.tenants.A.admin!, world.tenants.A.agent!];
    for (const user of roles) {
      const lead = await leadIn(api, token, "new", `rol ${user.role} ${unique()}`);
      const result = await api.post(`/api/v1/leads/${lead.id}/transition`, {
        token: await loginAs(api, world, user),
        data: { to: "contacted" },
      });
      expect(result.status, `${user.role}: ${JSON.stringify(result.body)}`).toBe(200);
      expect((await leadRow(db, lead.id)).status).toBe("contacted");
    }
    const lead = await leadIn(api, token, "new", `sin token ${unique()}`);
    expect(
      (await api.post(`/api/v1/leads/${lead.id}/transition`, { data: { to: "contacted" } })).status,
    ).toBe(401);
  });
});

export type { World };
