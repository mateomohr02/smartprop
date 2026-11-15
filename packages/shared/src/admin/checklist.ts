import { z } from "zod";
import { CONTROL_CHARS } from "../common/text.schema.js";
import {
  ChecklistItemStatusSchema,
  ONBOARDING_CHECKLIST_ITEMS,
  OnboardingChecklistGroupSchema,
  OnboardingChecklistItemSchema,
  type ChecklistItemStatus,
  type OnboardingChecklistGroup,
  type OnboardingChecklistItem,
} from "../enums/onboarding.enum.js";
import { apiSuccessSchema } from "../http/api-response.schema.js";

/**
 * Checklist guiada de DNS, email y Search Console (RT-18, D1.5 punto 4, L09). En el MVP-A NO hay
 * automatización: el superadmin marca cada ítem a mano, con una nota opcional. Esta lista es el contrato de
 * lo que el panel muestra y lo que la API persiste.
 */

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

export const CHECKLIST_ITEM_GROUP: Readonly<
  Record<OnboardingChecklistItem, OnboardingChecklistGroup>
> = {
  dns_access: "dns",
  dns_site_records: "dns",
  vercel_domain_attached: "dns",
  ssl_active: "dns",
  canonical_redirect: "dns",
  email_domain_registered: "email",
  email_dkim: "email",
  email_spf: "email",
  email_dmarc: "email",
  email_domain_verified: "email",
  email_test_sent: "email",
  search_console_property: "search_console",
  search_console_sitemap: "search_console",
  client_preview_approved: "review",
};

/** Texto que el panel muestra en cada ítem (español; sin código ni secretos). */
export const CHECKLIST_ITEM_LABELS: Readonly<Record<OnboardingChecklistItem, string>> = {
  dns_access: "Tenés acceso al DNS del dominio (Cloudflare o el registrador)",
  dns_site_records: "Registros del sitio apuntando a Vercel",
  vercel_domain_attached: "Dominio agregado al proyecto de Vercel",
  ssl_active: "Certificado SSL activo",
  canonical_redirect: "Redirect canónico y 301 desde vercel.app funcionando",
  email_domain_registered: "Dominio registrado en el proveedor de email",
  email_dkim: "Registros DKIM creados",
  email_spf: "SPF creado o fusionado con el existente (un dominio solo puede tener uno)",
  email_dmarc: "Registro DMARC creado",
  email_domain_verified: "Dominio verificado por el proveedor de email",
  email_test_sent: "Email de prueba enviado desde el dominio de la inmobiliaria",
  search_console_property: "Propiedad de Search Console verificada (TXT)",
  search_console_sitemap: "Sitemap enviado a Search Console",
  client_preview_approved: "El cliente aprobó la vista previa protegida",
};

export const CHECKLIST_NOTE_MAX = 500;
export const CHECKLIST_NOT_APPLICABLE_NOTE_MIN = 5;

const NoteSchema = z
  .string("La nota debe ser texto")
  .trim()
  .max(CHECKLIST_NOTE_MAX, `La nota no puede superar los ${CHECKLIST_NOTE_MAX} caracteres`)
  .refine(
    (v) => !CONTROL_CHARS.test(v.replace(/[\r\n\t]/g, " ")),
    "La nota contiene caracteres no permitidos",
  );

/**
 * `PUT /admin/tenants/:id/onboarding/checklist/:item`: marca un ítem. Estricto. Reglas:
 *  - `not_applicable` exige una nota de al menos 5 caracteres que explique por qué;
 *  - `pending` (deshacer) no lleva nota.
 */
export const UpdateChecklistItemSchema = z
  .strictObject({
    status: ChecklistItemStatusSchema,
    note: NoteSchema.nullable().default(null),
  })
  .superRefine((v, ctx) => {
    if (
      v.status === "not_applicable" &&
      (v.note ?? "").length < CHECKLIST_NOT_APPLICABLE_NOTE_MIN
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["note"],
        message: "Explicá por qué el ítem no aplica (mínimo 5 caracteres)",
      });
    }
    if (v.status === "pending" && v.note !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["note"],
        message: "Un ítem pendiente no lleva nota",
      });
    }
  });
