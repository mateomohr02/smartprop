import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { ArrowLeftIcon } from "@/components/ui/icons";
import { ROUTES } from "@/config/routes";
import { getSessionView } from "@/lib/auth/session";
import {
  FeatureUnavailable,
  LoadError,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { personEditPath, personPath } from "@/modules/management/shared/routes";
import { isFeatureOff } from "@/modules/management/shared/server/load";
import { PersonForm } from "@/modules/management/people/components/person-form";
import { PEOPLE_MESSAGES } from "@/modules/management/people/messages";
import { loadPerson } from "@/modules/management/people/server/loaders";

export const metadata: Metadata = {
  title: "Editar persona",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const Id = z.uuid();

/**
 * G2 · Edicion de una persona. Una persona anonimizada no se edita (vuelve a la ficha). Para el agente el CBU y el alias
 * no se muestran ni viajan: la API los oculta en la lectura y responde 403 si llegaran en la escritura (SEC-38).
 */
export default async function EditPersonPage({ params }: { params: Promise<{ id: string }> }) {
  const t = PEOPLE_MESSAGES.form;
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const session = await getSessionView();
  if (session === null) redirect(ROUTES.login);
  const { role } = session.profile;
  const returnTo = personEditPath(id);

  const person = await loadPerson(id, returnTo);
  if (!person.ok) {
    if (person.statusCode === 404) notFound();
    if (isFeatureOff(person)) return <FeatureUnavailable />;
    if (person.statusCode === 403) return <NoPermission />;
    return <LoadError href={returnTo} />;
  }
  if (person.data.anonymizedAt !== null) redirect(personPath(id));

  return (
    <section className="space-y-4" aria-labelledby="titulo-persona-editar">
      <p>
        <Link
          href={personPath(id)}
          className="inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-2"
        >
          <ArrowLeftIcon className="mr-1 inline size-4 align-text-bottom" />
          {PEOPLE_MESSAGES.detail.backToDetail}
        </Link>
      </p>
      <h1 id="titulo-persona-editar" className="text-2xl font-bold md:text-3xl">
        {t.editTitle}
      </h1>
      <div className="card p-4 md:p-6">
        <PersonForm
          mode="edit"
          person={person.data}
          canEditBank={role === "owner" || role === "admin"}
        />
      </div>
    </section>
  );
}
