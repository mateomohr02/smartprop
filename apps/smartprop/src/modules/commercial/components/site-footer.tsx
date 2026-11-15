import { BRAND } from "../content/site";
import { COMMERCIAL_CONTACT, mailtoUrl } from "../content/contact";

export function SiteFooter() {
  return (
    <footer className="mt-16 border-t border-border bg-muted">
      <div className="mx-auto flex max-w-5xl flex-col gap-2 px-4 py-6 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
        <p>© {BRAND.company}. Todos los derechos reservados.</p>
        <p className="flex flex-wrap gap-x-4 gap-y-1">
          <a href={mailtoUrl()} className="underline underline-offset-2">
            {COMMERCIAL_CONTACT.email}
          </a>
          <a
            href={COMMERCIAL_CONTACT.instagramUrl}
            className="underline underline-offset-2"
            target="_blank"
            rel="noopener noreferrer"
          >
            Instagram {COMMERCIAL_CONTACT.instagramHandle}
            <span className="sr-only"> (se abre en una pestaña nueva)</span>
          </a>
        </p>
      </div>
    </footer>
  );
}
