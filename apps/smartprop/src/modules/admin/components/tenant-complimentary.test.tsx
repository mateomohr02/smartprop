// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { tenantDetail, uuid } from "@/test/admin";
import {
  TenantComplimentary,
  type ClearComplimentaryAction,
  type SetComplimentaryAction,
} from "./tenant-complimentary";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock("../actions/complimentary.actions", () => ({
  setTenantComplimentaryAction: vi.fn(),
  clearTenantComplimentaryAction: vi.fn(),
}));

beforeAll(() => {
  const css = (globalThis as { CSS?: { escape?: (value: string) => string } }).CSS ?? {};
  css.escape ??= (value: string) => value;
  (globalThis as { CSS?: unknown }).CSS = css;
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});
afterEach(() => vi.clearAllMocks());

const TZ = "America/Argentina/Cordoba";
const TENANT = uuid(1);
const MARK = { reason: "Piloto sin cargo por acuerdo", since: "2026-11-20T15:00:00.000Z" };
const failure = (over: Record<string, unknown>) => ({
  ok: false as const,
  kind: "unknown" as const,
  statusCode: 500,
  message: "texto de la API",
  fieldErrors: [],
  ...over,
});

function setup(
  complimentary: typeof MARK | null,
  actions: { set?: SetComplimentaryAction; clear?: ClearComplimentaryAction } = {},
) {
  const set =
    actions.set ??
    vi.fn<SetComplimentaryAction>().mockResolvedValue({ ok: true, data: tenantDetail() });
  const clear =
    actions.clear ??
    vi.fn<ClearComplimentaryAction>().mockResolvedValue({ ok: true, data: tenantDetail() });
  const view = render(
    <TenantComplimentary
      tenantId={TENANT}
      complimentary={complimentary}
      timeZone={TZ}
      setAction={set}
      clearAction={clear}
    />,
  );
  return { set, clear, view, user: userEvent.setup() };
}

