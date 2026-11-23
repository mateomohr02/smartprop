import { describe, expect, it } from "vitest";
import { firstIssue, ID } from "../collect-keys.fixtures.js";
import {
  ContactInputSchema,
  CreateLeadActivitySchema,
  CreateManualLeadSchema,
  CreateVisitSchema,
  LeadListQuerySchema,
  TransitionLeadSchema,
  UpdateLeadSchema,
  UpdateVisitSchema,
  VisitListQuerySchema,
} from "./index.js";

describe("ContactInputSchema", () => {
  it("acepta nombre con email, con teléfono o con ambos", () => {
    expect(ContactInputSchema.safeParse({ name: "Ana", email: "ANA@x.com" }).success).toBe(true);
    expect(ContactInputSchema.safeParse({ name: "Ana", phone: "343 412 3456" }).success).toBe(true);
    const both = ContactInputSchema.parse({
      name: " Ana ",
      email: " ANA@x.com ",
      phone: "343 412 3456",
    });
    expect(both).toEqual({ name: "Ana", email: "ana@x.com", phone: "3434123456" });
  });

  it("rechaza sin email ni teléfono y sin nombre", () => {
    expect(firstIssue(ContactInputSchema.safeParse({ name: "Ana" }))?.message).toBe(
      "Ingresá un email válido o un teléfono.",
    );
    expect(ContactInputSchema.safeParse({ email: "ana@x.com" }).success).toBe(false);
  });
});

describe("CreateManualLeadSchema (P4, carga manual)", () => {
  const valid = { name: "Carla M.", phone: "343 412 3456", source: "manual_whatsapp" };

  it("acepta lo mínimo: nombre, teléfono y origen", () => {
    const r = CreateManualLeadSchema.safeParse(valid);
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.phone).toBe("3434123456");
  });

  it("acepta publicación, asignado y mensaje opcionales (y `null` para 'sin asignar')", () => {
    const r = CreateManualLeadSchema.safeParse({
      ...valid,
      listingId: ID.a,
      assignedUserId: null,
      message: "Pregunta por la cochera",
    });
    expect(r.success).toBe(true);
  });

  it("rechaza el origen `form` (solo lo crea el sitio) y orígenes desconocidos", () => {
    expect(CreateManualLeadSchema.safeParse({ ...valid, source: "form" }).success).toBe(false);
    expect(CreateManualLeadSchema.safeParse({ ...valid, source: "telegram" }).success).toBe(false);
    expect(CreateManualLeadSchema.safeParse({ ...valid, source: undefined }).success).toBe(false);
  });

  it("rechaza sin email ni teléfono y con un teléfono inválido", () => {
    expect(
      CreateManualLeadSchema.safeParse({ name: "Carla", source: "manual_phone" }).success,
    ).toBe(false);
    expect(CreateManualLeadSchema.safeParse({ ...valid, phone: "abc" }).success).toBe(false);
  });

  it("PROHIBIDO: no acepta estado ni atribución ni tenant (se descartan)", () => {
    const r = CreateManualLeadSchema.parse({
      ...valid,
      status: "won",
      channel: "organic_search",
      tenantId: ID.b,
    });
    for (const key of ["status", "channel", "tenantId"]) expect(r).not.toHaveProperty(key);
  });
});

describe("UpdateLeadSchema", () => {
  it("acepta reasignar, desasignar (null) y cambiar la publicación", () => {
    expect(UpdateLeadSchema.safeParse({ assignedUserId: ID.a }).success).toBe(true);
    expect(UpdateLeadSchema.safeParse({ assignedUserId: null }).success).toBe(true);
    expect(UpdateLeadSchema.safeParse({ listingId: null }).success).toBe(true);
  });

  it("rechaza un cuerpo vacío y ids que no son UUID", () => {
    expect(firstIssue(UpdateLeadSchema.safeParse({}))?.message).toBe(
      "Indicá al menos un dato para actualizar",
    );
    expect(UpdateLeadSchema.safeParse({ assignedUserId: "mateo" }).success).toBe(false);
  });

  it("PROHIBIDO: el estado y el contacto no se cambian por acá", () => {
    const r = UpdateLeadSchema.parse({ assignedUserId: ID.a, status: "won", contactId: ID.b });
    expect(r).toEqual({ assignedUserId: ID.a });
  });
});

