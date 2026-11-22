import { PENDING } from "./pending";

/**
 * Consentimiento del formulario de contacto comercial (Ley 25.326). `COMMERCIAL_PRIVACY_POLICY_VERSION` es la
 * `consentTextVersion` que viaja a la API (contrato `CommercialInquiryRequestSchema`): identifica la version de la
 * politica de privacidad comercial y del texto de abajo que la persona vio. Si cualquiera de los dos cambia, se
 * sube la version. La pagina (`/privacidad`, texto en `privacy.ts`) es un borrador con datos de la empresa por completar.
 */
export const COMMERCIAL_PRIVACY_POLICY_VERSION = 1;

export const INQUIRY_CONSENT_TEXT =
  "Acepto que Smart Business use estos datos para responder mi consulta. Se conservan hasta 90 días.";

/** Pendiente: revision humana de la politica (borrador en `privacy.ts`) y enlace desde el formulario. Bloquea publicar. */
export const COMMERCIAL_PRIVACY_POLICY_NOTE = `${PENDING} Revisar la politica de privacidad comercial (/privacidad) y enlazarla desde el formulario.`;
