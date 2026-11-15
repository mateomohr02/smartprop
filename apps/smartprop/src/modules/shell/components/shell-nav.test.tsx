// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const pathname = vi.hoisted(() => ({ current: "/admin" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));

import { NAV } from "../nav";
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
  ])("en %s marca «%s» como la página actual", (path, label) => {
    pathname.current = path;
    render(<ShellNav label="Menú del backoffice" items={NAV.admin} />);
    const current = screen
      .getAllByRole("link")
      .filter((a) => a.getAttribute("aria-current") === "page");
    expect(current.map((a) => a.textContent)).toEqual([label]);
  });
});
