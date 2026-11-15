"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { mailtoUrl, whatsappUrl } from "../content/contact";
import { useTurnstile, type TurnstileControllerFactory } from "../hooks/use-turnstile";
import {
  INQUIRY_CONSENT_TEXT,
  InquiryFormSchema,
  type InquiryFormValues,
  type InquiryInput,
} from "../schemas/inquiry.schema";
import type { InquiryActionResult } from "../types/inquiry-result";

type Status = "idle" | "submitting" | "success" | "error" | "limited";

export interface ContactFormProps {
  /** Server Action `submitInquiryAction`. */
  action: (input: InquiryInput) => Promise<InquiryActionResult>;
  /** Clave de sitio de Turnstile; sin clave el formulario no se ofrece. */
  turnstileSiteKey: string | undefined;
  /** Solo para pruebas: reemplaza al controlador real de Turnstile. */
  createController?: TurnstileControllerFactory;
}

const FIELDS = ["name", "email", "phone", "message", "consent"] as const;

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
  const [status, setStatus] = useState<Status>("idle");
  const [retryMinutes, setRetryMinutes] = useState(1);
  const { containerRef, prepare, getToken } = useTurnstile(turnstileSiteKey, createController);
  const successRef = useRef<HTMLDivElement>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<InquiryFormValues>({
    resolver: zodResolver(InquiryFormSchema),
    defaultValues: { name: "", email: "", phone: "", message: "", consent: false, website: "" },
  });

  useEffect(() => {
    if (status === "success") successRef.current?.focus();
  }, [status]);

  // Tras un 429 el boton queda bloqueado hasta que vence el plazo.
  useEffect(() => {
    if (status !== "limited") return;
    const timer = setTimeout(() => setStatus("idle"), retryMinutes * 60_000);
    return () => clearTimeout(timer);
  }, [status, retryMinutes]);

  if (!turnstileSiteKey) {
    return (
      <Alert variant="warning">
        El formulario no está disponible por el momento.
        <OtherWays />
      </Alert>
    );
  }

  if (status === "success") {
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
    setStatus("submitting");

    let token: string;
    try {
      token = await getToken();
    } catch {
      setStatus("error");
      return;
    }

    let result: InquiryActionResult;
    try {
      result = await action({ ...values, turnstileToken: token });
    } catch {
      setStatus("error");
      return;
    }

    if (result.ok) {
      setStatus("success");
      return;
    }
    if (result.kind === "limited") {
      setRetryMinutes(Math.max(1, Math.ceil(result.retryAfterSeconds / 60)));
      setStatus("limited");
      return;
    }
    if (result.kind === "validation") {
      let placed = false;
      for (const field of FIELDS) {
        const message = result.fieldErrors[field];
        if (message) {
          setError(field, { message });
          placed = true;
        }
      }
      setStatus(placed ? "idle" : "error");
      return;
    }
    setStatus("error");
  });

  const submitting = status === "submitting";
  const limited = status === "limited";

  return (
    <form
      onSubmit={onSubmit}
      onFocusCapture={prepare}
      onPointerDownCapture={prepare}
      noValidate
      className="relative space-y-4"
      aria-busy={submitting}
    >
      {status === "error" ? (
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
            className="w-full min-w-0 rounded-md border border-border bg-background px-3 py-2 text-base text-foreground placeholder:text-muted-foreground aria-invalid:border-err"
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
            className="mt-1 size-4"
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

      <Button type="submit" className="w-full sm:w-auto" disabled={submitting || limited}>
        {submitting ? "Enviando…" : "Enviar consulta"}
      </Button>
    </form>
  );
}
