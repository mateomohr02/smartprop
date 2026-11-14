"use client";

import { useTranslations } from "next-intl";
import { useEffect, useSyncExternalStore } from "react";
import { trackersToLoad, type Tracker } from "../lib/consent";
import {
  getConsentSnapshot,
  getServerConsentSnapshot,
  resetConsent,
  saveConsent,
  subscribeConsent,
} from "../lib/consent-store";
import { loadTrackers, type TrackerDocument, type TrackerWindow } from "../lib/trackers";

function useConsent() {
  return useSyncExternalStore(subscribeConsent, getConsentSnapshot, getServerConsentSnapshot);
}

/**
 * Banner de cookies (RT-07) y cargador de GA4/GTM/Pixel. El layout lo monta SOLO si el tenant activa alguno
 * (`requiresCookieConsent`); sin eso este componente no existe en la pagina. Antes de aceptar no se carga
 * ningun script de terceros. Aceptar y rechazar tienen el mismo peso visual.
 *
 * El banner viene en el HTML del servidor (no depende de hidratar: de ahi sale el LCP); el CSS lo oculta si la
 * cookie ya tiene una eleccion (ver `CONSENT_EARLY_SCRIPT`). `trackers` son los ids ya validados en el servidor.
 */
export function ConsentManager({ trackers: configured }: { trackers: readonly Tracker[] }) {
  const t = useTranslations("consent");
  const consent = useConsent();

  useEffect(() => {
    const trackers = trackersToLoad(configured, consent);
    if (trackers.length === 0) return;
    loadTrackers(
      trackers,
      document as unknown as TrackerDocument,
      window as unknown as TrackerWindow,
    );
  }, [configured, consent]);

  if (consent !== "unset") return null;

  const button =
    "min-h-11 flex-1 rounded-md border border-foreground px-4 py-2 text-sm font-semibold sm:flex-none";
  return (
    <section
      aria-labelledby="consent-title"
      data-consent-banner=""
      className="bg-surface text-foreground border-foreground/20 fixed inset-x-0 bottom-0 z-50 border-t p-4 shadow-lg"
    >
      <div className="mx-auto flex max-w-5xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="text-sm">
          <h2 id="consent-title" className="font-semibold">
            {t("title")}
          </h2>
          <p className="mt-1">{t("body")}</p>
        </div>
        <div className="flex gap-2">
          <button type="button" className={button} onClick={() => saveConsent("rejected")}>
            {t("reject")}
          </button>
          <button type="button" className={button} onClick={() => saveConsent("accepted")}>
            {t("accept")}
          </button>
        </div>
      </div>
    </section>
  );
}

/** Enlace del pie para cambiar la eleccion. Solo se renderiza si el tenant usa tracking de terceros. */
export function CookiePreferencesButton() {
  const t = useTranslations("consent");
  return (
    <button type="button" className="underline" onClick={resetConsent}>
      {t("preferences")}
    </button>
  );
}
