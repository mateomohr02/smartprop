import type { PersonSummaryDto } from "@smartprop/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { personPath } from "../../shared/routes";
import { displayName, maskedDocumentLabel, personState } from "../lib/person";
import { PEOPLE_MESSAGES, ROLE_LABELS } from "../messages";

const STATE_TONES = { active: "ok", archived: "muted", anonymized: "muted" } as const;

/**
 * Filas de G2. El documento y el CBU van enmascarados (`••••1234`): el valor completo solo esta en la ficha y solo lo
 * ven dueño y administrador (SEC-38). Para el agente la API no manda el CBU y la columna ni se dibuja.
 */
export function PeopleTable({ items }: { items: readonly PersonSummaryDto[] }) {
  const t = PEOPLE_MESSAGES.list;
  // El CBU es ausente (no `null`) para el agente: sin ese dato en ninguna fila, la columna no aporta nada.
  const showBank = items.some((person) => person.cbuMasked !== undefined);
  return (
    <div className="stack-wrap overflow-x-auto card">
      <table className="stack-table w-full min-w-[40rem] border-collapse text-left text-sm">
        <caption className="sr-only">{t.title}</caption>
        <thead className="text-xs font-medium text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.name}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.roles}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.document}
            </th>
            {showBank ? (
              <th scope="col" className="px-3 py-2 font-medium">
                {t.columns.cbu}
              </th>
            ) : null}
            <th scope="col" className="px-3 py-2 font-medium">
              {t.columns.status}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((person) => {
            const state = personState(person);
            return (
              <tr key={person.id} className="border-t border-border align-top">
                <th scope="row" className="px-3 py-3 font-normal">
                  <Link
                    href={personPath(person.id)}
                    className="inline-flex min-h-11 items-center font-medium break-words text-primary underline-offset-2 hover:underline"
                  >
                    {displayName(person.name)}
                  </Link>
                </th>
                <td className="px-3 py-3" data-label={t.columns.roles}>
                  <span className="flex flex-wrap justify-end gap-1 md:justify-start">
                    {person.roles.length === 0 ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      person.roles.map((role) => (
                        <Badge key={role} tone="neutral">
                          {ROLE_LABELS[role]}
                        </Badge>
                      ))
                    )}
                  </span>
                </td>
                <td className="px-3 py-3" data-label={t.columns.document}>
                  {person.documentType && person.documentNumberMasked
                    ? maskedDocumentLabel(person.documentType, person.documentNumberMasked)
                    : t.noDocument}
                </td>
                {showBank ? (
                  <td className="px-3 py-3" data-label={t.columns.cbu}>
                    {person.cbuMasked ?? t.noCbu}
                  </td>
                ) : null}
                <td className="px-3 py-3" data-label={t.columns.status}>
                  <Badge tone={STATE_TONES[state]}>{t[state]}</Badge>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
