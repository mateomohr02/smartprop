import Link from "next/link";
import { BRAND, COMMERCIAL_NAV } from "../content/site";
import { COMMERCIAL_CONTACT, mailtoUrl } from "../content/contact";
import { BrandMark } from "./brand-mark";
import { Container } from "./container";

const linkClass =
  "inline-flex min-h-11 items-center text-[0.9375rem] text-sidebar-foreground underline-offset-4 hover:underline";

export function SiteFooter() {
  return (
    <footer className="on-dark bg-sidebar text-sidebar-foreground">
      <Container className="grid gap-10 py-14 md:grid-cols-[1.4fr_1fr_1fr]">
        <div className="space-y-3">
          <p className="flex items-center gap-2.5 text-lg font-semibold tracking-tight text-white">
            <BrandMark tone="blanco" />
            {BRAND.name}
          </p>
          <p className="max-w-xs text-[0.9375rem] text-sidebar-muted">
            El sitio web y el panel de gestión para tu inmobiliaria. Un producto de {BRAND.company}.
          </p>
        </div>
        <nav aria-label="Pie de página">
          <p className="mb-1 text-xs font-medium uppercase tracking-wider text-sidebar-muted">
            Sitio
          </p>
          <ul>
            {COMMERCIAL_NAV.map((item) => (
              <li key={item.href}>
                <Link href={item.href} className={linkClass}>
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div>
          <p className="mb-1 text-xs font-medium uppercase tracking-wider text-sidebar-muted">
            Contacto
          </p>
          <ul>
            <li>
              <a href={mailtoUrl()} className={`${linkClass} break-all`}>
                {COMMERCIAL_CONTACT.email}
              </a>
            </li>
            <li>
              <a
                href={COMMERCIAL_CONTACT.instagramUrl}
                className={linkClass}
                target="_blank"
                rel="noopener noreferrer"
              >
                Instagram {COMMERCIAL_CONTACT.instagramHandle}
                <span className="sr-only"> (se abre en una pestaña nueva)</span>
              </a>
            </li>
          </ul>
        </div>
      </Container>
      <div className="border-t border-sidebar-border">
        <Container className="py-5 text-sm text-sidebar-muted">
          <p>© {BRAND.company}. Todos los derechos reservados.</p>
        </Container>
      </div>
    </footer>
  );
}
