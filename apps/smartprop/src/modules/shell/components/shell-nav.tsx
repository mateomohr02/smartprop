"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import type { NavItem } from "../nav";

export interface ShellNavProps {
  label: string;
  items: readonly NavItem[];
  /** Solo estas rutas quedan activas (panel bloqueado por falta de pago). */
  onlyHref?: string;
}

/** Navegacion del shell: lista de datos. Lo que aun no existe o esta bloqueado se muestra deshabilitado. */
export function ShellNav({ label, items, onlyHref }: ShellNavProps) {
  const pathname = usePathname();
  return (
    <nav aria-label={label}>
      <ul className="flex flex-wrap gap-1 md:flex-col">
        {items.map((item) => {
          const enabled =
            item.href !== undefined && (onlyHref === undefined || item.href === onlyHref);
          const active =
            enabled &&
            (pathname === item.href ||
              (item.activePrefixes ?? []).some(
                (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
              ));
          const base = "block rounded-md px-3 py-2 text-sm";
          return (
            <li key={`${item.label}-${item.screen}`}>
              {enabled ? (
                <Link
                  href={item.href as string}
                  aria-current={active ? "page" : undefined}
                  className={cn(base, "hover:bg-muted", active && "bg-muted font-semibold")}
                >
                  {item.label}
                </Link>
              ) : (
                <span aria-disabled="true" className={cn(base, "text-muted-foreground")}>
                  {item.label}
                  <span className="ml-2 text-xs">Próximamente</span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
