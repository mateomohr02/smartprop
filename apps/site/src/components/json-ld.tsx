import { serializeJsonLd } from "@/lib/seo/json-ld";

/**
 * Datos estructurados schema.org. El texto sale SOLO de `serializeJsonLd` (escapa `<`, `>` y `&`): un titulo con
 * `</script>` no puede cerrar la etiqueta. No es un script ejecutable (`application/ld+json`).
 */
export function JsonLd({ data }: { data: object }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}
