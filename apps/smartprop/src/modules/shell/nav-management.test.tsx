// @vitest-environment jsdom
import type { UserRole } from "@smartprop/shared";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";

const pathname = vi.hoisted(() => ({ current: "/panel" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));
vi.mock("@/modules/auth/actions/logout.action", () => ({ logoutAction: vi.fn() }));

import { AppShell } from "./components/app-shell";
import { ShellNav } from "./components/shell-nav";
import { NAV, navFor } from "./nav";

const labels = (items: ReturnType<typeof navFor>) => items.map((item) => item.label);

describe("menú del panel · grupo «Gestión» (D47)", () => {
  it("sin la feature `management` el grupo no aparece, para ningún rol", () => {
    for (const role of ["owner", "admin", "agent"] as const satisfies readonly UserRole[]) {
      const names = labels(navFor("panel", role));
      expect(names).not.toContain("Personas");
      expect(names).not.toContain("Inmuebles");
      expect(names).not.toContain("Contratos");
    }
    expect(labels(navFor("panel", "owner", []))).not.toContain("Personas");
  });

  it("con la feature, los tres roles ven Personas, Inmuebles y Contratos", () => {
    for (const role of ["owner", "admin", "agent"] as const) {
      const items = navFor("panel", role, ["management"]);
      expect(labels(items)).toEqual(expect.arrayContaining(["Personas", "Inmuebles", "Contratos"]));
    }
  });

  it("Ajustes, Alertas, Liquidaciones, Gastos, Caja y bancos, Reportes, Importar, Resumen y Configuración (G7, G12, G8, G9, G10, G13, G14, G1, G15) los ven solo el dueño y el admin; el agente no", () => {
    for (const role of ["owner", "admin"] as const) {
      const items = navFor("panel", role, ["management"]);
      expect(labels(items)).toEqual(
        expect.arrayContaining([
          "Cobranzas",
          "Ajustes",
          "Alertas",
          "Liquidaciones",
          "Gastos",
          "Caja y bancos",
          "Reportes",
          "Importar",
          "Resumen",
          "Configuración",
        ]),
      );
      expect(items.filter((item) => item.feature === "management")).toHaveLength(13);
    }
    const agent = navFor("panel", "agent", ["management"]);
    expect(labels(agent)).not.toContain("Ajustes");
    expect(labels(agent)).not.toContain("Alertas");
    expect(labels(agent)).not.toContain("Gastos");
    expect(labels(agent)).not.toContain("Caja y bancos");
    expect(labels(agent)).not.toContain("Liquidaciones");
    expect(labels(agent)).not.toContain("Reportes");
    expect(labels(agent)).not.toContain("Importar");
    expect(labels(agent)).not.toContain("Resumen");
    expect(labels(agent)).not.toContain("Configuración");
    // Cobranzas (G6) la ofrece a todos los roles: para el agente la API decide segun `agentsCanCollect`.
    expect(labels(agent)).toContain("Cobranzas");
    expect(agent.filter((item) => item.feature === "management")).toHaveLength(4);
    // Sin la feature no aparecen para nadie.
    expect(labels(navFor("panel", "owner", []))).not.toContain("Alertas");
  });

  it("otra feature no abre el grupo", () => {
    expect(labels(navFor("panel", "owner", ["blog"]))).not.toContain("Personas");
  });

  it("los items de gestión no son de la barra inferior del móvil (van en el cajón)", () => {
    expect(NAV.panel.filter((item) => item.feature === "management").some((i) => i.primary)).toBe(
      false,
    );
  });

  it("el backoffice no tiene items de gestión", () => {
    expect(NAV.admin.some((item) => item.feature !== undefined)).toBe(false);
  });

  it("ShellNav dibuja el encabezado «Gestión» con sus enlaces y marca el activo por prefijo", () => {
    pathname.current = "/panel/gestion/personas/abc";
    const { container } = render(
      <ShellNav label="Menú del panel" items={navFor("panel", "owner", ["management"])} />,
    );
    const group = screen.getByRole("list", { name: "Gestión" });
    expect(
      within(group)
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual([
      "Resumen",
      "Personas",
      "Inmuebles",
      "Contratos",
      "Cobranzas",
      "Ajustes",
      "Alertas",
      "Liquidaciones",
      "Gastos",
      "Caja y bancos",
      "Reportes",
      "Importar",
      "Configuración",
    ]);
    expect(
      within(group)
        .getAllByRole("link")
        .filter((a) => a.getAttribute("aria-current") === "page")
        .map((a) => a.textContent),
    ).toEqual(["Personas"]);
    expect(container.querySelectorAll("nav > ul > li").length).toBeGreaterThan(8);
  });

  it("ShellNav muestra el contador de alertas abiertas junto a «Alertas»", () => {
    pathname.current = "/panel/gestion/alertas";
    render(
      <ShellNav
        label="Menú del panel"
        items={navFor("panel", "owner", ["management"])}
        badges={{ "/panel/gestion/alertas": 3 }}
      />,
    );
    const link = screen.getByRole("link", { name: /Alertas/ });
    expect(link.getAttribute("aria-current")).toBe("page");
    expect(link.textContent).toBe("Alertas3 abiertas");
    expect(screen.getByRole("link", { name: "Ajustes" })).toBeTruthy();
  });

  it("ShellNav sin la feature no dibuja ningún encabezado de grupo", () => {
    pathname.current = "/panel";
    render(<ShellNav label="Menú del panel" items={navFor("panel", "owner")} />);
    expect(screen.queryByText("Gestión")).toBeNull();
    expect(screen.queryByRole("list", { name: "Gestión" })).toBeNull();
  });

  it("AppShell recibe las features y arma el menú; sin ellas, no hay grupo; accesible", async () => {
    pathname.current = "/panel";
    const profile = {
      name: "Ana Pérez",
      role: "owner" as const,
      tenant: { slug: "inmobiliaria-mohr", status: "active" as const },
    };
    const { container, rerender } = render(
      <AppShell area="panel" profile={profile} features={["management"]}>
        <h1>Hola</h1>
      </AppShell>,
    );
    expect(screen.getAllByRole("link", { name: "Personas" }).length).toBeGreaterThan(0);
    expect(await seriousViolations(container)).toEqual([]);

    rerender(
      <AppShell area="panel" profile={profile}>
        <h1>Hola</h1>
      </AppShell>,
    );
    expect(screen.queryByRole("link", { name: "Personas" })).toBeNull();
  });

  it("con el panel bloqueado por falta de pago, los enlaces de gestión quedan inactivos", () => {
    pathname.current = "/panel/suscripcion";
    render(
      <ShellNav
        label="Menú del panel"
        items={navFor("panel", "owner", ["management"])}
        onlyHref="/panel/suscripcion"
      />,
    );
    expect(screen.queryByRole("link", { name: "Personas" })).toBeNull();
    expect(screen.getByRole("link", { name: "Suscripción" })).toBeTruthy();
  });
});
