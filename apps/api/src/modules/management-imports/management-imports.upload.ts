import { MAX_IMPORT_BYTES } from "@smartprop/shared";
import type { RequestHandler } from "express";
import multer from "multer";
import { AppError } from "../../shared/errors/AppError.js";
import { validationError } from "../../shared/http/errors.js";
import { importFileTooLarge } from "./management-imports.errors.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Locals {
      /** Archivo de `POST /management/imports`, ya leido en memoria por `receiveImportFile` (nunca mas de `MAX_IMPORT_BYTES`). */
      importFile?: Buffer;
    }
  }
}

/** Plazo para recibir el cuerpo de una subida (cliente «goteando»: 408). */
export const DEFAULT_IMPORT_BODY_TIMEOUT_MS = 30_000;

const parser = multer({
  storage: multer.memoryStorage(),
  limits: {
    // El tope se aplica MIENTRAS se lee: al pasarse, multer corta la lectura y no sigue bufferizando.
    fileSize: MAX_IMPORT_BYTES,
    files: 1,
    // Sin campos de texto: cualquiera (p. ej. un `tenantId`) hace fallar la subida; el tenant sale solo de la sesion.
    fields: 0,
    parts: 1,
    fieldSize: 0,
    fieldNameSize: 64,
  },
}).single("file");

/**
 * Recibe el `multipart/form-data` de la importacion (un unico campo `file`) en memoria, con tope de tamano y de TIEMPO. El archivo
 * queda en `res.locals.importFile`. 413 `IMPORT_FILE_TOO_LARGE` al pasar los 5 MB; 422 ante cualquier otra forma invalida (cuerpo mal
 * formado, mas de un archivo, campos de mas, falta el archivo); 408 si el cuerpo no llega completo en `bodyTimeoutMs`. El formato real
 * se decide despues, por los primeros bytes (no por la extension ni por el tipo que declare el cliente).
 */
export function createReceiveImportFile(options: { bodyTimeoutMs: number }): RequestHandler {
  return (req, res, next) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      req.unpipe();
      req.resume();
      res.setHeader("Connection", "close");
      res.once("finish", () => {
        setTimeout(() => req.destroy(), 1_000).unref();
      });
      next(new AppError("La subida tardo demasiado en llegar", 408));
    }, options.bodyTimeoutMs);
    res.once("close", () => clearTimeout(timer));

    parser(req, res, (error?: unknown) => {
      clearTimeout(timer);
      if (done) return;
      done = true;
      if (error) {
        if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
          next(importFileTooLarge());
          return;
        }
        next(validationError([{ message: "La subida no es válida" }]));
        return;
      }
      if (!req.file) {
        next(validationError([{ field: "file", message: "Falta el archivo" }]));
        return;
      }
      res.locals.importFile = req.file.buffer;
      next();
    });
  };
}
