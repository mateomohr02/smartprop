import express, { Router } from "express";
import multer from "multer";
import { obj, str } from "../http.js";
import { TEST_KEYS } from "../services.js";
import { signCloudinaryParams } from "../signing.js";
import type { FakeState } from "../state.js";

/**
 * Fake de Cloudinary (subida firmada).
 * POST `/cloudinary/v1_1/:cloud/image/upload` acepta multipart, JSON o urlencoded, y exige
 * `api_key`, `timestamp` y `signature` validos (sha1 de los parametros + api_secret de prueba).
 * Las subidas aceptadas y los rechazos se inspeccionan en `/__inspect/cloudinary`.
 */
export function cloudinaryRouter(state: FakeState): Router {
  const router = Router();
  // urlencoded solo aca: es el unico fake que lo documenta (la API real de Cloudinary lo acepta).
  router.use(express.urlencoded({ extended: false }));
  const upload = multer({ storage: multer.memoryStorage() });

  router.post("/v1_1/:cloud/image/upload", upload.any(), (req, res) => {
    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj(req.body))) {
      if (typeof v === "string" || typeof v === "number") fields[k] = String(v);
    }
    const reject = (reason: string, status: number) => {
      state.cloudinaryRejected.push({ reason });
      res.status(status).json({ error: { message: reason } });
    };

    if (req.params.cloud !== TEST_KEYS.cloudinaryCloudName)
      return reject("Unknown cloud_name", 404);
    if (fields["api_key"] !== TEST_KEYS.cloudinaryApiKey) return reject("Invalid api_key", 401);
    if (!fields["timestamp"] || !fields["signature"])
      return reject("Missing timestamp or signature", 400);
    const expected = signCloudinaryParams(fields, TEST_KEYS.cloudinaryApiSecret);
    if (fields["signature"] !== expected) return reject("Invalid Signature", 401);

    const files = Array.isArray(req.files) ? req.files : [];
    const bytes = files[0]?.size ?? (str(fields["file"]) ?? "").length;
    if (bytes === 0) return reject("Missing file", 400);

    const folder = fields["folder"] ?? "";
    const publicId = fields["public_id"] ?? state.nextId("img");
    const fullId = folder ? `${folder}/${publicId}` : publicId;
    const format = (files[0]?.originalname.split(".").pop() ?? "jpg").toLowerCase();
    state.cloudinaryUploads.push({ public_id: fullId, bytes, format, folder });
    res.status(200).json({
      public_id: fullId,
      version: 1,
      format,
      bytes,
      resource_type: "image",
      secure_url: `https://res.cloudinary.fake/${TEST_KEYS.cloudinaryCloudName}/image/upload/${fullId}.${format}`,
    });
  });

  return router;
}
