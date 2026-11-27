// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { seriousViolations } from "@/test/axe";
import { GoogleButton } from "./google-button";

const HREF = "https://api.example.test/api/v1/auth/google/start";

/**
 * Dispara un clic cancelable y devuelve si el COMPONENTE lo frenó. Al final del burbujeo se frena siempre (jsdom no implementa
 * la navegacion), despues de anotar si ya venia frenado.
 */
function click(element: HTMLElement): { defaultPrevented: boolean } {
  const result = { defaultPrevented: false };
  const last = (e: Event) => {
    result.defaultPrevented = e.defaultPrevented;
    e.preventDefault();
  };
  document.addEventListener("click", last, { once: true });
  act(() => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
  return result;
}

describe("GoogleButton", () => {
  it("en reposo es un enlace al inicio de la API, sin estado pendiente y sin violaciones graves", async () => {
    const { container } = render(<GoogleButton href={HREF} />);
    const link = screen.getByRole("link", { name: "Continuar con Google" });
    expect(link.getAttribute("href")).toBe(HREF);
    expect(link.getAttribute("aria-busy")).toBe("false");
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("al tocarlo pasa al instante a pendiente (texto, aria-busy y spinner) y deja que el enlace navegue", () => {
    render(<GoogleButton href={HREF} />);
    const link = screen.getByRole("link", { name: "Continuar con Google" });
    const event = click(link);
    expect(event.defaultPrevented).toBe(false);
    expect(screen.getByRole("link", { name: "Conectando con Google…" })).toBe(link);
    expect(link.getAttribute("aria-busy")).toBe("true");
    expect(link.getAttribute("href")).toBe(HREF);
    expect(link.querySelector(".animate-spin")).not.toBeNull();
  });

  it("un segundo toque estando pendiente se frena (sin doble navegacion)", () => {
    render(<GoogleButton href={HREF} />);
    const link = screen.getByRole("link");
    click(link);
    expect(click(link).defaultPrevented).toBe(true);
  });

  it("al volver con Atras (pageshow persisted) recupera su estado normal; un pageshow comun no lo toca", () => {
    render(<GoogleButton href={HREF} />);
    click(screen.getByRole("link"));
    const pageshow = (persisted: boolean) =>
      act(() => {
        window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
      });
    pageshow(false);
    expect(screen.getByRole("link").getAttribute("aria-busy")).toBe("true");
    pageshow(true);
    const link = screen.getByRole("link", { name: "Continuar con Google" });
    expect(link.getAttribute("aria-busy")).toBe("false");
  });
});
