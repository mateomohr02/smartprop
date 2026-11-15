import { emailBaseDomain } from "./domain.js";
import type { Integrations } from "./integrations/types.js";

/**
 * Cierre de una corrida completa: lo que sigue es la CHECKLIST GUIADA (RT-18). El script NO automatiza DNS,
 * email ni Search Console en el MVP-A: solo informa el estado que puede LEER (sin escribir nada) y recuerda
 * el orden. El smoke test se corre despues, con el dominio propio ya apuntando (`pnpm onboard:smoke <slug>`).
 */
export async function nextStepsLines(
  slug: string,
  domain: string | null,
  integrations: Integrations,
): Promise<string[]> {
  const lines = ["", "Siguiente (checklist guiada; no la automatiza este script):"];
  if (domain === null) {
    lines.push("  - Cargar el dominio propio del cliente (sin dominio no hay produccion).");
  } else {
    let email = "no disponible";
    try {
      email = await integrations.emailDomain.getStatus(emailBaseDomain(domain));
    } catch {
      // Solo informativo: el estado de email no bloquea nada.
    }
    lines.push(
      "  1. DNS (Cloudflare): registros del sitio, dominio en Vercel, SSL y redirect canonico.",
      `  2. Email (${emailBaseDomain(domain)}): registrar el dominio en el proveedor, DKIM, SPF, DMARC y verificar. Estado actual: ${email}.`,
      "  3. Search Console: propiedad por TXT y envio del sitemap.",
      "  4. El cliente aprueba la vista previa protegida.",
      `  5. Smoke test: pnpm onboard:smoke ${slug} --attest lead_test_received,email_test_sent`,
      "  6. Activar el tenant desde el backoffice (exige dominio de email verificado o 'no aplica' con nota).",
    );
  }
  return lines;
}
