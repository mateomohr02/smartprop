import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// `next/image` valida el host contra la config de Next (en pruebas no hay): se reemplaza por un <img> con los mismos atributos.
vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));

import { LINK_REL, TiptapContent } from "./tiptap-content";

const IMAGE_ID = "smartprop/6f1c2d3e-0000-4000-8000-000000000001/blog/portada";
const resolveImage = (id: string): string | null =>
  id.startsWith("smartprop/") ? `https://res.cloudinary.com/demo/image/upload/${id}` : null;

const render = (
  doc: unknown,
  renderListing: (id: string) => React.ReactNode = () => null,
): string =>
  renderToStaticMarkup(
    <TiptapContent
      doc={doc}
      resolveImage={resolveImage}
      renderListing={renderListing}
      siteHost="inmobiliaria.example.com"
    />,
  );

const doc = (...content: unknown[]) => ({ type: "doc", content });
const p = (...content: unknown[]) => ({ type: "paragraph", content });
const text = (value: string, marks?: unknown[]) => ({
  type: "text",
  text: value,
  ...(marks ? { marks } : {}),
});
const link = (href: string, extra: Record<string, unknown> = {}) => ({
  type: "link",
  attrs: { href, target: null, rel: "noopener noreferrer", ...extra },
});

describe("render del documento del blog: nodos y marcas permitidos (D17)", () => {
  it("dibuja parrafos, titulos 2 y 3, listas, cita, separador, salto y negrita/cursiva", () => {
    const html = render(
      doc(
        { type: "heading", attrs: { level: 2 }, content: [text("Titulo dos")] },
        { type: "heading", attrs: { level: 3 }, content: [text("Titulo tres")] },
        p(text("Hola "), text("fuerte", [{ type: "bold" }]), text("y", [{ type: "italic" }])),
        p(text("uno"), { type: "hardBreak" }, text("dos")),
        {
          type: "bulletList",
          content: [{ type: "listItem", content: [p(text("a"))] }],
        },
        {
          type: "orderedList",
          attrs: { start: 3 },
          content: [{ type: "listItem", content: [p(text("b"))] }],
        },
        { type: "blockquote", content: [p(text("cita"))] },
        { type: "horizontalRule" },
      ),
    );
    expect(html).toContain("<h2>Titulo dos</h2>");
    expect(html).toContain("<h3>Titulo tres</h3>");
    expect(html).toContain("<strong>fuerte</strong>");
    expect(html).toContain("<em>y</em>");
    expect(html).toContain("<br/>");
    expect(html).toContain("<ul><li><p>a</p></li></ul>");
    expect(html).toContain('<ol start="3"><li><p>b</p></li></ol>');
    expect(html).toContain("<blockquote><p>cita</p></blockquote>");
    expect(html).toContain("<hr/>");
  });

  it("no existe un h1 dentro del cuerpo: un nivel 1 (o cualquier otro) no se dibuja", () => {
    const html = render(
      doc(
        { type: "heading", attrs: { level: 1 }, content: [text("No")] },
        { type: "heading", attrs: { level: 4 }, content: [text("Tampoco")] },
        p(text("Si")),
      ),
    );
    expect(html).not.toContain("<h1");
    expect(html).not.toContain("<h4");
    expect(html).not.toContain("No<");
    expect(html).toContain("<p>Si</p>");
  });

  it("una imagen sale por su cloudinaryId con el alt obligatorio", () => {
    const html = render(
      doc({ type: "image", attrs: { cloudinaryId: IMAGE_ID, alt: "Frente de la casa" } }),
    );
    expect(html).toContain(`src="https://res.cloudinary.com/demo/image/upload/${IMAGE_ID}"`);
    expect(html).toContain('alt="Frente de la casa"');
  });

  it("una imagen sin alt, con alt vacio o sin URL de entrega no se dibuja", () => {
    expect(render(doc({ type: "image", attrs: { cloudinaryId: IMAGE_ID } }))).toBe("");
    expect(render(doc({ type: "image", attrs: { cloudinaryId: IMAGE_ID, alt: "  " } }))).toBe("");
    expect(render(doc({ type: "image", attrs: { cloudinaryId: "otra/cosa", alt: "x" } }))).toBe("");
  });

  it("listingCard: la dibuja solo si la publicacion esta entre las publicas que trajo la API", () => {
    const card = (id: string) => (id === "pub-1" ? <div data-card="pub-1">Casa</div> : null);
    const html = render(
      doc(
        { type: "listingCard", attrs: { listingId: "pub-1" } },
        { type: "listingCard", attrs: { listingId: "pausada" } },
      ),
      card,
    );
    expect(html).toContain('data-card="pub-1"');
    expect(html.match(/data-card/g)).toHaveLength(1);
  });
});

