import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ROUTES } from "@/config/routes";
import { ArrowLeftIcon } from "@/components/ui/icons";
import { getSessionView } from "@/lib/auth/session";
import { NoPermission } from "@/modules/management/shared/components/screen-states";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";
import { PersonForm } from "@/modules/management/people/components/person-form";
import { PEOPLE_MESSAGES } from "@/modules/management/people/messages";

export const metadata: Metadata = {
  title: "Nueva persona",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const Id = z.uuid();

/**
 * G2 · Alta de una persona. Con `?contacto=<id>` es «convertir contacto» (solo dueño y administrador): la API copia el
 * nombre, el email y el telefono del contacto y aca se pide el resto. El CBU solo lo cargan dueño y administrador.
 */
export default async function NewPersonPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = PEOPLE_MESSAGES.form;
  const session = await getSessionView();
  if (session === null) redirect(ROUTES.login);
  const { role } = session.profile;
  const canEditBank = role === "owner" || role === "admin";

  const raw = (await searchParams).contacto;
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  const contactId = Id.safeParse(candidate).success ? (candidate as string) : undefined;
  if (contactId !== undefined && !canEditBank) return <NoPermission />;

  return (
    <section className="space-y-4" aria-labelledby="titulo-persona-nueva">
      <p>
        <Link
          href={MANAGEMENT_ROUTES.people}
          className="inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-2"
        >
          <ArrowLeftIcon className="mr-1 inline size-4 align-text-bottom" />
          {PEOPLE_MESSAGES.detail.back}
        </Link>
      </p>
      <h1 id="titulo-persona-nueva" className="text-2xl font-bold md:text-3xl">
        {contactId ? t.fromContactTitle : t.newTitle}
      </h1>
      <div className="card p-4 md:p-6">
        {contactId ? (
          <PersonForm mode="contact" contactId={contactId} canEditBank={canEditBank} />
        ) : (
          <PersonForm mode="create" canEditBank={canEditBank} />
        )}
      </div>
    </section>
  );
}
