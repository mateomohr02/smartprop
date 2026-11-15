import { z } from "zod";
import { ALT_TEXT_MAX, CLOUDINARY_ROOT_FOLDER } from "../inventory/limits.js";
import {
  TIPTAP_LINK_REL,
  TIPTAP_MAX_BYTES,
  TIPTAP_MAX_DEPTH,
  TIPTAP_MAX_HREF,
  TIPTAP_MAX_ISSUES,
  TIPTAP_MAX_MARKS,
  TIPTAP_MAX_NODES,
  TIPTAP_MAX_TEXT_CHARS,
  READING_WORDS_PER_MINUTE,
} from "./limits.js";

/**
 * Documento del editor del blog (Tiptap, D17) modelado como JSON RESTRINGIDO con lista blanca (T5, SEC-06).
 * Este módulo NO importa `@tiptap/*`: el tipo es propio. El diseño es "listas blancas en todo":
 *  - solo existen los nodos de `TIPTAP_NODE_TYPES` y las marcas de `TIPTAP_MARK_TYPES`;
 *  - cada nodo declara qué hijos admite y qué atributos lleva; CUALQUIER clave no declarada se RECHAZA (no se
 *    descarta en silencio): un `onclick`, un `style`, un `src`, un `class` o un nodo `script` hacen inválido el
 *    documento. Nunca hay HTML crudo, iframes ni estilos;
 *  - los enlaces son solo `http`, `https` y `mailto`; el `rel` se FUERZA (el cliente no lo decide);
 *  - las imágenes no llevan URL: llevan el `cloudinaryId` de la carpeta del blog del tenant y un `alt`
 *    obligatorio; el sitio arma la URL de entrega (como con las fotos de las publicaciones);
 *  - hay topes de profundidad, nodos, texto y bytes, y la validación NO recorre más allá de ellos (un árbol de
 *    miles de niveles se corta al pasar la profundidad máxima: no desborda la pila).
 *
 * La sanitización real es SERVER-SIDE: la API valida con `parseTiptapDocument` (o el schema equivalente) y
 * guarda la salida NORMALIZADA, nunca la entrada. El sitio renderiza con React a partir de este árbol (nunca
 * `dangerouslySetInnerHTML`). El texto es texto: `<script>` dentro de un nodo `text` es un literal inofensivo
 * que el renderizador escapa; no se rechaza porque una nota sobre HTML puede nombrarlo.
 */

export const TIPTAP_NODE_TYPES = [
  "doc",
  "paragraph",
  "heading",
  "bulletList",
  "orderedList",
  "listItem",
  "blockquote",
  "hardBreak",
  "horizontalRule",
  "image",
  "listingCard",
  "text",
] as const;
export type TiptapNodeType = (typeof TIPTAP_NODE_TYPES)[number];

export const TIPTAP_MARK_TYPES = ["bold", "italic", "link"] as const;
export type TiptapMarkType = (typeof TIPTAP_MARK_TYPES)[number];

/** Niveles de título permitidos: el `h1` es el título de la nota (lo pone la plantilla). */
export const TIPTAP_HEADING_LEVELS = [2, 3] as const;
export type TiptapHeadingLevel = (typeof TIPTAP_HEADING_LEVELS)[number];

/* ---------------------------------------------------------------------------------------------------------
 * Tipos del documento NORMALIZADO (lo que devuelve la validación).
 * ------------------------------------------------------------------------------------------------------- */

export type TiptapMark =
  | { type: "bold" }
  | { type: "italic" }
  | { type: "link"; attrs: { href: string; target: "_blank" | null; rel: string } };

export interface TiptapTextNode {
  type: "text";
  text: string;
  marks?: TiptapMark[];
}
export interface TiptapHardBreak {
  type: "hardBreak";
}
export type TiptapInline = TiptapTextNode | TiptapHardBreak;

