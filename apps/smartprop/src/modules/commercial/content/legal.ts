import { PENDING } from "./pending";

/**
 * Consentimiento del formulario de contacto comercial (Ley 25.326). `COMMERCIAL_PRIVACY_POLICY_VERSION` es la
 * `consentTextVersion` que viaja a la API (contrato `CommercialInquiryRequestSchema`): identifica la version de la
 * politica de privacidad comercial y del texto de abajo que la persona vio. Si cualquiera de los dos cambia, se
 * sube la version. La politica en si (pagina) esta pendiente: ver `COMMERCIAL_PRIVACY_POLICY_NOTE`.
 */
export const COMMERCIAL_PRIVACY_POLICY_VERSION = 1;

export const INQUIRY_CONSENT_TEXT =
  "Acepto que Smart Business use estos datos para responder mi consulta. Se conservan hasta 90 días.";

/** Pendiente: la politica de privacidad comercial (texto y pagina) no esta definida en `docs/`. Bloquea publicar. */
export const COMMERCIAL_PRIVACY_POLICY_NOTE = `${PENDING} Politica de privacidad comercial (texto y pagina enlazada desde el formulario).`;
