// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { detail, uuid, visit, NOW } from "@/test/leads";
import { seriousViolations } from "@/test/axe";

const { refresh, transition, update, addActivity, createVisit, updateVisit } = vi.hoisted(() => ({
  refresh: vi.fn(),
  transition: vi.fn(),
  update: vi.fn(),
  addActivity: vi.fn(),
  createVisit: vi.fn(),
  updateVisit: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock("../actions/lead.actions", () => ({
  transitionLeadAction: transition,
  updateLeadAction: update,
  addLeadActivityAction: addActivity,
  createVisitAction: createVisit,
  updateVisitAction: updateVisit,
}));

import { LeadDetail, type LeadDetailProps } from "./lead-detail";

const TZ = "America/Argentina/Cordoba";
const assignees = [
  { id: uuid(90), name: "Mateo" },
  { id: uuid(91), name: "Ana" },
];

afterEach(() => vi.clearAllMocks());

function setup(props: Partial<LeadDetailProps> = {}) {
  const view = render(
    <LeadDetail lead={detail()} role="owner" timeZone={TZ} assignees={assignees} {...props} />,
  );
  return { view, user: userEvent.setup() };
}

describe("LeadDetail · P5 contenido", () => {
  it("contacto con enlaces a WhatsApp, telefono y email", () => {
    setup();
    expect(screen.getByRole("heading", { level: 1, name: "Contacto 1" })).toBeTruthy();
    const wa = screen.getByRole("link", { name: /Abrir WhatsApp/ });
    expect(wa.getAttribute("href")).toBe("https://wa.me/5493434123456");
    expect(wa.getAttribute("rel")).toContain("noopener");
    expect(screen.getByRole("link", { name: "Llamar" }).getAttribute("href")).toBe(
      "tel:+5493434123456",
    );
    expect(screen.getByRole("link", { name: "Enviar email" }).getAttribute("href")).toBe(
      "mailto:laura@example.com",
    );
  });

  it("interes, atribucion y consentimiento", () => {
    setup();
    expect(screen.getByText("Casa 1")).toBeTruthy();
    expect(
      screen.getByText(
        "Google · Búsqueda orgánica · entró por el detalle de una propiedad · español",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(/Consentimiento: texto versión 2, aceptado el 13\/11\/2026/),
    ).toBeTruthy();
  });

  it("carga manual: sin atribucion de trafico y sin consentimiento", () => {
    setup({
      lead: detail({
        source: "manual_whatsapp",
        channel: null,
        platform: null,
        landingPageType: null,
        locale: null,
        consent: null,
        listing: null,
      }),
    });
    expect(screen.getByText("Carga manual: no vino del sitio.")).toBeTruthy();
    expect(screen.getByText(/Sin consentimiento registrado/)).toBeTruthy();
    expect(screen.getByText("Consulta general (sin publicación)")).toBeTruthy();
  });

  it("contacto anonimizado: no muestra datos ni enlaces", () => {
    setup({
      lead: detail({
        contact: { id: uuid(41), name: "Anonimizado", email: null, phone: null, anonymizedAt: NOW },
      }),
    });
    expect(screen.getByText(/fueron anonimizados/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /WhatsApp|Llamar|email/ })).toBeNull();
  });

  it("linea de tiempo: consulta, cambio de estado con motivo, nota y llamada con su autor", () => {
    setup({
      lead: detail({
        activities: [
          {
            id: uuid(60),
            type: "inquiry",
            body: "Hola\n<b>permuta</b>",
            user: null,
            data: { source: "form" },
            createdAt: NOW,
          },
          {
            id: uuid(61),
            type: "email",
            body: null,
            user: null,
            data: { template: "lead_new", recipient: "tenant" },
            createdAt: NOW,
          },
          {
            id: uuid(62),
            type: "status_change",
            body: null,
            user: { id: uuid(90), name: "Mateo" },
            data: { from: "contacted", to: "lost", lostReason: "price" },
            createdAt: NOW,
          },
          {
            id: uuid(63),
            type: "note",
            body: "Pidió fotos",
            user: { id: uuid(91), name: "Ana" },
            data: null,
            createdAt: NOW,
          },
          { id: uuid(64), type: "call", body: null, user: null, data: null, createdAt: NOW },
          {
            id: uuid(65),
            type: "visit",
            body: null,
            user: null,
            data: { visitId: uuid(21), event: "scheduled" },
            createdAt: NOW,
          },
        ] as never,
      }),
    });
    const list = screen.getByRole("list", { name: "Línea de tiempo" });
    expect(within(list).getByText("Consulta recibida")).toBeTruthy();
    expect(within(list).getByText("Aviso por email enviado a la inmobiliaria")).toBeTruthy();
    expect(within(list).getByText("Estado: Contactado → Perdido (Precio) · Mateo")).toBeTruthy();
    expect(within(list).getByText("Nota · Ana")).toBeTruthy();
    expect(within(list).getByText("Pidió fotos")).toBeTruthy();
    expect(within(list).getByText("Visita agendada")).toBeTruthy();
    // El texto del visitante se muestra como texto, nunca como HTML.
    expect(list.querySelector("b")).toBeNull();
    expect(within(list).getByText(/<b>permuta<\/b>/)).toBeTruthy();
  });

  it("sin violaciones graves de accesibilidad", async () => {
    const { view } = setup({ lead: detail({ visits: [visit(1)] }) });
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});

describe("LeadDetail · reasignacion", () => {
  it("manda assignedUserId (o null si se elige 'Sin asignar') y recarga", async () => {
    update.mockResolvedValue({ ok: true, data: detail() });
    const { user } = setup();
    await user.selectOptions(screen.getByLabelText("Asignado a"), uuid(91));
    await user.click(screen.getByRole("button", { name: "Guardar asignación" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(uuid(1), { assignedUserId: uuid(91) }));
    expect(await screen.findByText("Actualizamos la asignación.")).toBeTruthy();
    expect(refresh).toHaveBeenCalled();

    await user.selectOptions(screen.getByLabelText("Asignado a"), "");
    await user.click(screen.getByRole("button", { name: "Guardar asignación" }));
    await waitFor(() => expect(update).toHaveBeenLastCalledWith(uuid(1), { assignedUserId: null }));
  });

  it("un agente solo ve las opciones que recibe (el y el asignado actual)", () => {
    setup({ role: "agent", assignees: [{ id: uuid(92), name: "Yo" }] });
    const options = within(screen.getByLabelText("Asignado a"))
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options).toEqual(["Sin asignar", "Mateo", "Yo"]);
  });

  it("422 de la API (usuario invalido): muestra el mensaje y no recarga", async () => {
    update.mockResolvedValue({
      ok: false,
      kind: "validation",
      statusCode: 422,
      message: "El usuario no es válido",
      fieldErrors: [],
    });
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Guardar asignación" }));
    expect(await screen.findByText("El usuario no es válido")).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("LeadDetail · notas y llamadas", () => {
  it("texto vacio: error de validacion de shared y no llama a la API", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText(/El texto/)).toBeTruthy();
    expect(addActivity).not.toHaveBeenCalled();
  });

  it("guarda una llamada con su texto, limpia el campo y recarga", async () => {
    addActivity.mockResolvedValue({ ok: true, data: {} });
    const { user } = setup();
    await user.selectOptions(screen.getByLabelText("Tipo"), "call");
    await user.type(screen.getByLabelText("Texto"), "Quedamos en llamar mañana");
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() =>
      expect(addActivity).toHaveBeenCalledWith(uuid(1), {
        type: "call",
        body: "Quedamos en llamar mañana",
      }),
    );
    expect(await screen.findByText("Guardamos la actividad.")).toBeTruthy();
    expect((screen.getByLabelText("Texto") as HTMLTextAreaElement).value).toBe("");
    expect(refresh).toHaveBeenCalled();
  });
});

describe("LeadDetail · visitas (no cambian solas el estado del lead)", () => {
  it("lista visitas con la fecha en la zona de la inmobiliaria y avisa que el estado no cambia", () => {
    setup({ lead: detail({ visits: [visit(1)] }) });
    expect(screen.getByText("20/11/2026 10:30")).toBeTruthy();
    expect(screen.getByText("Agendada")).toBeTruthy();
    expect(screen.getByText(/no cambia el estado del lead/)).toBeTruthy();
  });

  it("agendar: convierte la hora de pared a UTC con la zona del tenant y NO transiciona el lead", async () => {
    createVisit.mockResolvedValue({ ok: true, data: visit(1) });
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Agendar visita" }));
    const dialog = screen.getByRole("dialog", { name: "Agendar visita" });
    await user.type(within(dialog).getByLabelText("Fecha y hora"), "2026-11-20T10:30");
    await user.selectOptions(within(dialog).getByLabelText("Acompaña"), uuid(91));
    await user.click(within(dialog).getByRole("button", { name: "Agendar" }));
    await waitFor(() =>
      expect(createVisit).toHaveBeenCalledWith({
        leadId: uuid(1),
        scheduledAt: "2026-11-20T13:30:00.000Z",
        agentId: uuid(91),
      }),
    );
    expect(await screen.findByText("Agendamos la visita.")).toBeTruthy();
    expect(transition).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
  });

  it("sin fecha: error en el campo y no llama a la API", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Agendar visita" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Agendar" }));
    expect(await within(dialog).findByText("Indicá la fecha y la hora de la visita")).toBeTruthy();
    expect(createVisit).not.toHaveBeenCalled();
  });

  it("fecha pasada (422 de la API en scheduledAt): el error va al campo de fecha", async () => {
    createVisit.mockResolvedValue({
      ok: false,
      kind: "validation",
      statusCode: 422,
      message: "x",
      fieldErrors: [{ field: "scheduledAt", message: "La fecha de la visita debe ser futura" }],
    });
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Agendar visita" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Fecha y hora"), "2020-01-01T10:00");
    await user.click(within(dialog).getByRole("button", { name: "Agendar" }));
    expect(await within(dialog).findByText("La fecha de la visita debe ser futura")).toBeTruthy();
  });

  it("completar: PUT status=completed, sin tocar el estado del lead", async () => {
    updateVisit.mockResolvedValue({ ok: true, data: visit(1, { status: "completed" }) });
    const { user } = setup({ lead: detail({ visits: [visit(1)] }) });
    await user.click(screen.getByRole("button", { name: "Marcar realizada" }));
    await waitFor(() =>
      expect(updateVisit).toHaveBeenCalledWith(visit(1).id, { status: "completed" }),
    );
    expect(await screen.findByText("La visita quedó como realizada.")).toBeTruthy();
    expect(transition).not.toHaveBeenCalled();
  });

  it("cancelar pide confirmacion y luego manda status=canceled", async () => {
    updateVisit.mockResolvedValue({ ok: true, data: visit(1, { status: "canceled" }) });
    const { user } = setup({ lead: detail({ visits: [visit(1)] }) });
    await user.click(screen.getByRole("button", { name: "Cancelar visita" }));
    expect(updateVisit).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "¿Cancelar esta visita?" });
    await user.click(within(dialog).getByRole("button", { name: "Sí, cancelar visita" }));
    await waitFor(() =>
      expect(updateVisit).toHaveBeenCalledWith(visit(1).id, { status: "canceled" }),
    );
    expect(transition).not.toHaveBeenCalled();
  });

  it("una visita ya realizada o cancelada no ofrece acciones; 409 recarga", async () => {
    updateVisit.mockResolvedValue({
      ok: false,
      kind: "conflict",
      statusCode: 409,
      message: "La visita ya fue realizada",
      fieldErrors: [],
    });
    const { user, view } = setup({
      lead: detail({ visits: [visit(1), visit(2, { status: "completed" })] }),
    });
    expect(screen.getAllByRole("button", { name: "Marcar realizada" })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Marcar realizada" }));
    expect(await screen.findByText("La visita ya fue realizada")).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
    view.unmount();
  });
});

