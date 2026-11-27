import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { ROUTES } from "@/config/routes";
import { getSessionView } from "@/lib/auth/session";
import {
  FeatureUnavailable,
  LoadError,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { personPath } from "@/modules/management/shared/routes";
import { isFeatureOff } from "@/modules/management/shared/server/load";
import { PersonDetail } from "@/modules/management/people/components/person-detail";
import { loadPerson } from "@/modules/management/people/server/loaders";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Persona",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const Id = z.uuid();

/**
 * G2 · Ficha de una persona. Un id que no es de esta inmobiliaria responde 404 desde la API y aca se muestra
 * "no encontrado" (nunca 403). El CBU solo llega para dueño y administrador.
 */
export default async function PersonPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const session = await getSessionView();
  if (session === null) redirect(ROUTES.login);
  const returnTo = personPath(id);

  const [person, panelSession] = await Promise.all([
    loadPerson(id, returnTo),
    loadPanelSession(returnTo),
  ]);
  if (!person.ok) {
    if (person.statusCode === 404) notFound();
    if (isFeatureOff(person)) return <FeatureUnavailable />;
    if (person.statusCode === 403) return <NoPermission />;
    return <LoadError href={returnTo} />;
  }
  return (
    <PersonDetail
      person={person.data}
      role={session.profile.role}
      timeZone={sessionTimezone(panelSession)}
    />
  );
}