export type UpdateChecklistItem = z.infer<typeof UpdateChecklistItemSchema>;

export const ChecklistItemDtoSchema = z
  .object({
    item: OnboardingChecklistItemSchema,
    group: OnboardingChecklistGroupSchema,
    label: z.string(),
    status: ChecklistItemStatusSchema,
    note: z.string().nullable(),
    /** Cuándo se marcó y quién (id del superadmin; sin nombre ni email). */
    completedAt: UtcInstantSchema.nullable(),
    completedBy: z.uuid().nullable(),
  })
  .superRefine((v, ctx) => {
    if (v.group !== CHECKLIST_ITEM_GROUP[v.item]) {
      ctx.addIssue({ code: "custom", path: ["group"], message: "El grupo no corresponde al ítem" });
    }
    if (v.status === "pending" && (v.completedAt !== null || v.completedBy !== null)) {
      ctx.addIssue({
        code: "custom",
        path: ["completedAt"],
        message: "Un ítem pendiente no puede estar completado",
      });
    }
    if (v.status !== "pending" && v.completedAt === null) {
      ctx.addIssue({
        code: "custom",
        path: ["completedAt"],
        message: "Un ítem resuelto debe tener fecha",
      });
    }
  });
export type ChecklistItemDto = z.infer<typeof ChecklistItemDtoSchema>;

/** Checklist completa de un tenant: siempre los 14 ítems, en el orden de `ONBOARDING_CHECKLIST_ITEMS`. */
export const OnboardingChecklistDtoSchema = z.object({
  items: z.array(ChecklistItemDtoSchema).length(ONBOARDING_CHECKLIST_ITEMS.length),
  done: z.number().int().min(0),
  total: z.number().int().min(1),
  complete: z.boolean(),
});
export type OnboardingChecklistDto = z.infer<typeof OnboardingChecklistDtoSchema>;
export const OnboardingChecklistResponseSchema = apiSuccessSchema(OnboardingChecklistDtoSchema);
export type OnboardingChecklistResponse = z.infer<typeof OnboardingChecklistResponseSchema>;

/** Un ítem cuenta como resuelto si está hecho o si se marcó "no aplica" con su nota. */
export function isChecklistItemResolved(status: ChecklistItemStatus): boolean {
  return status === "done" || status === "not_applicable";
}

/** Ítems que faltan resolver, en el orden de la checklist. Los ítems ausentes cuentan como pendientes. */
export function pendingChecklistItems(
  rows: readonly { item: OnboardingChecklistItem; status: ChecklistItemStatus }[],
): OnboardingChecklistItem[] {
  const byItem = new Map(rows.map((r) => [r.item, r.status]));
  return ONBOARDING_CHECKLIST_ITEMS.filter(
    (item) => !isChecklistItemResolved(byItem.get(item) ?? "pending"),
  );
}

/** Arma el DTO completo desde las filas guardadas (las que falten salen `pending`). Función pura. */
export function buildChecklistDto(
  rows: readonly {
    item: OnboardingChecklistItem;
    status: ChecklistItemStatus;
    note?: string | null;
    completedAt?: string | null;
    completedBy?: string | null;
  }[],
): OnboardingChecklistDto {
  const byItem = new Map(rows.map((r) => [r.item, r]));
  const items: ChecklistItemDto[] = ONBOARDING_CHECKLIST_ITEMS.map((item) => {
    const row = byItem.get(item);
    return {
      item,
      group: CHECKLIST_ITEM_GROUP[item],
      label: CHECKLIST_ITEM_LABELS[item],
      status: row?.status ?? "pending",
      note: row?.note ?? null,
      completedAt: row?.completedAt ?? null,
      completedBy: row?.completedBy ?? null,
    };
  });
  const done = items.filter((i) => isChecklistItemResolved(i.status)).length;
  return { items, done, total: items.length, complete: done === items.length };
}
