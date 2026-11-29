import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { getSessionView } from "@/lib/auth/session";
import { ImportWizard } from "@/modules/management/imports/components/import-wizard";
import { IMPORT_ROUTE, TEMPLATE_NOTICES, importHref } from "@/modules/management/imports/lib/paths";
import { IMPORT_MESSAGES } from "@/modules/management/imports/messages";
import { loadImportJob } from "@/modules/management/imports/server/loaders";
import {
  FeatureUnavailable,
  LoadError,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { isFeatureOff } from "@/modules/management/shared/server/load";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Importar desde una planilla",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

const Id = z.uuid();

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

/**
 * G14 · Importar desde una planilla (L20): plantilla, subida, vista previa con errores por fila, confirmacion y resultado.
 * Solo dueño y administrador: el agente ve la explicacion y la API responde 403 de todos modos (L20-19). El estado de la
 * importacion vive en la API: con `?importacion=<id>` la pantalla vuelve a la vista previa o al resultado al recargar.
 */
export default async function ImportPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const search = await searchParams;
  const session = await getSessionView();
  if ((session?.profile.role ?? "agent") === "agent") return <NoPermission />;

  const rawId = first(search.importacion);
  const importId = Id.safeParse(rawId).success ? rawId : null;
  const returnTo = importHref(importId ?? undefined);
  const notice = TEMPLATE_NOTICES.find((key) => key === first(search.aviso)) ?? null;

  const [panel, loaded] = await Promise.all([
    loadPanelSession(returnTo),
    importId ? loadImportJob(importId, returnTo) : Promise.resolve(null),
  ]);

  if (loaded && isFeatureOff(loaded)) return <FeatureUnavailable />;
  if (loaded && !loaded.ok && loaded.statusCode === 403) return <NoPermission />;
  const missing = loaded !== null && !loaded.ok && loaded.statusCode === 404;
  if (loaded && !loaded.ok && !missing) return <LoadError href={returnTo} />;

  const t = IMPORT_MESSAGES;
  return (
    <section className="space-y-4" aria-labelledby="titulo-importar">
      <div className="space-y-1">
        <h1 id="titulo-importar" className="text-2xl font-bold md:text-3xl">
          {t.title}
        </h1>
        <p className="max-w-prose text-sm text-muted-foreground">{t.intro}</p>
      </div>
      {notice ? (
        <Alert variant={notice === "plan" ? "info" : "error"}>{t.template.notices[notice]}</Alert>
      ) : null}
      {missing ? (
        <Alert variant="warning">
          {t.notFound}{" "}
          <Link href={IMPORT_ROUTE} className="font-medium underline underline-offset-2">
            {t.retryLoad}
          </Link>
        </Alert>
      ) : null}
      <ImportWizard
        key={loaded?.ok ? loaded.data.id : "nueva"}
        initialJob={loaded?.ok ? loaded.data : null}
        timeZone={sessionTimezone(panel)}
      />
    </section>
  );
}
