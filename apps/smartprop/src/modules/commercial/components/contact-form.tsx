"use client";

import type { CommercialInquiryFormState, CommercialInquiryRequest } from "@smartprop/shared";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { mailtoUrl, whatsappUrl } from "../content/contact";
import { useTurnstile, type TurnstileControllerFactory } from "../hooks/use-turnstile";
import { INQUIRY_CONSENT_TEXT } from "../content/legal";
import { pill } from "./pill";
import {
  INQUIRY_FORM_FIELDS,
  buildInquiryRequest,
  inquiryResolver,
  retryMinutes as toRetryMinutes,
  type InquiryFormValues,
} from "../schemas/inquiry-form";

export interface ContactFormProps {
  /** Server Action `submitInquiryAction`. */
  action: (input: CommercialInquiryRequest) => Promise<CommercialInquiryFormState>;
  /** Clave de sitio de Turnstile; sin clave el formulario no se ofrece. */
  turnstileSiteKey: string | undefined;
  /** Solo para pruebas: reemplaza al controlador real de Turnstile. */
  createController?: TurnstileControllerFactory;
}

function OtherWays() {
  return (
    <>
      {" "}
      También podés escribirnos por{" "}
      <a
        href={whatsappUrl()}
        className="underline underline-offset-2"
        target="_blank"
        rel="noopener noreferrer"
      >
        WhatsApp
      </a>{" "}
      o por{" "}
      <a href={mailtoUrl()} className="underline underline-offset-2">
        email
      </a>
      .
    </>
  );
}

export function ContactForm({ action, turnstileSiteKey, createController }: ContactFormProps) {
  const [state, setState] = useState<CommercialInquiryFormState>({ status: "idle" });
  const { containerRef, prepare, getToken } = useTurnstile(turnstileSiteKey, createController);
  const successRef = useRef<HTMLDivElement>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<InquiryFormValues>({
    resolver: inquiryResolver,
    defaultValues: { name: "", email: "", phone: "", message: "", consent: false, website: "" },
  });

  const retryAfter = state.status === "rate_limited" ? state.retryAfterSeconds : null;
  const retryMinutes = toRetryMinutes(retryAfter);

  useEffect(() => {
    if (state.status === "success") successRef.current?.focus();
  }, [state.status]);

  // Tras un 429 el boton queda bloqueado hasta que vence el plazo.
  useEffect(() => {
    if (state.status !== "rate_limited") return;
    const timer = setTimeout(() => setState({ status: "idle" }), retryMinutes * 60_000);
    return () => clearTimeout(timer);
  }, [state.status, retryMinutes]);

  if (!turnstileSiteKey) {
    return (
      <Alert variant="warning">
        El formulario no está disponible por el momento.
        <OtherWays />
      </Alert>
    );
  }

  if (state.status === "success") {
    return (
      <div ref={successRef} tabIndex={-1} className="space-y-2 outline-none">
        <Alert variant="success">
          <p className="font-semibold">¡Gracias! Recibimos tu consulta.</p>
          <p>Te vamos a responder a la brevedad.</p>
        </Alert>
      </div>
    );
  }

  const onSubmit = handleSubmit(async (values) => {
    setState({ status: "sending" });

    let token: string;
    try {
      token = await getToken();
    } catch {
      setState({ status: "error", reason: "unavailable" });
      return;
    }

    let result: CommercialInquiryFormState;
    try {
      result = await action(buildInquiryRequest(values, token));
    } catch {
      setState({ status: "error", reason: "unavailable" });
      return;
    }

    if (result.status === "error" && result.reason === "validation") {
      let placed = false;
      for (const field of INQUIRY_FORM_FIELDS) {
        const found = result.fieldErrors.find((e) => e.field === field);
        if (found) {
          setError(field, { message: found.message });
          placed = true;
        }
      }
      // Un error que no es de un campo (p. ej. el token) se muestra como aviso general.
      setState(placed ? { status: "idle" } : { status: "error", reason: "unavailable" });
      return;
    }
    setState(result);
  });

  const submitting = state.status === "sending";
  const limited = state.status === "rate_limited";

  return (
    <form
      onSubmit={onSubmit}
      onFocusCapture={prepare}
      onPointerDownCapture={prepare}
      noValidate
      className="relative space-y-4"
      aria-busy={submitting}
    >
      {state.status === "error" ? (
        <Alert variant="error">
          No pudimos enviar tu consulta. Probá de nuevo en unos minutos.
          <OtherWays />
        </Alert>
      ) : null}
      {limited ? (
        <Alert variant="warning">
          Enviaste varias consultas seguidas. Probá de nuevo en {retryMinutes}{" "}
          {retryMinutes === 1 ? "minuto" : "minutos"}.
          <OtherWays />
        </Alert>
      ) : null}

      <FormField id="inquiry-name" label="Nombre" error={errors.name?.message}>
        {(control) => <Input {...control} autoComplete="name" {...register("name")} />}
      </FormField>

      <FormField id="inquiry-email" label="Email" error={errors.email?.message}>
        {(control) => (
          <Input
            {...control}
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            {...register("email")}
          />
        )}
      </FormField>

      <FormField
        id="inquiry-phone"
        label="Teléfono (opcional)"
        hint="Con código de área, por si preferís que te llamemos."
        error={errors.phone?.message}
      >
        {(control) => (
          <Input
            {...control}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            {...register("phone")}
          />
        )}
      </FormField>

      <FormField id="inquiry-message" label="Consulta" error={errors.message?.message}>
        {(control) => (
          <textarea
            {...control}
            rows={5}
            className="w-full min-w-0 rounded-md border border-input bg-surface px-3 py-2.5 text-base text-foreground placeholder:text-muted-foreground aria-invalid:border-err"
            {...register("message")}
          />
        )}
      </FormField>

      {/* Honeypot: fuera de la vista y del orden de tabulacion; una persona no lo completa. */}
      <div aria-hidden="true" className="absolute -left-[10000px] h-px w-px overflow-hidden">
        <label htmlFor="inquiry-website">No completar este campo</label>
        <input
          id="inquiry-website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          {...register("website")}
        />
      </div>

      <div className="space-y-1.5">
        <div className="flex items-start gap-2">
          <input
            id="inquiry-consent"
            type="checkbox"
            className="mt-0.5 size-5 shrink-0 accent-primary"
            aria-invalid={Boolean(errors.consent)}
            aria-describedby={errors.consent ? "inquiry-consent-error" : undefined}
            {...register("consent")}
          />
          <label htmlFor="inquiry-consent" className="text-sm">
            {INQUIRY_CONSENT_TEXT}
          </label>
        </div>
        {errors.consent ? (
          <p id="inquiry-consent-error" className="text-xs text-err">
            {errors.consent.message}
          </p>
        ) : null}
      </div>

      <div ref={containerRef} />

      <button
        type="submit"
        className={`${pill({ size: "lg" })} w-full sm:w-auto`}
        disabled={submitting || limited}
      >
        {submitting ? "Enviando…" : "Enviar consulta"}
      </button>
    </form>
  );
}
