import Link from "next/link";

export interface FilterChip {
  label: string;
  href: string;
  active: boolean;
}

export interface FilterChipsProps {
  /** Nombre del grupo para lectores de pantalla (por ejemplo «Estado del ajuste»). */
  label: string;
  chips: readonly FilterChip[];
}

/**
 * Filtro de una sola opcion como enlaces (sin JavaScript: el filtro viaja en la URL). Usa la clase `chip` del panel (44 px
 * de alto en el movil) y se parte en varias lineas, asi nunca hay scroll horizontal. La opcion activa va con `aria-current`.
 */
export function FilterChips({ label, chips }: FilterChipsProps) {
  return (
    <nav aria-label={label}>
      <ul className="flex flex-wrap gap-2">
        {chips.map((chip) => (
          <li key={chip.label}>
            <Link href={chip.href} aria-current={chip.active ? "true" : undefined} className="chip">
              {chip.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