describe("TransitionLeadSchema (L04, motivo de pérdida)", () => {
  it("acepta cualquier destino sin motivo, salvo `lost`", () => {
    for (const to of ["contacted", "visit_scheduled", "visited", "negotiating", "won"]) {
      expect(TransitionLeadSchema.safeParse({ to }).success, to).toBe(true);
    }
  });

  it("`lost` exige el motivo", () => {
    expect(TransitionLeadSchema.safeParse({ to: "lost", lostReason: "price" }).success).toBe(true);
    const r = TransitionLeadSchema.safeParse({ to: "lost" });
    expect(r.success).toBe(false);
    expect(firstIssue(r)).toEqual({
      message: "Indicá por qué se perdió el lead",
      path: "lostReason",
    });
  });

  it("un motivo con otro destino es inválido", () => {
    const r = TransitionLeadSchema.safeParse({ to: "contacted", lostReason: "price" });
    expect(r.success).toBe(false);
    expect(firstIssue(r)?.message).toBe("El motivo solo corresponde a un lead perdido");
  });

  it("rechaza `new` como destino y motivos fuera de la lista de D6", () => {
    expect(TransitionLeadSchema.safeParse({ to: "new" }).success).toBe(false);
    expect(TransitionLeadSchema.safeParse({ to: "lost", lostReason: "aburrimiento" }).success).toBe(
      false,
    );
    for (const lostReason of [
      "price",
      "location",
      "financing",
      "no_response",
      "went_elsewhere",
      "other",
    ]) {
      expect(TransitionLeadSchema.safeParse({ to: "lost", lostReason }).success, lostReason).toBe(
        true,
      );
    }
  });
});

describe("CreateLeadActivitySchema", () => {
  it("acepta una nota y una llamada", () => {
    expect(
      CreateLeadActivitySchema.safeParse({ type: "note", body: "Pidió fotos del patio" }).success,
    ).toBe(true);
    expect(CreateLeadActivitySchema.safeParse({ type: "call", body: "No atendió" }).success).toBe(
      true,
    );
  });

  it("rechaza los tipos que genera el sistema, el texto vacío y el texto demasiado largo", () => {
    for (const type of ["inquiry", "status_change", "visit", "email"]) {
      expect(CreateLeadActivitySchema.safeParse({ type, body: "x" }).success, type).toBe(false);
    }
    expect(CreateLeadActivitySchema.safeParse({ type: "note", body: "  " }).success).toBe(false);
    expect(
      CreateLeadActivitySchema.safeParse({ type: "note", body: "a".repeat(5001) }).success,
    ).toBe(false);
    expect(
      CreateLeadActivitySchema.safeParse({ type: "note", body: "a".repeat(5000) }).success,
    ).toBe(true);
  });
});

