"use client";

import type { ContactFormState } from "@smartprop/shared/leads";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { fillMessage } from "@/i18n/fill-message";
import { track } from "@/modules/metrics/lib/emit";
import { readEntrySignals } from "@/modules/metrics/lib/entry-signals";
import {
  buildInquiryPayload,
  fieldsFromErrors,
  retryMinutes,
  validateInquiry,
  type InquiryField,
} from "../lib/form";
import { submitInquiry } from "../lib/submit";
import { createTurnstileController, type TurnstileController } from "../lib/turnstile";

/** Textos ya traducidos en el servidor (el navegador no carga next-intl, BUG-M4-05-1). */
export interface InquiryFormLabels {
  name: string;
  email: string;
  phone: string;
  message: string;
  defaultMessage: string;
  consent: string;
  privacyLink: string;
  submit: string;
  sending: string;
  protectedBy: string;
  successTitle: string;
  successWithEmail: string;
  successNoEmail: string;
  errorName: string;
  errorContact: string;
  errorPhone: string;
  errorMessage: string;
  errorConsent: string;
  errorCaptcha: string;
  errorGeneral: string;
  unavailable: string;
  /** Lleva el marcador `{minutes}`. */
  limited: string;
  limitedNoTime: string;
}

export interface InquiryFormProps {
  labels: InquiryFormLabels;
  locale: string;
  /** Publicacion por la que se consulta; sin ella es una consulta general. */
  listingId?: string | undefined;
  /** `TenantSite.legal.privacy.version`: la version del texto que el visitante ve y acepta (D6). */
  consentTextVersion: number;
  privacyHref: string;
  /** Clave de SITIO de Turnstile (publica). */
  turnstileSiteKey: string;
}

const ERROR_TEXT: Record<InquiryField, keyof InquiryFormLabels> = {
  name: "errorName",
  email: "errorContact",
  phone: "errorPhone",
  message: "errorMessage",
  consent: "errorConsent",
  captcha: "errorCaptcha",
  general: "errorGeneral",
};

const CONTROL = "sp-control";
// Error legible sobre cualquier tema: caja propia con colores fijos (no dependen de los del tenant).
const ERROR_BOX =
  "rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-900";

/**
 * Formulario de consulta del detalle (S3, L03). Cinco estados de `ContactFormState` de shared: `idle`, `sending`
 * (boton deshabilitado y `aria-busy`), `success`, `error` (validacion por campo, o API caida con el respaldo de
 * WhatsApp y telefono que ya muestra el panel) y `rate_limited` (429).
 *  - Honeypot `website` (campo oculto): lo llena un bot, no una persona.
 *  - Turnstile se descarga al primer toque del formulario (o al enviar) y corre al enviar.
 *  - Envia a `/api/leads` del propio sitio, que firma y reenvia a la API: el navegador no decide el tenant.
 *  - Sin storage ni cookies: los valores viven en el DOM del formulario; la atribucion sale de la URL y el
 *    referrer de la carga actual.
 *  - La validacion de campos es nativa (el servidor valida con el schema compartido): sin Zod en el navegador.
 */
