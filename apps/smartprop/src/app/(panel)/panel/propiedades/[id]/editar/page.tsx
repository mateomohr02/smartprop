import { LISTING_OPERATIONS, type ListingOperation } from "@smartprop/shared";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { ROUTES, propertyEditPath } from "@/config/routes";
import { getSessionView } from "@/lib/auth/session";
import { PropertyWizard } from "@/modules/property/components/property-wizard";
import type { WizardStep } from "@/modules/property/lib/publish-errors";
import { MESSAGES } from "@/modules/property/messages";
import {
  loadAgents,
  loadCatalogs,
  loadListing,
  loadProperty,
} from "@/modules/property/server/loaders";

export const metadata: Metadata = {
  title: "Editar propiedad",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

const Id = z.uuid();
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * P3 · Edicion de un inmueble y de una de sus publicaciones. `?publicacion=<id>` elige la publicacion (o `nueva`
 * con `?operacion=` para sumar otra); sin eso se abre la primera abierta. `?paso=` abre un paso. Un id que no es
 * de este tenant responde 404 desde la API y aca se muestra la pagina "no encontrado".
 */
export default async function EditPropertyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const query = await searchParams;
  const returnTo = propertyEditPath(id, {
    ...(one(query.publicacion) ? { listing: one(query.publicacion) as string } : {}),
  });

  const session = await getSessionView();
  const role = session?.profile.role ?? "agent";
  const [property, catalogs, agents] = await Promise.all([
    loadProperty(id, returnTo),
    loadCatalogs(returnTo),
    loadAgents(role, returnTo),
  ]);
  if (!property.ok && property.statusCode === 404) notFound();
  if (!property.ok || !catalogs.ok) {
    return (
      <Alert variant="error" className="space-y-2">
        <p className="font-medium">{MESSAGES.list.errorTitle}</p>
        <p>{MESSAGES.list.errorText}</p>
        <Link href={returnTo} className="font-medium underline underline-offset-2">
          {MESSAGES.list.retry}
        </Link>
        <p>
          <Link href={ROUTES.properties} className="underline underline-offset-2">
            Volver a propiedades
          </Link>
        </p>
      </Alert>
    );
  }

  const requested = one(query.publicacion);
  const summaries = property.data.listings;
  const chosen =
    requested === "nueva"
      ? null
      : (summaries.find((listing) => listing.id === requested) ??
        summaries.find((listing) => listing.status !== "closed") ??
        summaries[0] ??
        null);
  const listing = chosen ? await loadListing(chosen.id, returnTo) : null;
  if (listing && !listing.ok && listing.statusCode === 404) notFound();

  const operation = one(query.operacion);
  const newOperation = (LISTING_OPERATIONS as readonly string[]).includes(operation ?? "")
    ? (operation as ListingOperation)
    : undefined;
  const stepParam = Number(one(query.paso));
  const initialStep: WizardStep = stepParam === 2 || stepParam === 3 ? stepParam : 1;

  return (
    <PropertyWizard
      // Cambiar de publicacion monta un editor nuevo con sus propios datos.
      key={`${id}:${chosen?.id ?? `nueva-${newOperation ?? ""}`}`}
      role={role}
      catalogs={catalogs.data}
      agents={agents}
      property={property.data}
      listing={listing?.ok ? listing.data : null}
      newOperation={newOperation}
      initialStep={chosen === null && requested === "nueva" ? 2 : initialStep}
    />
  );
}
