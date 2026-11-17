"use client";

import dynamic from "next/dynamic";
import { MESSAGES } from "../messages";

/**
 * Carga diferida del editor: Tiptap y ProseMirror viajan en su propio chunk y solo se descargan al abrir una nota
 * (no se suman al bundle de la lista, las metricas ni el resto del panel). Sin render en el servidor: el editor
 * necesita el DOM. Mientras carga se anuncia el estado.
 */
export const RichTextEditor = dynamic(() => import("./rich-text-editor"), {
  ssr: false,
  loading: () => (
    <p
      role="status"
      className="rounded-md border border-border bg-surface p-3 text-sm text-muted-foreground"
    >
      {MESSAGES.editor.editorLoading}
    </p>
  ),
});
