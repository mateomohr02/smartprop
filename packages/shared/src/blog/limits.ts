/**
 * Límites del blog (M7-01). Una sola definición para la API, el panel y el sitio. Los marcados "propuesta"
 * no los fija el diseño: son valores razonables que el humano puede ajustar sin romper el contrato.
 */

export const POST_TITLE_MAX = 150;
/** Propuesta: mismo piso que el título de una publicación. */
export const POST_TITLE_MIN_TO_PUBLISH = 10;

/** Resumen de la nota: tarjeta del listado, `og:description` de respaldo. */
export const POST_EXCERPT_MAX = 300;

/** SEO: el diseño pide `metaTitle` y `metaDescription` (E03); los topes son los de los buscadores. */
export const POST_META_TITLE_MAX = 70;
export const POST_META_DESCRIPTION_MAX = 160;

/** Propuesta: texto plano mínimo del cuerpo para publicar (evita notas vacías). */
export const POST_CONTENT_MIN_TO_PUBLISH = 100;

/** Tope de traducciones por nota: una por idioma del sitio (`es`, `en`, `pt`). */
export const MAX_POST_TRANSLATIONS = 3;

/** Propuesta: publicaciones que una nota puede mencionar (`PostListing`) y tarjetas dentro del cuerpo. */
export const MAX_POST_LISTINGS = 10;

/** Palabras por minuto para "N min de lectura" (S5). */
export const READING_WORDS_PER_MINUTE = 200;

/** Propuesta: tamaño de página de la lista pública (la sección "Del blog" pide de 2 a 6). */
export const PUBLIC_POSTS_MAX_PAGE_SIZE = 24;

/* ---------------------------------------------------------------------------------------------------------
 * Documento del editor (Tiptap, D17). Topes que acotan el costo de validar y de renderizar contenido hostil.
 * ------------------------------------------------------------------------------------------------------- */

/** Profundidad máxima del árbol, contando `doc` como 1 y el texto como una hoja más. Propuesta. */
export const TIPTAP_MAX_DEPTH = 10;
/** Nodos máximos (texto incluido). Propuesta. */
export const TIPTAP_MAX_NODES = 3_000;
/** Caracteres de texto máximos entre todos los nodos de texto. Propuesta. */
export const TIPTAP_MAX_TEXT_CHARS = 60_000;
/**
 * Tamaño máximo del documento serializado que ACEPTA EL SCHEMA, en bytes UTF-8. Ojo: el límite EFECTIVO de un
 * pedido es menor, 100 KB, porque el parser JSON global de la API (`express.json({ limit: "100kb" })`) rechaza
 * antes; 256 KB solo rige donde el documento no llega por ese parser (lectura de la base, scripts).
 */
export const TIPTAP_MAX_BYTES = 256 * 1024;
/** Largo máximo de un `href`. */
export const TIPTAP_MAX_HREF = 2_048;
/** Marcas máximas por nodo de texto (hay tres tipos y no se repiten; el tope frena listas enormes). */
export const TIPTAP_MAX_MARKS = 3;
/** Cantidad máxima de problemas que se informan (el resto se descarta: la respuesta tiene que ser acotada). */
export const TIPTAP_MAX_ISSUES = 20;

/** `rel` que se fuerza en todo enlace del contenido (el cliente nunca lo decide). */
export const TIPTAP_LINK_REL = "noopener noreferrer";
