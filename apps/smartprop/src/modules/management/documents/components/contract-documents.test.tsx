// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { documentDto, uuid } from "@/test/management-leases";

const actions = vi.hoisted(() => ({
  uploadDocumentAction: vi.fn(),
  getDocumentLinkAction: vi.fn(),
  deleteDocumentAction: vi.fn(),
}));
const startDownload = vi.hoisted(() => vi.fn());

vi.mock("../actions/documents.actions", () => actions);
vi.mock("../lib/prepare-file", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  startDownload,
}));

import { ContractDocuments } from "./contract-documents";

afterEach(() => vi.clearAllMocks());

const TZ = "America/Argentina/Cordoba";

const pdf = (name = "contrato.pdf") =>
  new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37])], name, {
    type: "application/pdf",
  });
const png = (name = "dni.png") =>
  new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], name, {
    type: "image/png",
  });

const failure = (over: Record<string, unknown>) => ({
  ok: false,
  kind: "validation",
  statusCode: 422,
  message: "texto de la API",
  fieldErrors: [],
  ...over,
});

function setup(
  documents: ReturnType<typeof documentDto>[] | null = [],
  role: "owner" | "admin" | "agent" = "owner",
) {
  const user = userEvent.setup({ applyAccept: false });
  const view = render(
    <ContractDocuments leaseId={uuid(1)} role={role} documents={documents} timeZone={TZ} />,
  );
  return { user, view };
}

describe("documentos del contrato · estados", () => {
  it("vacio: invita a subir el primero", () => {
    setup([]);
    expect(screen.getByText(/Todavía no hay documentos/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Elegir archivo" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sacar foto" })).toBeTruthy();
  });

  it("con documentos: nombre, tamaño y fecha en la zona de la inmobiliaria", () => {
    setup([
      documentDto(1),
      documentDto(2, { fileName: "dni inquilino.png", sizeBytes: 2_621_440 }),
    ]);
    expect(screen.getByText("contrato-1.pdf")).toBeTruthy();
    expect(screen.getByText("dni inquilino.png")).toBeTruthy();
    expect(screen.getByText(/2,5 MB · 13\/11\/2026 10:42/)).toBeTruthy();
  });

  it("error de lectura: avisa en lugar de mostrar «sin documentos»", () => {
    setup(null);
    expect(screen.getByText("No pudimos cargar los documentos")).toBeTruthy();
    expect(screen.queryByText(/Todavía no hay documentos/)).toBeNull();
  });

  it("el agente ve, sube y descarga documentos de contrato, pero no borra", () => {
    setup([documentDto(1)], "agent");
    expect(screen.getByRole("button", { name: "Elegir archivo" })).toBeTruthy();
    expect(screen.getByText("contrato-1.pdf")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Descargar contrato-1.pdf" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Eliminar/ })).toBeNull();
    expect(
      screen.getByText(/Eliminar un documento lo hace el dueño o un administrador/),
    ).toBeTruthy();
  });

  it("el dueño y el admin si ven el boton de eliminar", () => {
    setup([documentDto(1)], "admin");
    expect(screen.getByRole("button", { name: "Eliminar contrato-1.pdf" })).toBeTruthy();
  });

  it("la camara del celular: entrada de imagenes con captura trasera", () => {
    setup();
    const camera = screen.getByTestId("document-camera-input");
    expect(camera.getAttribute("capture")).toBe("environment");
    expect(camera.getAttribute("accept")).toBe("image/*");
    expect(screen.getByTestId("document-file-input").getAttribute("accept")).toBe(
      "application/pdf,image/jpeg,image/png",
    );
  });
});

