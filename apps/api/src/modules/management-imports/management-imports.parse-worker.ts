import { parentPort, workerData } from "node:worker_threads";
import type { ErrorDetail } from "../../shared/errors/AppError.js";
import { ImportFileError } from "./management-imports.errors.js";
import { parseImportFile } from "./management-imports.parse.js";
import type { ParsedImportFile } from "./management-imports.parse-sheet.js";

/**
 * Punto de entrada del hilo que lee la planilla (`management-imports.parse-runner.ts`). La lectura de un `.xlsx` grande ocupa el hilo
 * de 1 a 2 segundos (el parser XML arma un objeto por etiqueta), asi que no corre en el hilo del servidor. Recibe los bytes por
 * `workerData` y responde UN mensaje: el resultado o un error de lectura con textos fijos (nunca lo que trae el archivo).
 */
export type ParseWorkerMessage =
  | { ok: true; parsed: ParsedImportFile }
  | { ok: false; kind: "too_large" | "invalid"; details: ErrorDetail[] }
  | { ok: false; kind: "internal" };

function run(bytes: Uint8Array): ParseWorkerMessage {
  try {
    return { ok: true, parsed: parseImportFile(bytes) };
  } catch (error) {
    if (error instanceof ImportFileError) {
      return { ok: false, kind: error.kind, details: error.details };
    }
    return { ok: false, kind: "internal" };
  }
}

if (parentPort !== null) {
  parentPort.postMessage(run((workerData as { bytes: Uint8Array }).bytes));
}
