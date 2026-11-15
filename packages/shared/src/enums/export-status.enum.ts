import { z } from "zod";

/** Estado de una exportación de datos a pedido. `expired`: el archivo ya no está disponible. */
export const EXPORT_STATUSES = ["requested", "processing", "ready", "failed", "expired"] as const;
export const ExportStatusSchema = z.enum(
  EXPORT_STATUSES,
  "El estado de la exportación no es válido",
);
export type ExportStatus = z.infer<typeof ExportStatusSchema>;

/** Qué se exporta (decisión de exportación: propiedades, publicaciones, leads, posts). */
export const EXPORT_DATASETS = ["properties", "listings", "leads", "posts"] as const;
export const ExportDatasetSchema = z.enum(EXPORT_DATASETS, "El conjunto de datos no es válido");
export type ExportDataset = z.infer<typeof ExportDatasetSchema>;

/** Formato del archivo: CSV (recomendación de la exportación básica). Admite sumar formatos con *expand*. */
export const EXPORT_FORMATS = ["csv"] as const;
export const ExportFormatSchema = z.enum(EXPORT_FORMATS, "El formato de exportación no es válido");
export type ExportFormat = z.infer<typeof ExportFormatSchema>;
