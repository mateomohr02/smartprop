"use client";

import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { useRef, useState } from "react";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { MESSAGES } from "../messages";

export interface ToolbarMention {
  id: string;
  title: string;
}

export interface EditorToolbarProps {
  editor: Editor;
  mentions: readonly ToolbarMention[];
  onLink: () => void;
  onImage: () => void;
  /** Controla por que dialogo o mensaje el foco vuelve al editor. */
  disabled?: boolean;
}

interface ToolbarItem {
  key: string;
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  run: () => void;
}

/**
 * Barra de formato. Solo ofrece lo que el contrato admite (negrita, cursiva, titulos 2 y 3, listas, cita, linea, salto,
 * enlace, imagen y tarjeta); no hay forma de pedir otro nodo desde aca. Patron "toolbar" de ARIA: una sola parada de
 * tabulador y flechas para moverse entre los botones.
 */
export function EditorToolbar({ editor, mentions, onLink, onImage, disabled }: EditorToolbarProps) {
  const t = MESSAGES.toolbar;
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      h2: e.isActive("heading", { level: 2 }),
      h3: e.isActive("heading", { level: 3 }),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      quote: e.isActive("blockquote"),
      link: e.isActive("link"),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const group = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const chain = () => editor.chain().focus();

  const items: ToolbarItem[] = [
    { key: "bold", label: t.bold, pressed: state.bold, run: () => chain().toggleBold().run() },
    {
      key: "italic",
      label: t.italic,
      pressed: state.italic,
      run: () => chain().toggleItalic().run(),
    },
    {
      key: "h2",
      label: t.heading2,
      pressed: state.h2,
      run: () => chain().toggleHeading({ level: 2 }).run(),
    },
    {
      key: "h3",
      label: t.heading3,
      pressed: state.h3,
      run: () => chain().toggleHeading({ level: 3 }).run(),
    },
    {
      key: "bullet",
      label: t.bulletList,
      pressed: state.bullet,
      run: () => chain().toggleBulletList().run(),
    },
    {
      key: "ordered",
      label: t.orderedList,
      pressed: state.ordered,
      run: () => chain().toggleOrderedList().run(),
    },
    {
      key: "quote",
      label: t.blockquote,
      pressed: state.quote,
      run: () => chain().toggleBlockquote().run(),
    },
    { key: "hr", label: t.horizontalRule, run: () => chain().setHorizontalRule().run() },
    { key: "br", label: t.hardBreak, run: () => chain().setHardBreak().run() },
    { key: "link", label: t.link, pressed: state.link, run: onLink },
    {
      key: "unlink",
      label: t.unlink,
      disabled: !state.link,
      run: () => chain().extendMarkRange("link").unsetLink().run(),
    },
    { key: "image", label: t.image, run: onImage },
    { key: "undo", label: t.undo, disabled: !state.canUndo, run: () => chain().undo().run() },
    { key: "redo", label: t.redo, disabled: !state.canRedo, run: () => chain().redo().run() },
  ];

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const buttons = Array.from(group.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    const enabled = buttons.filter((button) => !button.disabled);
    const index = enabled.indexOf(document.activeElement as HTMLButtonElement);
    if (index === -1) return;
    let next = index;
    if (event.key === "ArrowRight") next = (index + 1) % enabled.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + enabled.length) % enabled.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = enabled.length - 1;
    else return;
    event.preventDefault();
    const target = enabled[next];
    if (!target) return;
    setCurrent(buttons.indexOf(target));
    target.focus();
  }

  return (
    <div className="flex flex-wrap items-center gap-1 border-b border-border bg-muted p-1.5">
      <div
        ref={group}
        role="toolbar"
        aria-label={t.label}
        onKeyDown={onKeyDown}
        className="flex flex-wrap gap-1"
      >
        {items.map((item, index) => (
          <button
            key={item.key}
            type="button"
            // `mousedown` no le saca el foco ni la seleccion al editor.
            onMouseDown={(event) => event.preventDefault()}
            onClick={item.run}
            onFocus={() => setCurrent(index)}
            tabIndex={index === current ? 0 : -1}
            aria-pressed={item.pressed === undefined ? undefined : item.pressed}
            disabled={disabled || item.disabled}
            className={cn(
              "min-h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground disabled:opacity-50",
              item.pressed && "border-primary bg-surface font-semibold",
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      <Select
        aria-label={t.card}
        value=""
        disabled={disabled || mentions.length === 0}
        onChange={(event) => {
          const listingId = event.target.value;
          if (listingId === "") return;
          chain().insertContent({ type: "listingCard", attrs: { listingId } }).run();
        }}
        className="h-9 w-auto max-w-56 text-sm"
      >
        <option value="">{t.card}</option>
        {mentions.map((mention) => (
          <option key={mention.id} value={mention.id}>
            {MESSAGES.editor.mentionInsert(mention.title)}
          </option>
        ))}
      </Select>
    </div>
  );
}
