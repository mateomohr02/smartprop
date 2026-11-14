import { notFound } from "next/navigation";

export function generateStaticParams(): Array<{
  locale: string;
  segment: string;
  slug: string;
  rest: string[];
}> {
  return [];
}

/**
 * Toda ruta mas profunda que `/<operacion>/<slug>` responde 404 dentro del layout del tenant (con su tema e
 * idioma), sin llamar a la API.
 */
export default function UnknownRoutePage(): never {
  notFound();
}
