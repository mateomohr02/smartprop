/**
 * D46: una publicacion puede publicarse sin descripcion. Donde se muestra o declara la descripcion (ficha, meta
 * description, Open Graph, Twitter, JSON-LD) una vacia o solo de espacios se reemplaza por el titulo. La regla vive
 * una sola vez en `@smartprop/shared`; este modulo la re-exporta para el sitio.
 */
export { listingDescriptionOrTitle } from "@smartprop/shared";
