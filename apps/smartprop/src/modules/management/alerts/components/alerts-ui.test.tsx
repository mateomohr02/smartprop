// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { overdueAlert, proposedAlert, summaryDto, uuid } from "@/test/management-gm3";

const actions = vi.hoisted(() => ({ dismissAlertAction: vi.fn() }));
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/" }));
vi.mock("../actions/alerts.actions", () => actions);

import { AlertFilters } from "./alert-filters";
import { AlertList } from "./alert-list";
import { AlertSummary } from "./alert-summary";

afterEach(() => vi.clearAllMocks());

const TZ = "America/Argentina/Cordoba";

describe("G12 · bandeja de alertas", () => {
  it("cada alerta dice qué pasa, con sus números, la gravedad y enlaces a la entidad", async () => {
    const { container } = render(
      <AlertList items={[overdueAlert(), proposedAlert()]} timeZone={TZ} />,
    );
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText("Crítica")).toBeTruthy();
    expect(within(items[0]!).getByText("Cuotas vencidas")).toBeTruthy();
    expect(within(items[0]!).getByText(/Atraso de 35 días/)).toBeTruthy();
    expect(
      within(items[0]!).getByRole("link", { name: "Contrato N.º 7" }).getAttribute("href"),
    ).toBe(`/panel/gestion/contratos/${uuid(1)}`);
    expect(within(items[0]!).getByRole("link", { name: "Ver la cuota" }).getAttribute("href")).toBe(
      `/panel/gestion/contratos/${uuid(1)}/cuotas/${uuid(21)}`,
    );
    expect(within(items[1]!).getByText("Atención")).toBeTruthy();
    expect(
      within(items[1]!).getByRole("link", { name: "Ver los ajustes" }).getAttribute("href"),
    ).toBe(`/panel/gestion/ajustes?contrato=${uuid(1)}`);
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("descartar manda la acción, avisa que vuelve si empeora y refresca", async () => {
    actions.dismissAlertAction.mockResolvedValue({ ok: true, data: overdueAlert() });
    const user = userEvent.setup();
    render(<AlertList items={[overdueAlert()]} timeZone={TZ} />);
    await user.click(screen.getByRole("button", { name: /Descartar la alerta: Cuotas vencidas/ }));
    await waitFor(() => expect(actions.dismissAlertAction).toHaveBeenCalledWith(uuid(101)));
    expect(await screen.findByText(/vuelve a aparecer/)).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
  });

  it("una alerta que ya se resolvió sola (409) se explica y se refresca la lista", async () => {
    actions.dismissAlertAction.mockResolvedValue({
      ok: false,
      kind: "conflict",
      statusCode: 409,
      code: "INVALID_TRANSITION",
      message: "La alerta ya no aplica",
      fieldErrors: [],
    });
    const user = userEvent.setup();
    render(<AlertList items={[overdueAlert()]} timeZone={TZ} />);
    await user.click(screen.getByRole("button", { name: /Descartar/ }));
    expect(await screen.findByText("Esa alerta ya se resolvió sola.")).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
  });

  it("un 403 muestra el mensaje de permisos (la API decide el rol)", async () => {
    actions.dismissAlertAction.mockResolvedValue({
      ok: false,
      kind: "forbidden",
      statusCode: 403,
      message: "Prohibido",
      fieldErrors: [],
    });
    const user = userEvent.setup();
    render(<AlertList items={[overdueAlert()]} timeZone={TZ} />);
    await user.click(screen.getByRole("button", { name: /Descartar/ }));
    expect(await screen.findByText(/No tenés permiso para hacer esto/)).toBeTruthy();
  });

  it("una alerta descartada no ofrece descartar de nuevo", () => {
    render(<AlertList items={[{ ...overdueAlert(), status: "dismissed" }]} timeZone={TZ} />);
    expect(screen.queryByRole("button", { name: /Descartar/ })).toBeNull();
  });
});

describe("G12 · resumen", () => {
  it("muestra el total, las gravedades y cuántas hay de cada tipo", async () => {
    const { container } = render(<AlertSummary summary={summaryDto()} />);
    expect(screen.getByText("3 alertas abiertas")).toBeTruthy();
    expect(screen.getByText("2 crítica")).toBeTruthy();
    expect(screen.getByText("1 atención")).toBeTruthy();
    expect(screen.getByText("Cuotas vencidas: 2")).toBeTruthy();
    expect(screen.getByText("Ajustes por confirmar: 1")).toBeTruthy();
    expect(screen.queryByText(/Contratos por vencer/)).toBeNull();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("cada contador es un enlace que filtra la bandeja y se combina con el otro", () => {
    render(<AlertSummary summary={summaryDto()} />);
    const types = within(screen.getByRole("navigation", { name: "Filtrar por tipo" }));
    expect(types.getByRole("link", { name: "Cuotas vencidas: 2" }).getAttribute("href")).toBe(
      "/panel/gestion/alertas?tipo=overdue",
    );
    const severities = within(screen.getByRole("navigation", { name: "Filtrar por gravedad" }));
    expect(severities.getByRole("link", { name: "2 crítica" }).getAttribute("href")).toBe(
      "/panel/gestion/alertas?gravedad=critical",
    );
  });

  it("marca el contador activo, lo quita al tocarlo y conserva el otro filtro", () => {
    render(
      <AlertSummary
        summary={summaryDto()}
        filters={{ status: "open", severity: "critical", type: "overdue" }}
      />,
    );
    const type = screen.getByRole("link", { name: "Cuotas vencidas: 2" });
    expect(type.getAttribute("aria-current")).toBe("true");
    expect(type.getAttribute("href")).toBe("/panel/gestion/alertas?gravedad=critical");
    const severity = screen.getByRole("link", { name: "2 crítica" });
    expect(severity.getAttribute("aria-current")).toBe("true");
    expect(severity.getAttribute("href")).toBe("/panel/gestion/alertas?tipo=overdue");
    // Otro tipo suma al filtro de gravedad que ya hay.
    expect(
      screen.getByRole("link", { name: "Ajustes por confirmar: 1" }).getAttribute("href"),
    ).toBe("/panel/gestion/alertas?gravedad=critical&tipo=adjustment_proposed");
  });

  it("si la lista muestra otro estado, los contadores llevan a las abiertas y no figuran activos", () => {
    render(
      <AlertSummary
        summary={summaryDto()}
        filters={{ status: "dismissed", severity: "", type: "overdue" }}
      />,
    );
    const type = screen.getByRole("link", { name: "Cuotas vencidas: 2" });
    expect(type.getAttribute("aria-current")).toBeNull();
    expect(type.getAttribute("href")).toBe("/panel/gestion/alertas?tipo=overdue");
  });

  it("sin alertas abiertas lo dice", () => {
    render(
      <AlertSummary
        summary={summaryDto({
          total: 0,
          bySeverity: { info: 0, warning: 0, critical: 0 },
          byType: Object.fromEntries(
            Object.keys(summaryDto().byType).map((k) => [k, 0]),
          ) as ReturnType<typeof summaryDto>["byType"],
        })}
      />,
    );
    expect(screen.getByText("No hay alertas abiertas.")).toBeTruthy();
  });
});

describe("G12 · filtros", () => {
  it("formulario GET con estado, gravedad y tipo precargados desde la URL", async () => {
    const { container } = render(
      <AlertFilters filters={{ status: "dismissed", severity: "critical", type: "overdue" }} />,
    );
    const form = screen.getAllByRole("search")[0]!;
    expect(form.getAttribute("method")).toBe("get");
    expect((within(form).getByLabelText("Estado") as HTMLSelectElement).value).toBe("dismissed");
    expect((within(form).getByLabelText("Gravedad") as HTMLSelectElement).value).toBe("critical");
    expect((within(form).getByLabelText("Tipo") as HTMLSelectElement).value).toBe("overdue");
    expect(within(form).getByRole("link", { name: "Limpiar filtros" }).getAttribute("href")).toBe(
      "/panel/gestion/alertas",
    );
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("sin filtros aplicados no ofrece quitarlos", () => {
    render(<AlertFilters filters={{ status: "open", severity: "", type: "" }} />);
    expect(screen.queryByRole("link", { name: "Limpiar filtros" })).toBeNull();
  });
});
