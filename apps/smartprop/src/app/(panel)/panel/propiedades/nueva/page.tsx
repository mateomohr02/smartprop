import type { Metadata } from "next";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { ROUTES } from "@/config/routes";
import { getSessionView } from "@/lib/auth/session";
import { PropertyWizard } from "@/modules/property/components/property-wizard";
import { MESSAGES } from "@/modules/property/messages";
import { loadAgents, loadCatalogs } from "@/modules/property/server/loaders";

export const metadata: Metadata = {
  title: "Nueva propiedad",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/** P3 · Alta de una propiedad (paso 1 de 3). El inmueble se crea al guardar el primer paso. */
export default async function NewPropertyPage() {
  const session = await getSessionView();
  const role = session?.profile.role ?? "agent";
  const [catalogs, agents] = await Promise.all([
    loadCatalogs(ROUTES.propertyNew),
    loadAgents(role, ROUTES.propertyNew),
  ]);

  if (!catalogs.ok) {
    return (
      <Alert variant="error" className="space-y-2">
        <p className="font-medium">{MESSAGES.list.errorTitle}</p>
        <p>{MESSAGES.list.errorText}</p>
        <Link href={ROUTES.propertyNew} className="font-medium underline underline-offset-2">
          {MESSAGES.list.retry}
        </Link>
      </Alert>
    );
  }

  return (
    <PropertyWizard
      role={role}
      catalogs={catalogs.data}
      agents={agents}
      property={null}
      listing={null}
      initialStep={1}
    />
  );
}
