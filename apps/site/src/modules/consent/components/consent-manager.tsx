"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { Messages } from "@/i18n/messages";
import { trackersToLoad, type Tracker } from "../lib/consent";
import {
  getConsentSnapshot,
  clearTrackerCookies,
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
export function ConsentManager({
  trackers: configured,
  labels,
}: {
  trackers: readonly Tracker[];
  labels: Messages["consent"];
}) {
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

  // Un rechazo pulsado antes de hidratar lo guarda el script del <head>: aca se borran las cookies de terceros de una
  // aceptacion anterior (idempotente).
  useEffect(() => {
    if (consent === "rejected") clearTrackerCookies();
  }, [consent]);

  if (consent !== "unset") return null;

  const button =
    "border-line bg-background hover:bg-surface min-h-11 flex-1 rounded-md border px-5 py-2 text-sm font-semibold transition-colors sm:flex-none";
  return (
    <section
      aria-labelledby="consent-title"
      data-consent-banner=""
      className="bg-surface text-foreground border-line fixed inset-x-0 bottom-0 z-50 border-t p-4 shadow-lg"
    >
      <div className="mx-auto flex max-w-5xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="text-sm">
          <h2 id="consent-title" className="font-semibold">
            {labels.title}
          </h2>
          <p className="text-muted mt-1">{labels.body}</p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            data-consent-choice="rejected"
            className={button}
            onClick={() => saveConsent("rejected")}
          >
            {labels.reject}
          </button>
          <button
            type="button"
            data-consent-choice="accepted"
            className={button}
            onClick={() => saveConsent("accepted")}
          >
            {labels.accept}
          </button>
        </div>
      </div>
    </section>
  );
}

/** Enlace del pie para cambiar la eleccion. Solo se renderiza si el tenant usa tracking de terceros. */
export function CookiePreferencesButton({ label }: { label: string }) {
  return (
    <button type="button" className="underline" onClick={resetConsent}>
      {label}
    </button>
  );
}