describe("LeadListQuerySchema (P4)", () => {
  it("aplica los valores por defecto", () => {
    expect(LeadListQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: 20,
      order: "desc",
      sort: "createdAt",
      // D40 (expand): campos nuevos
      sorts: [{ field: "createdAt", dir: "desc" }],
      filters: {},
    });
  });

  it("acepta filtros por URL: estado, 'mis leads', no leídos y rango de días", () => {
    const r = LeadListQuerySchema.parse({
      status: "new",
      assignee: "me",
      unseen: "true",
      q: " laura ",
      from: "2026-11-01",
      to: "2026-11-14",
      page: "2",
    });
    expect(r).toMatchObject({ status: "new", assignee: "me", unseen: true, q: "laura", page: 2 });
    expect(LeadListQuerySchema.safeParse({ assignee: "unassigned" }).success).toBe(true);
    expect(LeadListQuerySchema.safeParse({ assignee: ID.a }).success).toBe(true);
  });

  it("rechaza estado, asignación, fechas y orden inválidos", () => {
    expect(LeadListQuerySchema.safeParse({ status: "archived" }).success).toBe(false);
    expect(LeadListQuerySchema.safeParse({ assignee: "todos" }).success).toBe(false);
    expect(LeadListQuerySchema.safeParse({ unseen: "yes" }).success).toBe(false);
    expect(LeadListQuerySchema.safeParse({ from: "2026-13-01" }).success).toBe(false);
    expect(LeadListQuerySchema.safeParse({ from: "01/11/2026" }).success).toBe(false);
    expect(LeadListQuerySchema.safeParse({ sort: "name" }).success).toBe(false);
    expect(LeadListQuerySchema.safeParse({ pageSize: 101 }).success).toBe(false);
  });

  it("rechaza un rango con la fecha inicial posterior a la final", () => {
    const r = LeadListQuerySchema.safeParse({ from: "2026-11-14", to: "2026-11-01" });
    expect(r.success).toBe(false);
    expect(firstIssue(r)?.message).toBe("La fecha inicial no puede ser posterior a la final");
  });
});

describe("visitas", () => {
  const scheduledAt = "2026-11-20T13:00:00Z";

  it("CreateVisitSchema acepta lead + fecha, y publicación y agente opcionales", () => {
    expect(CreateVisitSchema.safeParse({ leadId: ID.a, scheduledAt }).success).toBe(true);
    expect(
      CreateVisitSchema.safeParse({
        leadId: ID.a,
        listingId: ID.b,
        agentId: null,
        scheduledAt: "2026-11-20T10:00:00-03:00",
      }).success,
    ).toBe(true);
  });

  it("CreateVisitSchema rechaza sin lead, sin fecha o con fecha sin zona horaria", () => {
    expect(CreateVisitSchema.safeParse({ scheduledAt }).success).toBe(false);
    expect(CreateVisitSchema.safeParse({ leadId: ID.a }).success).toBe(false);
    expect(
      CreateVisitSchema.safeParse({ leadId: ID.a, scheduledAt: "2026-11-20T13:00:00" }).success,
    ).toBe(false);
    expect(CreateVisitSchema.safeParse({ leadId: ID.a, scheduledAt: "mañana" }).success).toBe(
      false,
    );
  });

  it("UpdateVisitSchema acepta realizar, cancelar o reprogramar, una cosa por vez", () => {
    expect(UpdateVisitSchema.safeParse({ status: "completed" }).success).toBe(true);
    expect(UpdateVisitSchema.safeParse({ status: "canceled" }).success).toBe(true);
    expect(UpdateVisitSchema.safeParse({ scheduledAt }).success).toBe(true);
  });

  it("UpdateVisitSchema rechaza vacío, `scheduled` como destino y estado + fecha juntos", () => {
    expect(UpdateVisitSchema.safeParse({}).success).toBe(false);
    expect(UpdateVisitSchema.safeParse({ status: "scheduled" }).success).toBe(false);
    expect(UpdateVisitSchema.safeParse({ status: "completed", scheduledAt }).success).toBe(false);
  });

  it("VisitListQuerySchema ordena ascendente por defecto y valida el rango de días", () => {
    expect(VisitListQuerySchema.parse({}).order).toBe("asc");
    expect(
      VisitListQuerySchema.safeParse({ status: "scheduled", agentId: ID.a, from: "2026-11-14" })
        .success,
    ).toBe(true);
    expect(VisitListQuerySchema.safeParse({ status: "pending" }).success).toBe(false);
    expect(VisitListQuerySchema.safeParse({ from: "2026-11-14", to: "2026-11-01" }).success).toBe(
      false,
    );
  });
});
