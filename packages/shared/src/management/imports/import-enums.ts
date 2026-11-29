import { normalizeImportKey } from "./import-cells.js";

/**
 * Valores de lista de la planilla (L20-05). La persona escribe palabras en español —«fisica», «propietario»,
 * «ley_27551»— y el sistema las pasa al código del enum de dominio (`PERSON_KINDS`, `LEASE_REGIMES`...), que se
 * define **una sola vez** en `enums/management`. También se acepta el código del enum tal cual. Se comparan sin
 * acentos, sin mayúsculas y con guion bajo por espacio o guion: `Ley 27551` = `ley_27551`.
 */
export const IMPORT_LIST_VALUES = {
  personKind: { fisica: "natural", juridica: "legal" },
  personRole: {
    propietario: "owner",
    inquilino: "lessee",
    garante: "guarantor",
    proveedor: "supplier",
  },
  documentType: { dni: "dni", cuit: "cuit", cuil: "cuil", pasaporte: "passport", otro: "other" },
  currency: { ARS: "ARS", USD: "USD" },
  regime: {
    ley_27551: "law27551",
    ley_27737: "law27737",
    dnu_70_2023: "dnu70_2023",
    "dnu_70/2023": "dnu70_2023",
  },
  indexType: { icl: "icl", ipc: "ipc", ninguno: "none" },
  lateFeeDestination: { propietario: "owner", inmobiliaria: "agency" },
  adminFeeBase: { alquiler: "rent", cobrado_propietario: "owner_collected" },
  cashKind: { efectivo: "cash", banco: "bank" },
  cashCustody: { terceros: "third_party", propia: "own" },
} as const;

export type ImportListName = keyof typeof IMPORT_LIST_VALUES;

type ListCode<N extends ImportListName> =
  (typeof IMPORT_LIST_VALUES)[N][keyof (typeof IMPORT_LIST_VALUES)[N]];

/**
 * El código de dominio de una palabra de la planilla, o `null` si no está en la lista (o no es un texto). La
 * búsqueda ignora acentos y mayúsculas: `Física` y `fisica` son lo mismo.
 */
export function resolveImportListValue<N extends ImportListName>(
  list: N,
  raw: unknown,
): ListCode<N> | null {
  if (typeof raw !== "string") return null;
  const key = normalizeImportKey(raw);
  if (key === "") return null;
  const values = IMPORT_LIST_VALUES[list] as Readonly<Record<string, string>>;
  for (const [label, code] of Object.entries(values)) {
    if (normalizeImportKey(label) === key || normalizeImportKey(code) === key) {
      return code as ListCode<N>;
    }
  }
  return null;
}

/** Las palabras que la plantilla muestra para una lista (las de la columna de la izquierda). */
export function importListLabels(list: ImportListName): string[] {
  return Object.keys(IMPORT_LIST_VALUES[list]).filter((label) => !label.includes("/"));
}
