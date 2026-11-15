"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

export interface BlockedGateProps {
  /** El panel esta bloqueado por falta de pago (`isPanelBlocked`). */
  blocked: boolean;
  /** Unica ruta (sin basePath) que sigue disponible con el panel bloqueado: la de pago. */
  allowedPath: string;
  /** Lo que se muestra en lugar de cualquier otra pantalla (la pantalla de pago bloqueado). */
  fallback: ReactNode;
  children: ReactNode;
}

/**
 * Con el panel bloqueado (D11) deja pasar SOLO la pantalla de pago y muestra `fallback` en cualquier otra ruta.
 * No es el control de permisos: la API responde 403 `SUBSCRIPTION_BLOCKED` a todo salvo a `/billing/*`.
 */
export function BlockedGate({ blocked, allowedPath, fallback, children }: BlockedGateProps) {
  const pathname = usePathname();
  if (!blocked) return children;
  return pathname === allowedPath ? children : fallback;
}
