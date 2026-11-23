import Link from "next/link";
import { BRAND, COMMERCIAL_NAV, COMMERCIAL_PATHS } from "../content/site";
import { COMMERCIAL_CONTACT, mailtoUrl } from "../content/contact";
import { AgencyMark, BrandMark } from "./brand-mark";
import { Container } from "./container";

const linkClass =
  "inline-flex min-h-11 items-center text-[0.9375rem] text-[#dbe6ff] underline-offset-4 transition-colors hover:text-white hover:underline";

const headingClass = "mb-1 font-display text-sm font-bold text-white";

export function SiteFooter() {
  return (
    <footer className="on-dark bg-brand-950 text-[#dbe6ff]">
      <Container className="grid gap-10 py-14 md:grid-cols-[1.4fr_1fr_1fr]">
        <div className="space-y-3">
          <p className="flex items-center gap-2.5 font-display text-xl font-extrabold tracking-tight text-white">
            <BrandMark plate />
            {BRAND.name}
          </p>
          <p className="max-w-xs text-[0.9375rem]">
            El sitio web y el panel de gestión para tu inmobiliaria. Un producto de {BRAND.company}.
          </p>
        </div>
        <nav aria-label="Pie de página">
          <p className={headingClass}>Sitio</p>
          <ul>
            {COMMERCIAL_NAV.map((item) => (
              <li key={item.href}>
                <Link href={item.href} className={linkClass}>
                  {item.label}
                </Link>
              </li>
            ))}
            <li>
              <Link href={COMMERCIAL_PATHS.privacy} className={linkClass}>
                Política de privacidad
              </Link>
            </li>
          </ul>
        </nav>
        <div>
          <p className={headingClass}>Contacto</p>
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
      <div className="border-t border-white/15">
        <Container className="py-5 text-sm">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <AgencyMark plate size={20} />
            <span>Un producto de {BRAND.company}.</span>
            <span>© {BRAND.company}. Todos los derechos reservados.</span>
          </p>
        </Container>
      </div>
    </footer>
  );
}