export interface TiptapParagraph {
  type: "paragraph";
  content?: TiptapInline[];
}
export interface TiptapHeading {
  type: "heading";
  attrs: { level: TiptapHeadingLevel };
  content?: TiptapInline[];
}
export interface TiptapListItem {
  type: "listItem";
  content: TiptapListItemChild[];
}
export interface TiptapBulletList {
  type: "bulletList";
  content: TiptapListItem[];
}
export interface TiptapOrderedList {
  type: "orderedList";
  attrs: { start: number };
  content: TiptapListItem[];
}
export type TiptapListItemChild = TiptapParagraph | TiptapBulletList | TiptapOrderedList;
export interface TiptapBlockquote {
  type: "blockquote";
  content: TiptapListItemChild[];
}
export interface TiptapHorizontalRule {
  type: "horizontalRule";
}
/** Imagen de bloque. Sin URL: `cloudinaryId` de `smartprop/<tenantId>/blog/...` y `alt` obligatorio. */
export interface TiptapImage {
  type: "image";
  attrs: { cloudinaryId: string; alt: string };
}
/** Tarjeta de una publicación del tenant dentro de la nota (S5). Los datos de la tarjeta los resuelve la API. */
export interface TiptapListingCard {
  type: "listingCard";
  attrs: { listingId: string };
}
export type TiptapBlock =
  | TiptapParagraph
  | TiptapHeading
  | TiptapBulletList
  | TiptapOrderedList
  | TiptapBlockquote
  | TiptapHorizontalRule
  | TiptapImage
  | TiptapListingCard;
export interface TiptapDoc {
  type: "doc";
  content: TiptapBlock[];
}

/** Documento vacío válido (un párrafo vacío), el que crea el editor al abrir una nota nueva. */
export function emptyTiptapDoc(): TiptapDoc {
  return { type: "doc", content: [{ type: "paragraph" }] };
}

/* ---------------------------------------------------------------------------------------------------------
 * Imágenes y enlaces.
 * ------------------------------------------------------------------------------------------------------- */

const UUID_LOWER = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const BLOG_ID_SHAPE = new RegExp(
  `^${CLOUDINARY_ROOT_FOLDER}/(${UUID_LOWER})/blog/[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*$`,
);

/**
 * Carpeta de Cloudinary de las imágenes del blog de un tenant: `smartprop/<tenantId>/blog`. El prefijo se
 * arma siempre desde la sesión (como el de las fotos de inmuebles).
 */
export function blogCloudinaryFolder(tenantId: string): string {
  return `${CLOUDINARY_ROOT_FOLDER}/${tenantId.toLowerCase()}/blog`;
}

/**
 * `true` si `id` es un identificador de imagen del blog. Sin `tenantId` solo se valida la forma
 * (`smartprop/<uuid>/blog/<archivo>`); con `tenantId`, además, que la carpeta sea la de ESE tenant.
 * Rechaza segmentos `.` y `..` (no se sale de la carpeta) y cualquier carácter fuera de `[A-Za-z0-9_.-]`.
 */
export function isBlogCloudinaryId(id: unknown, tenantId?: string): id is string {
  if (typeof id !== "string" || id.length > 255) return false;
  const match = BLOG_ID_SHAPE.exec(id);
  if (!match) return false;
  if (id.split("/").some((segment) => segment === "." || segment === "..")) return false;
  return tenantId === undefined || match[1] === tenantId.toLowerCase();
}