export function InquiryForm({
  labels,
  locale,
  listingId,
  consentTextVersion,
  privacyHref,
  turnstileSiteKey,
}: InquiryFormProps) {
  const uid = useId();
  const [state, setState] = useState<ContactFormState>({ status: "idle" });
  const [invalid, setInvalid] = useState<InquiryField[]>([]);
  const [withEmail, setWithEmail] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const widgetRef = useRef<HTMLDivElement>(null);
  const doneRef = useRef<HTMLDivElement>(null);
  const controller = useRef<TurnstileController | null>(null);

  const turnstile = (): TurnstileController => {
    if (!controller.current && widgetRef.current) {
      controller.current = createTurnstileController(widgetRef.current, turnstileSiteKey);
    }
    if (!controller.current) throw new Error("turnstile");
    return controller.current;
  };

  useEffect(() => () => controller.current?.dispose(), []);
  useEffect(() => {
    if (state.status === "success") doneRef.current?.focus();
  }, [state.status]);

  /** Primer toque: recien ahora se descarga el script de Cloudflare. */
  const warmUp = () => {
    try {
      void turnstile()
        .prepare()
        .catch(() => undefined);
    } catch {
      // sin contenedor todavia
    }
  };

  const focusField = (field: InquiryField | undefined) => {
    if (!field || field === "general" || field === "captcha") return;
    formRef.current?.querySelector<HTMLElement>(`[name="${field}"]`)?.focus();
  };

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state.status === "sending" || state.status === "success") return;
    const data = new FormData(event.currentTarget);
    const text = (key: string) =>
      typeof data.get(key) === "string" ? (data.get(key) as string) : "";
    const values = {
      name: text("name"),
      email: text("email"),
      phone: text("phone"),
      message: text("message"),
      consent: data.get("consent") === "on",
    };

    const problems = validateInquiry(values);
    if (problems.length > 0) {
      setInvalid(problems);
      setState({ status: "error", reason: "validation", fieldErrors: [] });
      focusField(problems[0]);
      return;
    }

    setInvalid([]);
    setState({ status: "sending" });
    let token: string;
    try {
      token = await turnstile().getToken();
    } catch {
      // El control de seguridad no cargo o no respondio: el visitante tiene el respaldo de WhatsApp y telefono.
      setState({ status: "error", reason: "unavailable" });
      return;
    }

    const attribution = readEntrySignals({
      search: location.search,
      referrer: document.referrer,
      hostname: location.hostname,
    });
    const result = await submitInquiry(
      buildInquiryPayload(values, {
        locale,
        listingId,
        consentTextVersion,
        turnstileToken: token,
        honeypot: text("website"),
        ...(attribution ? { attribution } : {}),
      }),
    );
    setState(result);
    if (result.status === "success") {
      setWithEmail(values.email.trim() !== "");
      track({ type: "lead_submit", listingId });
    } else if (result.status === "error" && result.reason === "validation") {
      const fields = fieldsFromErrors(result.fieldErrors);
      const shown = fields.length > 0 ? fields : (["general"] as InquiryField[]);
      setInvalid(shown);
      focusField(shown[0]);
    }
  }

  if (state.status === "success") {
    return (
      <div
        ref={doneRef}
        role="status"
        tabIndex={-1}
        className="bg-primary-soft text-foreground border-line rounded-lg border p-4 outline-none"
      >
        <p className="font-bold">{labels.successTitle}</p>
        <p className="text-muted mt-1 text-sm">
          {withEmail ? labels.successWithEmail : labels.successNoEmail}
        </p>
      </div>
    );
  }

  const sending = state.status === "sending";
  const has = (field: InquiryField) => invalid.includes(field);
  const fieldProps = (field: InquiryField) => ({
    "aria-invalid": has(field) ? (true as const) : undefined,
    "aria-describedby": has(field) ? `${uid}-${field}-error` : undefined,
  });
  const error = (field: InquiryField) =>
    has(field) ? (
      <p id={`${uid}-${field}-error`} className={`${ERROR_BOX} mt-1`}>
        {labels[ERROR_TEXT[field]]}
      </p>
    ) : null;
  const limitedMinutes =
    state.status === "rate_limited" ? retryMinutes(state.retryAfterSeconds) : null;

  return (
    <form
      ref={formRef}
      noValidate
      aria-busy={sending}
      onSubmit={(event) => void onSubmit(event)}
      onFocus={warmUp}
      onPointerDown={warmUp}
      className="space-y-4"
    >
      <div>
        <label htmlFor={`${uid}-name`} className="mb-1.5 block text-sm font-semibold">
          {labels.name}
        </label>
        <input
          id={`${uid}-name`}
          name="name"
          type="text"
          autoComplete="name"
          maxLength={120}
          aria-required="true"
          className={CONTROL}
          {...fieldProps("name")}
        />
        {error("name")}
      </div>
      <div>
        <label htmlFor={`${uid}-email`} className="mb-1.5 block text-sm font-semibold">
          {labels.email}
        </label>
        <input
          id={`${uid}-email`}
          name="email"
          type="email"
          autoComplete="email"
          maxLength={254}
          className={CONTROL}
          {...fieldProps("email")}
        />
        {error("email")}
      </div>
      <div>
        <label htmlFor={`${uid}-phone`} className="mb-1.5 block text-sm font-semibold">
          {labels.phone}
        </label>
        <input
          id={`${uid}-phone`}
          name="phone"
          type="tel"
          autoComplete="tel"
          maxLength={40}
          className={CONTROL}
          {...fieldProps("phone")}
        />
        {error("phone")}
      </div>
      <div>
        <label htmlFor={`${uid}-message`} className="mb-1.5 block text-sm font-semibold">
          {labels.message}
        </label>
        <textarea
          id={`${uid}-message`}
          name="message"
          rows={3}
          maxLength={5000}
          defaultValue={labels.defaultMessage}
          className={`${CONTROL} py-2`}
          {...fieldProps("message")}
        />
        {error("message")}
      </div>
      <div>
        <div className="flex items-start gap-2">
          <input
            id={`${uid}-consent`}
            name="consent"
            type="checkbox"
            className="mt-1 h-5 w-5 shrink-0"
            aria-required="true"
            {...fieldProps("consent")}
          />
          <label htmlFor={`${uid}-consent`} className="text-sm">
            {labels.consent}{" "}
            <a
              href={privacyHref}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline underline-offset-2"
            >
              {labels.privacyLink}
            </a>
          </label>
        </div>
        {error("consent")}
      </div>

      {/* Honeypot: un humano no lo ve ni llega con el teclado; un bot lo completa y la API simula el exito. */}
      <div aria-hidden="true" className="sr-only">
        <label>
          Website
          <input type="text" name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
        </label>
      </div>

      <div ref={widgetRef} />
      {has("captcha") ? <p className={ERROR_BOX}>{labels.errorCaptcha}</p> : null}
      {has("general") ? (
        <p role="alert" className={ERROR_BOX}>
          {labels.errorGeneral}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={sending}
        aria-busy={sending}
        className="bg-primary text-on-primary hover:bg-primary/90 min-h-11 w-full rounded-md px-4 py-2 font-semibold transition-colors disabled:opacity-70"
      >
        {sending ? labels.sending : labels.submit}
      </button>
      <p className="text-muted text-xs">{labels.protectedBy}</p>

      {state.status === "error" && state.reason === "unavailable" ? (
        <p role="alert" className={ERROR_BOX}>
          {labels.unavailable}
        </p>
      ) : null}
      {state.status === "rate_limited" ? (
        <p role="alert" className={ERROR_BOX}>
          {limitedMinutes === null
            ? labels.limitedNoTime
            : fillMessage(labels.limited, { minutes: limitedMinutes })}
        </p>
      ) : null}
    </form>
  );
}
