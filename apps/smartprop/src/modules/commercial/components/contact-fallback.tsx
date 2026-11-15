import { COMMERCIAL_CONTACT, mailtoUrl, whatsappUrl } from "../content/contact";

/** Otras vias de contacto. Siempre visibles: si el formulario falla, la persona no se queda sin salida. */
export function ContactFallback({ heading = "También podés escribirnos" }: { heading?: string }) {
  return (
    <section aria-labelledby="contact-fallback-title" className="space-y-3">
      <h2 id="contact-fallback-title" className="text-lg font-semibold">
        {heading}
      </h2>
      <ul className="space-y-2 text-sm">
        <li>
          <a
            href={whatsappUrl()}
            className="text-primary underline underline-offset-2"
            target="_blank"
            rel="noopener noreferrer"
          >
            Escribinos por WhatsApp
            <span className="sr-only"> (se abre en una pestaña nueva)</span>
          </a>
        </li>
        <li>
          <a href={mailtoUrl()} className="text-primary underline underline-offset-2">
            {COMMERCIAL_CONTACT.email}
          </a>
        </li>
        <li>
          <a
            href={`tel:${COMMERCIAL_CONTACT.phoneTel}`}
            className="text-primary underline underline-offset-2"
          >
            {COMMERCIAL_CONTACT.phoneDisplay}
          </a>
        </li>
      </ul>
    </section>
  );
}
