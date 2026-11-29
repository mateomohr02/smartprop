import type { PersonDto, UserRole } from "@smartprop/shared";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { ArrowLeftIcon } from "@/components/ui/icons";
import { cn } from "@/lib/utils";
import { formatInstantDay } from "../../shared/lib/dates";
import {
  MANAGEMENT_ROUTES,
  leasesOfLesseePath,
  ownerStatementPath,
  personEditPath,
} from "../../shared/routes";
import { settlementsOfOwnerPath } from "../../settlements/lib/paths";
import { canSeeBank, displayName, personState } from "../lib/person";
import { DOCUMENT_TYPE_LABELS, KIND_LABELS, PEOPLE_MESSAGES, ROLE_LABELS } from "../messages";
import { ArchiveControl } from "./archive-control";
import { RevealCbu } from "./reveal-cbu";

export interface PersonDetailProps {
  person: PersonDto;
  role: UserRole;
  timeZone: string | undefined;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5 py-2 sm:grid-cols-[11rem_1fr] sm:gap-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm break-words">{children}</dd>
    </div>
  );
}

/**
 * Ficha de una persona (G2). El CBU y el alias solo existen en la respuesta para dueño y administrador: para el agente
 * la API no los manda y la ficha lo dice (no muestra «Sin cargar», que significaria que nadie los cargo).
 */
export function PersonDetail({ person, role, timeZone }: PersonDetailProps) {
  const t = PEOPLE_MESSAGES.detail;
  const f = t.fields;
  const state = personState(person);
  const canManage = role === "owner" || role === "admin";
  const editable = state !== "anonymized";
  return (
    <article className="space-y-4" aria-labelledby="titulo-persona">
      <p>
        <Link
          href={MANAGEMENT_ROUTES.people}
          className="inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-2"
        >
          <ArrowLeftIcon className="mr-1 inline size-4 align-text-bottom" />
          {t.back}
        </Link>
      </p>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 id="titulo-persona" className="text-2xl font-bold break-words md:text-3xl">
            {displayName(person.name)}
          </h1>
          {state === "archived" ? (
            <Badge tone="muted">{PEOPLE_MESSAGES.list.archived}</Badge>
          ) : null}
          {state === "anonymized" ? (
            <Badge tone="muted">{PEOPLE_MESSAGES.list.anonymized}</Badge>
          ) : null}
        </div>
        {editable ? (
          <div className="flex flex-wrap gap-2">
            <Link
              href={leasesOfLesseePath(person.id)}
              className={cn(buttonVariants({ variant: "outline" }))}
            >
              {t.leases}
            </Link>
            {canManage && person.roles.includes("owner") ? (
              <Link
                href={ownerStatementPath(person.id)}
                className={cn(buttonVariants({ variant: "outline" }))}
              >
                {t.statement}
              </Link>
            ) : null}
            {canManage && person.roles.includes("owner") ? (
              <Link
                href={settlementsOfOwnerPath(person.id)}
                className={cn(buttonVariants({ variant: "outline" }))}
              >
                {t.settlements}
              </Link>
            ) : null}
            <Link
              href={personEditPath(person.id)}
              className={cn(buttonVariants({ variant: "outline" }))}
            >
              {t.edit}
            </Link>
          </div>
        ) : null}
      </header>

      {state === "anonymized" ? <Alert variant="info">{t.anonymizedNote}</Alert> : null}
      {state === "archived" ? <Alert variant="warning">{t.archivedNote}</Alert> : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-labelledby="persona-datos" className="card p-4">
          <h2 id="persona-datos" className="font-semibold">
            {t.sections.data}
          </h2>
          <dl className="divide-y divide-border">
            <Row label={f.kind}>{KIND_LABELS[person.kind]}</Row>
            <Row label={f.roles}>
              <span className="flex flex-wrap gap-1">
                {person.roles.map((r) => (
                  <Badge key={r}>{ROLE_LABELS[r]}</Badge>
                ))}
              </span>
            </Row>
            <Row label={f.document}>
              {person.documentType && person.documentNumber
                ? `${DOCUMENT_TYPE_LABELS[person.documentType]} ${person.documentNumber}`
                : t.notLoaded}
            </Row>
            <Row label={f.address}>{person.address ?? t.notLoaded}</Row>
            <Row label={f.createdAt}>{formatInstantDay(person.createdAt, timeZone)}</Row>
            {person.archivedAt ? (
              <Row label={f.archivedAt}>{formatInstantDay(person.archivedAt, timeZone)}</Row>
            ) : null}
          </dl>
          {person.contactId ? (
            <p className="mt-2 text-xs text-muted-foreground">{t.fromContact}</p>
          ) : null}
        </section>

        <div className="space-y-4">
          <section aria-labelledby="persona-contacto" className="card p-4">
            <h2 id="persona-contacto" className="font-semibold">
              {t.sections.contact}
            </h2>
            <dl className="divide-y divide-border">
              <Row label={f.email}>{person.email ?? t.notLoaded}</Row>
              <Row label={f.phone}>{person.phone ?? t.notLoaded}</Row>
            </dl>
          </section>

          <section aria-labelledby="persona-banco" className="card p-4">
            <h2 id="persona-banco" className="font-semibold">
              {t.sections.bank}
            </h2>
            {canSeeBank(person) ? (
              <dl className="divide-y divide-border">
                <Row label={f.cbu}>{person.cbu ? <RevealCbu cbu={person.cbu} /> : t.notLoaded}</Row>
                <Row label={f.cbuAlias}>{person.cbuAlias ?? t.notLoaded}</Row>
              </dl>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">{t.cbuHiddenNote}</p>
            )}
          </section>
        </div>
      </div>

      {canManage && state !== "anonymized" ? (
        <ArchiveControl personId={person.id} archived={state === "archived"} />
      ) : null}
    </article>
  );
}
