import { createHash } from "node:crypto";
import express, { Router, type Request, type Response } from "express";
import multer from "multer";
import { obj, str } from "../http.js";
import { TEST_KEYS } from "../services.js";
import { signCloudinaryParams } from "../signing.js";
import type { FakeState } from "../state.js";

/** Tipo de recurso de la URL: `auto` deja que Cloudinary lo deduzca del archivo. */
type UploadType = "image" | "video" | "raw" | "auto";
type ResourceType = "image" | "video" | "raw";
const isUploadType = (value: unknown): value is UploadType =>
  value === "image" || value === "video" || value === "raw" || value === "auto";
const isResourceType = (value: unknown): value is ResourceType =>
  value === "image" || value === "video" || value === "raw";

const IMAGE_FORMATS = new Set([
  "jpg",
  "jpeg",
  "png",
  "gif",
  "webp",
  "svg",
  "bmp",
  "tiff",
  "ico",
  "heic",
]);
const VIDEO_FORMATS = new Set(["mp4", "mov", "webm", "avi", "mkv", "mpeg"]);

/** Tipo "natural" de un formato, como lo deduce Cloudinary: html, exe, pdf... son `raw`. */
function naturalType(format: string): ResourceType {
  if (IMAGE_FORMATS.has(format)) return "image";
  if (VIDEO_FORMATS.has(format)) return "video";
  return "raw";
}

const MIME_FORMATS: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
};

/**
 * Formato de un archivo SIN extension en su nombre (el panel sube el `Blob` con el nombre fijo `upload`, como
 * lo permite Cloudinary: deduce el tipo del CONTENIDO). Primero los bytes magicos (jpg, png, gif, webp, mp4) y,
 * si no se reconocen, el `Content-Type` de la parte. `undefined` si no hay manera de saberlo.
 */
function sniffFormat(bytes: Buffer | undefined, mimetype: string | undefined): string | undefined {
  if (bytes && bytes.length >= 12) {
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
    if (
      bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    ) {
      return "png";
    }
    if (bytes.subarray(0, 3).toString("latin1") === "GIF") return "gif";
    if (
      bytes.subarray(0, 4).toString("latin1") === "RIFF" &&
      bytes.subarray(8, 12).toString("latin1") === "WEBP"
    ) {
      return "webp";
    }
    if (bytes.subarray(4, 8).toString("latin1") === "ftyp") return "mp4";
  }
  return mimetype ? MIME_FORMATS[mimetype.toLowerCase()] : undefined;
}

/** Credenciales de la Admin API: HTTP Basic `api_key:api_secret` (como la API real). */
function basicAuthOk(req: Request): boolean {
  const header = req.header("authorization") ?? "";
  const match = /^Basic\s+(\S+)$/.exec(header);
  if (!match) return false;
  const expected = Buffer.from(
    `${TEST_KEYS.cloudinaryApiKey}:${TEST_KEYS.cloudinaryApiSecret}`,
  ).toString("base64");
  return match[1] === expected;
}

/**
 * Fake de Cloudinary.
 * - POST `/v1_1/:cloud/:resourceType/upload` (image|video|raw|auto): subida firmada. La firma cubre TODOS los
 *   parametros que llegan (menos file, cloud_name, resource_type, api_key y signature, como la real): cambiar
 *   `folder`, `allowed_formats` o cualquier otro la invalida. `resource_type` va en la URL y NO se firma, asi que
 *   la misma firma sirve en cualquier tipo: lo que la frena es `allowed_formats` (firmado) y que `image`/`video`
 *   exigen un archivo de ese tipo. `raw` y `auto` aceptan cualquier formato permitido (por eso la cuenta real
 *   debe deshabilitar la subida raw). El modo de carpetas (`fixed`/`dynamic`) se cambia en
 *   `/__control/cloudinary/folder-mode`. Acepta multipart, JSON o
 *   urlencoded, y exige `api_key`, `timestamp` y `signature` validos (sha1 de los parametros +
 *   api_secret de prueba). Las subidas aceptadas y los rechazos se ven en `/__inspect/cloudinary`.
 * - GET `/v1_1/:cloud/resources/:resourceType/upload/<public_id>`: Admin API (detalle de un recurso).
 *   HTTP Basic con las claves de prueba; 404 `Resource not found` si no existe.
 * - POST `/v1_1/:cloud/:resourceType/destroy`: borrado firmado (`public_id` + `timestamp`); responde
 *   `{ result: "ok" }` o `{ result: "not found" }`, como la API real.
 */
