import { COMMERCIAL_CONTACT, mailtoUrl, whatsappUrl } from "../content/contact";

const linkClass =
  "inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline";

/** Otras vias de contacto. Siempre visibles: si el formulario falla, la persona no se queda sin salida. */
export function ContactFallback({ heading = "También podés escribirnos" }: { heading?: string }) {
  return (
    <section aria-labelledby="contact-fallback-title" className="space-y-3">
      <h2 id="contact-fallback-title" className="text-xl font-semibold">
        {heading}
      </h2>
      <ul className="divide-y divide-border border-y border-border">
        <li>
          <a href={whatsappUrl()} className={linkClass} target="_blank" rel="noopener noreferrer">
            Escribinos por WhatsApp
            <span className="sr-only"> (se abre en una pestaña nueva)</span>
          </a>
        </li>
        <li>
          <a href={mailtoUrl()} className={`${linkClass} break-all`}>
            {COMMERCIAL_CONTACT.email}
          </a>
        </li>
        <li>
          <a href={`tel:${COMMERCIAL_CONTACT.phoneTel}`} className={linkClass}>
            {COMMERCIAL_CONTACT.phoneDisplay}
          </a>
        </li>
      </ul>
    </section>
  );
}
