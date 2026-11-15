// @vitest-environment jsdom
import { parseTiptapDocument, TIPTAP_NODE_TYPES } from "@smartprop/shared";
import type { Editor, JSONContent } from "@tiptap/core";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";

const { uploadBlogImage } = vi.hoisted(() => ({ uploadBlogImage: vi.fn() }));
vi.mock("../lib/upload", () => ({ uploadBlogImage }));

import RichTextEditor from "./rich-text-editor";

const TENANT = "11111111-1111-4111-8111-111111111111";
const LISTING = "22222222-2222-4222-8222-222222222222";

afterEach(() => vi.clearAllMocks());

// jsdom no trae layout ni ClipboardEvent: ProseMirror los usa al pegar y al desplazar la seleccion.
if (typeof globalThis.ClipboardEvent === "undefined") {
  class ClipboardEventStub extends Event {
    clipboardData: DataTransfer | null = null;
  }
  (globalThis as unknown as { ClipboardEvent: unknown }).ClipboardEvent = ClipboardEventStub;
}
// axe mide el texto de los botones con un canvas, que jsdom no implementa.
HTMLCanvasElement.prototype.getContext = () => null;
const noRects = () => [] as unknown as DOMRectList;
Element.prototype.getClientRects = noRects;
Range.prototype.getClientRects = noRects;
Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);

/** Monta el editor real (Tiptap en jsdom) dentro de un formulario, como en la pantalla de la nota. */
async function mount(onChange = vi.fn(), onSubmit = vi.fn()) {
  const value: JSONContent = {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: "Hola mundo" }] }],
  };
  const view = render(
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <RichTextEditor
        id="b-content"
        value={value}
        onChange={onChange}
        cloudName="demo"
        onCloudName={vi.fn()}
        mentions={[{ id: LISTING, title: "Casa en Crespo" }]}
      />
    </form>,
  );
  const area = await screen.findByRole("textbox", { name: "Contenido de la nota" });
  const editor = (area as unknown as { editor: Editor }).editor;
  return { view, area, editor, onChange, onSubmit };
}

function lastDoc(onChange: ReturnType<typeof vi.fn>): JSONContent {
  return onChange.mock.calls.at(-1)?.[0] as JSONContent;
}

