import "server-only";
import { InquiryInputSchema, toRequestBody } from "../schemas/inquiry.schema";
import type { InquiryActionResult } from "../types/inquiry-result";
import type { CommercialInquiryApi } from "./inquiry-api";

/** Nucleo testeable de la accion: recibe el puerto hacia la API y la IP ya firmada. No loguea nada (datos personales). */
export async function submitInquiry(
  input: unknown,
  api: CommercialInquiryApi,
  clientIp: Record<string, string>,
): Promise<InquiryActionResult> {
  const parsed = InquiryInputSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const field = String(issue.path[0] ?? "form");
      fieldErrors[field] ??= issue.message;
    }
    return { ok: false, kind: "validation", fieldErrors };
  }

  const result = await api.submit(toRequestBody(parsed.data), { clientIp });
  switch (result.kind) {
    case "accepted":
      return { ok: true };
    case "validation":
      return {
        ok: false,
        kind: "validation",
        fieldErrors: Object.fromEntries(result.fieldErrors.map((e) => [e.field, e.message])),
      };
    case "rate_limited":
      return { ok: false, kind: "limited", retryAfterSeconds: result.retryAfterSeconds };
    case "unavailable":
      return { ok: false, kind: "unavailable" };
  }
}
