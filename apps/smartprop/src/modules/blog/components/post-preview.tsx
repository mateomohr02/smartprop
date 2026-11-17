import {
  normalizeLinkHref,
  parseTiptapDocument,
  type TiptapBlock,
  type TiptapInline,
  type TiptapListItem,
  type TiptapListItemChild,
  type TiptapMark,
} from "@smartprop/shared";
import type { ReactNode } from "react";
import { deliveryUrl } from "../lib/images";
import { MESSAGES } from "../messages";

export interface PostPreviewProps {
  /** Contenido tal como esta en el formulario: se vuelve a validar aca (no se confia en la forma). */
  contentJson: unknown;
  /** Nombre de la cuenta de Cloudinary para armar las URL de las imagenes (`null` = sin vista de imagen). */
  cloudName: string | null;
  /** Titulo de cada publicacion mencionada, para la tarjeta. */
  listingTitles: ReadonlyMap<string, string>;
}

/**
 * Vista previa del contenido con el MISMO conjunto de nodos y marcas que el editor y el sitio, dibujada con React a
 * partir del arbol validado (`parseTiptapDocument`): cada nodo se mapea a un elemento fijo, el texto es texto (React lo
 * escapa) y no se usa `dangerouslySetInnerHTML` con datos de la inmobiliaria. Los enlaces se revalidan antes de
 * dibujarse y llevan `rel` fijo. La pagina final la arma la plantilla del sitio: esto es solo para revisar el texto.
 */
export function PostPreview({ contentJson, cloudName, listingTitles }: PostPreviewProps) {
  const parsed = parseTiptapDocument(contentJson);
  if (!parsed.ok) {
    return <p className="text-sm text-err">{MESSAGES.editor.contentIssue}</p>;
  }
  if (parsed.doc.content.every((block) => block.type === "paragraph" && !block.content)) {
    return <p className="text-sm text-muted-foreground">{MESSAGES.editor.previewEmpty}</p>;
  }
  return (
    <div className="space-y-3 text-base leading-relaxed" data-testid="post-preview">
      {parsed.doc.content.map((block, index) =>
        renderBlock(block, `b${index}`, cloudName, listingTitles),
      )}
    </div>
  );
}

function renderMarks(
  text: string,
  marks: readonly TiptapMark[] | undefined,
  key: string,
): ReactNode {
  let node: ReactNode = text;
  for (const mark of marks ?? []) {
    if (mark.type === "bold") node = <strong key={`${key}-b`}>{node}</strong>;
    else if (mark.type === "italic") node = <em key={`${key}-i`}>{node}</em>;
    else {
      const href = normalizeLinkHref(mark.attrs.href);
      node =
        href === null ? (
          node
        ) : (
          <a
            key={`${key}-a`}
            href={href}
            rel="noopener noreferrer"
            {...(href.startsWith("mailto:") ? {} : { target: "_blank" })}
            className="text-primary underline underline-offset-2"
          >
            {node}
          </a>
        );
    }
  }
  return node;
}

function renderInline(content: readonly TiptapInline[] | undefined, key: string): ReactNode {
  return (content ?? []).map((node, index) =>
    node.type === "hardBreak" ? (
      <br key={`${key}-${index}`} />
    ) : (
      <span key={`${key}-${index}`}>{renderMarks(node.text, node.marks, `${key}-${index}`)}</span>
    ),
  );
}

function renderChild(
  child: TiptapListItemChild,
  key: string,
  cloudName: string | null,
  titles: ReadonlyMap<string, string>,
): ReactNode {
  return renderBlock(child, key, cloudName, titles);
}

function renderItems(
  items: readonly TiptapListItem[],
  key: string,
  cloudName: string | null,
  titles: ReadonlyMap<string, string>,
): ReactNode {
  return items.map((item, index) => (
    <li key={`${key}-${index}`} className="space-y-1">
      {item.content.map((child, i) =>
        renderChild(child, `${key}-${index}-${i}`, cloudName, titles),
      )}
    </li>
  ));
}

function renderBlock(
  block: TiptapBlock,
  key: string,
  cloudName: string | null,
  titles: ReadonlyMap<string, string>,
): ReactNode {
  switch (block.type) {
    case "paragraph":
      return <p key={key}>{renderInline(block.content, key)}</p>;
    case "heading":
      return block.attrs.level === 2 ? (
        <h2 key={key} className="text-xl font-semibold">
          {renderInline(block.content, key)}
        </h2>
      ) : (
        <h3 key={key} className="text-lg font-semibold">
          {renderInline(block.content, key)}
        </h3>
      );
    case "bulletList":
      return (
        <ul key={key} className="list-disc space-y-1 pl-6">
          {renderItems(block.content, key, cloudName, titles)}
        </ul>
      );
    case "orderedList":
      return (
        <ol key={key} start={block.attrs.start} className="list-decimal space-y-1 pl-6">
          {renderItems(block.content, key, cloudName, titles)}
        </ol>
      );
    case "blockquote":
      return (
        <blockquote key={key} className="space-y-2 border-l-4 border-border pl-4 italic">
          {block.content.map((child, i) => renderChild(child, `${key}-${i}`, cloudName, titles))}
        </blockquote>
      );
    case "horizontalRule":
      return <hr key={key} className="border-border" />;
    case "image": {
      const src = deliveryUrl(cloudName, block.attrs.cloudinaryId);
      return src ? (
        // La URL sale de la cuenta de Cloudinary y del id del documento validado; el alt es obligatorio.
        // eslint-disable-next-line @next/next/no-img-element
        <img key={key} src={src} alt={block.attrs.alt} className="max-h-96 max-w-full rounded-md" />
      ) : (
        <p
          key={key}
          className="rounded-md border border-dashed border-border bg-surface p-3 text-sm text-muted-foreground"
        >
          {MESSAGES.editor.previewImageMissing}: {block.attrs.alt}
        </p>
      );
    }
    case "listingCard": {
      const title = titles.get(block.attrs.listingId);
      return (
        <div key={key} className="rounded-md border border-border bg-muted p-3 text-sm">
          <span className="font-medium">{MESSAGES.editor.previewCard}</span>
          {title ? `: ${title}` : null}
        </div>
      );
    }
  }
}
