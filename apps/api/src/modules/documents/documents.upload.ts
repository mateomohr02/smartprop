import { MAX_DOCUMENT_BYTES } from "@smartprop/shared";
import type { RequestHandler } from "express";
import multer from "multer";
import { validationError } from "../../shared/http/errors.js";
import { documentTooLarge } from "./documents.errors.js";

/** Archivo ya leido en memoria (nunca mas de `MAX_DOCUMENT_BYTES`). */
export interface UploadedFile {
  buffer: Buffer;
  originalName: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Locals {
      /** Archivo de `POST /management/documents`, ya leido por `receiveDocumentFile`. */
      documentFile?: UploadedFile;
    }
  }
}

const parser = multer({
  storage: multer.memoryStorage(),
  limits: {
    // El tope se aplica MIENTRAS se lee: al pasarse, multer corta la lectura y no sigue bufferizando.
    fileSize: MAX_DOCUMENT_BYTES,
    files: 1,
    // `kind`, `ownerType` y `ownerId`; cualquier otro campo (p. ej. una `storageKey`) hace fallar la subida.
    fields: 3,
    parts: 4,
    fieldSize: 256,
    fieldNameSize: 64,
  },
}).single("file");

/**
 * `multer` decodifica los nombres como latin1; un navegador los manda en UTF-8. Si al reinterpretarlos como UTF-8 queda un
 * texto valido, ese es el nombre real.
 */
export function decodeUploadedName(name: string): string {
  const decoded = Buffer.from(name, "latin1").toString("utf8");
  return decoded.includes("�") ? name : decoded;
}

/**
 * Recibe el `multipart/form-data` de la subida (campos de texto + `file`) en memoria con tope de tamano. Deja los campos en
 * `req.body` (sin validar: lo hace la ruta con el schema de `packages/shared`) y el archivo en `res.locals.documentFile`.
 * 413 `DOCUMENT_TOO_LARGE` al pasar el tope; 422 ante cualquier otra forma invalida (cuerpo mal formado, mas de un archivo,
 * campos de mas). El tipo NO se decide aca: se verifica por los primeros bytes en el servicio.
 */
export const receiveDocumentFile: RequestHandler = (req, res, next) => {
  parser(req, res, (error?: unknown) => {
    if (error) {
      if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
        next(documentTooLarge());
        return;
      }
      // Limites de partes o campos, o cuerpo multipart mal formado (corte, boundary invalido): 422, no 500.
      next(validationError([{ message: "La subida no es válida" }]));
      return;
    }
    const file = req.file;
    if (file) {
      res.locals.documentFile = {
        buffer: file.buffer,
        originalName: decodeUploadedName(file.originalname),
      };
    }
    next();
  });
};