describe("documentos del contrato · subir", () => {
  it("un PDF valido se manda como contrato del contrato y aparece en la lista", async () => {
    actions.uploadDocumentAction.mockResolvedValue({
      ok: true,
      data: documentDto(5, { fileName: "contrato.pdf" }),
    });
    const { user } = setup([]);
    await user.upload(screen.getByTestId("document-file-input"), pdf());
    await waitFor(() => expect(actions.uploadDocumentAction).toHaveBeenCalledTimes(1));
    const body = actions.uploadDocumentAction.mock.calls[0]![0] as FormData;
    expect(body.get("kind")).toBe("contract");
    expect(body.get("ownerType")).toBe("lease_contract");
    expect(body.get("ownerId")).toBe(uuid(1));
    expect((body.get("file") as File).name).toBe("contrato.pdf");
    expect(await screen.findByText("Subimos contrato.pdf.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Descargar contrato.pdf" })).toBeTruthy();
  });

  it("la foto de la camara tambien se sube", async () => {
    actions.uploadDocumentAction.mockResolvedValue({
      ok: true,
      data: documentDto(6, { fileName: "dni.png", mimeType: "image/png" }),
    });
    const { user } = setup([]);
    await user.upload(screen.getByTestId("document-camera-input"), png());
    await waitFor(() => expect(actions.uploadDocumentAction).toHaveBeenCalledTimes(1));
    expect((actions.uploadDocumentAction.mock.calls[0]![0] as FormData).get("file")).toBeTruthy();
  });

  it("un archivo de mas de 10 MB se rechaza antes de enviarlo", async () => {
    const big = pdf("grande.pdf");
    Object.defineProperty(big, "size", { value: 10 * 1024 * 1024 + 1 });
    const { user } = setup([]);
    await user.upload(screen.getByTestId("document-file-input"), big);
    expect(
      await screen.findByText("El archivo pesa más de 10 MB. Probá con uno más liviano."),
    ).toBeTruthy();
    expect(actions.uploadDocumentAction).not.toHaveBeenCalled();
  });

  it("un archivo que no es PDF, JPEG ni PNG se rechaza por sus primeros bytes, aunque se llame .pdf", async () => {
    const fake = new File([new Uint8Array([0x4d, 0x5a, 0x90, 0x00])], "factura.pdf", {
      type: "application/pdf",
    });
    const { user } = setup([]);
    await user.upload(screen.getByTestId("document-file-input"), fake);
    expect(
      await screen.findByText("El archivo tiene que ser un PDF, una foto JPEG o una imagen PNG."),
    ).toBeTruthy();
    expect(actions.uploadDocumentAction).not.toHaveBeenCalled();
  });

  it("503 STORAGE_NOT_CONFIGURED: mensaje claro, sin romper la pantalla", async () => {
    actions.uploadDocumentAction.mockResolvedValue(
      failure({ kind: "unavailable", statusCode: 503, code: "STORAGE_NOT_CONFIGURED" }),
    );
    const { user } = setup([]);
    await user.upload(screen.getByTestId("document-file-input"), pdf());
    expect(
      await screen.findByText(/almacenamiento de documentos todavía no está configurado/),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Elegir archivo" })).toBeTruthy();
  });

  it("los errores de la API (413 y 422) tambien se muestran en español", async () => {
    actions.uploadDocumentAction.mockResolvedValueOnce(
      failure({ statusCode: 413, code: "DOCUMENT_TOO_LARGE" }),
    );
    const { user } = setup([]);
    await user.upload(screen.getByTestId("document-file-input"), pdf());
    expect(await screen.findByText(/pesa más de 10 MB/)).toBeTruthy();
    actions.uploadDocumentAction.mockResolvedValueOnce(
      failure({ code: "DOCUMENT_TYPE_NOT_ALLOWED" }),
    );
    await user.upload(screen.getByTestId("document-file-input"), pdf("otro.pdf"));
    expect(await screen.findByText(/tiene que ser un PDF/)).toBeTruthy();
  });
});

describe("documentos del contrato · subida del agente", () => {
  it("el agente sube siempre con kind = contract, sin elegir otro tipo", async () => {
    actions.uploadDocumentAction.mockResolvedValue({ ok: true, data: documentDto(7) });
    const { user } = setup([], "agent");
    expect(screen.queryByRole("combobox")).toBeNull();
    await user.upload(screen.getByTestId("document-file-input"), pdf());
    await waitFor(() => expect(actions.uploadDocumentAction).toHaveBeenCalledTimes(1));
    const body = actions.uploadDocumentAction.mock.calls[0]![0] as FormData;
    expect(body.get("kind")).toBe("contract");
    expect(body.get("ownerType")).toBe("lease_contract");
  });
});

describe("documentos del contrato · descargar y borrar", () => {
  it("pide el enlace firmado al momento y lo abre sin guardarlo", async () => {
    actions.getDocumentLinkAction.mockResolvedValue({
      ok: true,
      data: {
        url: "https://r2.example.com/firmado?sig=abc",
        expiresAt: "2026-11-27T12:05:00.000Z",
      },
    });
    const { user } = setup([documentDto(1)]);
    await user.click(screen.getByRole("button", { name: "Descargar contrato-1.pdf" }));
    await waitFor(() =>
      expect(startDownload).toHaveBeenCalledWith("https://r2.example.com/firmado?sig=abc"),
    );
    expect(actions.getDocumentLinkAction).toHaveBeenCalledWith(uuid(61));
    await user.click(screen.getByRole("button", { name: "Descargar contrato-1.pdf" }));
    expect(actions.getDocumentLinkAction).toHaveBeenCalledTimes(2);
    expect(window.localStorage.length).toBe(0);
  });

  it("un enlace que falla (documento no disponible) muestra el motivo", async () => {
    actions.getDocumentLinkAction.mockResolvedValue(
      failure({ kind: "conflict", statusCode: 409, code: "DOCUMENT_NOT_AVAILABLE" }),
    );
    const { user } = setup([documentDto(1)]);
    await user.click(screen.getByRole("button", { name: "Descargar contrato-1.pdf" }));
    expect(await screen.findByText(/todavía no está disponible o ya se borró/)).toBeTruthy();
    expect(startDownload).not.toHaveBeenCalled();
  });

  it("borrar pide confirmacion; confirmado, lo saca de la lista", async () => {
    actions.deleteDocumentAction.mockResolvedValue({ ok: true, data: null });
    const { user } = setup([documentDto(1), documentDto(2)]);
    await user.click(screen.getByRole("button", { name: "Eliminar contrato-1.pdf" }));
    const dialog = screen.getByRole("dialog", { name: "¿Eliminar el documento?" });
    expect(actions.deleteDocumentAction).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Eliminar" }));
    await waitFor(() => expect(actions.deleteDocumentAction).toHaveBeenCalledWith(uuid(61)));
    await waitFor(() => expect(screen.queryByText("contrato-1.pdf")).toBeNull());
    expect(screen.getByText("contrato-2.pdf")).toBeTruthy();
  });

  it("cancelar el borrado no toca nada", async () => {
    const { user } = setup([documentDto(1)]);
    await user.click(screen.getByRole("button", { name: "Eliminar contrato-1.pdf" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancelar" }));
    expect(actions.deleteDocumentAction).not.toHaveBeenCalled();
    expect(screen.getByText("contrato-1.pdf")).toBeTruthy();
  });

  it("sin accesibilidad grave", async () => {
    const { view } = setup([documentDto(1)]);
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});
