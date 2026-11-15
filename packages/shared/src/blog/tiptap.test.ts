import { describe, expect, it } from "vitest";
import {
  TIPTAP_MAX_BYTES,
  TIPTAP_MAX_DEPTH,
  TIPTAP_MAX_ISSUES,
  TIPTAP_MAX_NODES,
  TIPTAP_MAX_TEXT_CHARS,
  TiptapDocumentSchema,
  blogCloudinaryFolder,
  emptyTiptapDoc,
  isBlogCloudinaryId,
  normalizeLinkHref,
  parseTiptapDocument,
  parseTiptapJson,
  tiptapDocumentSchemaFor,
  tiptapListingIds,
  tiptapPlainText,
  tiptapReadingMinutes,
} from "../index.js";
import {
  BODY_IMAGE_ID,
  LISTING_ID,
  OTHER_TENANT_IMAGE_ID,
  TENANT_ID,
  validDoc,
} from "./blog.fixtures.js";

const para = (...content: unknown[]) => ({ type: "paragraph", content });
const text = (t: string, marks?: unknown) => ({
  type: "text",
  text: t,
  ...(marks === undefined ? {} : { marks }),
});
const doc = (...content: unknown[]) => ({ type: "doc", content });
const link = (href: unknown, extra: Record<string, unknown> = {}) => ({
  type: "link",
  attrs: { href, ...extra },
});
const messages = (input: unknown, options = {}) => {
  const r = parseTiptapDocument(input, options);
  return r.ok ? [] : r.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};
const rejects = (input: unknown, options = {}) => parseTiptapDocument(input, options).ok === false;

describe("documento del editor: válidos", () => {
  it("acepta un documento con todos los nodos y marcas de la lista blanca", () => {
    const r = parseTiptapDocument(validDoc(), { tenantId: TENANT_ID });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  });

  it("el documento vacío del editor y un doc sin contenido son válidos", () => {
    expect(parseTiptapDocument(emptyTiptapDoc()).ok).toBe(true);
    const r = parseTiptapDocument({ type: "doc" });
    expect(r.ok && r.doc).toEqual(emptyTiptapDoc());
    const r2 = parseTiptapDocument({ type: "doc", content: [] });
    expect(r2.ok && r2.doc).toEqual(emptyTiptapDoc());
  });

  it("el texto con `<script>` es solo texto: se acepta y no se altera (el renderizador lo escapa)", () => {
    const r = parseTiptapDocument(doc(para(text("<script>alert(1)</script> & <img onerror=x>"))));
    expect(r.ok && (r.doc.content[0] as { content: { text: string }[] }).content[0]?.text).toBe(
      "<script>alert(1)</script> & <img onerror=x>",
    );
  });

  it("el schema de Zod devuelve el documento normalizado", () => {
    const r = TiptapDocumentSchema.safeParse(validDoc());
    expect(r.success).toBe(true);
    const bad = TiptapDocumentSchema.safeParse(doc({ type: "script" }));
    expect(bad.success).toBe(false);
    if (!bad.success) expect(bad.error.issues[0]?.path).toEqual(["content", 0, "type"]);
  });
});

