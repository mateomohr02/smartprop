import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { ArrowLeftIcon } from "@/components/ui/icons";
import { ROUTES, propertyPath } from "@/config/routes";
import { getSessionView } from "@/lib/auth/session";
import {
  FeatureUnavailable,
  LoadError,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { MANAGEMENT_ROUTES, managedPropertyPath } from "@/modules/management/shared/routes";
import { isFeatureOff } from "@/modules/management/shared/server/load";
import { OwnersEditor } from "@/modules/management/people/components/owners-editor";
import { PEOPLE_MESSAGES } from "@/modules/management/people/messages";
import {
  loadPropertyOwners,
  loadPropertySummary,
} from "@/modules/management/people/server/loaders";

export const metadata: Metadata = {
  title: "Titulares del inmueble",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const Id = z.uuid();

/**
 * G3 · Titulares de un inmueble con su porcentaje (suma exacta de 100 %). Dueño y administrador los editan; el agente
 * los ve. Un inmueble de otra inmobiliaria responde 404 desde la API y aca se muestra "no encontrado".
 */
export default async function PropertyOwnersPage({ params }: { params: Promise<{ id: string }> }) {
  const t = PEOPLE_MESSAGES.owners;
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const session = await getSessionView();
  if (session === null) redirect(ROUTES.login);
  const { role } = session.profile;
  const returnTo = managedPropertyPath(id);

  const [owners, property] = await Promise.all([
    loadPropertyOwners(id, returnTo),
    loadPropertySummary(id, returnTo),
  ]);
  if (!owners.ok) {
    if (owners.statusCode === 404) notFound();
    if (isFeatureOff(owners)) return <FeatureUnavailable />;
    if (owners.statusCode === 403) return <NoPermission />;
    return <LoadError href={returnTo} />;
  }
  if (!property.ok && property.statusCode === 404) notFound();

  const address = property.ok ? property.data.address : null;
  const subtitle = property.ok
    ? [property.data.propertyType.name, property.data.locality?.name].filter(Boolean).join(" · ")
    : "";
  // Una nueva lista (otro conjunto de titulares) reinicia el editor con los datos guardados.
  const editorKey = owners.data.owners.map((o) => `${o.person.id}:${o.shareBp}`).join("|");

  return (
    <article className="space-y-4" aria-labelledby="titulo-inmueble">
      <p>
        <Link
          href={MANAGEMENT_ROUTES.properties}
          className="inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-2"
        >
          <ArrowLeftIcon className="mr-1 inline size-4 align-text-bottom" />
          {t.back}
        </Link>
      </p>
      <header className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 id="titulo-inmueble" className="text-2xl font-bold break-words md:text-3xl">
            {address ?? t.title}
          </h1>
          {owners.data.owners.length === 0 ? (
            <Badge tone="warn">{PEOPLE_MESSAGES.properties.noOwners}</Badge>
          ) : null}
        </div>
        {subtitle ? <p className="text-sm text-muted-foreground">{subtitle}</p> : null}
        <p>
          <Link
            href={propertyPath(id)}
            className="inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-2"
          >
            {t.editProperty}
          </Link>
        </p>
      </header>
      <OwnersEditor
        key={editorKey}
        propertyId={id}
        owners={owners.data.owners}
        canEdit={role === "owner" || role === "admin"}
      />
    </article>
  );
}
