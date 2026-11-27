// @vitest-environment jsdom
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NavItem } from "../nav";

vi.mock("next/navigation", () => ({
  usePathname: () => "/panel",
  useSelectedLayoutSegment: () => null,
}));

import { MobileMenu } from "./mobile-menu";
import { useScrollLock } from "./use-scroll-lock";

describe("useScrollLock", () => {
  beforeEach(() => {
    Object.defineProperty(window, "scrollY", { value: 480, configurable: true });
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  });
  afterEach(() => {
    document.body.removeAttribute("style");
    document.documentElement.removeAttribute("style");
  });

  it("fija el body en la posicion actual y la restaura al soltar", () => {
    const { rerender } = renderHook(({ on }) => useScrollLock(on), { initialProps: { on: false } });
    expect(document.body.style.position).toBe("");

    rerender({ on: true });
    expect(document.body.style.position).toBe("fixed");
    expect(document.body.style.top).toBe("-480px");

    rerender({ on: false });
    expect(document.body.style.position).toBe("");
    expect(document.body.style.top).toBe("");
    expect(window.scrollTo).toHaveBeenCalledWith(0, 480);
  });

  it("restaura el scroll tambien al desmontar con el bloqueo activo", () => {
    const { unmount } = renderHook(() => useScrollLock(true));
    unmount();
    expect(document.body.style.position).toBe("");
    expect(window.scrollTo).toHaveBeenCalledWith(0, 480);
  });
});

describe("MobileMenu · scroll", () => {
  const items: readonly NavItem[] = [];

  beforeEach(() => {
    Object.defineProperty(window, "scrollY", { value: 300, configurable: true });
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    };
  });

  it("bloquea el fondo al abrir, el cajon scrollea solo y se restaura al cerrar", () => {
    render(<MobileMenu navLabel="Menú" items={items} brand="Marca" account="Cuenta" />);
    fireEvent.click(screen.getByRole("button", { name: "Abrir menú" }));
    expect(document.body.style.position).toBe("fixed");

    const dialog = document.querySelector("dialog");
    expect(dialog?.className).toContain("overflow-y-auto");
    expect(dialog?.className).toContain("overscroll-contain");
    expect(dialog?.className).toContain("max-h-dvh");

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Cerrar menú" }));
    });
    expect(document.body.style.position).toBe("");
    expect(window.scrollTo).toHaveBeenCalledWith(0, 300);
  });

  it("cierra con el clic en el fondo y restaura el scroll", () => {
    render(<MobileMenu navLabel="Menú" items={items} brand="Marca" account="Cuenta" />);
    fireEvent.click(screen.getByRole("button", { name: "Abrir menú" }));
    const dialog = document.querySelector("dialog") as HTMLDialogElement;
    act(() => {
      fireEvent.click(dialog);
    });
    expect(document.body.style.position).toBe("");
  });
});
