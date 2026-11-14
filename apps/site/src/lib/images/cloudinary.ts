/**
 * Entrega de imagenes por Cloudinary (D8: `next/image` con loader de Cloudinary). La API publica solo el
 * `cloudinaryId` (carpeta/archivo, sin cloud name): el servidor arma la URL base con `CLOUDINARY_CLOUD_NAME`
 * (nombre publico de la cuenta, de lectura en runtime) y el loader de `next/image` agrega las transformaciones
 * (`f_auto,q_auto,w_<ancho>`). El loader solo acepta URLs de `res.cloudinary.com`: nada mas pasa por la entrega.
 */
export const CLOUDINARY_DELIVERY_ORIGIN = "https://res.cloudinary.com";
const CLOUD_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
// Cada segmento del id empieza con letra, digito, `_` o `-` (nunca `.`): sin `.`, `..`, `%2e` ni `%`.
const SEGMENT = "[A-Za-z0-9_-][A-Za-z0-9_.-]*";
const PUBLIC_ID = new RegExp(`^${SEGMENT}(?:/${SEGMENT})+$`);
const BASE_URL = new RegExp(
  `^https://res[.]cloudinary[.]com/[A-Za-z0-9_-]+/image/upload/${SEGMENT}(?:/${SEGMENT})*$`,
);

export function isValidCloudName(name: string | undefined): name is string {
  return name !== undefined && CLOUD_NAME.test(name);
}

/** URL base de un `cloudinaryId` (sin transformaciones); `null` si no hay cloud name valido o el id no es seguro. */
export function cloudinaryBaseUrl(
  cloudName: string | undefined,
  cloudinaryId: string,
): string | null {
  if (
    !isValidCloudName(cloudName) ||
    !PUBLIC_ID.test(cloudinaryId) ||
    cloudinaryId.includes("..")
  ) {
    return null;
  }
  const path = cloudinaryId.split("/").map(encodeURIComponent).join("/");
  return `${CLOUDINARY_DELIVERY_ORIGIN}/${cloudName}/image/upload/${path}`;
}

const MIN_WIDTH = 16;
const MAX_WIDTH = 3840;

/**
 * Loader de `next/image` (ver `images.loaderFile` en next.config.ts). `src` es una URL base de `cloudinaryBaseUrl`;
 * cualquier otra cosa lanza (y `next/image` no la renderiza). La calidad la decide Cloudinary (`q_auto`), no el
 * parametro de `next/image`.
 */
export function cloudinaryLoader({
  src,
  width,
}: {
  src: string;
  width: number;
  quality?: number | undefined;
}): string {
  if (!BASE_URL.test(src) || src.includes("..")) throw new Error("Imagen no permitida");
  const w = Math.min(Math.max(Math.round(width), MIN_WIDTH), MAX_WIDTH);
  return src.replace("/image/upload/", `/image/upload/f_auto,q_auto,c_limit,w_${String(w)}/`);
}

/** Imagen para Open Graph (1200x630, recortada) a partir de la URL base. */
export function cloudinaryOgImage(baseUrl: string): string {
  return baseUrl.replace("/image/upload/", "/image/upload/f_jpg,q_auto,c_fill,w_1200,h_630/");
}
