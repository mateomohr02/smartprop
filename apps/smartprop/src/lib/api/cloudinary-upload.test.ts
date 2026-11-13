import type { MediaSignResponseDto } from "@smartprop/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UploadError, buildUploadForm, uploadToCloudinary, uploadUrl } from "./cloudinary-upload";

const signed: MediaSignResponseDto = {
  cloudName: "smartprop-test",
  apiKey: "100000000000001",
  timestamp: 1_760_000_000,
  signature: "abc123",
  folder: "smartprop/tenant-1/properties/prop-1",
  allowedFormats: "jpg,png,webp",
  resourceType: "image",
};

function entries(form: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of form.entries())
    out[key] = typeof value === "string" ? value : "<file>";
  return out;
}

describe("buildUploadForm", () => {
  it("reenvia EXACTAMENTE los parametros firmados (incluido allowed_formats) mas file, api_key y signature", () => {
    const form = buildUploadForm(new Blob(["x"]), signed);
    expect(entries(form)).toEqual({
      file: "<file>",
      api_key: signed.apiKey,
      timestamp: String(signed.timestamp),
      signature: signed.signature,
      folder: signed.folder,
      allowed_formats: "jpg,png,webp",
    });
  });

  it("incluye upload_preset solo si la firma lo trae y no inventa parametros sin firmar", () => {
    const withPreset = entries(
      buildUploadForm(new Blob(["x"]), { ...signed, uploadPreset: "smartprop_signed" }),
    );
    expect(withPreset.upload_preset).toBe("smartprop_signed");

    const { allowedFormats: _omit, ...withoutFormats } = signed;
    const plain = entries(buildUploadForm(new Blob(["x"]), withoutFormats));
    expect(Object.keys(plain).sort()).toEqual(
      ["api_key", "file", "folder", "signature", "timestamp"].sort(),
    );
  });

  it("nunca manda un secreto: el contrato de la firma no lo tiene", () => {
    const keys = Object.keys(entries(buildUploadForm(new Blob(["x"]), signed)));
    expect(keys.some((k) => /secret/i.test(k))).toBe(false);
  });
});

describe("uploadUrl", () => {
  it("usa el recurso firmado (imagen o video) y escapa el nombre de la nube", () => {
    expect(uploadUrl(signed)).toBe("https://api.cloudinary.com/v1_1/smartprop-test/image/upload");
    expect(uploadUrl({ cloudName: "a/b", resourceType: "video" })).toBe(
      "https://api.cloudinary.com/v1_1/a%2Fb/video/upload",
    );
  });
});

type Handler = ((event?: unknown) => void) | null;

class FakeXhr {
  static last: FakeXhr;
  upload: { onprogress: Handler } = { onprogress: null };
  onload: Handler = null;
  onerror: Handler = null;
  onabort: Handler = null;
  status = 200;
  responseText = "";
  responseType = "";
  withCredentials = true;
  method = "";
  url = "";
  body: FormData | null = null;
  constructor() {
    FakeXhr.last = this;
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  send(body: FormData) {
    this.body = body;
  }
  abort() {
    this.onabort?.();
  }
}

describe("uploadToCloudinary", () => {
  afterEach(() => vi.unstubAllGlobals());

  function start(options?: Parameters<typeof uploadToCloudinary>[2]) {
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    const promise = uploadToCloudinary(new Blob(["x"]), signed, options);
    return { promise, xhr: FakeXhr.last };
  }

  it("hace POST a la URL de la nube, sin credenciales, y devuelve el public_id", async () => {
    const { promise, xhr } = start();
    expect(xhr.method).toBe("POST");
    expect(xhr.url).toBe("https://api.cloudinary.com/v1_1/smartprop-test/image/upload");
    expect(xhr.withCredentials).toBe(false);
    expect(xhr.body && entries(xhr.body).allowed_formats).toBe("jpg,png,webp");

    xhr.responseText = JSON.stringify({ public_id: `${signed.folder}/foto-1` });
    xhr.onload?.();
    await expect(promise).resolves.toEqual({ publicId: `${signed.folder}/foto-1` });
  });

  it("informa el progreso como fraccion", () => {
    const onProgress = vi.fn();
    const { xhr } = start({ onProgress });
    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 30, total: 120 });
    xhr.upload.onprogress?.({ lengthComputable: false, loaded: 1, total: 0 });
    expect(onProgress).toHaveBeenCalledTimes(1);
    expect(onProgress).toHaveBeenCalledWith(0.25);
  });

  it("distingue rechazo del proveedor, respuesta invalida y falla de red", async () => {
    const rejected = start();
    rejected.xhr.status = 400;
    rejected.xhr.onload?.();
    await expect(rejected.promise).rejects.toMatchObject({ kind: "rejected", statusCode: 400 });

    const invalid = start();
    invalid.xhr.responseText = "no es json";
    invalid.xhr.onload?.();
    await expect(invalid.promise).rejects.toMatchObject({ kind: "invalid-response" });

    const noId = start();
    noId.xhr.responseText = JSON.stringify({ otra: "cosa" });
    noId.xhr.onload?.();
    await expect(noId.promise).rejects.toBeInstanceOf(UploadError);

    const network = start();
    network.xhr.onerror?.();
    await expect(network.promise).rejects.toMatchObject({ kind: "network" });
  });

  it("se puede cancelar con AbortSignal", async () => {
    const controller = new AbortController();
    const { promise } = start({ signal: controller.signal });
    controller.abort();
    await expect(promise).rejects.toMatchObject({ kind: "aborted" });
  });
});