export function cloudinaryRouter(state: FakeState): Router {
  const router = Router();
  // urlencoded solo aca: es el unico fake que lo documenta (la API real de Cloudinary lo acepta).
  router.use(express.urlencoded({ extended: false }));
  const upload = multer({ storage: multer.memoryStorage() });

  const fieldsOf = (req: Request): Record<string, string> => {
    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj(req.body))) {
      if (typeof v === "string" || typeof v === "number") fields[k] = String(v);
    }
    return fields;
  };
  const reject = (res: Response, reason: string, status: number): void => {
    state.cloudinaryRejected.push({ reason });
    res.status(status).json({ error: { message: reason } });
  };
  /** Valida cloud, api_key y firma de un POST firmado. Devuelve los campos o `undefined` (ya respondio). */
  const checkSigned = (req: Request, res: Response): Record<string, string> | undefined => {
    const fields = fieldsOf(req);
    if (req.params["cloud"] !== TEST_KEYS.cloudinaryCloudName) {
      reject(res, "Unknown cloud_name", 404);
      return undefined;
    }
    if (fields["api_key"] !== TEST_KEYS.cloudinaryApiKey) {
      reject(res, "Invalid api_key", 401);
      return undefined;
    }
    if (!fields["timestamp"] || !fields["signature"]) {
      reject(res, "Missing timestamp or signature", 400);
      return undefined;
    }
    if (fields["signature"] !== signCloudinaryParams(fields, TEST_KEYS.cloudinaryApiSecret)) {
      reject(res, "Invalid Signature", 401);
      return undefined;
    }
    return fields;
  };

  router.post("/v1_1/:cloud/:resourceType/upload", upload.any(), (req, res) => {
    const uploadType = req.params["resourceType"];
    if (!isUploadType(uploadType)) {
      reject(res, "Unsupported resource_type", 404);
      return;
    }
    const fields = checkSigned(req, res);
    if (!fields) return;

    const files = Array.isArray(req.files) ? req.files : [];
    const bytes = files[0]?.size ?? (str(fields["file"]) ?? "").length;
    if (bytes === 0) {
      reject(res, "Missing file", 400);
      return;
    }

    const defaultFormat = uploadType === "video" ? "mp4" : "jpg";
    const originalName = files[0]?.originalname ?? "";
    // Con extension en el nombre se respeta (comportamiento historico del fake); sin ella se deduce del contenido.
    const format = (
      originalName.includes(".")
        ? originalName.split(".").pop()
        : (sniffFormat(files[0]?.buffer, files[0]?.mimetype) ?? defaultFormat)
    )!.toLowerCase();
    const allowed = (fields["allowed_formats"] ?? "")
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter((item) => item !== "");
    if (allowed.length > 0 && !allowed.includes(format)) {
      reject(res, `Format ${format} not allowed`, 400);
      return;
    }
    const natural = naturalType(format);
    if (uploadType !== "auto" && uploadType !== "raw" && natural !== uploadType) {
      reject(res, `Invalid ${uploadType} file`, 400);
      return;
    }
    const resourceType: ResourceType = uploadType === "auto" ? natural : uploadType;

    const folder = fields["folder"] ?? "";
    // Sin `public_id`, Cloudinary genera uno aleatorio: el fake tambien (ids no predecibles).
    const publicId =
      fields["public_id"] ??
      createHash("sha1").update(state.nextId("pid")).digest("hex").slice(0, 20);
    // Modo de carpetas fijas: `folder` se antepone al public_id. Modo dinamico: solo es la carpeta de ubicacion.
    const dynamic = state.cloudinaryFolderMode === "dynamic";
    const fullId = folder && !dynamic ? `${folder}/${publicId}` : publicId;
    state.cloudinaryUploads.push({
      public_id: fullId,
      bytes,
      format,
      folder,
      resource_type: resourceType,
    });
    res.status(200).json({
      public_id: fullId,
      ...(dynamic && folder ? { asset_folder: folder } : {}),
      version: 1,
      format,
      bytes,
      resource_type: resourceType,
      secure_url: `https://res.cloudinary.fake/${TEST_KEYS.cloudinaryCloudName}/${resourceType}/upload/${fullId}.${format}`,
    });
  });

  router.get("/v1_1/:cloud/resources/:resourceType/upload/*publicId", (req, res) => {
    const resourceType = req.params["resourceType"];
    if (!isResourceType(resourceType)) {
      res.status(404).json({ error: { message: "Unsupported resource_type" } });
      return;
    }
    if (req.params["cloud"] !== TEST_KEYS.cloudinaryCloudName) {
      res.status(404).json({ error: { message: "Unknown cloud_name" } });
      return;
    }
    if (!basicAuthOk(req)) {
      res.status(401).json({ error: { message: "Invalid credentials" } });
      return;
    }
    const raw = req.params["publicId"] as unknown;
    const publicId = Array.isArray(raw) ? raw.join("/") : String(raw);
    const found = state.cloudinaryUploads.find(
      (u) => u.public_id === publicId && u.resource_type === resourceType,
    );
    state.cloudinaryLookups.push({
      public_id: publicId,
      resource_type: resourceType,
      found: found !== undefined,
    });
    if (!found) {
      res.status(404).json({ error: { message: `Resource not found - ${publicId}` } });
      return;
    }
    res.status(200).json({
      public_id: found.public_id,
      format: found.format,
      resource_type: found.resource_type,
      type: "upload",
      bytes: found.bytes,
      version: 1,
      secure_url: `https://res.cloudinary.fake/${TEST_KEYS.cloudinaryCloudName}/${found.resource_type}/upload/${found.public_id}.${found.format}`,
    });
  });

  router.post("/v1_1/:cloud/:resourceType/destroy", (req, res) => {
    const resourceType = req.params["resourceType"];
    if (!isResourceType(resourceType)) {
      reject(res, "Unsupported resource_type", 404);
      return;
    }
    const fields = checkSigned(req, res);
    if (!fields) return;
    const publicId = fields["public_id"];
    if (!publicId) {
      reject(res, "Missing public_id", 400);
      return;
    }
    const index = state.cloudinaryUploads.findIndex(
      (u) => u.public_id === publicId && u.resource_type === resourceType,
    );
    const result = index >= 0 ? "ok" : "not found";
    if (index >= 0) state.cloudinaryUploads.splice(index, 1);
    state.cloudinaryDestroyed.push({ public_id: publicId, resource_type: resourceType, result });
    res.status(200).json({ result });
  });

  return router;
}
