/**
 * D46: una publicacion puede publicarse sin descripcion. Donde se muestra o declara la descripcion (ficha, meta
 * description, Open Graph, Twitter, JSON-LD) una vacia o solo de espacios se reemplaza por el titulo.
 */
// D46: reemplazar por listingDescriptionOrTitle de @smartprop/shared
export function listingDescriptionOrTitle(listing: {
  title: string;
  description?: string | null;
}): string {
  const description = listing.description;
  return description && description.trim() !== "" ? description : listing.title;
}
