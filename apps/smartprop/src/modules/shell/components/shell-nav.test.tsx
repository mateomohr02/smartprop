// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const pathname = vi.hoisted(() => ({ current: "/admin" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));

import { NAV, navFor } from "../nav";
import { ShellNav } from "./shell-nav";

describe("menú del backoffice", () => {
  it("lleva a Inmobiliarias y a Revisión y errores; lo que no existe queda como «Próximamente»", () => {
    pathname.current = "/admin";
    render(<ShellNav label="Menú del backoffice" items={NAV.admin} />);
    expect(screen.getByRole("link", { name: "Inmobiliarias" }).getAttribute("href")).toBe("/admin");
    expect(screen.getByRole("link", { name: "Revisión y errores" }).getAttribute("href")).toBe(
      "/admin/revision",
    );
    expect(screen.queryByRole("link", { name: "Despliegues" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Auditoría" })).toBeNull();
  });

  it.each([
    ["/admin", "Inmobiliarias"],
    ["/admin/inmobiliarias/abc/sitio", "Inmobiliarias"],
    ["/admin/inmobiliarias/abc/onboarding", "Inmobiliarias"],
    ["/admin/revision", "Revisión y errores"],
    ["/admin/revision/errores/abc", "Revisión y errores"],
    ["/admin/indices", "Índices"],
  ])("en %s marca «%s» como la página actual", (path, label) => {
    pathname.current = path;
    render(<ShellNav label="Menú del backoffice" items={NAV.admin} />);
    const current = screen
      .getAllByRole("link")
      .filter((a) => a.getAttribute("aria-current") === "page");
    expect(current.map((a) => a.textContent)).toEqual([label]);
  });
});

describe("menú del panel por rol (D10)", () => {
  it.each(["owner", "admin"] as const)(
    "%s ve «Usuarios» como enlace, ya sin «Próximamente»",
    (role) => {
      pathname.current = "/panel/usuarios";
      render(<ShellNav label="Menú del panel" items={navFor("panel", role)} />);
      const link = screen.getByRole("link", { name: "Usuarios" });
      expect(link.getAttribute("href")).toBe("/panel/usuarios");
      expect(link.getAttribute("aria-current")).toBe("page");
      expect(screen.queryByText("Próximamente")).toBeNull();
    },
  );

  it("el agente no ve el item «Usuarios» pero conserva el resto", () => {
    pathname.current = "/panel";
    render(<ShellNav label="Menú del panel" items={navFor("panel", "agent")} />);
    expect(screen.queryByText("Usuarios")).toBeNull();
    expect(screen.getByRole("link", { name: "Leads" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Suscripción" })).toBeTruthy();
  });
});
