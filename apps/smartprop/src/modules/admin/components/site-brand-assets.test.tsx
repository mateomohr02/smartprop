// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TenantSite } from "@smartprop/shared";
import { FormProvider, useForm, useWatch } from "react-hook-form";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as CloudinaryUploadModule from "@/lib/api/cloudinary-upload";
import { uuid } from "@/test/admin";
import { seriousViolations } from "@/test/axe";
import { SiteBrandAssets } from "./site-brand-assets";

const sign = vi.fn();
const upload = vi.fn();
vi.mock("../actions/site.actions", () => ({
  signBrandAssetAction: (...a: unknown[]) => sign(...a),
}));
vi.mock("@/lib/api/cloudinary-upload", async (importOriginal) => ({
  ...(await importOriginal<typeof CloudinaryUploadModule>()),
  uploadToCloudinary: (...a: unknown[]) => upload(...a),
}));

const TENANT = uuid(1);
const id = (n: string) => `smartprop/${TENANT}/brand/${n}`;
const SIGNED = {
  cloudName: "demo",
  apiKey: "k",
  timestamp: 1,
  signature: "s",
  folder: `smartprop/${TENANT}/brand`,
  resourceType: "image",
  kind: "logoLight",
};

type Brand = TenantSite["brand"];

function BrandValue() {
  const brand = useWatch({ name: "brand" });
  return <output data-testid="brand">{JSON.stringify(brand)}</output>;
}

function Harness({ brand, cloudName = null }: { brand: Brand; cloudName?: string | null }) {
  const form = useForm<TenantSite>({ defaultValues: { brand } as TenantSite });
  return (
    <FormProvider {...form}>
      <form aria-label="Sitio">
        <SiteBrandAssets tenantId={TENANT} cloudName={cloudName} />
        <BrandValue />
      </form>
    </FormProvider>
  );
}

const stored = () => JSON.parse(screen.getByTestId("brand").textContent ?? "{}") as Brand;
const png = (name = "logo.png", type = "image/png", size = 500) => {
  const f = new File(["x"], name, { type });
  Object.defineProperty(f, "size", { value: size });
  return f;
};

beforeEach(() => {
  sign.mockResolvedValue({ ok: true, data: SIGNED });
});
afterEach(() => vi.clearAllMocks());

