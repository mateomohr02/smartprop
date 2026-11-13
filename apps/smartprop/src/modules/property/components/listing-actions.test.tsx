// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import type { ActionResult } from "../types/action-result";

const { push, refresh, transition, remove, duplicate } = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
  transition: vi.fn(),
  remove: vi.fn(),
  duplicate: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));
vi.mock("../actions/listing.actions", () => ({
  transitionListingAction: transition,
  deleteListingAction: remove,
}));
vi.mock("../actions/property.actions", () => ({ duplicatePropertyAction: duplicate }));

import { ListingActions, type ListingActionsProps } from "./listing-actions";

const ID = "3f2c1a40-5b1e-4c55-9d2a-0c9a8b7c6d5e";
const PROPERTY_ID = "7a1c1a40-5b1e-4c55-9d2a-0c9a8b7c6d5e";

const listing = (over: Partial<ListingActionsProps["listing"]> = {}) => ({
  id: ID,
  propertyId: PROPERTY_ID,
  operation: "sale" as const,
  status: "published" as const,
  title: "Casa 3 dorm. con pileta",
  ...over,
});

const fail = (over: Partial<Extract<ActionResult<null>, { ok: false }>>): ActionResult<null> => ({
  ok: false,
  kind: "unknown",
  statusCode: 500,
  message: "",
  fieldErrors: [],
  ...over,
});

afterEach(() => vi.clearAllMocks());

function setup(props: Partial<ListingActionsProps> = {}) {
  const view = render(<ListingActions role="owner" listing={listing()} {...props} />);
  return { view, user: userEvent.setup() };
}

const names = () =>
  screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent);

