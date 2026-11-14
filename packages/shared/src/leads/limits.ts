/** Límites del CRM de leads. Una sola definición para la API, el sitio y el panel. */

/** `LeadActivity.body` (modelo-datos §4.3): hasta 5.000 caracteres. También el mensaje de una consulta. */
export const ACTIVITY_BODY_MAX = 5000;

/** Un `Turnstile` token es opaco; Cloudflare documenta hasta 2.048 caracteres. */
export const TURNSTILE_TOKEN_MAX = 2048;

/** El honeypot es un campo oculto: un humano lo deja vacío; el largo solo acota el cuerpo. */
export const HONEYPOT_MAX = 200;

/** Versión del texto de consentimiento (`TenantSite.legal.privacy.version`, D6): entero de 1 a 9999. */
export const CONSENT_TEXT_VERSION_MAX = 9999;

/** Retención (D6, RN-08, D11): los datos personales se anonimizan a los 24 meses sin actividad. */
export const ANONYMIZE_AFTER_MONTHS = 24;
/** Días posteriores a la baja del tenant en que se conservan sus datos antes de anonimizar (D11). */
export const ANONYMIZE_AFTER_TENANT_CANCEL_DAYS = 180;

/** Plazo objetivo del aviso a la inmobiliaria desde que se recibe la consulta (L03, FUN-01). */
export const LEAD_NOTIFY_TARGET_SECONDS = 60;
