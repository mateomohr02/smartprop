import { COMMERCIAL_CONTACT, mailtoUrl, whatsappUrl } from "../content/contact";
import { Icon, type IconName } from "./icons";

const linkClass =
  "inline-flex min-h-11 items-center gap-3 font-semibold text-brand-900 transition-colors hover:text-brand-700";

function Item({ icon, children }: { icon: IconName; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-3">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-brand-700">
        <Icon name={icon} size={19} />
      </span>
      {children}
    </li>
  );
}

/** Otras vias de contacto. Siempre visibles: si el formulario falla, la persona no se queda sin salida. */
export function ContactFallback({ heading = "También podés escribirnos" }: { heading?: string }) {
  return (
    <section aria-labelledby="contact-fallback-title" className="space-y-4">
      <h2
        id="contact-fallback-title"
        className="font-display text-xl font-bold tracking-[-0.015em]"
      >
        {heading}
      </h2>
      <ul className="space-y-2">
        <Item icon="chat">
          <a href={whatsappUrl()} className={linkClass} target="_blank" rel="noopener noreferrer">
            Escribinos por WhatsApp
            <span className="sr-only"> (se abre en una pestaña nueva)</span>
          </a>
        </Item>
        <Item icon="mail">
          <a href={mailtoUrl()} className={`${linkClass} break-all`}>
            {COMMERCIAL_CONTACT.email}
          </a>
        </Item>
        <Item icon="phone">
          <a href={`tel:${COMMERCIAL_CONTACT.phoneTel}`} className={linkClass}>
            {COMMERCIAL_CONTACT.phoneDisplay}
          </a>
        </Item>
      </ul>
    </section>
  );
}
