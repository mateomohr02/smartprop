// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { detail, uuid } from "@/test/leads";
import { seriousViolations } from "@/test/axe";
import type { ActionResult } from "../types/action-result";

const { refresh, transition } = vi.hoisted(() => ({ refresh: vi.fn(), transition: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock("../actions/lead.actions", () => ({ transitionLeadAction: transition }));

import { LeadStatusControl, type LeadStatusControlProps } from "./lead-status-control";

const ID = uuid(1);

const fail = (over: Partial<Extract<ActionResult<unknown>, { ok: false }>>) => ({
  ok: false as const,
  kind: "unknown" as const,
  statusCode: 500,
  message: "",
  fieldErrors: [],
  ...over,
});

afterEach(() => vi.clearAllMocks());

function setup(props: Partial<LeadStatusControlProps> = {}) {
  const view = render(<LeadStatusControl leadId={ID} status="new" role="agent" {...props} />);
  return { view, user: userEvent.setup() };
}

const options = () => screen.queryAllByRole("option").map((o) => o.textContent);

describe("LeadStatusControl · opciones segun L04 (checkLeadTransition/leadTransitionTargets)", () => {
  it("nuevo: solo 'Contactado' en el selector y 'Perdido…' aparte", () => {
    setup();
    expect(options()).toEqual(["Contactado"]);
    expect(screen.getByRole("button", { name: "Perdido…" })).toBeTruthy();
  });

  it("contactado: visita agendada y negociando (sin saltar a ganado)", () => {
    setup({ status: "contacted" });
    expect(options()).toEqual(["Visita agendada", "Negociando"]);
  });

  it("visita agendada: visitado o volver a contactado (visita cancelada)", () => {
    setup({ status: "visit_scheduled" });
    expect(options()).toEqual(["Visitado", "Contactado"]);
  });

  it("negociando: ganado", () => {
    setup({ status: "negotiating" });
    expect(options()).toEqual(["Ganado"]);
  });

  it("perdido: solo se puede reabrir como contactado, sin 'Perdido…'", () => {
    setup({ status: "lost" });
    expect(options()).toEqual(["Reabrir: Contactado"]);
    expect(screen.queryByRole("button", { name: "Perdido…" })).toBeNull();
  });

  it("ganado es terminal: no hay controles y lo explica", () => {
    setup({ status: "won" });
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(/se ganó/)).toBeTruthy();
  });

  it("un rol que no es del tenant (superadmin) no ve controles; la API igual daria 403", () => {
    setup({ role: "superadmin" });
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("LeadStatusControl · acciones", () => {
  it("aplica la transicion elegida y recarga la pantalla", async () => {
    transition.mockResolvedValue({ ok: true, data: detail({ status: "negotiating" }) });
    const { user } = setup({ status: "contacted" });
    await user.selectOptions(screen.getByLabelText("Cambiar estado"), "negotiating");
    await user.click(screen.getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(transition).toHaveBeenCalledWith(ID, { to: "negotiating" }));
    expect(await screen.findByText('El lead quedó en "Negociando".')).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("perdido sin motivo: no llama a la API y pide el motivo (obligatorio, D6)", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Perdido…" }));
    const dialog = screen.getByRole("dialog", { name: "¿Por qué se perdió?" });
    await user.click(within(dialog).getByRole("button", { name: "Marcar perdido" }));
    expect(await within(dialog).findByText("Indicá por qué se perdió el lead")).toBeTruthy();
    expect(transition).not.toHaveBeenCalled();
  });

  it("perdido con motivo: manda to=lost y el motivo elegido, y cierra el dialogo", async () => {
    transition.mockResolvedValue({
      ok: true,
      data: detail({ status: "lost", lostReason: "price" }),
    });
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Perdido…" }));
    const dialog = screen.getByRole("dialog", { name: "¿Por qué se perdió?" });
    expect(
      within(dialog)
        .getAllByRole("radio")
        .map((r) => (r as HTMLInputElement).value),
    ).toEqual(["price", "location", "financing", "no_response", "went_elsewhere", "other"]);
    await user.click(within(dialog).getByLabelText("Precio"));
    await user.click(within(dialog).getByRole("button", { name: "Marcar perdido" }));
    await waitFor(() =>
      expect(transition).toHaveBeenCalledWith(ID, { to: "lost", lostReason: "price" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(refresh).toHaveBeenCalled();
  });

  it("409 INVALID_TRANSITION: otro usuario movio el lead; avisa y recarga el estado real", async () => {
    transition.mockResolvedValue(
      fail({ kind: "conflict", statusCode: 409, code: "INVALID_TRANSITION" }),
    );
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(await screen.findByText(/cambió de estado mientras tanto/)).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("403: mensaje claro del rol y no recarga", async () => {
    transition.mockResolvedValue(fail({ kind: "forbidden", statusCode: 403 }));
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(await screen.findByText(/Tu rol no puede hacer esto/)).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("404: el lead ya no es accesible; mensaje claro y recarga", async () => {
    transition.mockResolvedValue(fail({ kind: "not_found", statusCode: 404 }));
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(await screen.findByText("No encontramos este lead.")).toBeTruthy();
  });

  it("sin violaciones graves de accesibilidad (con el dialogo abierto)", async () => {
    const { view, user } = setup();
    expect(await seriousViolations(view.container)).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Perdido…" }));
    expect(await seriousViolations(document.body)).toEqual([]);
  });
});
