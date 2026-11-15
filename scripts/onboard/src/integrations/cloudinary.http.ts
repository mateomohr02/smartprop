import { createHash } from "node:crypto";
import { IntegrationError } from "../errors.js";
import { asRecord, asString, callJson, type HttpOptions } from "./http.js";
import type { AssetStorage, AssetUpload } from "./types.js";

export interface HttpCloudinaryOptions extends HttpOptions {
  /** `https://api.cloudinary.com` (real) o `<fakes>/cloudinary` (servidor de fakes). */
  baseUrl: string;
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

/** Firma de subida: sha1 de `k=v&k=v` (claves ordenadas) + secreto, sin `file`, `cloud_name`, `resource_type` ni `api_key`. */
export function signUploadParams(params: Record<string, string>, apiSecret: string): string {
  const toSign = Object.entries(params)
    .filter(([key, value]) => value !== "" && key !== "file" && key !== "api_key")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
  return createHash("sha1").update(`${toSign}${apiSecret}`).digest("hex");
}

/** Cloudinary sin SDK (como la API): subida firmada y consulta por Admin API. Solo imagenes. */
export class HttpCloudinaryStorage implements AssetStorage {
  constructor(private readonly options: HttpCloudinaryOptions) {}

  private base(): string {
    return `${this.options.baseUrl.replace(/\/+$/, "")}/v1_1/${encodeURIComponent(this.options.cloudName)}`;
  }

  async exists(publicId: string): Promise<boolean> {
    const basic = Buffer.from(`${this.options.apiKey}:${this.options.apiSecret}`).toString(
      "base64",
    );
    const path = publicId.split("/").map(encodeURIComponent).join("/");
    const res = await callJson(
      "cloudinary",
      "consultar un recurso",
      `${this.base()}/resources/image/upload/${path}`,
      { method: "GET", headers: { authorization: `Basic ${basic}` } },
      { ...this.options, okStatuses: [200, 404] },
    );
    return res.status === 200;
  }

  async upload(asset: AssetUpload): Promise<void> {
    const params: Record<string, string> = {
      overwrite: "false",
      public_id: asset.publicId,
      timestamp: String(Math.floor(Date.now() / 1000)),
    };
    const form = new FormData();
    for (const [key, value] of Object.entries(params)) form.set(key, value);
    form.set("api_key", this.options.apiKey);
    form.set("signature", signUploadParams(params, this.options.apiSecret));
    form.set("file", new Blob([new Uint8Array(asset.bytes)]), asset.filename);
    const res = await callJson(
      "cloudinary",
      "subir un recurso",
      `${this.base()}/image/upload`,
      { method: "POST", body: form },
      this.options,
    );
    if (!asString(asRecord(res.body)["public_id"])) {
      throw new IntegrationError(
        "cloudinary",
        "subir un recurso",
        res.status,
        "CLOUDINARY_BAD_RESPONSE",
      );
    }
  }
}
