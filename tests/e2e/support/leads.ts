import { LeadDetailDtoSchema, type LeadDetailDto } from "@smartprop/shared";
import { expect } from "../fixtures";
import { envelope, type Api } from "./api";
import type { TestDb } from "./db";

/**
 * Ayudas de E2E-03 (panel de leads, M5-05): alta por la API con sesion real (`loginAs`) y lecturas de la base como
 * `migrator` para verificar el EFECTO en datos. Los datos son ficticios (emails @example.com, telefonos inventados).
 */
export interface ManualLeadInput {
  name: string;
  phone?: string;
  email?: string;
  source?: "manual_whatsapp" | "manual_phone" | "manual_office";
  listingId?: string;
  assignedUserId?: string;
  message?: string;
}

/** `POST /leads` (carga manual) con el contrato validado contra `LeadDetailDtoSchema`. */
export async function createManualLead(
  api: Api,
  token: string,
  input: ManualLeadInput,
): Promise<LeadDetailDto> {
  const result = await api.post("/api/v1/leads", {
    token,
    data: { source: "manual_whatsapp", phone: "+5493434000111", ...input },
  });
  expect(result.status, JSON.stringify(result.body)).toBe(201);
  const parsed = LeadDetailDtoSchema.safeParse(envelope(result).data);
  expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  return parsed.data as LeadDetailDto;
}

export interface LeadRow {
  status: string;
  lostReason: string | null;
  seenAt: string | null;
  firstResponseAt: string | null;
  assignedUserId: string | null;
  source: string;
}

export const leadRow = (db: TestDb, leadId: string): Promise<LeadRow> =>
  db.one<LeadRow>(
    `SELECT "status", "lostReason", "seenAt", "firstResponseAt", "assignedUserId", "source"
     FROM "Lead" WHERE "id" = $1`,
    [leadId],
  );

/** Huella de TODO lo que un tenant tiene sobre un lead: fila, actividades, visitas y contacto. */
export async function leadFingerprint(
  db: TestDb,
  tenantId: string,
  leadId: string,
): Promise<string> {
  const queries: [string, string][] = [
    ["Lead", `t."id" = $2`],
    ["LeadActivity", `t."leadId" = $2`],
    ["Visit", `t."leadId" = $2`],
    ["Contact", `t."id" IN (SELECT "contactId" FROM "Lead" WHERE "id" = $2)`],
  ];
  const parts: unknown[] = [];
  for (const [table, where] of queries) {
    parts.push(
      await db.rows(
        `SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text), '[]'::jsonb) AS rows
         FROM "${table}" t WHERE t."tenantId" = $1 AND ${where}`,
        [tenantId, leadId],
      ),
    );
  }
  return JSON.stringify(parts);
}

export const visitRows = (
  db: TestDb,
  leadId: string,
): Promise<{ status: string; scheduledAt: Date }[]> =>
  db.rows<{ status: string; scheduledAt: Date }>(
    `SELECT "status", "scheduledAt" FROM "Visit" WHERE "leadId" = $1 ORDER BY "createdAt"`,
    [leadId],
  );

export const statusChanges = async (db: TestDb, leadId: string): Promise<string[]> =>
  (
    await db.rows<{ from: string; to: string; reason: string | null }>(
      `SELECT "data"->>'from' AS "from", "data"->>'to' AS "to", "data"->>'lostReason' AS "reason"
       FROM "LeadActivity" WHERE "leadId" = $1 AND "type" = 'status_change' ORDER BY "createdAt", "id"`,
      [leadId],
    )
  ).map((row) => `${row.from}>${row.to}${row.reason ? `:${row.reason}` : ""}`);
