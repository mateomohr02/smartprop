import { z } from "zod";
import { MANAGEMENT_SEQUENCE_MAX_VALUE } from "../settings/settings.schema.js";

/**
 * Recibo de un cobro (`Receipt`, modelo-datos §8.3.6). El número sale de `ManagementSequence('receipt')` dentro de
 * la transacción del cobro, **sin saltos**: un recibo anulado conserva su número y no se reutiliza (L17-23). El
 * punto de numeración (`ReceiptPointOfSaleSchema`) y el texto `R 0001-00000123` (`formatReceiptNumber`) viven en
 * `settings` (GM2) y se reutilizan tal cual.
 */

/** Leyenda que lleva el PDF del recibo (L17-23): no es una factura. */
export const RECEIPT_LEGEND = "Comprobante interno no válido como factura";

/** Marca del PDF de un recibo de un cobro revertido (L17-24). */
export const RECEIPT_VOID_MARK = "ANULADO";

/** Número correlativo de un recibo: entero de 1 al tope de la secuencia. */
export const ReceiptNumberSchema = z
  .number("El número de recibo debe ser un número")
  .int("El número de recibo debe ser un entero")
  .min(1, "El número de recibo mínimo es 1")
  .max(MANAGEMENT_SEQUENCE_MAX_VALUE, "El número de recibo es demasiado alto");