describe("normalización", () => {
  it("descarta texto vacío, pasa tabulaciones y saltos a espacio y aplica NFC", () => {
    const r = parseTiptapDocument(doc(para(text(""), text("a\tb\nc"), text("é"))));
    expect(r.ok && r.doc.content[0]).toEqual({
      type: "paragraph",
      content: [
        { type: "text", text: "a b c" },
        { type: "text", text: "é" },
      ],
    });
  });

  it("fuerza rel y target del enlace y descarta el rel del cliente", () => {
    const r = parseTiptapDocument(
      doc(para(text("x", [link("HTTPS://Ejemplo.com/a", { rel: "opener", target: null })]))),
    );
    expect(
      r.ok && (r.doc.content[0] as { content: { marks: unknown[] }[] }).content[0]?.marks,
    ).toEqual([
      {
        type: "link",
        attrs: { href: "https://Ejemplo.com/a", target: "_blank", rel: "noopener noreferrer" },
      },
    ]);
    const mail = parseTiptapDocument(doc(para(text("x", [link("mailto:info@mohr.com.ar")]))));
    expect(mail.ok && JSON.stringify(mail.doc)).toContain('"target":null');
  });

  it("ordena las marcas de forma canónica (bold, italic, link)", () => {
    const r = parseTiptapDocument(
      doc(para(text("x", [{ type: "italic" }, link("https://a.com"), { type: "bold" }]))),
    );
    const marks = r.ok
      ? (r.doc.content[0] as { content: { marks: { type: string }[] }[] }).content[0]!.marks
      : [];
    expect(marks.map((m) => m.type)).toEqual(["bold", "italic", "link"]);
  });

  it("la salida no arrastra claves desconocidas y la entrada no se modifica", () => {
    const input = validDoc();
    const snapshot = JSON.stringify(input);
    const r = parseTiptapDocument(input);
    expect(JSON.stringify(input)).toBe(snapshot);
    expect(r.ok && JSON.stringify(r.doc)).not.toMatch(/onclick|style|class/);
  });

  it("idempotente: normalizar dos veces da lo mismo", () => {
    const once = parseTiptapDocument(validDoc());
    expect(once.ok).toBe(true);
    if (once.ok) expect(parseTiptapDocument(once.doc)).toEqual(once);
  });
});

describe("contenido hostil: nodos y atributos fuera de la lista", () => {
  it("rechaza nodos que no están en la lista blanca", () => {
    for (const type of [
      "script",
      "iframe",
      "html",
      "table",
      "codeBlock",
      "video",
      "style",
      "embed",
    ]) {
      expect(rejects(doc({ type })), type).toBe(true);
    }
    expect(rejects(doc(para({ type: "image", attrs: {} }))), "imagen inline").toBe(true);
  });

  it("rechaza un nodo en un lugar donde no corresponde (bloque dentro de un párrafo, lista dentro de una cita de lista)", () => {
    expect(rejects(doc(para(para(text("x")))))).toBe(true);
    expect(rejects(doc({ type: "listItem", content: [para()] }))).toBe(true);
    expect(rejects(doc({ type: "bulletList", content: [para()] }))).toBe(true);
    expect(rejects(doc(text("suelto")))).toBe(true);
  });

  it("rechaza atributos arbitrarios: onerror, onclick, style, class, id, src", () => {
    expect(rejects(doc({ type: "paragraph", onclick: "alert(1)" }))).toBe(true);
    expect(rejects(doc({ type: "paragraph", attrs: { style: "x" } }))).toBe(true);
    expect(rejects(doc({ type: "paragraph", attrs: { class: "x" } }))).toBe(true);
    expect(rejects(doc(para({ type: "text", text: "x", onerror: "alert(1)" })))).toBe(true);
    expect(rejects(doc({ type: "heading", attrs: { level: 2, id: "x" }, content: [] }))).toBe(true);
    expect(rejects({ type: "doc", content: [], onload: "x" })).toBe(true);
    expect(
      rejects(
        doc({
          type: "image",
          attrs: { cloudinaryId: BODY_IMAGE_ID, alt: "x", onerror: "alert(1)" },
        }),
      ),
    ).toBe(true);
    expect(rejects(doc(para(text("x", [{ type: "bold", attrs: { style: "x" } }]))))).toBe(true);
  });

  it("rechaza marcas fuera de la lista (underline, code, textStyle, highlight) y repetidas", () => {
    for (const type of ["underline", "code", "textStyle", "highlight", "strike", "script"]) {
      expect(rejects(doc(para(text("x", [{ type }])))), type).toBe(true);
    }
    expect(rejects(doc(para(text("x", [{ type: "bold" }, { type: "bold" }]))))).toBe(true);
    expect(rejects(doc(para(text("x", "bold"))))).toBe(true);
  });

  it("rechaza títulos fuera de nivel 2 y 3", () => {
    for (const level of [1, 4, 0, "2", null, 2.5]) {
      expect(rejects(doc({ type: "heading", attrs: { level } })), String(level)).toBe(true);
    }
    expect(rejects(doc({ type: "heading" }))).toBe(true);
  });

  it("estructura mal formada: no objeto, sin tipo, tipo no texto, contenido no lista", () => {
    for (const bad of [
      null,
      undefined,
      "doc",
      1,
      [],
      { type: "paragraph" },
      { type: "doc", content: "x" },
    ]) {
      expect(rejects(bad)).toBe(true);
    }
    expect(rejects(doc(null))).toBe(true);
    expect(rejects(doc("x"))).toBe(true);
    expect(rejects(doc({}))).toBe(true);
    expect(rejects(doc({ type: 1 }))).toBe(true);
    expect(rejects(doc({ type: ["paragraph"] }))).toBe(true);
  });

  it("listas y citas vacías, y un ítem que no empieza con párrafo, son inválidos", () => {
    expect(rejects(doc({ type: "bulletList", content: [] }))).toBe(true);
    expect(rejects(doc({ type: "blockquote", content: [] }))).toBe(true);
    expect(rejects(doc({ type: "bulletList", content: [{ type: "listItem", content: [] }] }))).toBe(
      true,
    );
    expect(
      rejects(
        doc({
          type: "bulletList",
          content: [{ type: "listItem", content: [{ type: "bulletList", content: [] }] }],
        }),
      ),
    ).toBe(true);
    expect(rejects(doc({ type: "orderedList", attrs: { start: 0 }, content: [] }))).toBe(true);
  });

  it("los mensajes no repiten el contenido del cliente sin sanear", () => {
    const hostile = '<img src=x onerror="alert(1)">';
    const msgs = messages(doc({ type: hostile }));
    expect(msgs.join()).not.toContain("<");
    expect(msgs.join()).not.toContain('"');
    const attr = messages(doc({ type: "paragraph", attrs: { [hostile]: 1 } }));
    expect(attr.join()).not.toContain("<");
  });
});

