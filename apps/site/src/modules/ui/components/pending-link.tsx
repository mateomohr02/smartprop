"use client";

import Link, { useLinkStatus } from "next/link";
import type { ComponentProps, ReactNode } from "react";

/**
 * Marca de "estoy navegando" dentro de un `<Link>`: `useLinkStatus` solo funciona en un hijo del enlace. Mientras la
 * navegacion espera la respuesta del servidor dibuja un indicador y avisa a lectores de pantalla. Sin esto, un
 * enlace a la MISMA ruta con otra query (lista / mapa) no daba ninguna senal hasta que llegaba la respuesta: en un
 * telefono real el visitante creia que el primer toque no habia hecho nada y tocaba de nuevo.
 */
function PendingMark({ label }: { label: string }) {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return (
    <>
      <span aria-hidden="true" data-pending="" className="sp-spinner" />
      <span role="status" className="sr-only">
        {label}
      </span>
    </>
  );
}

/** `Link` sin precarga (la ruta del listado es dinamica) que muestra su estado pendiente al instante. */
export function PendingLink({
  pendingLabel,
  children,
  ...props
}: Omit<ComponentProps<typeof Link>, "prefetch"> & { pendingLabel: string; children: ReactNode }) {
  return (
    <Link {...props} prefetch={false}>
      {children}
      <PendingMark label={pendingLabel} />
    </Link>
  );
}
