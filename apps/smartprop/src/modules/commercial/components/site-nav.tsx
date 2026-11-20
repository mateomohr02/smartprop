"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Icon } from "./icons";
import { pill } from "./pill";

export interface SiteNavProps {
  items: readonly { href: string; label: string }[];
  login: { href: string; label: string };
  cta: { href: string; label: string };
}

const linkClass =
  "inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-4 text-[0.9375rem] font-medium text-muted-foreground transition-colors hover:text-brand-700 aria-[current=page]:font-semibold aria-[current=page]:text-brand-900";

/**
 * Navegacion del sitio comercial. En movil el menu se abre con un boton (estado local, sin storage) que informa su
 * estado con `aria-expanded`; Escape lo cierra y devuelve el foco al boton. Desde 1024 px los enlaces van en linea.
 */
export function SiteNav({ items, login, cta }: SiteNavProps) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  const current = (href: string) => (pathname === href ? ("page" as const) : undefined);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <nav aria-label="Principal" className="lg:flex lg:flex-1 lg:justify-center">
        <ul
          id="menu-principal"
          className={cn(
            "absolute inset-x-0 top-full flex-col gap-1 bg-white px-5 pb-6 pt-3 shadow-raised sm:px-8 lg:static lg:flex lg:flex-row lg:gap-1 lg:bg-transparent lg:p-0 lg:shadow-none",
            open ? "flex" : "hidden",
          )}
        >
          {items.map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={current(item.href)}
                className={cn(linkClass, "w-full lg:w-auto")}
                onClick={() => setOpen(false)}
              >
                {item.label}
              </Link>
            </li>
          ))}
          <li className="mt-3 border-t border-border pt-4 lg:hidden">
            <Link
              href={login.href}
              className={pill({ variant: "ghost", block: true })}
              onClick={() => setOpen(false)}
            >
              {login.label}
            </Link>
          </li>
          <li className="lg:hidden">
            <Link
              href={cta.href}
              className={pill({ variant: "metal", block: true })}
              onClick={() => setOpen(false)}
            >
              {cta.label}
            </Link>
          </li>
        </ul>
      </nav>

      <div className="hidden items-center gap-2 lg:flex">
        <Link href={login.href} className={linkClass}>
          {login.label}
        </Link>
        <Link href={cta.href} className={pill({ variant: "ghost", size: "sm" })}>
          {cta.label}
        </Link>
      </div>

      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls="menu-principal"
        onClick={() => setOpen((value) => !value)}
        className="-mr-2 inline-flex size-11 items-center justify-center rounded-full text-brand-900 transition-colors hover:bg-brand-50 lg:hidden"
      >
        <span className="sr-only">{open ? "Cerrar menú" : "Abrir menú"}</span>
        <Icon name={open ? "close" : "menu"} size={24} />
      </button>
    </>
  );
}
