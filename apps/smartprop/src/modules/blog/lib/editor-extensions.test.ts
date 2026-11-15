// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { parseTiptapDocument, TIPTAP_MARK_TYPES, TIPTAP_NODE_TYPES } from "@smartprop/shared";
import { afterEach, describe, expect, it } from "vitest";
import { buildEditorExtensions } from "./editor-extensions";

/**
 * SEC-06 · lado editor. El editor se arma SOLO con la lista blanca del contrato: lo que se pega o se carga como
 * contenido hostil no sobrevive al JSON del editor (que es lo que se envia a la API). La API vuelve a validar:
 * estas pruebas cubren que el panel no genere nada fuera de la lista y que lo que genera pase `parseTiptapDocument`.
 */

const TENANT = "11111111-1111-4111-8111-111111111111";
const GOOD_ID = `smartprop/${TENANT}/blog/portada_1`;
const editors: Editor[] = [];

function makeEditor(content?: string | object): Editor {
  const editor = new Editor({
    extensions: buildEditorExtensions({
      imageUrl: () => null,
      listingTitle: () => null,
    }),
    ...(content === undefined ? {} : { content }),
  });
  editors.push(editor);
  return editor;
}

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

function collect(
  json: unknown,
  nodes = new Set<string>(),
  marks = new Set<string>(),
): { nodes: Set<string>; marks: Set<string> } {
  if (typeof json !== "object" || json === null) return { nodes, marks };
  const node = json as { type?: string; content?: unknown[]; marks?: { type: string }[] };
  if (node.type) nodes.add(node.type);
  for (const mark of node.marks ?? []) marks.add(mark.type);
  for (const child of node.content ?? []) collect(child, nodes, marks);
  return { nodes, marks };
}

