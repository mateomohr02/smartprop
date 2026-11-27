// @vitest-environment jsdom
import type { MediaSignResponseDto, PropertyMediaDto } from "@smartprop/shared";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as CloudinaryUpload from "@/lib/api/cloudinary-upload";
import { UploadError } from "@/lib/api/cloudinary-upload";
import { seriousViolations } from "@/test/axe";

const { sign, register, reorder, updateAlt, remove, upload } = vi.hoisted(() => ({
  sign: vi.fn(),
  register: vi.fn(),
  reorder: vi.fn(),
  updateAlt: vi.fn(),
  remove: vi.fn(),
  upload: vi.fn(),
}));

vi.mock("../actions/media.actions", () => ({
  signMediaAction: sign,
  registerMediaAction: register,
  reorderMediaAction: reorder,
  updateMediaAltAction: updateAlt,
  deleteMediaAction: remove,
}));
vi.mock("@/lib/api/cloudinary-upload", async (original) => ({
  ...(await original<typeof CloudinaryUpload>()),
  uploadToCloudinary: upload,
}));

import { MediaManager } from "./media-manager";

const PROPERTY_ID = "7a1c1a40-5b1e-4c55-9d2a-0c9a8b7c6d5e";
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

const signed: MediaSignResponseDto = {
  cloudName: "smartprop-test",
  apiKey: "100000000000001",
  timestamp: 1_760_000_000,
  signature: "sig",
  folder: `smartprop/t/properties/${PROPERTY_ID}`,
  allowedFormats: "jpg,png,webp",
  resourceType: "image",
};