describe("contenido hostil: enlaces", () => {
  const bad = [
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    " javascript:alert(1)",
    "java\nscript:alert(1)",
    "java\tscript:alert(1)",
    "java\u0000script:alert(1)",
    "\u0001javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
    "ftp://ejemplo.com",
    "//ejemplo.com/x",
    "/ruta/relativa",
    "ejemplo.com",
    "https://",
    "https:///x",
    "https://usuario:clave@ejemplo.com",
    "https://usuario@ejemplo.com",
    'https://ejemplo.com/"onmouseover="alert(1)',
    "https://ejemplo.com/<script>",
    "https://ejemplo.com/a b",
    "https://ejemplo.com\\@evil.com",
    "https://ejemplo.com/`x`",
    "https://exa mple.com",
    "mailto:a@b.com?bcc=c@d.com",
    "mailto:",
    "mailto:sin-arroba",
    "mailto:a@b.com,c@d.com",
    `https://ejemplo.com/${"a".repeat(2100)}`,
    "",
    "   ",
  ];

  it.each(bad.map((h) => [JSON.stringify(h).slice(0, 60), h]))(
    "rechaza el href %s",
    (_name, href) => {
      expect(normalizeLinkHref(href)).toBeNull();
      expect(rejects(doc(para(text("x", [link(href)]))))).toBe(true);
    },
  );

  it("rechaza href no texto, ausente o con atributos extra raros", () => {
    for (const href of [undefined, null, 1, {}, ["https://a.com"]]) {
      expect(rejects(doc(para(text("x", [link(href)]))))).toBe(true);
    }
    expect(rejects(doc(para(text("x", [{ type: "link" }]))))).toBe(true);
    expect(rejects(doc(para(text("x", [link("https://a.com", { target: "_self" })]))))).toBe(true);
    expect(rejects(doc(para(text("x", [link("https://a.com", { class: "x" })]))))).toBe(true);
    expect(rejects(doc(para(text("x", [link("https://a.com", { onclick: "x" })]))))).toBe(true);
  });

  it("acepta http, https y mailto bien formados", () => {
    expect(normalizeLinkHref("https://ejemplo.com")).toBe("https://ejemplo.com");
    expect(normalizeLinkHref("http://ejemplo.com:8080/a?b=1#c")).toBe(
      "http://ejemplo.com:8080/a?b=1#c",
    );
    expect(normalizeLinkHref("HTTP://EJEMPLO.com/X")).toBe("http://EJEMPLO.com/X");
    expect(normalizeLinkHref("  https://ejemplo.com  ")).toBe("https://ejemplo.com");
    expect(normalizeLinkHref("https://xn--ol-ia.com")).toBe("https://xn--ol-ia.com");
    expect(normalizeLinkHref("MAILTO:info@mohr.com.ar")).toBe("mailto:info@mohr.com.ar");
  });
});