describe("editor del blog · lista blanca de nodos y marcas", () => {
  it("el esquema solo tiene los nodos y marcas del contrato", () => {
    const editor = makeEditor();
    const nodes = Object.keys(editor.schema.nodes).filter((name) => name !== "doc");
    const marks = Object.keys(editor.schema.marks);
    expect([...nodes].sort()).toEqual(TIPTAP_NODE_TYPES.filter((name) => name !== "doc").sort());
    expect([...marks].sort()).toEqual([...TIPTAP_MARK_TYPES].sort());
  });

  it("HTML crudo pegado: scripts, handlers, iframes, estilos y formularios no llegan al JSON", () => {
    const editor = makeEditor();
    editor.commands.setContent(
      [
        `<p onclick="steal()" style="color:red" class="x" id="y">Hola <b>mundo</b></p>`,
        `<script>window.pwned = 1</script>`,
        `<iframe src="https://evil.example/x"></iframe>`,
        `<style>body{display:none}</style>`,
        `<form action="https://evil.example"><input name="a"><button>enviar</button></form>`,
        `<img src="https://evil.example/pixel.png" onerror="steal()" alt="x">`,
        `<object data="x"></object><embed src="y">`,
        `<table><tr><td>celda</td></tr></table>`,
        `<pre><code>codigo</code></pre>`,
        `<h1>Titulo 1</h1><h4>Titulo 4</h4>`,
      ].join(""),
    );
    const json = editor.getJSON();
    const text = JSON.stringify(json);
    expect(text).not.toMatch(/script|iframe|onclick|onerror|style|evil\.example|pwned|steal/i);
    const { nodes, marks } = collect(json);
    for (const type of nodes) expect(TIPTAP_NODE_TYPES as readonly string[]).toContain(type);
    for (const type of marks) expect(TIPTAP_MARK_TYPES as readonly string[]).toContain(type);
    expect(nodes.has("image")).toBe(false);
    // Lo que se envia es valido para la API.
    expect(parseTiptapDocument(json).ok).toBe(true);
  });

  it("titulos: solo los niveles 2 y 3 (h1, h4..h6 no sobreviven como titulo)", () => {
    const editor = makeEditor();
    editor.commands.setContent("<h1>Uno</h1><h2>Dos</h2><h3>Tres</h3><h4>Cuatro</h4><h6>Seis</h6>");
    const headings = (editor.getJSON().content ?? []).filter((n) => n.type === "heading");
    expect(headings.map((h) => (h.attrs as { level: number }).level)).toEqual([2, 3]);
    expect(parseTiptapDocument(editor.getJSON()).ok).toBe(true);
  });

  it("enlaces: javascript:, data:, vbscript: y relativos se descartan; http, https y mailto se conservan", () => {
    const editor = makeEditor();
    editor.commands.setContent(
      [
        `<p><a href="javascript:alert(1)">uno</a></p>`,
        `<p><a href="JaVaScRiPt:alert(1)">dos</a></p>`,
        `<p><a href="data:text/html,<script>alert(1)</script>">tres</a></p>`,
        `<p><a href="vbscript:msgbox(1)">cuatro</a></p>`,
        `<p><a href="/relativo">cinco</a></p>`,
        `<p><a href="//evil.example">seis</a></p>`,
        `<p><a href="https://ejemplo.com/nota" onclick="x()">siete</a></p>`,
        `<p><a href="mailto:hola@ejemplo.com">ocho</a></p>`,
      ].join(""),
    );
    const json = editor.getJSON();
    const hrefs: string[] = [];
    const walk = (n: {
      content?: unknown[];
      marks?: { type: string; attrs?: { href?: string } }[];
    }) => {
      for (const m of n.marks ?? [])
        if (m.type === "link" && m.attrs?.href) hrefs.push(m.attrs.href);
      for (const c of n.content ?? []) walk(c as typeof n);
    };
    walk(json);
    expect(hrefs.sort()).toEqual(["https://ejemplo.com/nota", "mailto:hola@ejemplo.com"]);
    expect(JSON.stringify(json)).not.toMatch(/javascript|vbscript|data:|evil|onclick/i);
    // El texto de los enlaces descartados se conserva como texto plano.
    expect(JSON.stringify(json)).toContain("uno");
    expect(parseTiptapDocument(json).ok).toBe(true);
  });

  it("un <script> escrito como texto es texto (se escapa al renderizar), no un nodo", () => {
    const editor = makeEditor();
    editor.commands.setContent({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "<script>alert(1)</script>" }] },
      ],
    });
    const json = editor.getJSON();
    expect(collect(json).nodes).toEqual(new Set(["doc", "paragraph", "text"]));
    expect(parseTiptapDocument(json).ok).toBe(true);
  });

  it("JSON con nodos y marcas ajenos a la lista (codeBlock, table, underline, script) no los conserva", () => {
    const editor = makeEditor();
    editor.commands.setContent({
      type: "doc",
      content: [
        { type: "codeBlock", content: [{ type: "text", text: "rm -rf" }] },
        { type: "script", content: [{ type: "text", text: "alert(1)" }] },
        {
          type: "paragraph",
          content: [{ type: "text", text: "subrayado", marks: [{ type: "underline" }] }],
        },
        { type: "paragraph", attrs: { style: "x" }, content: [{ type: "text", text: "ok" }] },
      ],
    });
    const json = editor.getJSON();
    const { nodes, marks } = collect(json);
    expect(nodes.has("codeBlock")).toBe(false);
    expect(nodes.has("script")).toBe(false);
    expect(marks.has("underline")).toBe(false);
    expect(JSON.stringify(json)).not.toMatch(/style/);
    expect(parseTiptapDocument(json).ok).toBe(true);
  });

  it("imagenes: solo con el marcado propio y un cloudinaryId del blog; un <img src> ajeno no entra", () => {
    const editor = makeEditor();
    editor.commands.setContent(
      `<img data-cloudinary-id="https://evil.example/x.png" alt="malo">` +
        `<img data-cloudinary-id="smartprop/${TENANT}/blog/../../otro" alt="malo">` +
        `<img data-cloudinary-id="${GOOD_ID}" alt="Portada de la casa" src="https://evil.example/otra.png">`,
    );
    const json = editor.getJSON();
    const images = (json.content ?? []).filter((n) => n.type === "image");
    expect(images).toHaveLength(1);
    expect(images[0]?.attrs).toEqual({ cloudinaryId: GOOD_ID, alt: "Portada de la casa" });
    expect(JSON.stringify(json)).not.toMatch(/evil/);
    expect(parseTiptapDocument(json, { tenantId: TENANT }).ok).toBe(true);
  });

  it("cita y lista: no admiten titulos ni imagenes adentro (contenido del contrato)", () => {
    const editor = makeEditor();
    editor.commands.setContent(
      `<blockquote><h2>Titulo dentro</h2><p>Cita</p></blockquote><ul><li><h2>Titulo</h2></li></ul>`,
    );
    const json = editor.getJSON();
    expect(parseTiptapDocument(json).ok).toBe(true);
    const inQuote = (json.content ?? []).find((n) => n.type === "blockquote");
    for (const child of inQuote?.content ?? []) {
      expect(["paragraph", "bulletList", "orderedList"]).toContain(child.type);
    }
  });

  it("formato normal: negrita, cursiva, lista, enlace y tarjeta generan un documento valido para la API", () => {
    const editor = makeEditor();
    const listingId = "22222222-2222-4222-8222-222222222222";
    editor.commands.setContent({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Titulo" }] },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Hola ", marks: [{ type: "bold" }, { type: "italic" }] },
            {
              type: "text",
              text: "enlace",
              marks: [{ type: "link", attrs: { href: "https://ejemplo.com" } }],
            },
          ],
        },
        {
          type: "orderedList",
          content: [
            {
              type: "listItem",
              content: [{ type: "paragraph", content: [{ type: "text", text: "uno" }] }],
            },
          ],
        },
        { type: "image", attrs: { cloudinaryId: GOOD_ID, alt: "alt" } },
        { type: "listingCard", attrs: { listingId } },
        { type: "horizontalRule" },
      ],
    });
    const result = parseTiptapDocument(editor.getJSON(), { tenantId: TENANT });
    expect(result.ok).toBe(true);
    if (result.ok) {
      const types = result.doc.content.map((n) => n.type);
      expect(types).toEqual([
        "heading",
        "paragraph",
        "orderedList",
        "image",
        "listingCard",
        "horizontalRule",
      ]);
    }
  });
});