describe("render del documento del blog: contenido hostil (SEC-06)", () => {
  it("un <script> y un <img onerror> dentro de un texto son texto escapado, nunca elementos", () => {
    const html = render(
      doc(p(text("<script>alert(1)</script>")), p(text('<img src=x onerror="alert(1)">'))),
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=");
  });

  it("nodos desconocidos (script, iframe, html, embed) no se dibujan, ni su contenido; el resto sigue", () => {
    const html = render(
      doc(
        { type: "script", content: [text("alert(1)")] },
        { type: "iframe", attrs: { src: "https://evil.example" } },
        { type: "html", content: [text("<b>x</b>")] },
        { type: "embed", attrs: { url: "javascript:alert(1)" } },
        p(text("Sigue")),
      ),
    );
    expect(html).toBe("<p>Sigue</p>");
  });

  it("un nodo desconocido dentro de un parrafo, lista o cita se descarta sin romper el bloque", () => {
    const html = render(
      doc(
        p(text("a"), { type: "script", text: "x" }, text("b")),
        {
          type: "bulletList",
          content: [{ type: "unknown" }, { type: "listItem", content: [p(text("ok"))] }],
        },
        { type: "blockquote", content: [{ type: "iframe" }, p(text("c"))] },
      ),
    );
    expect(html).toContain("<p>ab</p>");
    expect(html).toContain("<ul><li><p>ok</p></li></ul>");
    expect(html).toContain("<blockquote><p>c</p></blockquote>");
    expect(html).not.toContain("iframe");
  });

  it.each([
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    " javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "//evil.example/x",
    "/ruta-relativa",
    "",
  ])("un enlace con href %j no genera <a>: queda solo el texto", (href) => {
    const html = render(doc(p(text("click", [link(href)]))));
    expect(html).not.toContain("<a");
    expect(html).not.toContain("href");
    expect(html).toContain("click");
  });

  it("los atributos hostiles (onerror, onclick, style, class, src) del documento no llegan al DOM", () => {
    const html = render(
      doc(
        {
          type: "paragraph",
          attrs: { onclick: "alert(1)", style: "x", class: "y" },
          content: [
            {
              type: "text",
              text: "t",
              onmouseover: "alert(1)",
              marks: [
                {
                  type: "link",
                  attrs: {
                    href: "https://ejemplo.com/a",
                    onclick: "alert(1)",
                    style: "display:none",
                    rel: "opener",
                    target: "_self",
                  },
                },
              ],
            },
          ],
        },
        {
          type: "image",
          attrs: { cloudinaryId: IMAGE_ID, alt: "ok", onerror: "alert(1)", src: "javascript:1" },
        },
      ),
    );
    expect(html).not.toMatch(
      /onclick|onerror|onmouseover|style=|class="y"|javascript:|rel="opener"|_self/,
    );
    expect(html).toContain('href="https://ejemplo.com/a"');
  });

  it("marcas desconocidas se ignoran y conservan el texto", () => {
    const html = render(doc(p(text("t", [{ type: "underline" }, { type: "code" }]))));
    expect(html).toBe("<p>t</p>");
  });

  it("un documento que no es un doc, o con tipos inesperados, no dibuja nada y no lanza", () => {
    for (const bad of [
      null,
      undefined,
      "<script>",
      42,
      [],
      {},
      { type: "paragraph" },
      doc(null, 1, "x", []),
    ]) {
      expect(() => render(bad)).not.toThrow();
      expect(render(bad)).not.toContain("<script");
    }
  });

  it("un arbol demasiado hondo se corta sin desbordar la pila", () => {
    let node: unknown = p(text("fondo"));
    for (let i = 0; i < 5_000; i++) node = { type: "blockquote", content: [node] };
    const html = render(doc(node));
    expect(html).not.toContain("fondo");
    expect(html.length).toBeLessThan(2_000);
  });
});

describe("render del documento del blog: enlaces", () => {
  it("rel lo fija el sitio (noopener noreferrer nofollow ugc) y un externo abre en otra pestana", () => {
    const html = render(doc(p(text("web", [link("https://ejemplo.com/nota", { rel: "me" })]))));
    expect(html).toContain(`rel="${LINK_REL}"`);
    expect(LINK_REL).toBe("noopener noreferrer nofollow ugc");
    expect(html).toContain('target="_blank"');
  });

  it("un enlace al propio sitio no abre otra pestana pero mantiene el rel", () => {
    const html = render(
      doc(
        p(
          text("propio", [
            link("https://inmobiliaria.example.com/venta/casa", { target: "_blank" }),
          ]),
        ),
      ),
    );
    expect(html).not.toContain("target=");
    expect(html).toContain(`rel="${LINK_REL}"`);
  });

  it("mailto: es un enlace valido, sin target", () => {
    const html = render(doc(p(text("escribinos", [link("mailto:hola@example.com")]))));
    expect(html).toContain('href="mailto:hola@example.com"');
    expect(html).not.toContain("target=");
  });

  it("negrita y enlace se combinan", () => {
    const html = render(doc(p(text("x", [{ type: "bold" }, link("https://ejemplo.com")]))));
    expect(html).toMatch(/<a [^>]*><strong>x<\/strong><\/a>/);
  });
});
