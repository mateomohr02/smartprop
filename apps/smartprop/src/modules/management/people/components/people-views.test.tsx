// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { managed, person, personForAgent, summary, uuid } from "@/test/management";

const { refresh, archive, unarchive } = vi.hoisted(() => ({
  refresh: vi.fn(),
  archive: vi.fn(),
  unarchive: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock("../actions/people.actions", () => ({
  archivePersonAction: archive,
  unarchivePersonAction: unarchive,
}));

import { ManagedPropertiesTable } from "./managed-properties-table";
import { PeopleTable } from "./people-table";
import { PersonDetail } from "./person-detail";

afterEach(() => vi.clearAllMocks());

describe("PeopleTable · lista de personas (G2)", () => {
  it("documento y CBU enmascarados; nunca el número completo", async () => {
    const { container } = render(
      <PeopleTable
        items={[
          summary(1, { name: "Laura Gómez", roles: ["owner", "guarantor"] }),
          summary(2, { documentType: null, documentNumberMasked: null, cbuMasked: null }),
        ]}
      />,
    );
    expect(screen.getByRole("link", { name: "Laura Gómez" }).getAttribute("href")).toBe(
      `/panel/gestion/personas/${uuid(1)}`,
    );
    expect(screen.getByText("DNI ••••5678")).toBeTruthy();
    expect(screen.getByText("••••1234")).toBeTruthy();
    expect(screen.getByText("Sin documento")).toBeTruthy();
    expect(screen.getByText("Sin CBU")).toBeTruthy();
    expect(screen.getAllByText("Propietario").length).toBe(2);
    expect(screen.getByText("Garante")).toBeTruthy();
    expect(container.textContent).not.toMatch(/12345678|0170099220000067797370/);
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("agente: la API no manda el CBU y la columna ni existe", () => {
    render(<PeopleTable items={[summary(1, { cbuMasked: undefined })]} />);
    expect(screen.queryByRole("columnheader", { name: "CBU" })).toBeNull();
    expect(screen.queryByText("Sin CBU")).toBeNull();
  });

  it("archivada y anonimizada se distinguen con texto, no solo con color", () => {
    render(
      <PeopleTable
        items={[
          summary(1),
          summary(2, { archivedAt: "2026-10-01T00:00:00.000Z" }),
          summary(3, { anonymizedAt: "2026-10-01T00:00:00.000Z", name: "Persona anonimizada" }),
        ]}
      />,
    );
    expect(screen.getByText("Activa")).toBeTruthy();
    expect(screen.getByText("Archivada")).toBeTruthy();
    expect(screen.getByText("Anonimizada")).toBeTruthy();
  });
});

describe("PersonDetail · ficha (G2)", () => {
  it("dueño: ve el CBU enmascarado y lo muestra solo si lo pide", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <PersonDetail person={person(1)} role="owner" timeZone="America/Argentina/Buenos_Aires" />,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Persona 1" })).toBeTruthy();
    expect(screen.getByText("DNI 12345678")).toBeTruthy();
    expect(screen.getByText("••••7370")).toBeTruthy();
    expect(container.textContent).not.toContain("0170099220000067797370");
    await user.click(screen.getByRole("button", { name: "Mostrar CBU" }));
    expect(screen.getByText("0170099220000067797370")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Ocultar CBU" }));
    expect(container.textContent).not.toContain("0170099220000067797370");
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("agente: CBU y alias ocultos, sin 'Sin cargar' engañoso y sin archivar", () => {
    render(<PersonDetail person={personForAgent(1)} role="agent" timeZone={undefined} />);
    expect(screen.getByText(/solo los ven el dueño y los administradores/)).toBeTruthy();
    expect(screen.queryByText("CBU")).toBeNull();
    expect(screen.queryByRole("button", { name: /CBU/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Archivar" })).toBeNull();
    // Editar sigue disponible (la API decide); el CBU no se edita desde el formulario del agente.
    expect(screen.getByRole("link", { name: "Editar" })).toBeTruthy();
  });

  it("G8 · una persona propietaria enlaza a sus liquidaciones; el agente no", () => {
    const owner = { ...person(1), roles: ["owner" as const] };
    const first = render(<PersonDetail person={owner} role="admin" timeZone={undefined} />);
    expect(screen.getByRole("link", { name: "Liquidaciones" }).getAttribute("href")).toBe(
      `/panel/gestion/liquidaciones?propietario=${uuid(1)}`,
    );
    first.unmount();
    render(<PersonDetail person={{ ...owner }} role="agent" timeZone={undefined} />);
    expect(screen.queryByRole("link", { name: "Liquidaciones" })).toBeNull();
  });

  it("enlaza a sus contratos como inquilino (GET /management/contracts?lesseeId)", () => {
    const view = person(1);
    render(<PersonDetail person={view} role="owner" timeZone={undefined} />);
    const link = screen.getByRole("link", { name: "Ver sus contratos como inquilino" });
    expect(link.getAttribute("href")).toBe(`/panel/gestion/contratos?inquilino=${view.id}`);
  });

  it("CBU sin cargar (null) se dice distinto de oculto", () => {
    render(
      <PersonDetail
        person={person(1, { cbu: null, cbuAlias: null })}
        role="admin"
        timeZone={undefined}
      />,
    );
    expect(screen.getAllByText("Sin cargar").length).toBeGreaterThanOrEqual(2);
  });

  it("anonimizada: sin edición ni archivo, con aviso", () => {
    render(
      <PersonDetail
        person={person(1, {
          name: "Persona anonimizada",
          anonymizedAt: "2026-10-01T00:00:00.000Z",
          email: null,
          phone: null,
          address: null,
          documentType: null,
          documentNumber: null,
          cbu: null,
          cbuAlias: null,
        })}
        role="owner"
        timeZone={undefined}
      />,
    );
    expect(screen.getByText(/fueron anonimizados y no se pueden editar/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Editar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Archivar" })).toBeNull();
  });

  it("archivar pide confirmación y llama a la API; el 409 se muestra con su motivo", async () => {
    archive.mockResolvedValue({
      ok: false,
      kind: "conflict",
      statusCode: 409,
      code: "INVALID_TRANSITION",
      message: "La persona tiene un contrato vigente",
      fieldErrors: [],
    });
    const user = userEvent.setup();
    render(<PersonDetail person={person(1)} role="admin" timeZone={undefined} />);
    await user.click(screen.getByRole("button", { name: "Archivar" }));
    const dialog = screen.getByRole("dialog", { name: "¿Archivar a esta persona?" });
    expect(archive).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Archivar" }));
    await waitFor(() => expect(archive).toHaveBeenCalledWith(uuid(1)));
    expect(await screen.findByText("La persona tiene un contrato vigente")).toBeTruthy();
  });

  it("archivada: se puede desarchivar sin confirmar", async () => {
    unarchive.mockResolvedValue({ ok: true, data: person(1) });
    const user = userEvent.setup();
    render(
      <PersonDetail
        person={person(1, { archivedAt: "2026-10-01T00:00:00.000Z" })}
        role="owner"
        timeZone="America/Argentina/Buenos_Aires"
      />,
    );
    expect(screen.getByText(/Esta persona está archivada/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Desarchivar" }));
    await waitFor(() => expect(unarchive).toHaveBeenCalledWith(uuid(1)));
    expect(await screen.findByText("Persona desarchivada.")).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });
});

describe("ManagedPropertiesTable · inmuebles administrados (G3)", () => {
  it("titulares con su porcentaje y contrato vigente con fecha local", async () => {
    const { container } = render(
      <ManagedPropertiesTable
        items={[
          managed(1, {
            activeContract: {
              id: uuid(30),
              number: 12,
              lessee: { id: uuid(4), name: "Carlos Díaz" },
              endDate: "2028-03-01",
            },
          }),
          managed(2, { owners: [], totalBp: 0 }),
          managed(3, {
            owners: [{ person: { id: uuid(1), name: "Persona 1" }, shareBp: 6000 }],
            totalBp: 6000,
          }),
        ]}
      />,
    );
    expect(screen.getAllByText(/Persona 1 ·/).length).toBeGreaterThan(0);
    expect(screen.getByText("N.º 12 · hasta 01/03/2028")).toBeTruthy();
    expect(screen.getByText("Inquilino: Carlos Díaz")).toBeTruthy();
    expect(screen.getByText("Sin titulares cargados")).toBeTruthy();
    expect(screen.getByText("Porcentajes incompletos")).toBeTruthy();
    expect(screen.getAllByText("Sin contrato vigente").length).toBe(2);
    expect(screen.getByRole("link", { name: "Calle 1 100" }).getAttribute("href")).toBe(
      `/panel/gestion/inmuebles/${uuid(61)}`,
    );
    expect(await seriousViolations(container)).toEqual([]);
  });
});