describe("ListingActions · botones por estado y rol (L02, D10, D22)", () => {
  it("publicada + owner: pausar y marcar vendida", () => {
    setup();
    expect(names()).toEqual([
      "Pausar: Casa 3 dorm. con pileta",
      "Marcar vendida: Casa 3 dorm. con pileta",
    ]);
  });

  it("publicada + agente: puede pausar pero NO ve 'Marcar vendida' (la API igual da 403)", () => {
    setup({ role: "agent" });
    expect(names()).toEqual(["Pausar: Casa 3 dorm. con pileta"]);
  });

  it("pausada: reactivar; en alquiler el cierre dice 'alquilada'", () => {
    setup({ listing: listing({ status: "paused", operation: "rent" }) });
    expect(names()).toEqual([
      "Reactivar: Casa 3 dorm. con pileta",
      "Marcar alquilada: Casa 3 dorm. con pileta",
    ]);
  });

  it("borrador: publicar y eliminar para owner; el agente solo publica", () => {
    const { view } = setup({ listing: listing({ status: "draft" }) });
    expect(names()).toEqual([
      "Publicar: Casa 3 dorm. con pileta",
      "Eliminar borrador: Casa 3 dorm. con pileta",
    ]);
    view.unmount();
    setup({ role: "agent", listing: listing({ status: "draft" }) });
    expect(names()).toEqual(["Publicar: Casa 3 dorm. con pileta"]);
  });

  it("cerrada: ninguna accion (no se reabre)", () => {
    setup({ listing: listing({ status: "closed" }) });
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("en P2 suma Editar (enlace) y Duplicar", () => {
    setup({ showEditAndDuplicate: true });
    expect(
      screen.getByRole("link", { name: "Editar: Casa 3 dorm. con pileta" }).getAttribute("href"),
    ).toBe(`/panel/propiedades/${PROPERTY_ID}/editar?publicacion=${ID}`);
    expect(screen.getByRole("button", { name: /^Duplicar/ })).toBeTruthy();
  });

  it("no tiene violaciones graves de accesibilidad", async () => {
    const { view } = setup({ showEditAndDuplicate: true });
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});

describe("ListingActions · confirmar al cerrar", () => {
  it("pide confirmacion con el texto del prototipo y no cierra hasta confirmar", async () => {
    transition.mockResolvedValue({ ok: true, data: { status: "closed" } });
    const onChanged = vi.fn();
    const { user } = setup({ onChanged });

    await user.click(screen.getByRole("button", { name: /^Marcar vendida/ }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain('¿Marcar "Casa 3 dorm. con pileta" como vendida?');
    expect(dialog.textContent).toContain("No se puede volver a abrir");
    expect(transition).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Sí, marcar vendida" }));
    await waitFor(() =>
      expect(transition).toHaveBeenCalledWith(ID, { to: "closed", reason: "sold" }),
    );
    expect(onChanged).toHaveBeenCalledWith("closed");
    expect(refresh).toHaveBeenCalled();
    expect(
      await screen.findByText("La publicación se cerró. No se puede volver a abrir."),
    ).toBeTruthy();
  });

  it("cancelar no llama a la API", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: /^Marcar vendida/ }));
    await user.click(await screen.findByRole("button", { name: "Cancelar" }));
    expect(transition).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("ListingActions · errores de la API", () => {
  it("422 PUBLISH_VALIDATION_FAILED: lista cada dato que falta y avisa al editor", async () => {
    transition.mockResolvedValue(
      fail({
        kind: "validation",
        statusCode: 422,
        code: "PUBLISH_VALIDATION_FAILED",
        fieldErrors: [
          {
            field: "listing.priceAmount",
            code: "PRICE_REQUIRED",
            message: "El precio es obligatorio",
          },
          { field: "media", code: "IMAGE_REQUIRED", message: "Cargá al menos una foto" },
        ],
      }),
    );
    const onPublishIssues = vi.fn();
    const { user } = setup({
      listing: listing({ status: "draft" }),
      showEditAndDuplicate: true,
      onPublishIssues,
    });

    await user.click(screen.getByRole("button", { name: /^Publicar/ }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Para publicar faltan 2 datos:");
    expect(alert.textContent).toContain("El precio es obligatorio");
    expect(alert.textContent).toContain("Cargá al menos una foto");
    expect(screen.getByRole("link", { name: "Completar los datos" })).toBeTruthy();
    expect(onPublishIssues).toHaveBeenCalledWith([
      expect.objectContaining({ field: "listing.priceAmount", step: 2 }),
      expect.objectContaining({ field: "media", step: 3 }),
    ]);
  });

  it("409 LISTING_CLOSED: explica que hay que crear una publicacion nueva y recarga", async () => {
    transition.mockResolvedValue(
      fail({ kind: "conflict", statusCode: 409, code: "LISTING_CLOSED" }),
    );
    const { user } = setup({ listing: listing({ status: "paused" }) });
    await user.click(screen.getByRole("button", { name: /^Reactivar/ }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "ya está cerrada y no se puede reabrir",
    );
    expect(refresh).toHaveBeenCalled();
  });

  it("403 (un agente que fuerza el cierre): muestra el mensaje de rol", async () => {
    transition.mockResolvedValue(fail({ kind: "forbidden", statusCode: 403, code: "FORBIDDEN" }));
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: /^Pausar/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("Tu rol no puede hacer esto");
  });

  it("sin conexion: avisa y deja reintentar", async () => {
    transition.mockResolvedValue(fail({ kind: "unavailable", statusCode: 0 }));
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: /^Pausar/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("No pudimos conectarnos");
    expect((screen.getByRole("button", { name: /^Pausar/ }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });
});

describe("ListingActions · eliminar y duplicar", () => {
  it("eliminar un borrador pide confirmacion", async () => {
    remove.mockResolvedValue({ ok: true, data: null });
    const { user } = setup({ listing: listing({ status: "draft" }) });
    await user.click(screen.getByRole("button", { name: /^Eliminar borrador/ }));
    expect((await screen.findByRole("dialog")).textContent).toContain("¿Eliminar el borrador");
    await user.click(screen.getByRole("button", { name: "Sí, eliminar" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(ID));
    expect(refresh).toHaveBeenCalled();
  });

  it("duplicar lleva al editor de la copia", async () => {
    duplicate.mockResolvedValue({ ok: true, data: { id: "9b1c1a40-5b1e-4c55-9d2a-0c9a8b7c6d5e" } });
    const { user } = setup({ showEditAndDuplicate: true });
    await user.click(screen.getByRole("button", { name: /^Duplicar/ }));
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        "/panel/propiedades/9b1c1a40-5b1e-4c55-9d2a-0c9a8b7c6d5e/editar",
      ),
    );
    expect(duplicate).toHaveBeenCalledWith(PROPERTY_ID);
  });
});