const photo = (n: number, over: Partial<PropertyMediaDto> = {}): PropertyMediaDto => ({
  id: id(n),
  type: "image",
  cloudinaryId: `smartprop/t/properties/${PROPERTY_ID}/foto-${n}`,
  url: `https://res.cloudinary.test/foto-${n}.jpg`,
  thumbnailUrl: `https://res.cloudinary.test/t/foto-${n}.jpg`,
  position: n - 1,
  isCover: n === 1,
  altByLocale: {},
  ...over,
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

/** Simula la decodificacion y recompresion del navegador: todo se codifica a `outBytes`. */
function stubBrowserImaging(outBytes: number) {
  const create = vi.fn().mockResolvedValue({ width: 4000, height: 3000, close: vi.fn() });
  class FakeOffscreen {
    getContext() {
      return { drawImage: vi.fn() };
    }
    convertToBlob = async () => new Blob([new Uint8Array(outBytes)], { type: "image/jpeg" });
  }
  vi.stubGlobal("createImageBitmap", create);
  vi.stubGlobal("OffscreenCanvas", FakeOffscreen);
  return create;
}

function Harness({
  initial,
  onChange,
  publishMessage,
}: {
  initial: PropertyMediaDto[];
  onChange?: (media: PropertyMediaDto[]) => void;
  publishMessage?: string;
}) {
  const [media, setMedia] = useState(initial);
  return (
    <MediaManager
      propertyId={PROPERTY_ID}
      media={media}
      publishMessage={publishMessage}
      onMediaChange={(next) => {
        setMedia(next);
        onChange?.(next);
      }}
    />
  );
}

function setup(initial: PropertyMediaDto[] = [], props: { publishMessage?: string } = {}) {
  const onChange = vi.fn();
  const view = render(<Harness initial={initial} onChange={onChange} {...props} />);
  return { view, onChange, user: userEvent.setup({ applyAccept: false }) };
}

const file = (name = "casa.jpg", type = "image/jpeg") =>
  new File(["x".repeat(2048)], name, { type });

describe("MediaManager · subida directa con firma", () => {
  it("firma, sube a Cloudinary con la firma recibida, registra y agrega la foto", async () => {
    sign.mockResolvedValue({ ok: true, data: signed });
    upload.mockResolvedValue({ publicId: `${signed.folder}/casa-1` });
    register.mockResolvedValue({ ok: true, data: photo(1) });
    const { user, onChange } = setup();

    const input = screen.getByLabelText(/Elegí archivos/);
    const chosen = file();
    await user.upload(input, chosen);

    await waitFor(() => expect(onChange).toHaveBeenCalledWith([photo(1)]));
    expect(sign).toHaveBeenCalledWith(PROPERTY_ID, {
      type: "image",
      contentType: "image/jpeg",
      sizeBytes: 2048,
    });
    // Se sube el mismo archivo con LA firma de la API (el helper reenvia los parametros firmados).
    expect(upload).toHaveBeenCalledWith(
      chosen,
      signed,
      expect.objectContaining({ onProgress: expect.any(Function) }),
    );
    expect(register).toHaveBeenCalledWith(PROPERTY_ID, {
      type: "image",
      cloudinaryId: `${signed.folder}/casa-1`,
    });
    expect(screen.queryByLabelText("Subidas en curso")).toBeNull();
  });

  it("un formato no permitido se rechaza antes de pedir la firma", async () => {
    const { user } = setup();
    await user.upload(screen.getByLabelText(/Elegí archivos/), file("animada.gif", "image/gif"));
    expect(await screen.findByText("Solo se admiten fotos jpg, png o webp.")).toBeTruthy();
    expect(sign).not.toHaveBeenCalled();
  });

  it("un archivo de mas de 10 MB se rechaza con el limite del contrato", async () => {
    const { user } = setup();
    const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], "enorme.jpg", {
      type: "image/jpeg",
    });
    await user.upload(screen.getByLabelText(/Elegí archivos/), big);
    expect(await screen.findByText("El archivo no puede superar los 10 MB")).toBeTruthy();
    expect(sign).not.toHaveBeenCalled();
  });

  it("si Cloudinary rechaza el archivo avisa y permite descartar el intento", async () => {
    sign.mockResolvedValue({ ok: true, data: signed });
    upload.mockRejectedValue(new UploadError("rejected", 400));
    const { user, onChange } = setup();
    await user.upload(screen.getByLabelText(/Elegí archivos/), file());

    expect(await screen.findByText(/El servicio de fotos rechazó el archivo/)).toBeTruthy();
    expect(register).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Descartar" }));
    expect(screen.queryByText(/rechazó el archivo/)).toBeNull();
  });

  it("si el registro falla (la API no encuentra el archivo) muestra el detalle por campo", async () => {
    sign.mockResolvedValue({ ok: true, data: signed });
    upload.mockResolvedValue({ publicId: `${signed.folder}/casa-1` });
    register.mockResolvedValue({
      ok: false,
      kind: "validation",
      statusCode: 422,
      message: "Datos invalidos",
      fieldErrors: [
        { field: "cloudinaryId", message: "No encontramos el archivo subido. Subilo de nuevo." },
      ],
    });
    const { user, onChange } = setup();
    await user.upload(screen.getByLabelText(/Elegí archivos/), file());
    expect(
      await screen.findByText("No encontramos el archivo subido. Subilo de nuevo."),
    ).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("si la API no firma (403/429) avisa y no sube nada", async () => {
    sign.mockResolvedValue({
      ok: false,
      kind: "rate_limited",
      statusCode: 429,
      message: "",
      fieldErrors: [],
    });
    const { user } = setup();
    await user.upload(screen.getByLabelText(/Elegí archivos/), file());
    expect(await screen.findByText(/muchos cambios seguidos/)).toBeTruthy();
    expect(upload).not.toHaveBeenCalled();
  });
});

describe("MediaManager · lista, portada, orden y borrado", () => {
  it("sin fotos muestra el estado vacio; con fotos marca la portada", () => {
    const { view } = setup();
    expect(screen.getByText(/Todavía no cargaste fotos/)).toBeTruthy();
    view.unmount();
    setup([photo(1), photo(2)]);
    expect(screen.getAllByText("Portada")).toHaveLength(1);
  });

  it("mueve una foto con el teclado (botones) y aplica el orden que devuelve la API", async () => {
    reorder.mockResolvedValue({
      ok: true,
      data: [photo(2, { position: 0, isCover: true }), photo(1, { position: 1, isCover: false })],
    });
    const { user, onChange } = setup([photo(1), photo(2)]);
    await user.click(screen.getByRole("button", { name: "Mover Foto 2 antes" }));
    await waitFor(() =>
      expect(reorder).toHaveBeenCalledWith(PROPERTY_ID, { mediaIds: [id(2), id(1)] }),
    );
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const cards = screen.getAllByRole("listitem").filter((li) => li.hasAttribute("draggable"));
    expect(within(cards[0] as HTMLElement).getByText("Portada")).toBeTruthy();
  });

  it("la primera no se puede mover antes ni la ultima despues", () => {
    setup([photo(1), photo(2)]);
    expect(
      (screen.getByRole("button", { name: "Mover Foto 1 antes" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Mover Foto 2 después" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("guarda el texto alternativo por idioma y no envia idiomas vacios", async () => {
    updateAlt.mockResolvedValue({
      ok: true,
      data: photo(1, { altByLocale: { es: "Frente de la casa" } }),
    });
    const { user } = setup([photo(1)]);
    await user.type(
      screen.getByLabelText(/Texto alternativo \(Español\) · obligatorio/),
      "  Frente de la casa ",
    );
    await user.click(screen.getByRole("button", { name: "Guardar texto" }));
    await waitFor(() =>
      expect(updateAlt).toHaveBeenCalledWith(PROPERTY_ID, id(1), {
        altByLocale: { es: "Frente de la casa" },
      }),
    );
    expect(await screen.findByText("Guardamos el texto alternativo.")).toBeTruthy();
  });

  it("borrar pide confirmacion y quita la foto", async () => {
    remove.mockResolvedValue({ ok: true, data: null });
    const { user, onChange } = setup([photo(1), photo(2)]);
    await user.click(screen.getByRole("button", { name: "Borrar Foto 2" }));
    expect((await screen.findByRole("dialog")).textContent).toContain("¿Borrar este archivo?");
    expect(remove).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Sí, borrar" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(PROPERTY_ID, id(2)));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith([photo(1)]));
  });

  it("muestra el aviso del 422 de publicar sobre las fotos", () => {
    setup([], { publishMessage: "Cargá al menos una foto; la primera será la portada" });
    expect(screen.getByRole("alert").textContent).toContain("Cargá al menos una foto");
  });

  it("no tiene violaciones graves de accesibilidad", async () => {
    const { view } = setup([photo(1), photo(2)]);
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});

describe("MediaManager · camara y recompresion", () => {
  const cameraInput = (container: HTMLElement) =>
    container.querySelector<HTMLInputElement>("input[capture]")!;

  function mockUploadOk() {
    sign.mockResolvedValue({ ok: true, data: signed });
    upload.mockResolvedValue({ publicId: `${signed.folder}/camara-1` });
    register.mockResolvedValue({ ok: true, data: photo(1) });
  }

  it("ofrece «Sacar foto» con la camara trasera y sin multiples archivos", () => {
    const { view } = setup();
    expect(screen.getByRole("button", { name: "Sacar foto" })).toBeTruthy();
    const input = cameraInput(view.container);
    expect(input.getAttribute("capture")).toBe("environment");
    expect(input.getAttribute("accept")).toBe("image/*");
    expect(input.multiple).toBe(false);
  });

  it("no ofrece la camara para videos", async () => {
    const { user } = setup();
    await user.selectOptions(screen.getByLabelText("Tipo de archivo"), "video");
    expect(screen.queryByRole("button", { name: "Sacar foto" })).toBeNull();
  });

  it("una foto de camara de 12 MB se recomprime antes de firmar y se sube", async () => {
    mockUploadOk();
    const create = stubBrowserImaging(2 * 1024 * 1024);
    const { user, onChange, view } = setup();
    const shot = new File([new Uint8Array(12 * 1024 * 1024)], "IMG_1.jpg", { type: "image/jpeg" });
    await user.upload(cameraInput(view.container), shot);

    await waitFor(() => expect(onChange).toHaveBeenCalledWith([photo(1)]));
    expect(create).toHaveBeenCalledWith(shot, { imageOrientation: "from-image" });
    expect(sign).toHaveBeenCalledWith(PROPERTY_ID, {
      type: "image",
      contentType: "image/jpeg",
      sizeBytes: 2 * 1024 * 1024,
    });
    const uploaded = upload.mock.calls[0]![0] as File;
    expect(uploaded).not.toBe(shot);
    expect(uploaded.size).toBe(2 * 1024 * 1024);
  });

  it("una foto HEIC de camara se convierte a JPEG", async () => {
    mockUploadOk();
    stubBrowserImaging(500_000);
    const { user, onChange, view } = setup();
    await user.upload(
      cameraInput(view.container),
      new File(["x".repeat(2048)], "IMG_2.HEIC", { type: "image/heic" }),
    );
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(sign).toHaveBeenCalledWith(PROPERTY_ID, {
      type: "image",
      contentType: "image/jpeg",
      sizeBytes: 500_000,
    });
  });

  it("una foto de camara que el navegador no puede decodificar muestra el error de formato", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new Error("no")));
    const { user, view } = setup();
    await user.upload(
      cameraInput(view.container),
      new File(["x".repeat(2048)], "IMG_3.HEIC", { type: "image/heic" }),
    );
    expect(await screen.findByText("Solo se admiten fotos jpg, png o webp.")).toBeTruthy();
    expect(sign).not.toHaveBeenCalled();
  });

  it("el selector normal recomprime solo lo que excede el tamano", async () => {
    mockUploadOk();
    const create = stubBrowserImaging(1024 * 1024);
    const { user, onChange } = setup();
    await user.upload(screen.getByLabelText(/Elegí archivos/), file());
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(create).not.toHaveBeenCalled();

    const huge = new File([new Uint8Array(12 * 1024 * 1024)], "grande.jpg", { type: "image/jpeg" });
    await user.upload(screen.getByLabelText(/Elegí archivos/), huge);
    await waitFor(() => expect(sign).toHaveBeenCalledTimes(2));
    expect(create).toHaveBeenCalledTimes(1);
    expect(sign).toHaveBeenLastCalledWith(PROPERTY_ID, {
      type: "image",
      contentType: "image/jpeg",
      sizeBytes: 1024 * 1024,
    });
  });

  it("se pueden sacar varias fotos seguidas sin salir de la pantalla", async () => {
    mockUploadOk();
    stubBrowserImaging(1024);
    const { user, view } = setup();
    for (const name of ["a.jpg", "b.jpg"]) {
      await user.upload(
        cameraInput(view.container),
        new File([new Uint8Array(11 * 1024 * 1024)], name, { type: "image/jpeg" }),
      );
      await waitFor(() => expect(screen.queryByLabelText("Subidas en curso")).toBeNull());
    }
    expect(register).toHaveBeenCalledTimes(2);
  });
});
