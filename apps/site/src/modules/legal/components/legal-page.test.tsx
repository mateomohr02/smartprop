import { describe, expect, it } from "vitest";
import { renderIntl } from "@/test-utils/render-intl";
import { LegalPage, splitParagraphs } from "./legal-page";

describe("LegalPage: texto plano, nunca HTML crudo", () => {
  const doc = (body: string) => ({
    version: 3,
    title: { es: "Términos y condiciones", pt: "Termos" },
    body: { es: body, pt: "Texto em português" },
  });

  it("dibuja parrafos con el titulo como h1 y la version", () => {
    const html = renderIntl(
      <LegalPage doc={doc("Primero.\n\nSegundo.")} locale="es" defaultLocale="es" />,
    );
    expect(html).toContain("<h1");
    expect(html).toContain("Términos y condiciones");
    expect(html).toContain("Versión 3");
    expect(html.match(/<p/g)).toHaveLength(3);
  });

  it("escapa HTML y scripts del texto (T5)", () => {
    const html = renderIntl(
      <LegalPage
        doc={doc("<script>alert(1)</script>\n\n<img src=x onerror=alert(2)> <b>negrita</b>")}
        locale="es"
        defaultLocale="es"
      />,
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("idioma pedido con respaldo al principal", () => {
    expect(
      renderIntl(<LegalPage doc={doc("Texto")} locale="pt" defaultLocale="es" />, "pt"),
    ).toContain("Texto em português");
    expect(
      renderIntl(<LegalPage doc={doc("Texto")} locale="en" defaultLocale="es" />, "en"),
    ).toContain("Texto");
  });

  it("splitParagraphs descarta vacios", () => {
    expect(splitParagraphs("a\n\n\n\nb\n\n   \n\nc")).toEqual(["a", "b", "c"]);
    expect(splitParagraphs("")).toEqual([]);
  });
});
