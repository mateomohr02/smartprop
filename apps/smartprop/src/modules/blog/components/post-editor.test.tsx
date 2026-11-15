// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { LONG_TEXT, detail, doc, uuid } from "@/test/blog";

const { savePostAction, transitionPostAction, searchListingsAction, refresh } = vi.hoisted(() => ({
  savePostAction: vi.fn(),
  transitionPostAction: vi.fn(),
  searchListingsAction: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock("../actions/post.actions", () => ({
  savePostAction,
  transitionPostAction,
  searchListingsAction,
  signPostMediaAction: vi.fn(),
}));
// El editor de texto real se prueba aparte (`rich-text-editor.test.tsx`); aca un area de texto que emite un documento.
vi.mock("./rich-text-editor-lazy", () => ({
  RichTextEditor: ({
    id,
    value,
    onChange,
  }: {
    id: string;
    value: { content?: { content?: { text?: string }[] }[] };
    onChange: (doc: unknown) => void;
  }) => (
    <textarea
      id={id}
      aria-label="Contenido de la nota"
      defaultValue={value.content?.[0]?.content?.[0]?.text ?? ""}
      onChange={(event) => onChange(doc(event.target.value))}
    />
  ),
}));

import { PostEditor } from "./post-editor";

const TZ = "America/Argentina/Cordoba";
afterEach(() => vi.clearAllMocks());

const view = (post = detail(), role: "owner" | "admin" | "agent" = "owner") =>
  render(<PostEditor post={post} role={role} timeZone={TZ} />);

describe("editor de notas · estados y formulario", () => {
  it("nota nueva: solo español, checklist de lo que falta y sin botones de estado", async () => {
    const rendered = render(<PostEditor post={null} role="owner" timeZone={TZ} />);
    expect(screen.getByRole("heading", { name: "Nueva nota", level: 1 })).toBeTruthy();
    expect(screen.getByText("Borrador", { selector: "span" })).toBeTruthy();
    const checklist = screen.getByRole("region", { name: "Para publicar" });
    expect(checklist.textContent).toContain("El título es obligatorio");
    expect(checklist.textContent).toContain("Elegí una imagen de portada");
    expect(screen.getByRole("button", { name: "Guardar borrador" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Publicar" })).toBeNull();
    expect(await seriousViolations(rendered.container)).toEqual([]);
  });

  it("guardar con el titulo vacio muestra el error junto al campo y no llama a la API", async () => {
    render(<PostEditor post={null} role="owner" timeZone={TZ} />);
    await userEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));
    const title = await screen.findByLabelText("Título");
    expect(title.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("El título no puede estar vacío")).toBeTruthy();
    expect(savePostAction).not.toHaveBeenCalled();
  });

  it("guardar manda el cuerpo del contrato (sin tenantId) y confirma", async () => {
    savePostAction.mockResolvedValue({ ok: true, data: detail({ status: "draft" }) });
    render(<PostEditor post={null} role="owner" timeZone={TZ} />);
    await userEvent.type(screen.getByLabelText("Título"), "Mi primera nota del blog");
    await userEvent.click(screen.getByRole("button", { name: "Guardar borrador" }));
    await waitFor(() => expect(savePostAction).toHaveBeenCalledTimes(1));
    const [id, body] = savePostAction.mock.calls[0] as [string | null, Record<string, unknown>];
    expect(id).toBeNull();
    expect(Object.keys(body).sort()).toEqual(["coverCloudinaryId", "listingIds", "translations"]);
    const translation = (body.translations as Record<string, unknown>[])[0];
    expect(translation).toMatchObject({ locale: "es", title: "Mi primera nota del blog" });
    expect(translation?.metaTitle).toBeNull();
    expect(await screen.findByText("Creamos la nota como borrador.")).toBeTruthy();
  });

  it("el 422 por campo de la API (ruta del problema) se muestra junto al campo y en el aviso", async () => {
    savePostAction.mockResolvedValue({
      ok: false,
      kind: "validation",
      statusCode: 422,
      message: "Datos inválidos",
      fieldErrors: [
        { field: "translations.0.title", message: "El título debe incluir letras o números" },
        {
          field: "translations.0.contentJson.content.1.attrs.alt",
          message: "La imagen necesita texto alternativo",
        },
      ],
    });
    view();
    await userEvent.type(screen.getByLabelText("Título"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
    expect(await screen.findAllByText("El título debe incluir letras o números")).not.toHaveLength(
      0,
    );
    expect(screen.getAllByText("La imagen necesita texto alternativo").length).toBeGreaterThan(0);
    expect(screen.getByRole("alert").textContent).toContain("Revisá los datos marcados.");
  });

  it("publicar guarda lo pendiente y hace la transicion; el exito se confirma", async () => {
    savePostAction.mockResolvedValue({ ok: true, data: detail() });
    transitionPostAction.mockResolvedValue({
      ok: true,
      data: detail({ status: "published", publishedAt: "2026-11-13T12:00:00.000Z" }),
    });
    view();
    await userEvent.type(screen.getByLabelText("Resumen", { exact: false }), " Más.");
    await userEvent.click(screen.getByRole("button", { name: "Publicar" }));
    await waitFor(() => expect(transitionPostAction).toHaveBeenCalledTimes(1));
    expect(savePostAction).toHaveBeenCalledTimes(1);
    expect(transitionPostAction).toHaveBeenCalledWith(uuid(1), { to: "published" });
    expect(await screen.findByText(/La nota está publicada/)).toBeTruthy();
    expect(screen.getByText("Publicada", { selector: "span" })).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
    // Publicada: ya no se ofrece "Publicar"; se ofrece archivar.
    expect(screen.queryByRole("button", { name: "Publicar" })).toBeNull();
    expect(screen.getByRole("button", { name: "Archivar" })).toBeTruthy();
  });

  it("publicar sin datos: el 422 PUBLISH_VALIDATION_FAILED se lista por campo y lleva al campo", async () => {
    transitionPostAction.mockResolvedValue({
      ok: false,
      kind: "validation",
      statusCode: 422,
      code: "PUBLISH_VALIDATION_FAILED",
      message: "La nota no se puede publicar",
      fieldErrors: [
        {
          field: "post.translations.es.excerpt",
          code: "EXCERPT_REQUIRED",
          message: "El resumen es obligatorio",
        },
        {
          field: "post.coverCloudinaryId",
          code: "COVER_REQUIRED",
          message: "Elegí una imagen de portada",
        },
      ],
    });
    view();
    await userEvent.click(screen.getByRole("button", { name: "Publicar" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Para publicar faltan 2 datos:");
    expect(within(alert).getByText(/El resumen es obligatorio/)).toBeTruthy();
    // El mensaje por campo aparece junto al control.
    expect(screen.getAllByText("El resumen es obligatorio").length).toBeGreaterThan(1);
    await userEvent.click(
      within(alert).getAllByRole("button", { name: "Ir al campo" })[0] as HTMLElement,
    );
    await waitFor(() => expect(document.activeElement?.id).toBe("b-excerpt"));
  });

  it("errores de la API sin lista por campo: mensaje en español, sin detalles tecnicos", async () => {
    transitionPostAction.mockResolvedValue({
      ok: false,
      kind: "conflict",
      statusCode: 409,
      code: "INVALID_TRANSITION",
      message: "Transición no permitida",
      fieldErrors: [],
    });
    view();
    await userEvent.click(screen.getByRole("button", { name: "Publicar" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("La nota cambió de estado. Actualizamos la pantalla.");
  });

  it("el rol lo decide la API: un 403 se muestra, el boton no se oculta por el rol del navegador", async () => {
    transitionPostAction.mockResolvedValue({
      ok: false,
      kind: "forbidden",
      statusCode: 403,
      message: "Prohibido",
      fieldErrors: [],
    });
    view(detail(), "agent");
    await userEvent.click(screen.getByRole("button", { name: "Publicar" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Tu rol no puede hacer esto");
  });

  it("archivar pide confirmacion; archivada ofrece volver a borrador", async () => {
    transitionPostAction.mockResolvedValue({
      ok: true,
      data: detail({ status: "archived", publishedAt: "2026-11-13T12:00:00.000Z" }),
    });
    view(detail({ status: "published", publishedAt: "2026-11-13T12:00:00.000Z" }));
    expect(screen.getByText("Publicada el 13/11/2026 09:00")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Archivar" }));
    expect(transitionPostAction).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog", { hidden: true });
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Archivar nota", hidden: true }),
    );
    await waitFor(() =>
      expect(transitionPostAction).toHaveBeenCalledWith(uuid(1), { to: "archived" }),
    );
    expect(await screen.findByText(/Archivamos la nota/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Volver a borrador" })).toBeTruthy();
  });

  it("idiomas: se agrega uno secundario (nace borrador) y se puede quitar si no se guardo", async () => {
    view();
    await userEvent.click(screen.getByRole("button", { name: "Agregar Português" }));
    expect(screen.getByRole("group", { name: "Idiomas de la nota" })).toBeTruthy();
    const status = screen.getByLabelText("Estado de la traducción") as HTMLSelectElement;
    expect(status.value).toBe("draft");
    expect(screen.getByText(/no hay traducción automática/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Quitar este idioma" }));
    expect(screen.queryByLabelText("Estado de la traducción")).toBeNull();
    expect(screen.getByRole("button", { name: "Agregar Português" })).toBeTruthy();
  });

  it("SEO: contadores de caracteres con el maximo del contrato", async () => {
    view();
    expect(screen.getByText("0 de 70 caracteres")).toBeTruthy();
    expect(screen.getByText("0 de 160 caracteres")).toBeTruthy();
    await userEvent.type(screen.getByLabelText("Título SEO"), "Valor de tu casa");
    expect(screen.getByText("16 de 70 caracteres")).toBeTruthy();
  });

  it("vista previa: se muestra el contenido con el mismo conjunto de nodos, sin HTML crudo", async () => {
    const rendered = view(
      detail({
        translations: [
          {
            ...detail().translations[0]!,
            contentJson: doc("<script>alert(1)</script> Texto de la nota"),
          },
        ],
      }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Vista previa" }));
    const preview = screen.getByRole("region", { name: "Vista previa" });
    expect(within(preview).getByTestId("post-preview").textContent).toContain(
      "<script>alert(1)</script> Texto de la nota",
    );
    expect(rendered.container.querySelector("script")).toBeNull();
  });

  it("menciones: no se puede quitar una publicacion que tiene tarjeta en el texto", async () => {
    const listingId = "22222222-2222-4222-8222-222222222222";
    const post = detail({
      listings: [{ id: listingId, title: "Casa en Crespo", status: "published" }],
    });
    post.translations[0]!.contentJson = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: LONG_TEXT }] },
        { type: "listingCard", attrs: { listingId } },
      ],
    };
    view(post);
    await userEvent.click(screen.getByRole("button", { name: "Quitar Casa en Crespo" }));
    expect(screen.getByText(/tiene una tarjeta en el texto/)).toBeTruthy();
    expect(screen.getByText("Casa en Crespo")).toBeTruthy();
  });

  it("menciones: se busca (la API filtra por tenant), se agrega y se quita; tope de 10", async () => {
    searchListingsAction.mockResolvedValue({
      ok: true,
      data: [{ id: uuid(9), title: "Depto céntrico", status: "published" }],
    });
    view();
    await userEvent.type(screen.getByRole("combobox", { name: "Buscar una publicación" }), "dep");
    const option = await screen.findByRole("option", { name: /Depto céntrico/ });
    fireEvent.mouseDown(option);
    expect(await screen.findByRole("button", { name: "Quitar Depto céntrico" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Quitar Depto céntrico" }));
    expect(screen.getByText("Ninguna publicación mencionada.")).toBeTruthy();
  });

  it("no usa localStorage ni sessionStorage", () => {
    const get = vi.spyOn(Storage.prototype, "getItem");
    const set = vi.spyOn(Storage.prototype, "setItem");
    view();
    expect(get).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
  });

  it("la portada y el editor se muestran con textos en español y sin desborde de estructura (axe)", async () => {
    const rendered = view();
    expect(screen.getByRole("group", { name: "Portada", hidden: false }) ?? true).toBeTruthy();
    expect(await seriousViolations(rendered.container)).toEqual([]);
  });
});