describe("editor de texto · restringido a la lista blanca del contrato", () => {
  it("se monta con su barra de formato, accesible y con los textos en español", async () => {
    const { view } = await mount();
    const toolbar = screen.getByRole("toolbar", { name: "Formato del texto" });
    for (const name of [
      "Negrita",
      "Cursiva",
      "Título",
      "Subtítulo",
      "Lista con viñetas",
      "Lista numerada",
      "Cita",
      "Enlace",
      "Imagen",
      "Deshacer",
      "Rehacer",
    ]) {
      expect(toolbar.querySelector(`button`) && screen.getByRole("button", { name })).toBeTruthy();
    }
    expect(
      screen.getByRole("textbox", { name: "Contenido de la nota" }).getAttribute("aria-multiline"),
    ).toBe("true");
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("la barra se recorre con flechas (una sola parada de tabulador)", async () => {
    await mount();
    const buttons = screen.getAllByRole("button");
    const stops = buttons.filter((button) => button.tabIndex === 0);
    expect(stops).toHaveLength(1);
    stops[0]?.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement?.textContent).toBe("Cursiva");
    await userEvent.keyboard("{End}");
    // Deshacer y Rehacer estan deshabilitados sin historial: el ultimo boton activo es "Imagen".
    expect(document.activeElement?.textContent).toBe("Imagen");
  });

  it("HTML crudo pegado: scripts, handlers, iframes e imagenes ajenas no llegan al JSON que se envia", async () => {
    const { editor, onChange } = await mount();
    act(() => {
      editor.view.pasteHTML(
        `<p onclick="steal()">Texto <b>fuerte</b></p><script>window.pwned=1</script>` +
          `<iframe src="https://evil.example"></iframe><img src="https://evil.example/x.png" onerror="steal()">` +
          `<a href="javascript:alert(1)">trampa</a><style>*{display:none}</style>`,
      );
    });
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const json = lastDoc(onChange);
    const text = JSON.stringify(json);
    expect(text).not.toMatch(/script|iframe|onclick|onerror|javascript:|evil|style|pwned/i);
    expect(text).toContain("trampa");
    const types = new Set<string>();
    const walk = (n: JSONContent) => {
      if (n.type) types.add(n.type);
      n.content?.forEach(walk);
    };
    walk(json);
    for (const type of types) expect(TIPTAP_NODE_TYPES as readonly string[]).toContain(type);
    expect(parseTiptapDocument(json).ok).toBe(true);
  });

  it("enlace: javascript: se rechaza en el dialogo; https se aplica al texto elegido", async () => {
    const { editor, onChange } = await mount();
    act(() => {
      editor.commands.selectAll();
    });
    await userEvent.click(screen.getByRole("button", { name: "Enlace" }));
    const input = await screen.findByLabelText("Dirección");
    await userEvent.type(input, "javascript:alert(1)");
    await userEvent.click(screen.getByRole("button", { name: "Aplicar", hidden: true }));
    expect(
      await screen.findByText("El enlace tiene que empezar con http://, https:// o mailto:"),
    ).toBeTruthy();
    expect(JSON.stringify(editor.getJSON())).not.toContain("javascript");

    await userEvent.clear(input);
    await userEvent.type(input, "https://ejemplo.com/nota");
    await userEvent.click(screen.getByRole("button", { name: "Aplicar", hidden: true }));
    await waitFor(() =>
      expect(JSON.stringify(lastDoc(onChange))).toContain("https://ejemplo.com/nota"),
    );
    expect(parseTiptapDocument(lastDoc(onChange)).ok).toBe(true);
  });

  it("el formulario del dialogo no envia el formulario de la nota (submit anidado por portal)", async () => {
    const { editor, onSubmit } = await mount();
    act(() => {
      editor.commands.selectAll();
    });
    await userEvent.click(screen.getByRole("button", { name: "Enlace" }));
    const input = await screen.findByLabelText("Dirección");
    await userEvent.type(input, "https://ejemplo.com{Enter}");
    await waitFor(() => expect(JSON.stringify(editor.getJSON())).toContain("https://ejemplo.com"));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("imagen: el texto alternativo es obligatorio; se sube con la firma y el documento guarda solo el cloudinaryId", async () => {
    const id = `smartprop/${TENANT}/blog/foto_1`;
    uploadBlogImage.mockResolvedValue({ ok: true, publicId: id, cloudName: "demo" });
    const { onChange } = await mount();
    await userEvent.click(screen.getByRole("button", { name: "Imagen" }));
    await screen.findByLabelText(/Texto alternativo|Dirección/);

    // Sin texto alternativo ni archivo: errores en español, sin subir nada.
    await userEvent.click(screen.getByRole("button", { name: "Subir e insertar", hidden: true }));
    expect(await screen.findByText("La imagen necesita texto alternativo")).toBeTruthy();
    expect(screen.getByText("Elegí una imagen")).toBeTruthy();
    expect(uploadBlogImage).not.toHaveBeenCalled();

    const file = new File(["x"], "foto.png", { type: "image/png" });
    await userEvent.upload(screen.getByLabelText("Imagen", { selector: "input" }), file);
    await userEvent.type(screen.getByLabelText("Texto alternativo"), "Frente de la casa");
    await userEvent.click(screen.getByRole("button", { name: "Subir e insertar", hidden: true }));
    await waitFor(() => expect(uploadBlogImage).toHaveBeenCalledTimes(1));
    await waitFor(() => {
      const json = JSON.stringify(lastDoc(onChange));
      expect(json).toContain(id);
    });
    const image = (lastDoc(onChange).content ?? []).find((node) => node.type === "image");
    expect(image?.attrs).toEqual({ cloudinaryId: id, alt: "Frente de la casa" });
    expect(JSON.stringify(image)).not.toMatch(/src|https?:/);
    expect(parseTiptapDocument(lastDoc(onChange), { tenantId: TENANT }).ok).toBe(true);
  });

  it("imagen: un fallo de la subida se avisa en el dialogo y no inserta nada", async () => {
    uploadBlogImage.mockResolvedValue({
      ok: false,
      message: "No pudimos subir el archivo. Revisá tu conexión y probá de nuevo.",
    });
    const { onChange } = await mount();
    await userEvent.click(screen.getByRole("button", { name: "Imagen" }));
    await screen.findByLabelText(/Texto alternativo|Dirección/);
    await userEvent.upload(
      screen.getByLabelText("Imagen", { selector: "input" }),
      new File(["x"], "foto.png", { type: "image/png" }),
    );
    await userEvent.type(screen.getByLabelText("Texto alternativo"), "Frente");
    await userEvent.click(screen.getByRole("button", { name: "Subir e insertar", hidden: true }));
    expect(await screen.findByText(/No pudimos subir el archivo/)).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("tarjeta: solo se ofrecen las publicaciones mencionadas y se inserta por listingId", async () => {
    const { onChange } = await mount();
    const select = screen.getByRole("combobox", { name: "Insertar tarjeta de publicación" });
    const options = Array.from((select as HTMLSelectElement).options).map((o) => o.value);
    expect(options).toEqual(["", LISTING]);
    await userEvent.selectOptions(select, LISTING);
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const card = (lastDoc(onChange).content ?? []).find((node) => node.type === "listingCard");
    expect(card?.attrs).toEqual({ listingId: LISTING });
  });
});
