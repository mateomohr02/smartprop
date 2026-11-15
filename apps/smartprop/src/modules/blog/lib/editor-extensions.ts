import type { Extensions } from "@tiptap/core";
import { Node } from "@tiptap/core";
import { Blockquote } from "@tiptap/extension-blockquote";
import { Bold } from "@tiptap/extension-bold";
import { BulletList } from "@tiptap/extension-bullet-list";
import { Document } from "@tiptap/extension-document";
import { HardBreak } from "@tiptap/extension-hard-break";
import { Heading } from "@tiptap/extension-heading";
import { HorizontalRule } from "@tiptap/extension-horizontal-rule";
import { Italic } from "@tiptap/extension-italic";
import { Link } from "@tiptap/extension-link";
import { ListItem } from "@tiptap/extension-list-item";
import { OrderedList } from "@tiptap/extension-ordered-list";
import { Paragraph } from "@tiptap/extension-paragraph";
import { Text } from "@tiptap/extension-text";
import { Gapcursor, UndoRedo } from "@tiptap/extensions";
import {
  TIPTAP_HEADING_LEVELS,
  TIPTAP_LINK_REL,
  isBlogCloudinaryId,
  normalizeLinkHref,
} from "@smartprop/shared";
import { z } from "zod";
import { MESSAGES } from "../messages";
import { deliveryUrl } from "./images";

/**
 * Extensiones del editor del blog (D17, SEC-06), RESTRINGIDAS a la lista blanca del contrato
 * (`packages/shared/src/blog/tiptap.ts`): nodos `doc`, `paragraph`, `heading` (2 y 3), `bulletList`, `orderedList`,
 * `listItem`, `blockquote`, `hardBreak`, `horizontalRule`, `image` (por `cloudinaryId`, sin URL), `listingCard` y
 * `text`; marcas `bold`, `italic` y `link` (solo http, https y mailto). El editor NO usa `StarterKit` y NO incluye
 * ninguna extension que genere otros nodos (nada de codigo, tablas, subrayado, tachado ni HTML). Todo lo que se
 * pegue o arrastre pasa por el esquema de ProseMirror: lo que no esta en la lista blanca se descarta o queda como
 * texto. La API vuelve a validar y guarda solo la salida normalizada: esto es comodidad, no el control de seguridad.
 */

/** Resuelve la imagen o la tarjeta para mostrarlas dentro del editor (la URL de entrega o el titulo de la publicacion). */
export interface BlogEditorHooks {
  imageUrl: (cloudinaryId: string) => string | null;
  listingTitle: (listingId: string) => string | null;
}

const UUID = z.uuid();

/** Imagen de bloque: guarda `cloudinaryId` y `alt`, nunca una URL. El `src` solo existe para dibujarla en el editor. */
function imageNode(hooks: BlogEditorHooks) {
  return Node.create({
    name: "image",
    group: "block",
    atom: true,
    draggable: true,
    addAttributes() {
      return {
        cloudinaryId: { default: null },
        alt: { default: "" },
      };
    },
    parseHTML() {
      // Solo se reconoce el marcado propio del editor (copiar y pegar dentro de la nota). Un `<img src>` de otro
      // lado no tiene `data-cloudinary-id` y se descarta; un id con otra forma tambien. La carpeta del tenant la
      // vuelve a verificar la API.
      return [
        {
          tag: "img[data-cloudinary-id]",
          getAttrs: (element) => {
            const id = (element as HTMLElement).getAttribute("data-cloudinary-id");
            if (!isBlogCloudinaryId(id)) return false;
            return {
              cloudinaryId: id,
              alt: (element as HTMLElement).getAttribute("alt") ?? "",
            };
          },
        },
      ];
    },
    renderHTML({ node }) {
      const id = String(node.attrs.cloudinaryId ?? "");
      const src = hooks.imageUrl(id);
      return [
        "img",
        {
          "data-cloudinary-id": id,
          alt: String(node.attrs.alt ?? ""),
          ...(src ? { src } : {}),
          class: "my-2 max-h-64 max-w-full rounded-md border border-border",
        },
      ];
    },
  });
}

/** Tarjeta de una publicacion del tenant. Solo guarda el `listingId`; el sitio dibuja los datos. */
function listingCardNode(hooks: BlogEditorHooks) {
  return Node.create({
    name: "listingCard",
    group: "block",
    atom: true,
    draggable: true,
    addAttributes() {
      return { listingId: { default: null } };
    },
    parseHTML() {
      return [
        {
          tag: "div[data-listing-card]",
          getAttrs: (element) => {
            const id = (element as HTMLElement).getAttribute("data-listing-card");
            return UUID.safeParse(id).success ? { listingId: id } : false;
          },
        },
      ];
    },
    renderHTML({ node }) {
      const id = String(node.attrs.listingId ?? "");
      const title = hooks.listingTitle(id);
      return [
        "div",
        {
          "data-listing-card": id,
          class: "my-2 rounded-md border border-dashed border-primary p-3 text-sm",
        },
        `${MESSAGES.editor.previewCard}${title ? `: ${title}` : ""}`,
      ];
    },
  });
}

/** Lista con el contenido que admite el contrato: el primer hijo es un parrafo; el resto, parrafos o listas. */
const SafeListItem = ListItem.extend({
  content: "paragraph (paragraph | bulletList | orderedList)*",
});

/** La cita solo admite parrafos y listas (no titulos, imagenes ni otras citas). */
const SafeBlockquote = Blockquote.extend({
  content: "(paragraph | bulletList | orderedList)+",
});

/** Enlaces: solo los esquemas del contrato; sin autolink ni apertura al hacer clic dentro del editor. */
const SafeLink = Link.extend({
  addAttributes() {
    // El enlace de Tiptap trae un atributo `title` (nulo por defecto) que el contrato no admite: se quita para que
    // el JSON del editor tenga solo `href`, `target`, `rel` y `class`.
    const attributes = { ...(this.parent?.() ?? {}) } as Record<string, unknown>;
    delete attributes.title;
    return attributes;
  },
}).configure({
  openOnClick: false,
  autolink: false,
  linkOnPaste: false,
  protocols: [],
  isAllowedUri: (url) => normalizeLinkHref(url) !== null,
  HTMLAttributes: { rel: TIPTAP_LINK_REL, target: "_blank" },
});

export function buildEditorExtensions(hooks: BlogEditorHooks): Extensions {
  return [
    Document,
    Paragraph,
    Text,
    Heading.configure({ levels: [...TIPTAP_HEADING_LEVELS] }),
    BulletList,
    OrderedList,
    SafeListItem,
    SafeBlockquote,
    HardBreak,
    HorizontalRule,
    imageNode(hooks),
    listingCardNode(hooks),
    Bold,
    Italic,
    SafeLink,
    UndoRedo,
    Gapcursor,
  ];
}

/**
 * Datos que los nodos del editor leen al dibujarse (URL de la imagen, titulo de la publicacion). Los nodos se crean una
 * sola vez; esto permite cambiar los datos sin recrear el editor.
 */
export function createLiveHooks(initialCloudName: string | null) {
  let cloudName = initialCloudName;
  let titles = new Map<string, string>();
  const hooks: BlogEditorHooks = {
    imageUrl: (cloudinaryId) => deliveryUrl(cloudName, cloudinaryId, 640),
    listingTitle: (listingId) => titles.get(listingId) ?? null,
  };
  return {
    hooks,
    update(nextCloudName: string | null, nextTitles: ReadonlyMap<string, string>) {
      cloudName = nextCloudName;
      titles = new Map(nextTitles);
    },
  };
}
