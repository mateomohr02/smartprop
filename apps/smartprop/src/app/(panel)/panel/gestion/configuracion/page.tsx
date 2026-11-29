import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { cn } from "@/lib/utils";
import {
  FeatureUnavailable,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";
import { updateSettingsAction } from "@/modules/management/settings/actions/settings.actions";
import { SettingsForm } from "@/modules/management/settings/components/settings-form";
import { SETTINGS_PATH } from "@/modules/management/settings/lib/paths";
import { MESSAGES } from "@/modules/management/settings/messages";
import { loadSettings } from "@/modules/management/settings/server/loaders";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { loadPanelSession } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Configuración de la gestión",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/**
 * G15 · Configuracion de la gestion. La leen dueño y admin; guarda solo el dueño (la API decide: el formulario de lectura para
 * el admin es solo orden de pantalla). Un agente recibe 403 y se explica.
 */
export default async function SettingsPage() {
  const t = MESSAGES;
  const [settings, panel] = await Promise.all([
    loadSettings(SETTINGS_PATH),
    loadPanelSession(SETTINGS_PATH),
  ]);

  if (!settings.ok && settings.code === "FEATURE_NOT_AVAILABLE") return <FeatureUnavailable />;
  if (!settings.ok && settings.statusCode === 403) return <NoPermission />;

  return (
    <section className="space-y-4" aria-labelledby="titulo-configuracion">
      <div className="space-y-1">
        <p className="text-sm">
          <Link
            href={MANAGEMENT_ROUTES.home}
            className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
          >
            {t.back}
          </Link>
        </p>
        <h1 id="titulo-configuracion" className="text-2xl font-bold md:text-3xl">
          {t.title}
        </h1>
        <p className="text-sm text-muted-foreground">{t.intro}</p>
      </div>
      {!settings.ok ? (
        <StateCard
          role="alert"
          tone="error"
          icon={<NavIcon name="alert" className="size-7" />}
          title={t.error.title}
          action={
            <Link href={SETTINGS_PATH} className={cn(buttonVariants())}>
              {t.error.retry}
            </Link>
          }
        >
          {t.error.text}
        </StateCard>
      ) : (
        <SettingsForm
          settings={settings.data}
          canEdit={panel?.role === "owner"}
          updateAction={updateSettingsAction}
        />
      )}
    </section>
  );
}
