"use client";

import type { JSONContent } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { buildEditorExtensions, createLiveHooks } from "../lib/editor-extensions";
import { MESSAGES } from "../messages";
import { EditorToolbar, type ToolbarMention } from "./editor-toolbar";
import { ImageDialog } from "./image-dialog";
import { LinkDialog } from "./link-dialog";
import "./rich-text-editor.css";

export interface RichTextEditorProps {
  /** Id del area editable (la etiqueta del campo apunta aca). */
  id: string;
  /** Documento inicial (JSON del editor). Despues de montar, el editor es la fuente de verdad. */
  value: unknown;
  /** Se llama con el JSON del editor en cada cambio: es lo que se envia (la API lo normaliza). */
  onChange: (doc: JSONContent) => void;
  invalid?: boolean;
  describedBy?: string | undefined;
  /** Nombre de la cuenta de Cloudinary para dibujar las imagenes ya subidas dentro del editor. */
  cloudName: string | null;
  /** Una subida nos dice el nombre de la cuenta: el formulario lo recuerda para la vista previa. */
  onCloudName: (cloudName: string) => void;
  /** Publicaciones mencionadas por la nota (las unicas con tarjeta permitida). */
  mentions: readonly ToolbarMention[];
}

/**
 * Editor de texto del blog (Tiptap) RESTRINGIDO a la lista blanca del contrato (ver `lib/editor-extensions.ts`).
 * Es el unico modulo que importa Tiptap: se carga de forma diferida (`rich-text-editor-lazy.tsx`) para no sumar su
 * peso al resto del panel. El valor que sale es el JSON del editor; nunca HTML.
 */
export default function RichTextEditor({
  id,
  value,
  onChange,
  invalid = false,
  describedBy,
  cloudName,
  onCloudName,
  mentions,
}: RichTextEditorProps) {
  // Los nodos del editor leen estos datos al dibujarse; se actualizan sin recrear el editor.
  const [live] = useState(() => createLiveHooks(cloudName));
  useEffect(() => {
    live.update(cloudName, new Map(mentions.map((mention) => [mention.id, mention.title])));
  });
  const [extensions] = useState(() => buildEditorExtensions(live.hooks));

  const editor = useEditor({
    extensions,
    content: value as JSONContent,
    // Next renderiza este componente en el servidor al navegar: el editor se crea recien en el navegador.
    immediatelyRender: false,
    editorProps: {
      attributes: {
        id,
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": MESSAGES.toolbar.editorLabel,
        ...(invalid ? { "aria-invalid": "true" } : {}),
        ...(describedBy ? { "aria-describedby": describedBy } : {}),
      },
    },
    onUpdate: ({ editor: instance }) => onChange(instance.getJSON()),
  });

  const [linkOpen, setLinkOpen] = useState(false);
  const [linkHref, setLinkHref] = useState("");
  const [imageOpen, setImageOpen] = useState(false);

  if (!editor) {
    return (
      <p
        role="status"
        className="rounded-md border border-border bg-surface p-3 text-sm text-muted-foreground"
      >
        {MESSAGES.editor.editorLoading}
      </p>
    );
  }

  return (
    <div
      className={cn(
        "blog-editor overflow-hidden rounded-md border bg-surface focus-within:ring-2 focus-within:ring-ring",
        invalid ? "border-err" : "border-border",
      )}
    >
      <EditorToolbar
        editor={editor}
        mentions={mentions}
        onLink={() => {
          setLinkHref((editor.getAttributes("link").href as string | undefined) ?? "");
          setLinkOpen(true);
        }}
        onImage={() => setImageOpen(true)}
      />
      <EditorContent editor={editor} />
      <LinkDialog
        open={linkOpen}
        initialHref={linkHref}
        onClose={() => {
          setLinkOpen(false);
          editor.commands.focus();
        }}
        onApply={(href) => {
          editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
          setLinkOpen(false);
        }}
      />
      <ImageDialog
        open={imageOpen}
        onClose={() => {
          setImageOpen(false);
          editor.commands.focus();
        }}
        onInserted={({ cloudinaryId, alt, cloudName: name }) => {
          onCloudName(name);
          // El nodo se dibuja ya mismo: necesita el nombre de la cuenta antes de que el formulario se actualice.
          live.update(name, new Map(mentions.map((mention) => [mention.id, mention.title])));
          editor
            .chain()
            .focus()
            .insertContent({ type: "image", attrs: { cloudinaryId, alt } })
            .run();
          setImageOpen(false);
        }}
      />
    </div>
  );
}
