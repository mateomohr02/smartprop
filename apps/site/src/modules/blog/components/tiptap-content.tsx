import { normalizeLinkHref } from "@smartprop/shared/blog";
import Image from "next/image";
import { Fragment, type ReactNode } from "react";

/**
 * Render SEGURO del documento del editor (Tiptap, D17, SEC-06) como Server Component.
 *
 * Reglas (todas con prueba en `tiptap-content.test.tsx`):
 *  - Se dibuja con elementos de React a partir del arbol JSON. NUNCA hay `dangerouslySetInnerHTML` ni se arma una
 *    cadena de HTML: un `<script>` en un texto es un literal que React escapa.
 *  - LISTA BLANCA de nodos y marcas. Todo nodo o marca desconocido (un `script`, un `iframe`, un `html`...) NO se
 *    dibuja: el nodo se descarta (con su contenido, que no se puede asumir inocuo) y el resto de la nota sigue.
 *  - Los atributos no se copian del documento: cada elemento lleva solo los que el sitio decide. Un `onerror`, un
 *    `style`, un `class` o un `src` dentro de `attrs` no llegan al DOM.
 *  - Enlaces: el `href` se vuelve a validar aca (`http`, `https` y `mailto`, defensa en profundidad: la API ya
 *    guardo el documento normalizado). `rel` y `target` los fija el sitio: `rel="noopener noreferrer nofollow ugc"` y
 *    `target="_blank"` solo para enlaces externos (otro host que el del sitio).
 *  - Imagenes: por `cloudinaryId` con el loader de Cloudinary (`resolveImage` arma la URL base), `alt` obligatorio:
 *    sin `alt` o sin URL de entrega la imagen no se dibuja.
 *  - `listingCard`: la dibuja `renderListing` solo si la publicacion esta entre las publicas que trajo la API.
 *  - Profundidad acotada: un documento mas hondo que el tope se corta (el contrato ya lo limita; esto es la red).
 */

const MAX_DEPTH = 12;
export const LINK_REL = "noopener noreferrer nofollow ugc";

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const children = (node: Json): unknown[] => (Array.isArray(node.content) ? node.content : []);
const attrsOf = (node: Json): Json => (isObject(node.attrs) ? node.attrs : {});

export interface TiptapContentProps {
  /** `PublicPostDetailDto.contentJson` (ya normalizado por la API y por el schema del sitio). */
  doc: unknown;
  /** URL base de una imagen por su `cloudinaryId` (`mediaBaseUrl`), o `null` si no se puede armar. */
  resolveImage: (cloudinaryId: string) => string | null;
  /** Tarjeta de una publicacion mencionada, o `null` si no esta entre las publicas (no se dibuja). */
  renderListing: (listingId: string) => ReactNode;
  /** Host del sitio: un enlace a otro host abre en otra pestana. */
  siteHost: string;
}

type Ctx = Omit<TiptapContentProps, "doc">;

function linkTarget(href: string, siteHost: string): "_blank" | undefined {
  if (!/^https?:/i.test(href)) return undefined;
  try {
    return new URL(href).hostname.toLowerCase() === siteHost.toLowerCase() ? undefined : "_blank";
  } catch {
    return "_blank";
  }
}

function renderText(node: Json, key: number, ctx: Ctx): ReactNode {
  if (typeof node.text !== "string" || node.text === "") return null;
  let out: ReactNode = node.text;
  const marks = Array.isArray(node.marks) ? node.marks : [];
  for (const mark of marks) {
    if (!isObject(mark)) continue;
    if (mark.type === "bold") out = <strong>{out}</strong>;
    else if (mark.type === "italic") out = <em>{out}</em>;
    else if (mark.type === "link") {
      const href = normalizeLinkHref(attrsOf(mark).href);
      if (href === null) continue; // enlace invalido: queda el texto sin enlace
      out = (
        <a href={href} rel={LINK_REL} target={linkTarget(href, ctx.siteHost)}>
          {out}
        </a>
      );
    }
    // marca desconocida: se ignora (el texto se conserva sin ella)
  }
  return <Fragment key={key}>{out}</Fragment>;
}

function renderInline(nodes: unknown[], ctx: Ctx): ReactNode[] {
  return nodes.map((raw, index) => {
    if (!isObject(raw)) return null;
    if (raw.type === "text") return renderText(raw, index, ctx);
    if (raw.type === "hardBreak") return <br key={index} />;
    return null; // cualquier otro nodo dentro de un parrafo no se dibuja
  });
}

function renderList(nodes: unknown[], ctx: Ctx, depth: number): ReactNode[] {
  return nodes.map((raw, index) => {
    if (!isObject(raw) || raw.type !== "listItem") return null;
    return <li key={index}>{renderBlocks(children(raw), ctx, depth + 1)}</li>;
  });
}

function renderBlocks(nodes: unknown[], ctx: Ctx, depth: number): ReactNode[] {
  if (depth > MAX_DEPTH) return [];
  return nodes.map((raw, index): ReactNode => {
    if (!isObject(raw)) return null;
    switch (raw.type) {
      case "paragraph":
        return <p key={index}>{renderInline(children(raw), ctx)}</p>;
      case "heading": {
        const level = attrsOf(raw).level;
        const inline = renderInline(children(raw), ctx);
        if (level === 2) return <h2 key={index}>{inline}</h2>;
        if (level === 3) return <h3 key={index}>{inline}</h3>;
        return null;
      }
      case "bulletList":
        return <ul key={index}>{renderList(children(raw), ctx, depth + 1)}</ul>;
      case "orderedList": {
        const start = attrsOf(raw).start;
        const safeStart =
          typeof start === "number" && Number.isInteger(start) && start >= 1 && start <= 100_000
            ? start
            : 1;
        return (
          <ol key={index} start={safeStart}>
            {renderList(children(raw), ctx, depth + 1)}
          </ol>
        );
      }
      case "blockquote":
        return <blockquote key={index}>{renderBlocks(children(raw), ctx, depth + 1)}</blockquote>;
      case "horizontalRule":
        return <hr key={index} />;
      case "image": {
        const { cloudinaryId, alt } = attrsOf(raw);
        if (typeof cloudinaryId !== "string" || typeof alt !== "string" || alt.trim() === "") {
          return null;
        }
        const src = ctx.resolveImage(cloudinaryId);
        if (!src) return null;
        // Proporcion fija: el espacio queda reservado antes de que cargue (sin salto de layout).
        return (
          <figure
            key={index}
            className="bg-surface relative my-6 aspect-video overflow-hidden rounded-md"
          >
            <Image
              src={src}
              alt={alt}
              fill
              sizes="(min-width: 768px) 720px, 100vw"
              className="object-cover"
            />
          </figure>
        );
      }
      case "listingCard": {
        const { listingId } = attrsOf(raw);
        if (typeof listingId !== "string") return null;
        const card = ctx.renderListing(listingId);
        return card ? (
          <div key={index} className="my-6">
            {card}
          </div>
        ) : null;
      }
      default:
        return null; // nodo desconocido: no se dibuja
    }
  });
}

export function TiptapContent({ doc, ...ctx }: TiptapContentProps) {
  if (!isObject(doc) || doc.type !== "doc") return null;
  return <>{renderBlocks(children(doc), ctx, 0)}</>;
}
