import { CONSENT_COOKIE, CONSENT_SET_ATTRIBUTE } from "./consent";

/**
 * Script en linea (unas decenas de bytes, sincronico) que va en el `<head>` solo si el tenant tiene banner. El
 * banner se dibuja en el HTML del servidor (la pagina es ISR: no sabe quien la pide) para no depender de la
 * hidratacion; este script marca `<html>` cuando la cookie `sp_consent` ya tiene una eleccion valida, y el CSS
 * (`globals.css`) oculta el banner antes del primer dibujo. Solo lee la cookie tecnica de eleccion: no guarda
 * nada ni toca otra cookie. Constante propia: no lleva datos del tenant ni del visitante.
 */
export const CONSENT_EARLY_SCRIPT = `/(?:^|;\\s*)${CONSENT_COOKIE}=(?:accepted|rejected)(?:;|$)/.test(document.cookie)&&document.documentElement.setAttribute("${CONSENT_SET_ATTRIBUTE}","")`;