describe("contenido hostil: imágenes", () => {
  const image = (attrs: Record<string, unknown>) => doc({ type: "image", attrs });

  it("rechaza `src` (data:, http:, javascript:): las imágenes no llevan URL", () => {
    for (const src of [
      "data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+",
      "data:text/html,<script>alert(1)</script>",
      "https://evil.example/x.png",
      "javascript:alert(1)",
      `https://res.cloudinary.com/demo/image/upload/${BODY_IMAGE_ID}`,
    ]) {
      expect(rejects(image({ src, alt: "x" })), src).toBe(true);
      expect(rejects(image({ src, cloudinaryId: BODY_IMAGE_ID, alt: "x" })), src).toBe(true);
    }
    expect(messages(image({ src: "data:x", alt: "x" })).join()).toContain("cloudinaryId");
  });

  it("el cloudinaryId tiene que ser del blog; con tenant, del blog de ESE tenant", () => {
    expect(rejects(image({ cloudinaryId: BODY_IMAGE_ID, alt: "x" }), { tenantId: TENANT_ID })).toBe(
      false,
    );
    expect(
      rejects(image({ cloudinaryId: OTHER_TENANT_IMAGE_ID, alt: "x" }), { tenantId: TENANT_ID }),
    ).toBe(true);
    // Sin tenant solo se valida la forma.
    expect(rejects(image({ cloudinaryId: OTHER_TENANT_IMAGE_ID, alt: "x" }))).toBe(false);
    for (const cloudinaryId of [
      `smartprop/${TENANT_ID}/properties/p1/foto`,
      `smartprop/${TENANT_ID}/blog/../properties/foto`,
      `smartprop/${TENANT_ID}/blog/./x`,
      `smartprop/${TENANT_ID}/blog/`,
      `smartprop/${TENANT_ID}/blog`,
      `smartprop/${TENANT_ID}/blog/a b`,
      `smartprop/${TENANT_ID}/blog/a"onerror="x`,
      `otra/${TENANT_ID}/blog/x`,
      "https://res.cloudinary.com/x/y",
      "",
      42,
      null,
    ]) {
      expect(rejects(image({ cloudinaryId, alt: "x" })), String(cloudinaryId)).toBe(true);
    }
  });

  it("el alt es obligatorio, no vacío y acotado", () => {
    expect(rejects(image({ cloudinaryId: BODY_IMAGE_ID }))).toBe(true);
    expect(rejects(image({ cloudinaryId: BODY_IMAGE_ID, alt: "" }))).toBe(true);
    expect(rejects(image({ cloudinaryId: BODY_IMAGE_ID, alt: "   " }))).toBe(true);
    expect(rejects(image({ cloudinaryId: BODY_IMAGE_ID, alt: 5 }))).toBe(true);
    expect(rejects(image({ cloudinaryId: BODY_IMAGE_ID, alt: "a".repeat(201) }))).toBe(true);
    expect(rejects(image({ cloudinaryId: BODY_IMAGE_ID, alt: "a".repeat(200) }))).toBe(false);
  });

  it("la tarjeta de publicación necesita un uuid", () => {
    expect(rejects(doc({ type: "listingCard", attrs: { listingId: LISTING_ID } }))).toBe(false);
    for (const listingId of ["x", "../etc", undefined, 1, `${LISTING_ID}x`]) {
      expect(rejects(doc({ type: "listingCard", attrs: { listingId } }))).toBe(true);
    }
  });

  it("helpers del identificador de imagen", () => {
    expect(blogCloudinaryFolder(TENANT_ID.toUpperCase())).toBe(`smartprop/${TENANT_ID}/blog`);
    expect(isBlogCloudinaryId(BODY_IMAGE_ID, TENANT_ID)).toBe(true);
    expect(isBlogCloudinaryId(BODY_IMAGE_ID, TENANT_ID.toUpperCase())).toBe(true);
    expect(isBlogCloudinaryId(BODY_IMAGE_ID, "otro")).toBe(false);
  });
});

