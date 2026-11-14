/**
 * Rellena los `{nombre}` de un texto de `messages/*.json` que el servidor entrega ya traducido a un componente de
 * cliente. Los componentes de cliente no usan `next-intl` (su runtime pesa ~14 KiB gzip y retrasa el LCP): reciben
 * los textos como props y solo necesitan sustituir marcadores simples. Los textos que van al navegador no usan
 * plurales ni `select` (lo verifica `fill-message.test.ts`).
 */
export function fillMessage(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match,
  );
}
