import { Inflate } from "fflate";
import { fileInvalid } from "./management-imports.errors.js";

/**
 * Lector de zip ACOTADO para los `.xlsx` de la importacion (SEC-31, L20-03). No extrae a disco, no sigue nombres de ruta y no confia
 * en los tamanos que declara el archivo: lee el directorio central, descomprime SOLO las partes que se piden, en trozos chicos, y corta
 * en cuanto lo descomprimido pasa de lo declarado o del presupuesto (una bomba de descompresion no llega a ocupar memoria). Despues
 * verifica el CRC-32 y el largo declarado: una parte truncada o con tamanos mentirosos se rechaza, nunca se lee a medias.
 *
 * No admite zip64, varios discos, cifrado ni metodos distintos de «almacenado» y «deflate»: un libro de Excel real no los usa.
 */

/** Partes del zip que se aceptan (un libro de la plantilla trae menos de 30). */
export const ZIP_MAX_ENTRIES = 200;
/**
 * Maximo que puede ocupar UNA parte descomprimida (hoja, `sharedStrings`, estilos). La planilla legitima mas grande son 5.000 filas
 * por las 19 columnas de la hoja mas ancha: unas 95.000 celdas de ~40 bytes (`<c r="AB1234" s="3" t="s"><v>12345</v></c>`), o sea
 * ~3,8 MB; `sharedStrings` con otros tantos textos cortos queda en ~3 MB. Con 4 MB entra y una parte hostil no ocupa mas.
 */
export const ZIP_MAX_ENTRY_BYTES = 4 * 1024 * 1024;
/** Maximo del total descomprimido de todas las partes que se leen (hojas + strings + estilos + el resto, que pesa unos KB). */
export const ZIP_MAX_TOTAL_BYTES = 10 * 1024 * 1024;
/** Cuanto se alimenta al descompresor por vez: una pieza de entrada de 2 KB da como mucho ~2 MB de salida (deflate no pasa de 1032:1). */
const INFLATE_STEP = 2048;

export interface ZipEntry {
  readonly name: string;
  readonly method: number;
  readonly crc32: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly dataStart: number;
}

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const bad = (): never => {
  throw fileInvalid("El archivo no es un libro de Excel válido");
};

/** Lista las partes del zip (directorio central). Rechaza zip64, varios discos, cifrado, nombres repetidos y cualquier desborde. */
export function readZipEntries(data: Uint8Array): ZipEntry[] {
  if (data.length < 22) return bad();
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let eocd = -1;
  const lowest = Math.max(0, data.length - 22 - 0xffff);
  for (let i = data.length - 22; i >= lowest; i--) {
    if (view.getUint32(i, true) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return bad();
  const disk = view.getUint16(eocd + 4, true);
  const cdDisk = view.getUint16(eocd + 6, true);
  const onDisk = view.getUint16(eocd + 8, true);
  const total = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (disk !== 0 || cdDisk !== 0 || onDisk !== total) return bad();
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) return bad(); // zip64
  if (total === 0 || total > ZIP_MAX_ENTRIES) return bad();
  if (cdOffset + cdSize > eocd) return bad();

  const entries: ZipEntry[] = [];
  const names = new Set<string>();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let at = cdOffset;
  for (let n = 0; n < total; n++) {
    if (at + 46 > eocd || view.getUint32(at, true) !== SIG_CENTRAL) return bad();
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const compressedSize = view.getUint32(at + 20, true);
    const uncompressedSize = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const localOffset = view.getUint32(at + 42, true);
    if ((flags & 0x1) !== 0) return bad(); // cifrado
    if (method !== 0 && method !== 8) return bad();
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff) return bad();
    const next = at + 46 + nameLength + extraLength + commentLength;
    if (next > eocd) return bad();
    const name = decoder.decode(data.subarray(at + 46, at + 46 + nameLength));
    const key = name.toLowerCase();
    if (names.has(key)) return bad(); // dos partes con el mismo nombre: cada lector elige una distinta
    names.add(key);
    // Local header: el tamano del nombre y de los extras puede diferir del central.
    if (localOffset + 30 > data.length || view.getUint32(localOffset, true) !== SIG_LOCAL)
      return bad();
    const dataStart =
      localOffset +
      30 +
      view.getUint16(localOffset + 26, true) +
      view.getUint16(localOffset + 28, true);
    if (dataStart + compressedSize > cdOffset) return bad();
    entries.push({ name, method, crc32: crc, compressedSize, uncompressedSize, dataStart });
    at = next;
  }
  return entries;
}

/** Presupuesto compartido de lo que se descomprime en una lectura. */
export interface ZipBudget {
  remaining: number;
}

export function newZipBudget(): ZipBudget {
  return { remaining: ZIP_MAX_TOTAL_BYTES };
}

/**
 * Descomprime UNA parte con los topes de seguridad. Lanza `ImportFileError` (`invalid`) si la parte declara mas de lo permitido, si al
 * descomprimirla pasa de lo que declara, si el CRC-32 no coincide o si agota el presupuesto.
 */
export function readZipEntry(data: Uint8Array, entry: ZipEntry, budget: ZipBudget): Uint8Array {
  const size = entry.uncompressedSize;
  if (size > ZIP_MAX_ENTRY_BYTES || size > budget.remaining) return bad();
  const compressed = data.subarray(entry.dataStart, entry.dataStart + entry.compressedSize);
  let out: Uint8Array;
  if (entry.method === 0) {
    if (entry.compressedSize !== size) return bad();
    out = compressed.slice();
  } else {
    out = new Uint8Array(size);
    let written = 0;
    let overflow = false;
    let failed = false;
    try {
      const inflater = new Inflate((chunk) => {
        if (written + chunk.length > size) {
          overflow = true;
          return;
        }
        out.set(chunk, written);
        written += chunk.length;
      });
      for (let at = 0; at < compressed.length && !overflow; at += INFLATE_STEP) {
        const end = Math.min(at + INFLATE_STEP, compressed.length);
        inflater.push(compressed.subarray(at, end), end === compressed.length);
      }
      if (compressed.length === 0) inflater.push(new Uint8Array(0), true);
    } catch {
      failed = true;
    }
    if (failed || overflow || written !== size) return bad();
  }
  if (crc32(out) !== entry.crc32) return bad();
  budget.remaining -= size;
  return out;
}
