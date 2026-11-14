import Image from "next/image";
import { cn } from "@/lib/utils";

/**
 * Foto de una publicacion con `next/image` (loader de Cloudinary, ver `src/lib/images`). Siempre dentro de un
 * contenedor con proporcion fija (`aspect-*`): el espacio queda reservado antes de que cargue (sin salto de
 * layout). `alt` ya viene resuelto por la API; `null` = imagen decorativa (`alt=""`). Sin `src` (el sitio no tiene
 * cuenta de Cloudinary o la publicacion no tiene portada) se dibuja un bloque neutro.
 */
export function ListingImage({
  src,
  alt,
  sizes,
  preload = false,
  className,
}: {
  src: string | null;
  alt: string | null;
  sizes: string;
  /** Solo la imagen que es el LCP de la pagina. */
  preload?: boolean;
  className?: string;
}) {
  if (!src)
    return <div aria-hidden="true" className={cn("bg-surface absolute inset-0", className)} />;
  return (
    <Image
      src={src}
      alt={alt ?? ""}
      fill
      sizes={sizes}
      preload={preload}
      className={cn("object-cover", className)}
    />
  );
}
