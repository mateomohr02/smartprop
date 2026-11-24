// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { seriousViolations } from "@/test/axe";
import { getDemoSites } from "../lib/demo-sites";
import { DemosSection } from "./demos-section";

const URLS = {
  NODE_ENV: "production",
  NEXT_PUBLIC_DEMO_SITE_URL_CLASSIC: "https://smartprop.demo.smartbusiness.ar",
  NEXT_PUBLIC_DEMO_SITE_URL_EDITORIAL: "https://costa-norte.demo.smartbusiness.ar",
  NEXT_PUBLIC_DEMO_SITE_URL_ESSENTIAL: "https://altos-del-valle.demo.smartbusiness.ar",
} as const;

describe("seccion Demos", { timeout: 30_000 }, () => {
  it("muestra las tres cards con nombre, estilo, vista previa y un link por demo", async () => {
    const view = render(<DemosSection sites={getDemoSites(URLS)} />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toMatch(
      /sitio de una inmobiliaria/,
    );
    const cards = view.container.querySelectorAll("article[data-demo]");
    expect(cards).toHaveLength(3);

    const expected = [
      ["classic", "SmartProp", "Profesional y moderna"],
      ["editorial", "Costa Norte Propiedades", "Tipo revista, con la foto como protagonista"],
      ["essential", "Altos del Valle", "Minimalista y directa"],
    ] as const;
    for (const [variant, name, style] of expected) {
      const card = view.container.querySelector(`[data-demo="${variant}"]`) as HTMLElement;
      expect(within(card).getByRole("heading", { level: 3, name })).toBeTruthy();
      expect(within(card).getByText(style)).toBeTruthy();
      const image = within(card).getByRole("img") as HTMLImageElement;
      expect(image.alt).toContain(name);
      expect(image.getAttribute("width")).toBe("800");
      expect(image.getAttribute("height")).toBe("500");
      expect(image.getAttribute("src")).toContain(`/demos/${variant}.svg`);
    }
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("el link abre el sitio en pestaña nueva con rel noopener y nombre distinguible", () => {
    render(<DemosSection sites={getDemoSites(URLS)} />);
    const links = screen.getAllByRole("link", { name: /^Ver sitio de demo/ });
    expect(links).toHaveLength(3);
    expect(links.map((l) => l.getAttribute("href"))).toEqual([
      "https://smartprop.demo.smartbusiness.ar/",
      "https://costa-norte.demo.smartbusiness.ar/",
      "https://altos-del-valle.demo.smartbusiness.ar/",
    ]);
    for (const link of links) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener");
    }
    expect(screen.getByRole("link", { name: /Ver sitio de demo de Altos del Valle/ })).toBeTruthy();
  });

  it("una card sin URL dice Proximamente y no lleva link", () => {
    const view = render(
      <DemosSection
        sites={getDemoSites({ ...URLS, NEXT_PUBLIC_DEMO_SITE_URL_EDITORIAL: undefined })}
      />,
    );
    const card = view.container.querySelector('[data-demo="editorial"]') as HTMLElement;
    expect(within(card).getByText("Próximamente")).toBeTruthy();
    expect(within(card).queryByRole("link")).toBeNull();
    const other = view.container.querySelector('[data-demo="classic"]') as HTMLElement;
    expect(within(other).getByRole("link")).toBeTruthy();
    expect(within(other).queryByText("Próximamente")).toBeNull();
  });

  it("URLs invalidas (javascript: y http en produccion) no se usan", () => {
    const view = render(
      <DemosSection
        sites={getDemoSites({
          ...URLS,
          NEXT_PUBLIC_DEMO_SITE_URL_CLASSIC: "javascript:alert(1)",
          NEXT_PUBLIC_DEMO_SITE_URL_EDITORIAL: "http://costa-norte.demo.smartbusiness.ar",
          NEXT_PUBLIC_DEMO_SITE_URL_ESSENTIAL: "http://localhost:3100",
        })}
      />,
    );
    expect(screen.queryAllByRole("link", { name: /^Ver sitio de demo/ })).toHaveLength(0);
    expect(
      view.container.querySelectorAll("a[href^='javascript:'], a[href^='http:']"),
    ).toHaveLength(0);
    expect(screen.getAllByText("Próximamente")).toHaveLength(3);
  });

  it("explica que la demo en llamada es del panel y enlaza al contacto", () => {
    render(<DemosSection sites={getDemoSites(URLS)} />);
    const link = screen.getByRole("link", { name: /Pedí una demo del panel/ });
    expect(link.getAttribute("href")).toBe("/contacto");
  });
});
