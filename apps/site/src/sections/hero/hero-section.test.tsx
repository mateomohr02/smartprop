import { describe, expect, it, vi } from "vitest";
import { renderIntl } from "@/test-utils/render-intl";

vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));

import { HeroView } from "./hero-section";

const props = {
  headline: { es: "Tu próxima casa en Crespo", pt: "Sua próxima casa" },
  subheadline: { es: "Frase propia" },
  showSearch: true,
};

describe("HeroView (S1)", () => {
  it("el hero es el h1 de la home", () => {
    const html = renderIntl(
      <HeroView props={props} locale="es" defaultLocale="es" imageSrc={null} search={null} />,
    );
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain("Tu próxima casa en Crespo");
    expect(html).toContain("Frase propia");
  });

  it("con imagen de fondo: decorativa (alt vacio) y con la capa del color primario para el contraste", () => {
    const html = renderIntl(
      <HeroView
        props={props}
        locale="es"
        defaultLocale="es"
        imageSrc="https://res.cloudinary.com/demo/image/upload/t/hero"
        search={null}
      />,
    );
    expect(html).toContain('alt=""');
    expect(html).toContain("bg-foreground/60");
  });

  it("el buscador (si hay) va dentro del hero, sobre una superficie con contraste propio", () => {
    const html = renderIntl(
      <HeroView
        props={props}
        locale="es"
        defaultLocale="es"
        imageSrc={null}
        search={<form role="search" />}
      />,
    );
    expect(html).toContain('role="search"');
    expect(html).toContain("bg-background");
  });

  it("idioma secundario con respaldo al principal", () => {
    expect(
      renderIntl(
        <HeroView props={props} locale="pt" defaultLocale="es" imageSrc={null} search={null} />,
        "pt",
      ),
    ).toContain("Sua próxima casa");
    expect(
      renderIntl(
        <HeroView props={props} locale="en" defaultLocale="es" imageSrc={null} search={null} />,
        "en",
      ),
    ).toContain("Tu próxima casa en Crespo");
  });
});
