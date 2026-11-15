/**
 * URL de entrega de una imagen del blog para la vista previa del panel. El documento guarda solo el
 * `cloudinaryId` (sin URL): aca se arma la URL de entrega con el nombre de la cuenta, que sale de la ultima
 * subida o de la URL de la portada que ya devolvio la API. El CSP permite `res.cloudinary.com` en `img-src`.
 */
const DELIVERY_URL = /^https:\/\/res\.cloudinary\.com\/([A-Za-z0-9_-]{1,64})\//;
const CLOUD_NAME = /^[A-Za-z0-9_-]{1,64}$/;

/** Nombre de la cuenta de Cloudinary a partir de una URL de entrega (o `null`). */
export function cloudNameFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  return DELIVERY_URL.exec(url)?.[1] ?? null;
}

/** URL de entrega acotada en ancho. Sin nombre de cuenta valido no hay URL: la vista previa muestra un marcador. */
export function deliveryUrl(
  cloudName: string | null,
  cloudinaryId: string,
  width = 960,
): string | null {
  if (cloudName === null || !CLOUD_NAME.test(cloudName)) return null;
  const path = cloudinaryId
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `https://res.cloudinary.com/${cloudName}/image/upload/c_limit,w_${width},q_auto,f_auto/${path}`;
}
