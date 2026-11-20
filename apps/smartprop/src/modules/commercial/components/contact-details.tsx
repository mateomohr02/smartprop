import { COMMERCIAL_CONTACT, mailtoUrl } from "../content/contact";
import { Icon, type IconName } from "./icons";

const rowClass =
  "group inline-flex min-h-11 items-center gap-3 font-semibold text-brand-900 transition-colors hover:text-brand-700";

function Row({
  icon,
  label,
  children,
}: {
  icon: IconName;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <li className="flex items-center gap-4">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary-soft text-brand-700">
        <Icon name={icon} size={20} />
      </span>
      <div className="min-w-0">
        <p className="text-sm text-muted-foreground">{label}</p>
        {children}
      </div>
    </li>
  );
}

/** Telefono, email e Instagram de Smart Business (los del sitio actual y de la landing v2; unica fuente: `contact.ts`). */
export function ContactDetails() {
  return (
    <ul className="space-y-4">
      <Row icon="phone" label="Teléfono">
        <a href={`tel:${COMMERCIAL_CONTACT.phoneTel}`} className={rowClass}>
          {COMMERCIAL_CONTACT.phoneDisplay}
        </a>
      </Row>
      <Row icon="mail" label="Email">
        <a href={mailtoUrl()} className={`${rowClass} break-all`}>
          {COMMERCIAL_CONTACT.email}
        </a>
      </Row>
      <Row icon="instagram" label="Instagram">
        <a
          href={COMMERCIAL_CONTACT.instagramUrl}
          className={rowClass}
          target="_blank"
          rel="noopener noreferrer"
        >
          {COMMERCIAL_CONTACT.instagramHandle}
          <span className="sr-only"> (se abre en una pestaña nueva)</span>
        </a>
      </Row>
    </ul>
  );
}
