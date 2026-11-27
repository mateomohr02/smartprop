import { afterEach, describe, expect, it, vi } from "vitest";

const callAction = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/server/action-call", () => ({ callAction }));

import {
  activateLeaseAction,
  createLeaseAction,
  deleteLeaseAction,
  receiveDepositAction,
  replaceGuarantorsAction,
  returnDepositAction,
  searchManagedPropertiesAction,
  searchPeopleAction,
  updateLeaseAction,
} from "./lease.actions";

const uuid = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;

afterEach(() => callAction.mockReset());

describe("acciones de contratos · la accion vuelve a validar", () => {
  it("el alta valida y manda el cuerpo tal cual llego (sin tenantId ni numero) a /management/contracts", async () => {
    callAction.mockResolvedValue({ ok: true, data: {} });
    await createLeaseAction({
      propertyId: uuid(1),
      lesseeId: uuid(2),
      regime: "dnu70_2023",
      startDate: "2026-12-01",
      endDate: "2028-11-30",
      currency: "ARS",
      baseRentAmount: 45_000_000,
      indexType: "none",
      dueDay: 10,
    });
    const [endpoint, options] = callAction.mock.calls[0]!;
    expect(endpoint).toBe("/management/contracts");
    expect(options.method).toBe("POST");
    // Regresion: el schema resuelve `indexLagMonths: 0`, y la API (mismo schema) lo rechaza sin indice IPC. Lo que
    // viaja es el cuerpo original, sin los valores resueltos.
    expect(options.body).toMatchObject({ regime: "dnu70_2023", indexType: "none" });
    expect(options.body).not.toHaveProperty("indexLagMonths");
    expect(options.body).not.toHaveProperty("indexLagDays");
    expect(options.body).not.toHaveProperty("tenantId");
  });

  it("un cuerpo invalido (monto 0, dia 31, fin antes del inicio) no sale del servidor", async () => {
    const result = await createLeaseAction({
      propertyId: uuid(1),
      lesseeId: uuid(2),
      regime: "dnu70_2023",
      startDate: "2026-12-01",
      endDate: "2026-11-01",
      currency: "ARS",
      baseRentAmount: 0,
      indexType: "none",
      dueDay: 31,
    });
    expect(result).toMatchObject({ ok: false, kind: "validation" });
    expect(callAction).not.toHaveBeenCalled();
  });

  it("el regimen incompatible con el indice se rechaza igual que en la API (shared)", async () => {
    const result = await createLeaseAction({
      propertyId: uuid(1),
      lesseeId: uuid(2),
      regime: "law27551",
      startDate: "2026-12-01",
      endDate: "2028-11-30",
      currency: "ARS",
      baseRentAmount: 45_000_000,
      indexType: "ipc",
      adjustEveryMonths: 12,
      dueDay: 10,
    });
    expect(result.ok).toBe(false);
    expect(callAction).not.toHaveBeenCalled();
  });

  it("editar, reemplazar garantes y borrar usan el verbo y la ruta del contrato", async () => {
    callAction.mockResolvedValue({ ok: true, data: null });
    await updateLeaseAction(uuid(1), { dueDay: 5 });
    await replaceGuarantorsAction(uuid(1), [uuid(3), uuid(4)]);
    await deleteLeaseAction(uuid(1));
    expect(callAction.mock.calls.map(([endpoint, o]) => [endpoint, o.method])).toEqual([
      [`/management/contracts/${uuid(1)}`, "PUT"],
      [`/management/contracts/${uuid(1)}/guarantors`, "PUT"],
      [`/management/contracts/${uuid(1)}`, "DELETE"],
    ]);
    expect(callAction.mock.calls[1]![1].body).toEqual({
      guarantors: [{ personId: uuid(3) }, { personId: uuid(4) }],
    });
    expect((await updateLeaseAction("no-es-uuid", { dueDay: 5 })).ok).toBe(false);
    expect((await updateLeaseAction(uuid(1), {})).ok).toBe(false);
  });

  it("activar valida el cuerpo y no manda Idempotency-Key", async () => {
    callAction.mockResolvedValue({ ok: true, data: {} });
    await activateLeaseAction(uuid(1), { firstInstallmentPeriod: "2026-12-01" });
    expect(callAction.mock.calls[0]![0]).toBe(`/management/contracts/${uuid(1)}/activate`);
    expect(callAction.mock.calls[0]![1].headers).toBeUndefined();
    expect((await activateLeaseAction(uuid(1), { firstInstallmentPeriod: "2026-12-15" })).ok).toBe(
      false,
    );
  });
});

describe("acciones del deposito · Idempotency-Key obligatoria", () => {
  const receive = { cashAccountId: uuid(5), receivedOn: "2026-11-27" };
  const giveBack = {
    ...receive,
    returnedOn: "2026-11-27",
    toLesseeAmount: 45_000_000,
    toOwnersAmount: 0,
  };

  it("recibir y devolver mandan la clave en la cabecera Idempotency-Key", async () => {
    callAction.mockResolvedValue({ ok: true, data: {} });
    await receiveDepositAction(uuid(1), receive, "clave-de-prueba-1");
    await returnDepositAction(uuid(1), giveBack, "clave-de-prueba-2");
    expect(callAction.mock.calls[0]![0]).toBe(`/management/contracts/${uuid(1)}/deposit/receive`);
    expect(callAction.mock.calls[0]![1].headers).toEqual({
      "Idempotency-Key": "clave-de-prueba-1",
    });
    expect(callAction.mock.calls[1]![0]).toBe(`/management/contracts/${uuid(1)}/deposit/return`);
    expect(callAction.mock.calls[1]![1].headers).toEqual({
      "Idempotency-Key": "clave-de-prueba-2",
    });
  });

  it("sin clave valida (corta o con espacios) no se envia nada", async () => {
    for (const key of ["", "corta", "con espacios no vale", "x".repeat(101)]) {
      expect((await receiveDepositAction(uuid(1), receive, key)).ok).toBe(false);
      expect((await returnDepositAction(uuid(1), giveBack, key)).ok).toBe(false);
    }
    expect(callAction).not.toHaveBeenCalled();
  });

  it("una devolucion de 0 en total no sale", async () => {
    expect(
      (await returnDepositAction(uuid(1), { ...giveBack, toLesseeAmount: 0 }, "clave-de-prueba-1"))
        .ok,
    ).toBe(false);
    expect(callAction).not.toHaveBeenCalled();
  });
});

describe("busquedas del alta", () => {
  it("con menos de 2 letras no pregunta a la API", async () => {
    expect(await searchPeopleAction(" a ")).toEqual({ ok: true, data: [] });
    expect(await searchManagedPropertiesAction("")).toEqual({ ok: true, data: [] });
    expect(callAction).not.toHaveBeenCalled();
  });

  it("escapa el texto y devuelve solo los items", async () => {
    callAction.mockResolvedValue({ ok: true, data: { items: [{ id: uuid(1) }], total: 1 } });
    const result = await searchPeopleAction("Ana & Co");
    expect(callAction.mock.calls[0]![0]).toBe("/management/people?q=Ana%20%26%20Co&pageSize=10");
    expect(result).toEqual({ ok: true, data: [{ id: uuid(1) }] });
  });

  it("un fallo de la API se devuelve tal cual", async () => {
    const failure = {
      ok: false,
      kind: "unavailable",
      statusCode: 503,
      message: "x",
      fieldErrors: [],
    };
    callAction.mockResolvedValue(failure);
    expect(await searchManagedPropertiesAction("san")).toBe(failure);
  });
});
