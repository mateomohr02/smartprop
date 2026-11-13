import { notFound } from "next/navigation";

export function generateStaticParams(): Array<{ locale: string; rest: string[] }> {
  return [];
}

/**
 * Toda ruta sin pagina propia responde 404 dentro del layout del tenant (con su tema e idioma). Las rutas
 * reales (listado, detalle, legales) las agrega M4-04 y tienen prioridad sobre este comodin.
 */
export default function UnknownRoutePage(): never {
  notFound();
}
