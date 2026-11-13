import type { MediaSignResponseDto } from "@smartprop/shared";

const UPLOAD_ORIGIN = "https://api.cloudinary.com";

/** Fallos de la subida directa. La UI decide por `kind`, nunca por el texto del proveedor. */
export type UploadFailureKind = "network" | "rejected" | "invalid-response" | "aborted";

export class UploadError extends Error {
  readonly kind: UploadFailureKind;
  readonly statusCode: number;

  constructor(kind: UploadFailureKind, statusCode = 0) {
    super(`upload ${kind}`);
    this.name = "UploadError";
    this.kind = kind;
    this.statusCode = statusCode;
  }
}

export interface UploadResult {
  /** Identificador publico del archivo (`smartprop/<tenant>/properties/<inmueble>/<archivo>`). */
  publicId: string;
}

export function uploadUrl(
  signed: Pick<MediaSignResponseDto, "cloudName" | "resourceType">,
): string {
  return `${UPLOAD_ORIGIN}/v1_1/${encodeURIComponent(signed.cloudName)}/${signed.resourceType}/upload`;
}

/**
 * Cuerpo de la subida: el archivo, la clave publica, la firma y EXACTAMENTE los parametros que la API firmo
 * (`folder`, `timestamp`, `allowed_formats` y `upload_preset` cuando vienen). Reenviarlos tal cual es lo que
 * hace valida la firma: si falta uno firmado o sobra uno sin firmar, Cloudinary rechaza la subida. El secreto
 * de la cuenta nunca llega al navegador.
 */
export function buildUploadForm(file: Blob, signed: MediaSignResponseDto): FormData {
  const form = new FormData();
  form.set("file", file, "upload");
  form.set("api_key", signed.apiKey);
  form.set("timestamp", String(signed.timestamp));
  form.set("signature", signed.signature);
  form.set("folder", signed.folder);
  if (signed.allowedFormats !== undefined) form.set("allowed_formats", signed.allowedFormats);
  if (signed.uploadPreset !== undefined) form.set("upload_preset", signed.uploadPreset);
  return form;
}

/**
 * Sube un archivo directo a Cloudinary con la firma de la API. Usa XMLHttpRequest para informar el progreso.
 * Sin cookies ni credenciales: la firma es la autorizacion.
 */
export function uploadToCloudinary(
  file: Blob,
  signed: MediaSignResponseDto,
  options: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<UploadResult> {
  return new Promise<UploadResult>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", uploadUrl(signed));
    request.responseType = "text";
    request.withCredentials = false;

    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        options.onProgress?.(event.loaded / event.total);
      }
    };
    request.onerror = () => reject(new UploadError("network"));
    request.onabort = () => reject(new UploadError("aborted"));
    request.onload = () => {
      if (request.status < 200 || request.status >= 300) {
        reject(new UploadError("rejected", request.status));
        return;
      }
      try {
        const body = JSON.parse(request.responseText) as unknown;
        const publicId =
          typeof body === "object" && body !== null && "public_id" in body
            ? (body as { public_id: unknown }).public_id
            : undefined;
        if (typeof publicId !== "string" || publicId === "") throw new Error("sin public_id");
        resolve({ publicId });
      } catch {
        reject(new UploadError("invalid-response", request.status));
      }
    };

    options.signal?.addEventListener("abort", () => request.abort(), { once: true });
    request.send(buildUploadForm(file, signed));
  });
}
