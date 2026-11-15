import "server-only";
import {
  CommercialInquiryRequestSchema,
  commercialInquiryFormStateFromOutcome,
  type CommercialInquiryFormState,
} from "@smartprop/shared";
import type { CommercialInquiryApi } from "./inquiry-api";

/**
 * Nucleo testeable de la accion: validacion AUTORITATIVA con el schema del contrato (estricto: un campo no
 * declarado se rechaza), llamada a la API y conversion al estado del formulario del contrato. No loguea nada
 * (son datos personales).
 */
export async function submitInquiry(
  input: unknown,
  api: CommercialInquiryApi,
  clientIp: Record<string, string>,
): Promise<CommercialInquiryFormState> {
  const parsed = CommercialInquiryRequestSchema.safeParse(input);
  if (!parsed.success) {
    return {
      status: "error",
      reason: "validation",
      fieldErrors: parsed.error.issues.map((issue) => ({
        field: String(issue.path[0] ?? "form"),
        message: issue.message,
      })),
    };
  }
  const outcome = await api.submit(parsed.data, { clientIp });
  return commercialInquiryFormStateFromOutcome(outcome);
}
