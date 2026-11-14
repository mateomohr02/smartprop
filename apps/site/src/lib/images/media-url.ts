import "server-only";
import { getMediaConfig } from "@/config/env";
import { cloudinaryBaseUrl } from "./cloudinary";

/** URL base (sin transformaciones) de una imagen por su `cloudinaryId`; `null` si el sitio no tiene cuenta configurada. */
export function mediaBaseUrl(cloudinaryId: string): string | null {
  return cloudinaryBaseUrl(getMediaConfig().cloudinaryCloudName, cloudinaryId);
}
