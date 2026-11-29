// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { seriousViolations } from "@/test/axe";
import { statsDto } from "@/modules/management/overview/fixtures";
import { TenantManagementCard } from "./tenant-management-card";

const TZ = "America/Argentina/Cordoba";

describe("B4 · tarjeta «Gestión» del backoffice", () => {
  it("muestra la feature activa y solo conteos, con la aclaración de alcance", async () => {
    const { container } = render(<TenantManagementCard data={statsDto()} timeZone={TZ} />);
    expect(screen.getByRole("heading", { name: "Gestión inmobiliaria" })).toBeTruthy();
    expect(screen.getByText("Activa")).toBeTruthy();
    expect(screen.getByText("412")).toBeTruthy();
    expect(screen.getByText("5.230")).toBeTruthy();
    expect(screen.getByText(/no ve nombres, documentos ni importes/)).toBeTruthy();
    // Ningun importe ni nombre: solo cantidades y marcas de tiempo.
    expect(container.textContent).not.toMatch(/\$/);
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("sin movimientos no inventa una fecha", () => {
    render(
      <TenantManagementCard
        data={statsDto({
          stats: { ...statsDto().stats!, lastLedgerActivityAt: null, ledgerTransactionsCount: 0 },
        })}
        timeZone={TZ}
      />,
    );
    expect(screen.getByText("Sin movimientos")).toBeTruthy();
  });

  it("feature apagada: lo dice y manda a Funcionalidades", () => {
    render(
      <TenantManagementCard
        data={statsDto({ featureEnabled: false, stats: null })}
        timeZone={TZ}
      />,
    );
    expect(screen.getByText("No activa")).toBeTruthy();
    expect(screen.getByText(/Se activa en «Funcionalidades»/)).toBeTruthy();
  });

  it("feature recién activada: todavía no hay conteos", () => {
    render(<TenantManagementCard data={statsDto({ stats: null })} timeZone={TZ} />);
    expect(screen.getByText(/todavía no hay conteos/)).toBeTruthy();
  });

  it("si no se pudo leer, avisa", () => {
    render(<TenantManagementCard data={null} timeZone={TZ} />);
    expect(screen.getByRole("alert").textContent).toMatch(/No pudimos leer los conteos/);
  });
});
