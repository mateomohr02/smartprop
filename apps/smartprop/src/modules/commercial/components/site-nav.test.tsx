// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

import { SiteNav } from "./site-nav";

const props = {
  items: [
    { href: "/", label: "Inicio" },
    { href: "/precios", label: "Precios" },
  ],
  login: { href: "/ingresar", label: "Ingresar" },
  cta: { href: "/demo", label: "Pedí una demo" },
} as const;

function openMenu() {
  render(<SiteNav {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Abrir menú" }));
}

describe("SiteNav en movil", () => {
  afterEach(() => {
    cleanup();
    document.body.removeAttribute("style");
    document.documentElement.removeAttribute("style");
  });

  it("al abrir bloquea el scroll y muestra el fondo desenfocado", () => {
    openMenu();
    expect(screen.getByRole("button", { name: "Cerrar menú" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(document.documentElement.style.overflow).toBe("hidden");
    expect(screen.getByTestId("menu-backdrop").className).toContain("backdrop-blur");
  });

  it("tocar fuera del menu lo cierra y libera el scroll", () => {
    openMenu();
    fireEvent.click(screen.getByTestId("menu-backdrop"));
    expect(screen.getByRole("button", { name: "Abrir menú" }).getAttribute("aria-expanded")).toBe(
      "false",
    );
    expect(screen.queryByTestId("menu-backdrop")).toBeNull();
    expect(document.documentElement.style.overflow).toBe("");
  });

  it("tocar dentro del menu no lo cierra", () => {
    openMenu();
    fireEvent.click(screen.getByRole("list"));
    expect(screen.queryByTestId("menu-backdrop")).not.toBeNull();
  });

  it("Escape cierra el menu y devuelve el foco al boton", () => {
    openMenu();
    fireEvent.keyDown(document, { key: "Escape" });
    const button = screen.getByRole("button", { name: "Abrir menú" });
    expect(document.activeElement).toBe(button);
    expect(screen.queryByTestId("menu-backdrop")).toBeNull();
  });

  it("elegir un enlace cierra el menu", () => {
    openMenu();
    fireEvent.click(screen.getByRole("link", { name: "Precios" }));
    expect(screen.queryByTestId("menu-backdrop")).toBeNull();
  });
});
