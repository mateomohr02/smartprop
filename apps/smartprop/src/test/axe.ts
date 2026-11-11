import axe from "axe-core";

/**
 * Violaciones graves (serious/critical) de accesibilidad en un fragmento ya renderizado. El contraste
 * de color no se puede medir en jsdom (no hay layout): se cubre con Lighthouse/axe en el navegador.
 */
export async function seriousViolations(container: HTMLElement): Promise<string[]> {
  const results = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.help}`);
}
