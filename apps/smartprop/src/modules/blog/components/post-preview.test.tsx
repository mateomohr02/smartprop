// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { seriousViolations } from "@/test/axe";
import { PostPreview } from "./post-preview";

const TENANT = "11111111-1111-4111-8111-111111111111";
const IMAGE_ID = `smartprop/${TENANT}/blog/plano_1`;
const LISTING = "22222222-2222-4222-8222-222222222222";

const p = (...content: object[]) => ({ type: "paragraph", content });
const text = (value: string, marks?: object[]) => ({
  type: "text",
  text: value,
  ...(marks ? { marks } : {}),
});

function renderPreview(contentJson: unknown, cloudName: string | null = "demo") {
  return render(
    <PostPreview
      contentJson={contentJson}
      cloudName={cloudName}
      listingTitles={new Map([[LISTING, "Casa en Crespo"]])}
    />,
  );
}

describe("vista previa · render seguro del documento", () => {
  it("dibuja los nodos y marcas de la lista blanca con elementos fijos", async () => {
    const view = renderPreview({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [text("Titulo")] },
        { type: "heading", attrs: { level: 3 }, content: [text("Subtitulo")] },
        p(
          text("negrita", [{ type: "bold" }]),
          text(" y "),
          text("cursiva", [{ type: "italic" }]),
          { type: "hardBreak" },
          text("enlace", [{ type: "link", attrs: { href: "https://ejemplo.com/x" } }]),
        ),
        {
          type: "bulletList",
          content: [{ type: "listItem", content: [p(text("uno"))] }],
        },
        {
          type: "orderedList",
          attrs: { start: 3 },
          content: [{ type: "listItem", content: [p(text("tres"))] }],
        },
        { type: "blockquote", content: [p(text("cita"))] },
        { type: "horizontalRule" },
        { type: "image", attrs: { cloudinaryId: IMAGE_ID, alt: "Plano de la casa" } },
        { type: "listingCard", attrs: { listingId: LISTING } },
      ],
    });
    expect(screen.getByRole("heading", { level: 2, name: "Titulo" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 3, name: "Subtitulo" })).toBeTruthy();
    expect(view.container.querySelector("strong")?.textContent).toBe("negrita");
    expect(view.container.querySelector("em")?.textContent).toBe("cursiva");
    const link = screen.getByRole("link", { name: "enlace" });
    expect(link.getAttribute("href")).toBe("https://ejemplo.com/x");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(view.container.querySelector("ol")?.getAttribute("start")).toBe("3");
    expect(view.container.querySelector("blockquote")).toBeTruthy();
    expect(view.container.querySelector("hr")).toBeTruthy();
    const image = screen.getByRole("img", { name: "Plano de la casa" });
    expect(image.getAttribute("src")).toBe(
      `https://res.cloudinary.com/demo/image/upload/c_limit,w_960,q_auto,f_auto/smartprop/${TENANT}/blog/plano_1`,
    );
    expect(screen.getByText(/Casa en Crespo/)).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("el texto es texto: un <script> escrito en la nota se escapa y no crea elementos", () => {
    const view = renderPreview({
      type: "doc",
      content: [p(text(`<script>window.pwned=1</script><img src=x onerror=alert(1)>`))],
    });
    expect(view.container.querySelector("script")).toBeNull();
    expect(view.container.querySelector("img")).toBeNull();
    expect(view.container.textContent).toContain("<script>window.pwned=1</script>");
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
  });

  it("un documento hostil (nodos, atributos o enlaces fuera de la lista) no se dibuja", () => {
    const hostile = [
      { type: "doc", content: [{ type: "script", content: [text("alert(1)")] }] },
      {
        type: "doc",
        content: [p(text("x", [{ type: "link", attrs: { href: "javascript:alert(1)" } }]))],
      },
      {
        type: "doc",
        content: [
          {
            type: "image",
            attrs: { cloudinaryId: IMAGE_ID, alt: "x", src: "https://evil.example/a.png" },
          },
        ],
      },
      {
        type: "doc",
        content: [{ type: "paragraph", attrs: { onclick: "x()" }, content: [text("x")] }],
      },
      "<script>alert(1)</script>",
      null,
    ];
    for (const doc of hostile) {
      const view = renderPreview(doc);
      expect(view.container.querySelector("script")).toBeNull();
      expect(view.container.querySelector("a")).toBeNull();
      expect(view.container.querySelector("img")).toBeNull();
      expect(view.container.innerHTML).not.toMatch(/javascript:|evil\.example|onclick/i);
      expect(view.container.textContent).toContain("El contenido tiene un problema");
      view.unmount();
    }
  });

  it("sin nombre de cuenta no hay URL: muestra un marcador con el alt, nunca una URL inventada", () => {
    const view = renderPreview(
      {
        type: "doc",
        content: [{ type: "image", attrs: { cloudinaryId: IMAGE_ID, alt: "Plano" } }],
      },
      null,
    );
    expect(view.container.querySelector("img")).toBeNull();
    expect(view.container.textContent).toContain("Imagen no disponible en la vista previa: Plano");
  });

  it("documento vacio: lo dice", () => {
    renderPreview({ type: "doc", content: [{ type: "paragraph" }] });
    expect(screen.getByText("Todavía no hay contenido para mostrar.")).toBeTruthy();
  });
});