describe("LeadDetail · el aviso del cambio de estado sobrevive a la recarga (L04)", () => {
  const props = { role: "owner", timeZone: TZ, assignees } as const;

  it("409: otro usuario movio el lead; al llegar el estado real por `router.refresh()` el aviso sigue a la vista", async () => {
    transition.mockResolvedValue({
      ok: false,
      kind: "conflict",
      statusCode: 409,
      code: "INVALID_TRANSITION",
      message: "",
      fieldErrors: [],
    });
    const user = userEvent.setup();
    const view = render(<LeadDetail lead={detail({ status: "new" })} {...props} />);
    await user.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(await screen.findByText(/cambió de estado mientras tanto/)).toBeTruthy();
    // La recarga trae el estado real (`contacted`): el selector se rearma, pero el aviso no puede desaparecer con ella.
    view.rerender(<LeadDetail lead={detail({ status: "contacted" })} {...props} />);
    expect(screen.getByText(/cambió de estado mientras tanto/)).toBeTruthy();
    const select = screen.getByLabelText("Cambiar estado");
    expect(
      within(select)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Visita agendada", "Negociando"]);
  });

  it("exito: el aviso 'quedó en' sigue a la vista cuando la pantalla recarga con el estado nuevo", async () => {
    transition.mockResolvedValue({ ok: true, data: detail({ status: "contacted" }) });
    const user = userEvent.setup();
    const view = render(<LeadDetail lead={detail({ status: "new" })} {...props} />);
    await user.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(await screen.findByText('El lead quedó en "Contactado".')).toBeTruthy();
    view.rerender(<LeadDetail lead={detail({ status: "contacted" })} {...props} />);
    expect(screen.getByText('El lead quedó en "Contactado".')).toBeTruthy();
  });
});
