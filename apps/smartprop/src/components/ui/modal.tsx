"use client";

import * as React from "react";

export interface ModalProps {
  open: boolean;
  title: string;
  children: React.ReactNode;
  /** Cierre pedido por Escape (o por el contenido). Mientras `busy` no se cierra. */
  onClose: () => void;
  busy?: boolean;
}

/**
 * Dialogo modal con `<dialog>` nativo para formularios: el navegador atrapa el foco, cierra con Escape y
 * marca el resto como inerte. El contenido solo existe mientras esta abierto (el formulario se reinicia al
 * reabrir). El foco inicial va al primer control del formulario; al cerrar vuelve a quien abrio.
 */
export function Modal({ open, title, children, onClose, busy = false }: ModalProps) {
  const ref = React.useRef<HTMLDialogElement>(null);
  const titleId = React.useId();

  React.useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    } else if (!open && dialog.open) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(32rem,calc(100vw-2rem))] overflow-y-auto rounded-lg border border-border bg-surface p-6 text-foreground shadow-xl backdrop:bg-black/50"
    >
      {open ? (
        <div className="space-y-3">
          <h2 id={titleId} className="text-lg font-semibold">
            {title}
          </h2>
          {children}
        </div>
      ) : null}
    </dialog>
  );
}
