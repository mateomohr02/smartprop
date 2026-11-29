import { existsSync } from "node:fs";
import { Worker } from "node:worker_threads";
import { ImportFileError, fileInvalid } from "./management-imports.errors.js";
import type { ParsedImportFile } from "./management-imports.parse-sheet.js";
import type { ParseWorkerMessage } from "./management-imports.parse-worker.js";

/**
 * Lee la planilla en un hilo aparte (SEC-31, GM6-11 M1): el parseo de un `.xlsx` legitimo de 5.000 filas ocupa ~2 s de CPU, y uno
 * hostil (hasta que los topes de `management-imports.parse-xlsx.ts` lo cortan) no puede frenar el servidor: el hilo principal sigue
 * atendiendo. El hilo tiene un PLAZO (se termina al vencer) y un tope de memoria propio (al pasarse, el proceso no cae: se rechaza el
 * archivo). Un hilo por lectura: el cupo de subidas simultaneas ya acota cuantos hay a la vez.
 */

/** Plazo de una lectura: la planilla legitima mas grande tarda ~2 s; el resto es margen para un servidor cargado. */
export const IMPORT_PARSE_TIMEOUT_MS = 15_000;
/** Tope de memoria del hilo (heap de JS). La planilla legitima mas grande usa mucho menos. */
export const IMPORT_PARSE_MAX_HEAP_MB = 384;

export interface ParseRunnerOptions {
  timeoutMs?: number;
  maxHeapMb?: number;
}

/**
 * Al correr desde el codigo compilado (`dist`) el hilo es el `.js` vecino; al correr desde las fuentes (tsx, vitest) no existe y se
 * usa el `.ts` con `tsx` registrado.
 */
function workerEntry(): { entry: string | URL; eval: boolean } {
  const compiled = new URL("./management-imports.parse-worker.js", import.meta.url);
  if (existsSync(compiled)) return { entry: compiled, eval: false };
  // Node no carga un `.ts` como entrada de un hilo: se arranca con un guion que registra `tsx` y luego importa el hilo.
  const source = new URL("./management-imports.parse-worker.ts", import.meta.url).href;
  const api = import.meta.resolve("tsx/esm/api");
  return {
    entry:
      `(async () => { const { register } = await import(${JSON.stringify(api)}); register(); ` +
      `await import(${JSON.stringify(source)}); })().catch(() => process.exit(3));`,
    eval: true,
  };
}

const unreadable = (): ImportFileError =>
  fileInvalid("El archivo no se pudo leer: simplificalo y volvé a subirlo");

export function parseImportFileOffThread(
  bytes: Uint8Array,
  options: ParseRunnerOptions = {},
): Promise<ParsedImportFile> {
  const { entry, eval: isEval } = workerEntry();
  // Copia propia: `bytes` puede ser una vista de un pool compartido (Buffer) y su buffer se transfiere al hilo.
  const copy = new Uint8Array(bytes);
  return new Promise<ParsedImportFile>((resolve, reject) => {
    let settled = false;
    const worker = new Worker(entry, {
      eval: isEval,
      workerData: { bytes: copy },
      transferList: [copy.buffer],
      resourceLimits: { maxOldGenerationSizeMb: options.maxHeapMb ?? IMPORT_PARSE_MAX_HEAP_MB },
    });
    const timer = setTimeout(
      () => finish(() => reject(unreadable())),
      options.timeoutMs ?? IMPORT_PARSE_TIMEOUT_MS,
    );
    function finish(settle: () => void): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      settle();
    }
    worker.once("message", (message: ParseWorkerMessage) => {
      finish(() => {
        if (message.ok) resolve(message.parsed);
        else if (message.kind === "internal") reject(new Error("import parse worker failed"));
        else reject(new ImportFileError(message.kind, message.details));
      });
    });
    // Sin memoria (`ERR_WORKER_OUT_OF_MEMORY`) o error del hilo: el archivo no se puede leer, el servidor sigue.
    worker.once("error", () => finish(() => reject(unreadable())));
    worker.once("exit", () => finish(() => reject(unreadable())));
  });
}