describe("contenido hostil: texto", () => {
  it("rechaza caracteres de control y de dirección del texto (bidi)", () => {
    for (const t of ["a\u0000b", "a\u001bb", "a\u007fb", "a‮b", "a⁦b", "a\u0085b"]) {
      expect(rejects(doc(para(text(t)))), JSON.stringify(t)).toBe(true);
    }
    expect(rejects(doc(para({ type: "text", text: 5 })))).toBe(true);
    expect(rejects(doc(para({ type: "text" })))).toBe(true);
  });

  it("acepta emoji (con unión de cero ancho), acentos y la ñ", () => {
    expect(rejects(doc(para(text("Año nuevo 👨‍👩‍👧 ¿qué tal?"))))).toBe(false);
  });
});

describe("contenido hostil: tamaño y profundidad", () => {
  const nestedLists = (levels: number): Record<string, unknown> => {
    let inner: Record<string, unknown> = para(text("x"));
    for (let i = 0; i < levels; i++) {
      inner = {
        type: "bulletList",
        content: [{ type: "listItem", content: i === 0 ? [inner] : [para(text("a")), inner] }],
      };
    }
    return doc(inner);
  };

  it("rechaza un árbol demasiado profundo y NO desborda la pila con uno enorme", () => {
    expect(rejects(nestedLists(3))).toBe(false);
    expect(rejects(nestedLists(10))).toBe(true);
    // 50.000 niveles: se corta al pasar el máximo, sin recursión sin límite.
    const r = parseTiptapDocument(nestedLists(50_000));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.at(-1)?.message).toContain(String(TIPTAP_MAX_DEPTH));
  });

  it("el límite de profundidad es exacto", () => {
    // n listas anidadas: doc(1) + lista e ítem por nivel (2n) + párrafo + texto = 2n + 3 niveles.
    expect(2 * 3 + 3).toBeLessThanOrEqual(TIPTAP_MAX_DEPTH);
    expect(2 * 4 + 3).toBeGreaterThan(TIPTAP_MAX_DEPTH);
    expect(rejects(nestedLists(3))).toBe(false);
    expect(rejects(nestedLists(4))).toBe(true);
  });

  it("rechaza un documento con ciclos sin colgarse", () => {
    const cyclic: Record<string, unknown> = { type: "blockquote", content: [] };
    (cyclic.content as unknown[]).push(cyclic);
    expect(rejects(doc(cyclic))).toBe(true);
  });

  it("rechaza demasiados nodos, demasiado texto y demasiados bytes", () => {
    const many = doc(...Array.from({ length: TIPTAP_MAX_NODES }, () => para()));
    expect(rejects(many)).toBe(true);
    expect(rejects(doc(para(text("a".repeat(TIPTAP_MAX_TEXT_CHARS + 1)))))).toBe(true);
    expect(rejects(doc(para(text("a".repeat(TIPTAP_MAX_TEXT_CHARS)))))).toBe(false);
    // Muchos enlaces largos: pocos nodos pero pesan más que el tope.
    const href = `https://ejemplo.com/${"a".repeat(2000)}`;
    const heavy = doc(...Array.from({ length: 150 }, (_, i) => para(text(`x${i}`, [link(href)]))));
    const r = parseTiptapDocument(heavy);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues[0]?.message).toContain("KB");
    expect(TIPTAP_MAX_BYTES).toBe(256 * 1024);
  });

  it("acota la cantidad de problemas informados", () => {
    const r = parseTiptapDocument(doc(...Array.from({ length: 200 }, () => ({ type: "script" }))));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.length).toBeLessThanOrEqual(TIPTAP_MAX_ISSUES);
  });

  it("una entrada con un getter que lanza se informa como inválida (no lanza)", () => {
    const evil = {
      type: "doc",
      get content(): unknown {
        throw new Error("boom");
      },
    };
    const r = parseTiptapDocument(evil);
    expect(r.ok).toBe(false);
  });

  it("claves peligrosas del prototipo no se copian ni contaminan", () => {
    const input = JSON.parse(
      '{"type":"doc","content":[{"type":"paragraph","__proto__":{"polluted":true}}]}',
    );
    expect(rejects(input)).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("parseTiptapJson (columna de texto)", () => {
  it("parsea un JSON válido y rechaza texto, JSON roto, enorme o no documento", () => {
    expect(parseTiptapJson(JSON.stringify(validDoc())).ok).toBe(true);
    expect(parseTiptapJson("{no es json").ok).toBe(false);
    expect(parseTiptapJson("null").ok).toBe(false);
    expect(parseTiptapJson(42).ok).toBe(false);
    expect(parseTiptapJson(" ".repeat(TIPTAP_MAX_BYTES + 1)).ok).toBe(false);
    expect(parseTiptapJson('{"type":"doc","content":[{"type":"script"}]}').ok).toBe(false);
  });
});

describe("schema para escribir (con tenant)", () => {
  it("exige la carpeta del tenant de la sesión", () => {
    const schema = tiptapDocumentSchemaFor(TENANT_ID);
    expect(schema.safeParse(validDoc()).success).toBe(true);
    const foreign = doc({
      type: "image",
      attrs: { cloudinaryId: OTHER_TENANT_IMAGE_ID, alt: "x" },
    });
    expect(schema.safeParse(foreign).success).toBe(false);
  });
});

describe("lecturas del documento", () => {
  const parsed = () => {
    const r = parseTiptapDocument(validDoc());
    if (!r.ok) throw new Error("fixture inválido");
    return r.doc;
  };

  it("texto plano: bloques en líneas, saltos y sin marcas", () => {
    const t = tiptapPlainText(parsed());
    expect(t).toContain("Primero, comparables\n");
    expect(t).toContain("negrita y cursiva");
    expect(t).toContain("Dos punto uno");
    expect(t).not.toContain("<");
  });

  it("tiempo de lectura: al menos 1 minuto y crece con las palabras", () => {
    expect(tiptapReadingMinutes(emptyTiptapDoc())).toBe(1);
    const long = parseTiptapDocument(doc(para(text("palabra ".repeat(450)))));
    expect(long.ok && tiptapReadingMinutes(long.doc)).toBe(3);
  });

  it("publicaciones con tarjeta: sin repetir y en orden", () => {
    const other = "9f8b4c7e-1d0a-4b2e-9a3c-7d8e9f0a1b2c";
    const r = parseTiptapDocument(
      doc(
        { type: "listingCard", attrs: { listingId: LISTING_ID } },
        { type: "listingCard", attrs: { listingId: other } },
        { type: "listingCard", attrs: { listingId: LISTING_ID.toUpperCase() } },
      ),
    );
    expect(r.ok && tiptapListingIds(r.doc)).toEqual([LISTING_ID, other]);
  });
});