describe("Bonificacion de la suscripcion · sin marca", () => {
  it("dice que no esta bonificada, pide motivo y no incluye datos personales", async () => {
    const { view } = setup(null);
    expect(screen.getByRole("heading", { name: "Bonificación de la suscripción" })).toBeTruthy();
    expect(screen.getByText("Esta inmobiliaria no está bonificada.")).toBeTruthy();
    expect(screen.getByText(/No incluyas datos personales/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Quitar bonificación" })).toBeNull();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("exige un motivo de 3 a 200 caracteres y no llama a la accion si es invalido", async () => {
    const { user, set } = setup(null);
    await user.type(screen.getByLabelText("Motivo"), "ab");
    await user.click(screen.getByRole("button", { name: "Bonificar suscripción" }));
    expect(await screen.findByText("El motivo debe tener al menos 3 caracteres")).toBeTruthy();
    expect(set).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("pide confirmacion y recien despues manda el motivo recortado", async () => {
    const { user, set } = setup(null);
    await user.type(screen.getByLabelText("Motivo"), "  Acuerdo comercial del piloto  ");
    await user.click(screen.getByRole("button", { name: "Bonificar suscripción" }));
    expect(set).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Sí, bonificar" }));
    expect(set).toHaveBeenCalledWith(TENANT, { reason: "Acuerdo comercial del piloto" });
    expect(await screen.findByText("Suscripción bonificada.")).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("cancelar la confirmacion no llama a la accion", async () => {
    const { user, set } = setup(null);
    await user.type(screen.getByLabelText("Motivo"), "Acuerdo comercial");
    await user.click(screen.getByRole("button", { name: "Bonificar suscripción" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: /Cancelar/ }),
    );
    expect(set).not.toHaveBeenCalled();
  });

  it("409 INVALID_TRANSITION (dada de baja): mensaje en español", async () => {
    const set = vi
      .fn<SetComplimentaryAction>()
      .mockResolvedValue(
        failure({ kind: "conflict", statusCode: 409, code: "INVALID_TRANSITION" }),
      );
    const { user } = setup(null, { set });
    await user.type(screen.getByLabelText("Motivo"), "Acuerdo comercial");
    await user.click(screen.getByRole("button", { name: "Bonificar suscripción" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Sí, bonificar" }),
    );
    expect((await screen.findByRole("alert")).textContent).toMatch(/dada de baja/);
  });

  it("409 SUBSCRIPTION_ACTIVE (ya paga): mensaje fijo en español", async () => {
    const set = vi.fn<SetComplimentaryAction>().mockResolvedValue(
      failure({
        kind: "conflict",
        statusCode: 409,
        code: "SUBSCRIPTION_ACTIVE",
        message: "texto crudo de la API",
      }),
    );
    const { user } = setup(null, { set });
    await user.type(screen.getByLabelText("Motivo"), "Acuerdo comercial");
    await user.click(screen.getByRole("button", { name: "Bonificar suscripción" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Sí, bonificar" }),
    );
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/ya paga una suscripción: no se puede bonificar/);
    expect(alert.textContent).not.toMatch(/texto crudo/);
  });

  it.each([
    ["unknown", 500],
    ["unavailable", 503],
  ] as const)(
    "fallo %s: texto fijo en español, nunca el mensaje crudo de la API",
    async (kind, statusCode) => {
      const set = vi
        .fn<SetComplimentaryAction>()
        .mockResolvedValue(
          failure({ kind, statusCode, message: "SequelizeConnectionError: password=secreto" }),
        );
      const { user } = setup(null, { set });
      await user.type(screen.getByLabelText("Motivo"), "Acuerdo comercial");
      await user.click(screen.getByRole("button", { name: "Bonificar suscripción" }));
      await user.click(
        within(await screen.findByRole("dialog")).getByRole("button", { name: "Sí, bonificar" }),
      );
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).not.toMatch(/Sequelize|secreto/);
      expect(alert.textContent?.length).toBeGreaterThan(10);
    },
  );

  it("422 del motivo va al campo", async () => {
    const set = vi.fn<SetComplimentaryAction>().mockResolvedValue(
      failure({
        kind: "validation",
        statusCode: 422,
        fieldErrors: [{ field: "reason", message: "Motivo no permitido" }],
      }),
    );
    const { user } = setup(null, { set });
    await user.type(screen.getByLabelText("Motivo"), "Acuerdo comercial");
    await user.click(screen.getByRole("button", { name: "Bonificar suscripción" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Sí, bonificar" }),
    );
    expect(await screen.findByText("Motivo no permitido")).toBeTruthy();
  });
});

describe("Bonificacion de la suscripcion · con marca", () => {
  it("el motivo es texto libre: se ve literal y nunca crea elementos (sin XSS)", () => {
    const payload = "<img src=x onerror=alert(1)>";
    const { view } = setup({ ...MARK, reason: payload });
    expect(screen.getByText(payload)).toBeTruthy();
    expect(view.container.querySelector("img")).toBeNull();
    expect(view.container.querySelector("[onerror]")).toBeNull();
  });

  it("muestra motivo y desde cuando, sin el formulario de alta", async () => {
    const { view } = setup(MARK);
    expect(screen.getByText("Esta inmobiliaria está bonificada.")).toBeTruthy();
    expect(screen.getByText("Piloto sin cargo por acuerdo")).toBeTruthy();
    expect(screen.getByText(/20\/11\/2026/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Bonificar suscripción" })).toBeNull();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("quitar pide confirmacion y recien despues llama a la accion", async () => {
    const { user, clear } = setup(MARK);
    await user.click(screen.getByRole("button", { name: "Quitar bonificación" }));
    expect(clear).not.toHaveBeenCalled();
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Sí, quitar" }),
    );
    expect(clear).toHaveBeenCalledWith(TENANT);
    expect(await screen.findByText("Bonificación quitada.")).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("si la API falla al quitar, muestra el error y no recarga", async () => {
    const clear = vi
      .fn<ClearComplimentaryAction>()
      .mockResolvedValue(failure({ kind: "unavailable", statusCode: 503 }));
    const { user } = setup(MARK, { clear });
    await user.click(screen.getByRole("button", { name: "Quitar bonificación" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Sí, quitar" }),
    );
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });
});