describe("Marca · estado vacio", () => {
  it("muestra los tres recursos, los formatos y tamanos aceptados y no tiene errores de accesibilidad", async () => {
    const { container } = render(<Harness brand={{ name: "Inmo" }} />);
    for (const name of ["Logo claro", "Logo oscuro", "Favicon"]) {
      expect(screen.getByRole("group", { name })).toBeTruthy();
    }
    expect(screen.getAllByText("Sin archivo cargado")).toHaveLength(3);
    expect(screen.getAllByText("Formatos: SVG, PNG, WebP o JPG, hasta 2 MB.")).toHaveLength(1);
    expect(screen.getByText("Formatos: PNG, SVG o ICO, hasta 512 KB.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Quitar/ })).toBeNull();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("el logo oscuro espera al claro", () => {
    render(<Harness brand={{ name: "Inmo" }} />);
    expect(screen.getByLabelText("Subir archivo", { selector: "#brand-logoDark" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(screen.getByText("Primero cargá el logo claro.")).toBeTruthy();
  });
});

describe("Marca · subir y reemplazar", () => {
  it("sube el logo claro, guarda el cloudinaryId en el borrador y muestra la vista previa", async () => {
    upload.mockResolvedValue({ publicId: id("light") });
    const user = userEvent.setup();
    const { container } = render(<Harness brand={{ name: "Inmo" }} />);
    await user.upload(container.querySelector<HTMLInputElement>("#brand-logoLight")!, png());
    expect(sign).toHaveBeenCalledWith(TENANT, {
      kind: "logoLight",
      mimeType: "image/png",
      bytes: 500,
    });
    expect(await screen.findByText(/Archivo subido/)).toBeTruthy();
    expect(stored().logo).toEqual({ light: { cloudinaryId: id("light") } });
    const img = screen.getByAltText("Vista previa sobre fondo claro") as HTMLImageElement;
    expect(img.src).toContain(`https://res.cloudinary.com/demo/image/upload/`);
    expect(img.src).toContain(id("light"));
    expect(screen.getByRole("button", { name: "Quitar logo claro" })).toBeTruthy();
    expect(screen.getByText("Reemplazar archivo")).toBeTruthy();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("sube oscuro y favicon (ico) cuando hay logo claro", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <Harness brand={{ name: "Inmo", logo: { light: { cloudinaryId: id("l") } } }} />,
    );
    upload.mockResolvedValueOnce({ publicId: id("dark") });
    await user.upload(
      container.querySelector<HTMLInputElement>("#brand-logoDark")!,
      png("d.svg", "image/svg+xml"),
    );
    upload.mockResolvedValueOnce({ publicId: id("fav") });
    await user.upload(
      container.querySelector<HTMLInputElement>("#brand-favicon")!,
      png("f.ico", "image/x-icon", 1000),
    );
    await screen.findAllByText(/Archivo subido/);
    expect(stored()).toEqual({
      name: "Inmo",
      logo: { light: { cloudinaryId: id("l") }, dark: { cloudinaryId: id("dark") } },
      favicon: { cloudinaryId: id("fav") },
    });
  });

  it("reemplazar conserva el alt", async () => {
    upload.mockResolvedValue({ publicId: id("nuevo") });
    const user = userEvent.setup();
    const { container } = render(
      <Harness
        brand={{ name: "Inmo", logo: { light: { cloudinaryId: id("l"), alt: { es: "Logo" } } } }}
      />,
    );
    await user.upload(container.querySelector<HTMLInputElement>("#brand-logoLight")!, png());
    await screen.findByText(/Archivo subido/);
    expect(stored().logo?.light).toEqual({ cloudinaryId: id("nuevo"), alt: { es: "Logo" } });
  });

  it("muestra la vista previa de lo ya cargado cuando se conoce la cuenta", () => {
    render(
      <Harness cloudName="demo" brand={{ name: "Inmo", favicon: { cloudinaryId: id("f") } }} />,
    );
    expect((screen.getByAltText("Vista previa a 32 px") as HTMLImageElement).src).toContain(
      "c_fit,w_64,h_64",
    );
  });

  it("sin cuenta conocida dice que el archivo esta cargado", () => {
    render(<Harness brand={{ name: "Inmo", favicon: { cloudinaryId: id("f") } }} />);
    expect(screen.getByText("Archivo cargado")).toBeTruthy();
  });
});

describe("Marca · errores", () => {
  it("rechaza en el navegador un tipo o tamano invalido sin llamar a la API", async () => {
    const user = userEvent.setup({ applyAccept: false });
    const { container } = render(<Harness brand={{ name: "Inmo" }} />);
    await user.upload(
      container.querySelector<HTMLInputElement>("#brand-logoLight")!,
      png("a.pdf", "application/pdf"),
    );
    expect(await screen.findByText(/Solo se admiten archivos svg, png, webp/)).toBeTruthy();
    await user.upload(
      container.querySelector<HTMLInputElement>("#brand-favicon")!,
      png("f.png", "image/png", 600 * 1024),
    );
    expect(await screen.findByText("El archivo no puede superar los 512 KB")).toBeTruthy();
    expect(sign).not.toHaveBeenCalled();
    expect(stored()).toEqual({ name: "Inmo" });
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("si Cloudinary rechaza o falla la red, avisa y no toca el borrador", async () => {
    const { UploadError } = await import("@/lib/api/cloudinary-upload");
    upload.mockRejectedValueOnce(new UploadError("rejected", 400));
    const user = userEvent.setup();
    const { container } = render(<Harness brand={{ name: "Inmo" }} />);
    await user.upload(container.querySelector<HTMLInputElement>("#brand-logoLight")!, png());
    expect(await screen.findByText(/rechazó el archivo/)).toBeTruthy();
    upload.mockRejectedValueOnce(new UploadError("network"));
    await user.upload(container.querySelector<HTMLInputElement>("#brand-logoLight")!, png());
    expect(await screen.findByText(/Revisá la conexión/)).toBeTruthy();
    expect(stored()).toEqual({ name: "Inmo" });
  });

  it("si la API niega la firma (403) muestra el aviso en espanol", async () => {
    sign.mockResolvedValue({
      ok: false,
      kind: "forbidden",
      statusCode: 403,
      message: "no",
      fieldErrors: [],
    });
    const user = userEvent.setup();
    const { container } = render(<Harness brand={{ name: "Inmo" }} />);
    await user.upload(container.querySelector<HTMLInputElement>("#brand-logoLight")!, png());
    expect(await screen.findByText(/No tenés permiso/)).toBeTruthy();
    expect(upload).not.toHaveBeenCalled();
  });

  it("informa el progreso mientras sube", async () => {
    let finish: (value: { publicId: string }) => void = () => undefined;
    upload.mockImplementation(
      (_file: unknown, _signed: unknown, options: { onProgress?: (n: number) => void }) =>
        new Promise((resolve) => {
          options.onProgress?.(0.4);
          finish = resolve;
        }),
    );
    const user = userEvent.setup();
    const { container } = render(<Harness brand={{ name: "Inmo" }} />);
    await user.upload(container.querySelector<HTMLInputElement>("#brand-logoLight")!, png());
    expect(await screen.findByText(/Subiendo... 40 %/)).toBeTruthy();
    await act(async () => finish({ publicId: id("x") }));
    await screen.findByText(/Archivo subido/);
  });
});

describe("Marca · quitar", () => {
  const full: Brand = {
    name: "Inmo",
    logo: { light: { cloudinaryId: id("l") }, dark: { cloudinaryId: id("d") } },
    favicon: { cloudinaryId: id("f") },
  };

  it("quitar el claro quita tambien el oscuro y avisa antes", async () => {
    const user = userEvent.setup();
    render(<Harness brand={full} />);
    expect(screen.getByText("Al quitar el logo claro también se quita el oscuro.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Quitar logo claro" }));
    expect(stored()).toEqual({ name: "Inmo", favicon: { cloudinaryId: id("f") } });
    expect(screen.getAllByText("Sin archivo cargado")).toHaveLength(2);
  });

  it("quitar el oscuro deja el claro y quitar el favicon deja los logos", async () => {
    const user = userEvent.setup();
    render(<Harness brand={full} />);
    await user.click(screen.getByRole("button", { name: "Quitar logo oscuro" }));
    expect(stored().logo).toEqual({ light: { cloudinaryId: id("l") } });
    await user.click(screen.getByRole("button", { name: "Quitar favicon" }));
    expect(stored()).toEqual({ name: "Inmo", logo: { light: { cloudinaryId: id("l") } } });
  });
});
