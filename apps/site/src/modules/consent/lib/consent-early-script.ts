import {
  CONSENT_CHOICE_ATTRIBUTE,
  CONSENT_COOKIE,
  CONSENT_MAX_AGE_SECONDS,
  CONSENT_SET_ATTRIBUTE,
} from "./consent";

/**
 * Script en linea (unos cientos de bytes, sincronico) que va en el `<head>` solo si el tenant tiene banner. El
 * banner se dibuja en el HTML del servidor (la pagina es ISR: no sabe quien la pide) para no depender de la
 * hidratacion, y este script lo mantiene operable y oculto sin esperarla:
 *  - si la cookie `sp_consent` ya tiene una eleccion valida, marca `<html>` y el CSS (`globals.css`) oculta el banner
 *    antes del primer dibujo;
 *  - si el visitante pulsa Aceptar o Rechazar ANTES de que hidrate la pagina, guarda la eleccion (misma cookie y
 *    mismos atributos que `consentCookie`) y oculta el banner. Al hidratar, el almacen lee la cookie: si aceptó, carga
 *    los terceros; si rechazo, borra las cookies de terceros de una aceptacion anterior.
 * Solo lee y escribe la cookie tecnica de eleccion: no toca otra cookie ni storage. Constante propia: no lleva datos
 * del tenant ni del visitante.
 */
export const CONSENT_EARLY_SCRIPT = `(function(d){var h=d.documentElement,m=function(){h.setAttribute("${CONSENT_SET_ATTRIBUTE}","")};if(/(?:^|;\\s*)${CONSENT_COOKIE}=(?:accepted|rejected)(?:;|$)/.test(d.cookie))m();d.addEventListener("click",function(e){var t=e.target,b=t&&t.closest&&t.closest("[${CONSENT_CHOICE_ATTRIBUTE}]");if(!b)return;var v=b.getAttribute("${CONSENT_CHOICE_ATTRIBUTE}");if(v!=="accepted"&&v!=="rejected")return;d.cookie="${CONSENT_COOKIE}="+v+"; Path=/; Max-Age=${String(CONSENT_MAX_AGE_SECONDS)}; SameSite=Lax"+(location.protocol==="https:"?"; Secure":"");m()})})(document)`;