// Espacios, controles (C0, DEL, C1) y separadores de línea: un navegador los ignora dentro de un esquema
// (`java\nscript:`) y por eso se rechazan en cualquier posición.
// eslint-disable-next-line no-control-regex
const HREF_FORBIDDEN_CHARS = /[\s\u0000-\u001F\u007F-\u009F\u2028\u2029<>"\\`]/u;
const HTTP_HREF = /^(https?):\/\/([^/?#]*)([/?#].*)?$/i;
const HTTP_AUTHORITY = /^[\p{L}\p{N}][\p{L}\p{N}.-]*(?::\d{1,5})?$/u;
const MAILTO_HREF = /^mailto:([^\s@?#<>"',;:%]+)@([^\s@?#<>"',;:%]+\.[^\s@?#<>"',;:%]+)$/i;

/**
 * Valida y normaliza el destino de un enlace: SOLO `http`, `https` y `mailto`. Devuelve el `href`
 * normalizado (esquema en minúsculas) o `null` si no es válido. Rechaza `javascript:`, `data:`, `vbscript:`,
 * `file:`, URL relativas, protocolo relativo (`//host`), credenciales en la URL (`user:pass@host`), controles,
 * espacios y caracteres que cierran un atributo (`" < > \ `` ` ``). `mailto:` es solo una dirección, sin
 * parámetros (`?bcc=`).
 */
export function normalizeLinkHref(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const href = raw.trim();
  if (href.length === 0 || href.length > TIPTAP_MAX_HREF) return null;
  if (HREF_FORBIDDEN_CHARS.test(href)) return null;

  const http = HTTP_HREF.exec(href);
  if (http) {
    const authority = http[2] ?? "";
    if (authority.includes("@") || !HTTP_AUTHORITY.test(authority)) return null;
    return `${http[1]!.toLowerCase()}://${authority}${http[3] ?? ""}`;
  }
  const mail = MAILTO_HREF.exec(href);
  if (mail) return `mailto:${mail[1]}@${mail[2]}`;
  return null;
}

/* ---------------------------------------------------------------------------------------------------------
 * Validación y normalización.
 * ------------------------------------------------------------------------------------------------------- */

export type TiptapIssuePath = (string | number)[];
export interface TiptapValidationIssue {
  path: TiptapIssuePath;
  message: string;
}
export type TiptapParseResult =
  { ok: true; doc: TiptapDoc } | { ok: false; issues: TiptapValidationIssue[] };

export interface TiptapParseOptions {
  /**
   * Tenant dueño de la nota. Con él, las imágenes deben estar en SU carpeta del blog (`smartprop/<id>/blog/`).
   * Sin él solo se valida la forma del identificador.
   */
  tenantId?: string;
}

/** Corta la validación (tope de problemas o de tamaño). No sale de este módulo. */
class StopValidation extends Error {}

interface State {
  issues: TiptapValidationIssue[];
  nodes: number;
  chars: number;
  tenantId: string | undefined;
}

type NodeKind = Exclude<TiptapNodeType, "doc">;

const INLINE: readonly NodeKind[] = ["text", "hardBreak"];
const BLOCKS: readonly NodeKind[] = [
  "paragraph",
  "heading",
  "bulletList",
  "orderedList",
  "blockquote",
  "horizontalRule",
  "image",
  "listingCard",
];
const ITEM_CHILDREN: readonly NodeKind[] = ["paragraph", "bulletList", "orderedList"];

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Etiqueta segura para citar un valor del cliente en un mensaje (corta, sin controles ni HTML). */
const label = (v: unknown): string =>
  String(typeof v === "string" ? v : typeof v)
    .replace(/[^\p{L}\p{N}_-]/gu, "?")
    .slice(0, 30);

function add(st: State, path: TiptapIssuePath, message: string): void {
  st.issues.push({ path, message });
  if (st.issues.length >= TIPTAP_MAX_ISSUES) throw new StopValidation();
}

function stop(st: State, path: TiptapIssuePath, message: string): never {
  st.issues.push({ path, message });
  throw new StopValidation();
}

function checkKeys(
  raw: Record<string, unknown>,
  allowed: readonly string[],
  path: TiptapIssuePath,
  st: State,
): void {
  for (const key of Object.keys(raw)) {
    if (allowed.includes(key)) continue;
    add(st, [...path, label(key)], `El atributo «${label(key)}» no está permitido`);
  }
}

/** `attrs` de un nodo: ausente o nulo = `{}`; si viene tiene que ser un objeto con solo las claves permitidas. */
function readAttrs(
  raw: Record<string, unknown>,
  allowed: readonly string[],
  path: TiptapIssuePath,
  st: State,
): Record<string, unknown> {
  const attrs = raw.attrs;
  if (attrs === undefined || attrs === null) return {};
  if (!isRecord(attrs)) {
    add(st, [...path, "attrs"], "Los atributos tienen que ser un objeto");
    return {};
  }
  for (const key of Object.keys(attrs)) {
    if (allowed.includes(key)) continue;
    const hint = key === "src" ? " (las imágenes se referencian por cloudinaryId, no por URL)" : "";
    add(st, [...path, "attrs", label(key)], `El atributo «${label(key)}» no está permitido${hint}`);
  }
  return attrs;
}

const TEXT_FORBIDDEN =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/u;
const TEXT_TO_SPACE = /[\t\n\r\u2028\u2029]/gu;

function validateMarks(raw: unknown, path: TiptapIssuePath, st: State): TiptapMark[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    add(st, path, "Las marcas tienen que ser una lista");
    return [];
  }
  if (raw.length > TIPTAP_MAX_MARKS) {
    add(st, path, `Un texto admite hasta ${TIPTAP_MAX_MARKS} marcas`);
    return [];
  }
  const seen = new Set<string>();
  let bold = false;
  let italic = false;
  let link: TiptapMark | undefined;
  for (let i = 0; i < raw.length; i++) {
    const markPath = [...path, i];
    const mark: unknown = raw[i];
    if (!isRecord(mark) || typeof mark.type !== "string") {
      add(st, markPath, "Cada marca tiene que ser un objeto con tipo");
      continue;
    }
    const type = mark.type;
    if (!(["bold", "italic", "link"] as readonly string[]).includes(type)) {
      add(st, [...markPath, "type"], `La marca «${label(type)}» no está permitida`);
      continue;
    }
    if (seen.has(type)) {
      add(st, markPath, `La marca «${type}» está repetida`);
      continue;
    }
    seen.add(type);
    checkKeys(mark, ["type", "attrs"], markPath, st);
    if (type === "bold" || type === "italic") {
      readAttrs(mark, [], markPath, st);
      if (type === "bold") bold = true;
      else italic = true;
      continue;
    }
    const attrs = readAttrs(mark, ["href", "target", "rel", "class"], markPath, st);
    const href = normalizeLinkHref(attrs.href);
    if (href === null) {
      add(
        st,
        [...markPath, "attrs", "href"],
        "El enlace tiene que empezar con http://, https:// o mailto:",
      );
      continue;
    }
    const target = attrs.target;
    if (target !== undefined && target !== null && target !== "_blank") {
      add(st, [...markPath, "attrs", "target"], "El destino del enlace no es válido");
      continue;
    }
    if (attrs.class !== undefined && attrs.class !== null) {
      add(st, [...markPath, "attrs", "class"], "El enlace no admite clases");
      continue;
    }
    // `rel` del cliente se descarta: el servidor lo fuerza. `target="_blank"` solo en enlaces web.
    link = {
      type: "link",
      attrs: {
        href,
        target: href.startsWith("mailto:") ? null : "_blank",
        rel: TIPTAP_LINK_REL,
      },
    };
  }
  // Orden canónico: bold, italic, link (la salida no depende del orden de entrada).
  const out: TiptapMark[] = [];
  if (bold) out.push({ type: "bold" });
  if (italic) out.push({ type: "italic" });
  if (link) out.push(link);
  return out;
}

function validateText(
  raw: Record<string, unknown>,
  path: TiptapIssuePath,
  st: State,
): TiptapTextNode | undefined {
  checkKeys(raw, ["type", "text", "marks"], path, st);
  if (typeof raw.text !== "string") {
    add(st, [...path, "text"], "El texto tiene que ser una cadena");
    return undefined;
  }
  if (TEXT_FORBIDDEN.test(raw.text)) {
    add(st, [...path, "text"], "El texto contiene caracteres no permitidos");
    return undefined;
  }
  st.chars += raw.text.length;
  if (st.chars > TIPTAP_MAX_TEXT_CHARS) {
    stop(st, path, `El texto no puede superar los ${TIPTAP_MAX_TEXT_CHARS} caracteres`);
  }
  const text = raw.text.replace(TEXT_TO_SPACE, " ").normalize("NFC");
  const marks = validateMarks(raw.marks, [...path, "marks"], st);
  // Tiptap no admite texto vacío: se descarta en silencio.
  if (text === "") return undefined;
  return marks.length > 0 ? { type: "text", text, marks } : { type: "text", text };
}

function validateChildren<T>(
  raw: Record<string, unknown>,
  allowed: readonly NodeKind[],
  depth: number,
  path: TiptapIssuePath,
  st: State,
): T[] {
  const content = raw.content;
  if (content === undefined || content === null) return [];
  const contentPath = [...path, "content"];
  if (!Array.isArray(content)) {
    add(st, contentPath, "El contenido tiene que ser una lista");
    return [];
  }
  if (content.length > TIPTAP_MAX_NODES) {
    stop(st, contentPath, `El contenido supera los ${TIPTAP_MAX_NODES} elementos`);
  }
  const out: T[] = [];
  for (let i = 0; i < content.length; i++) {
    const child = validateNode(content[i], allowed, depth + 1, [...contentPath, i], st);
    if (child !== undefined) out.push(child as T);
  }
  return out;
}

function validateNode(
  raw: unknown,
  allowed: readonly NodeKind[],
  depth: number,
  path: TiptapIssuePath,
  st: State,
): TiptapBlock | TiptapInline | TiptapListItem | undefined {
  st.nodes += 1;
  if (st.nodes > TIPTAP_MAX_NODES) {
    stop(st, path, `El contenido supera los ${TIPTAP_MAX_NODES} elementos`);
  }
  if (depth > TIPTAP_MAX_DEPTH) {
    stop(st, path, `El contenido tiene demasiados niveles (máximo ${TIPTAP_MAX_DEPTH})`);
  }
  if (!isRecord(raw)) {
    add(st, path, "Cada elemento del contenido tiene que ser un objeto");
    return undefined;
  }
  const type = raw.type;
  if (typeof type !== "string") {
    add(st, [...path, "type"], "Falta el tipo del elemento");
    return undefined;
  }
  if (!(allowed as readonly string[]).includes(type)) {
    add(st, [...path, "type"], `El elemento «${label(type)}» no está permitido en este lugar`);
    return undefined;
  }

  switch (type as NodeKind) {
    case "text":
      return validateText(raw, path, st);

    case "hardBreak":
    case "horizontalRule": {
      checkKeys(raw, ["type", "attrs"], path, st);
      readAttrs(raw, [], path, st);
      return { type: type as "hardBreak" | "horizontalRule" };
    }

    case "paragraph": {
      checkKeys(raw, ["type", "attrs", "content"], path, st);
      readAttrs(raw, [], path, st);
      const content = validateChildren<TiptapInline>(raw, INLINE, depth, path, st);
      return content.length > 0 ? { type: "paragraph", content } : { type: "paragraph" };
    }

    case "heading": {
      checkKeys(raw, ["type", "attrs", "content"], path, st);
      const attrs = readAttrs(raw, ["level"], path, st);
      const level = attrs.level;
      if (level !== 2 && level !== 3) {
        add(st, [...path, "attrs", "level"], "El título admite solo los niveles 2 y 3");
        return undefined;
      }
      const content = validateChildren<TiptapInline>(raw, INLINE, depth, path, st);
      return content.length > 0
        ? { type: "heading", attrs: { level }, content }
        : { type: "heading", attrs: { level } };
    }

    case "bulletList":
    case "orderedList": {
      checkKeys(raw, ["type", "attrs", "content"], path, st);
      let start = 1;
      if (type === "orderedList") {
        const attrs = readAttrs(raw, ["start", "type"], path, st);
        if (attrs.type !== undefined && attrs.type !== null) {
          add(st, [...path, "attrs", "type"], "El estilo de numeración no es válido");
        }
        if (attrs.start !== undefined && attrs.start !== null) {
          const s = attrs.start;
          if (typeof s !== "number" || !Number.isInteger(s) || s < 1 || s > 9999) {
            add(
              st,
              [...path, "attrs", "start"],
              "El número inicial tiene que estar entre 1 y 9999",
            );
          } else {
            start = s;
          }
        }
      } else {
        readAttrs(raw, [], path, st);
      }
      const items = validateChildren<TiptapListItem>(
        raw,
        ["listItem" as NodeKind],
        depth,
        path,
        st,
      );
      if (items.length === 0) {
        add(st, path, "La lista necesita al menos un elemento");
        return undefined;
      }
      return type === "bulletList"
        ? { type: "bulletList", content: items }
        : { type: "orderedList", attrs: { start }, content: items };
    }

    case "blockquote": {
      checkKeys(raw, ["type", "attrs", "content"], path, st);
      readAttrs(raw, [], path, st);
      const content = validateChildren<TiptapListItemChild>(raw, ITEM_CHILDREN, depth, path, st);
      if (content.length === 0) {
        add(st, path, "La cita necesita al menos un párrafo");
        return undefined;
      }
      return { type: "blockquote", content };
    }

    case "image": {
      checkKeys(raw, ["type", "attrs"], path, st);
      const attrs = readAttrs(raw, ["cloudinaryId", "alt"], path, st);
      const { cloudinaryId, alt } = attrs;
      let valid = true;
      if (!isBlogCloudinaryId(cloudinaryId, st.tenantId)) {
        add(
          st,
          [...path, "attrs", "cloudinaryId"],
          "La imagen tiene que ser una subida a la carpeta del blog de la inmobiliaria",
        );
        valid = false;
      }
      const altText = typeof alt === "string" ? alt.replace(TEXT_TO_SPACE, " ").trim() : "";
      if (altText === "" || TEXT_FORBIDDEN.test(altText)) {
        add(st, [...path, "attrs", "alt"], "La imagen necesita texto alternativo");
        valid = false;
      } else if (altText.length > ALT_TEXT_MAX) {
        add(
          st,
          [...path, "attrs", "alt"],
          `El texto alternativo no puede superar los ${ALT_TEXT_MAX} caracteres`,
        );
        valid = false;
      }
      return valid
        ? { type: "image", attrs: { cloudinaryId: cloudinaryId as string, alt: altText } }
        : undefined;
    }

    case "listingCard": {
      checkKeys(raw, ["type", "attrs"], path, st);
      const attrs = readAttrs(raw, ["listingId"], path, st);
      const id = z.uuid().safeParse(attrs.listingId);
      if (!id.success) {
        add(st, [...path, "attrs", "listingId"], "La publicación de la tarjeta no es válida");
        return undefined;
      }
      return { type: "listingCard", attrs: { listingId: id.data.toLowerCase() } };
    }

    case "listItem": {
      checkKeys(raw, ["type", "attrs", "content"], path, st);
      readAttrs(raw, [], path, st);
      const content = validateChildren<TiptapListItemChild>(raw, ITEM_CHILDREN, depth, path, st);
      if (content.length === 0 || content[0]!.type !== "paragraph") {
        add(st, path, "Cada elemento de la lista empieza con un párrafo");
        return undefined;
      }
      return { type: "listItem", content };
    }
  }
}

/** Bytes UTF-8 de una cadena (sin depender de `TextEncoder`/`Buffer`, que no existen en todos los entornos). */
function utf8Length(s: string): number {
  let bytes = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * Valida y NORMALIZA un documento del editor. Función pura y total: nunca lanza ni se cuelga con una entrada
 * hostil (árbol profundo, enorme, con ciclos o con getters raros), y cada problema trae su ruta.
 *
 * Normaliza: descarta texto vacío, convierte tabuladores y saltos de línea dentro del texto en espacio,
 * aplica NFC, ordena las marcas (bold, italic, link), fuerza `rel`/`target` de los enlaces, completa `start`
 * de las listas numeradas y devuelve `{ type: "doc", content: [párrafo vacío] }` si el documento viene sin
 * contenido. NUNCA devuelve claves que no declaró: la salida se arma nodo por nodo.
 */
export function parseTiptapDocument(
  input: unknown,
  options: TiptapParseOptions = {},
): TiptapParseResult {
  const st: State = { issues: [], nodes: 0, chars: 0, tenantId: options.tenantId };
  let doc: TiptapDoc | undefined;
  try {
    if (!isRecord(input) || input.type !== "doc") {
      add(st, [], "El contenido tiene que ser un documento del editor");
    } else {
      st.nodes = 1;
      checkKeys(input, ["type", "content"], [], st);
      const content = validateChildren<TiptapBlock>(input, BLOCKS, 1, [], st);
      doc = { type: "doc", content: content.length > 0 ? content : [{ type: "paragraph" }] };
    }
  } catch (error) {
    if (!(error instanceof StopValidation)) {
      // Entrada con getters que lanzan, proxies, etc.: se informa como inválida, sin detalle.
      st.issues.push({ path: [], message: "El contenido no se pudo leer" });
    }
  }
  if (st.issues.length > 0 || doc === undefined) {
    return { ok: false, issues: st.issues };
  }
  if (utf8Length(JSON.stringify(doc)) > TIPTAP_MAX_BYTES) {
    return {
      ok: false,
      issues: [
        {
          path: [],
          message: `El contenido no puede superar los ${Math.floor(TIPTAP_MAX_BYTES / 1024)} KB`,
        },
      ],
    };
  }
  return { ok: true, doc };
}

/**
 * Igual que `parseTiptapDocument` pero partiendo del TEXTO guardado (`contentJson` es `text` en E03).
 * Corta antes de parsear si el texto supera el tope de bytes, y un JSON inválido es un problema, no una excepción.
 */
export function parseTiptapJson(
  text: unknown,
  options: TiptapParseOptions = {},
): TiptapParseResult {
  if (typeof text !== "string") {
    return {
      ok: false,
      issues: [{ path: [], message: "El contenido tiene que ser un texto JSON" }],
    };
  }
  // Cada carácter ocupa al menos 1 byte: si ya hay más caracteres que el tope, es demasiado grande.
  if (text.length > TIPTAP_MAX_BYTES) {
    return {
      ok: false,
      issues: [{ path: [], message: "El contenido es demasiado grande" }],
    };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, issues: [{ path: [], message: "El contenido no es un JSON válido" }] };
  }
  return parseTiptapDocument(value, options);
}

const issuePath = (path: TiptapIssuePath): PropertyKey[] => path.map((p) => p);

function documentTransform(options: TiptapParseOptions) {
  return (value: unknown, ctx: z.core.$RefinementCtx<unknown>): TiptapDoc => {
    const result = parseTiptapDocument(value, options);
    if (result.ok) return result.doc;
    for (const issue of result.issues) {
      ctx.issues.push({
        code: "custom",
        message: issue.message,
        path: issuePath(issue.path),
        input: undefined,
      });
    }
    return z.NEVER;
  };
}

/**
 * Schema del documento (forma del identificador de imagen, sin saber el tenant). La salida es el documento
 * NORMALIZADO. Lo usan los DTOs; la API que guarda contenido usa `tiptapDocumentSchemaFor(tenantId)`.
 */
export const TiptapDocumentSchema = z.unknown().transform(documentTransform({}));
export type TiptapDocument = z.infer<typeof TiptapDocumentSchema>;

/** Schema para ESCRIBIR: además exige que las imágenes sean de la carpeta del blog de `tenantId` (sale de la sesión). */
export function tiptapDocumentSchemaFor(tenantId: string) {
  return z.unknown().transform(documentTransform({ tenantId }));
}

/* ---------------------------------------------------------------------------------------------------------
 * Lecturas del documento (texto plano, tiempo de lectura, publicaciones mencionadas).
 * ------------------------------------------------------------------------------------------------------- */

type AnyNode = TiptapDoc | TiptapBlock | TiptapListItem | TiptapInline;

function walk(node: AnyNode, visit: (n: AnyNode) => void): void {
  visit(node);
  const children = (node as { content?: AnyNode[] }).content;
  if (children) for (const child of children) walk(child, visit);
}

/**
 * Texto plano del documento (resumen, conteo de palabras, mínimo para publicar). Bloques separados por un
 * salto de línea; `hardBreak` es un salto. Pensada para un documento YA validado (profundidad acotada).
 */
export function tiptapPlainText(doc: TiptapDoc): string {
  const parts: string[] = [];
  const BLOCK_ENDS = ["paragraph", "heading", "listItem", "blockquote"];
  walk(doc, (n) => {
    if (n.type === "text") parts.push(n.text);
    else if (n.type === "hardBreak") parts.push("\n");
    else if (BLOCK_ENDS.includes(n.type)) parts.push("\n");
  });
  return parts
    .join("")
    .replace(/[ \t]*\n[ \t\n]*/g, "\n")
    .trim();
}

/** "N min de lectura" (S5): al menos 1. */
export function tiptapReadingMinutes(doc: TiptapDoc): number {
  const words = tiptapPlainText(doc).split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / READING_WORDS_PER_MINUTE));
}

/** Ids de las publicaciones con tarjeta dentro de la nota, sin repetir y en orden de aparición. */
export function tiptapListingIds(doc: TiptapDoc): string[] {
  const ids: string[] = [];
  walk(doc, (n) => {
    if (n.type === "listingCard" && !ids.includes(n.attrs.listingId)) ids.push(n.attrs.listingId);
  });
  return ids;
}
