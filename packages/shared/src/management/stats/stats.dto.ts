import { z } from "zod";

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");
const count = z.number().int().min(0);

/**
 * `ManagementStats` (modelo-datos §8.3.8): **una fila por tenant, solo conteos**. Es lo único de gestión que el
 * superadmin lee (D47.5, SEC-19): ni nombres, ni documentos, ni montos, ni ids de personas, contratos o asientos.
 * La calcula a diario el job `management-stats` dentro del contexto de cada tenant. `lastLedgerActivityAt` es solo la
 * marca de tiempo del último asiento (`null` si no hay ninguno); no dice qué se movió ni cuánto.
 *
 * Es `strictObject` a propósito: una clave de más —un monto, un nombre— hace fallar la lectura en vez de filtrarse
 * al backoffice.
 */
export const ManagementStatsCountsSchema = z.strictObject({
  peopleCount: count,
  managedPropertiesCount: count,
  activeContractsCount: count,
  documentsCount: count,
  ledgerTransactionsCount: count,
  lastLedgerActivityAt: UtcInstantSchema.nullable(),
  refreshedAt: UtcInstantSchema,
});
export type ManagementStatsCounts = z.infer<typeof ManagementStatsCountsSchema>;

/**
 * `GET /admin/tenants/:id/management` (superadmin con 2FA, B4): si la feature `management` está activa para la
 * inmobiliaria y sus conteos. `stats` es `null` mientras el job no haya calculado ninguno (feature recién
 * habilitada) o si la feature está apagada y nunca se calculó.
 */
export const ManagementStatsDtoSchema = z.strictObject({
  featureEnabled: z.boolean(),
  stats: ManagementStatsCountsSchema.nullable(),
});
export type ManagementStatsDto = z.infer<typeof ManagementStatsDtoSchema>;
