"use server";

import { authCallContext } from "@/lib/api/server/context";
import { getCommercialInquiryApi } from "../server/inquiry-api";
import { submitInquiry } from "../server/submit-inquiry";
import type { InquiryActionResult } from "../types/inquiry-result";

/** Server Action del formulario de contacto comercial (publico, sin sesion). La IP del visitante va firmada. */
export async function submitInquiryAction(input: unknown): Promise<InquiryActionResult> {
  const { clientIp } = await authCallContext();
  return submitInquiry(input, getCommercialInquiryApi(), clientIp);
}
