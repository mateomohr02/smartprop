"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  EXPORT_DATASETS,
  ExportRequestSchema,
  TotpVerifySchema,
  type ExportDownloadDto,
  type ExportDto,
  type ExportRequest,
} from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { adminExportPath } from "@/config/routes";
import { cn } from "@/lib/utils";
import { downloadExportAction, requestExportAction } from "../actions/export.actions";
import { formatDateTime } from "../lib/datetime";
import { EXPORT_DATASET_LABELS, EXPORT_STATUS_LABELS, MESSAGES, failureText } from "../messages";

const t = MESSAGES.export;

const RequestFormSchema = z.object({ datasets: z.array(z.string()) });
type RequestValues = z.input<typeof RequestFormSchema>;
const RequestResolver = RequestFormSchema.transform(
  (values) => values as z.input<typeof ExportRequestSchema>,
).pipe(ExportRequestSchema);

export interface ExportPanelProps {
  tenantId: string;
  timeZone: string;
  /** El pedido que se esta siguiendo (`?pedido=`); `null` si todavia no hay uno. */
  current: ExportDto | null;
}

/**
 * Exportacion de datos (D25): pedir, seguir el estado y descargar. La descarga pide el codigo 2FA en CADA vez (no se
 * recuerda ni se reusa: la API lo rechaza si ya se uso), devuelve una direccion firmada de 15 minutos y la API limita las
 * descargas a 3 por pedido y a un pedido activo por inmobiliaria. La direccion vive solo en memoria de esta pantalla.
 */
export function ExportPanel({ tenantId, timeZone, current }: ExportPanelProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [link, setLink] = useState<ExportDownloadDto | null>(null);

  const request = useForm<RequestValues, unknown, ExportRequest>({
    resolver: zodResolver(RequestResolver),
    defaultValues: { datasets: [...EXPORT_DATASETS] },
  });
  const code = useForm<{ code: string }, unknown, { code: string }>({
    resolver: zodResolver(TotpVerifySchema),
    defaultValues: { code: "" },
  });

  const onRequest = request.handleSubmit((payload) => {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const result = await requestExportAction(tenantId, payload);
      if (result.ok) {
        setNotice(t.requested);
        router.push(adminExportPath(tenantId, result.data.id));
        return;
      }
      if (result.kind === "conflict") {
        setError(result.code === "INVALID_TRANSITION" ? t.notAllowed : t.activeConflict);
        return;
      }
      setError(failureText(result.kind, result.code, result.message));
    });
  });

  function closeDownload() {
    setAsking(false);
    code.reset({ code: "" });
  }

  const onDownload = code.handleSubmit((payload) => {
    if (current === null) return;
    setError(null);
    startTransition(async () => {
      const result = await downloadExportAction(tenantId, current.id, payload);
      code.reset({ code: "" });
      if (result.ok) {
        setLink(result.data);
        setAsking(false);
        router.refresh();
        return;
      }
      if (result.kind === "forbidden") code.setError("code", { message: t.badCode });
      else if (result.kind === "conflict") {
        setAsking(false);
        setError(t.unavailable);
      } else if (result.kind === "rate_limited") code.setError("code", { message: t.rateLimited });
      else
        code.setError("code", { message: failureText(result.kind, result.code, result.message) });
    });
  });

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t.intro}</p>
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      {error ? <Alert variant="error">{error}</Alert> : null}

      <section
        aria-labelledby="export-request"
        className="space-y-3 rounded-md border border-border p-4"
      >
        <h2 id="export-request" className="text-base font-semibold">
          {t.requestTitle}
        </h2>
        <form onSubmit={onRequest} noValidate aria-label={t.requestTitle} className="space-y-3">
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">{t.datasets}</legend>
            {EXPORT_DATASETS.map((dataset) => (
              <label key={dataset} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  value={dataset}
                  className="size-4 accent-[var(--primary)]"
                  {...request.register("datasets")}
                />
                {EXPORT_DATASET_LABELS[dataset]}
              </label>
            ))}
            {request.formState.errors.datasets?.message ? (
              <p className="text-xs text-err">
                {String(request.formState.errors.datasets.message)}
              </p>
            ) : null}
          </fieldset>
          <Button type="submit" disabled={isPending}>
            {isPending ? t.requesting : t.request}
          </Button>
        </form>
      </section>

      {current ? (
        <section
          aria-labelledby="export-status"
          className="space-y-3 rounded-md border border-border p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="export-status" className="text-base font-semibold">
              {t.statusTitle}
            </h2>
            <Badge
              tone={
                current.status === "ready" ? "ok" : current.status === "failed" ? "err" : "muted"
              }
            >
              {EXPORT_STATUS_LABELS[current.status]}
            </Badge>
          </div>
          <dl className="space-y-1 text-sm">
            <div className="flex flex-wrap justify-between gap-2">
              <dt className="text-muted-foreground">{t.datasets}</dt>
              <dd>{current.datasets.map((d) => EXPORT_DATASET_LABELS[d]).join(", ")}</dd>
            </div>
            <div className="flex flex-wrap justify-between gap-2">
              <dt className="text-muted-foreground">{t.requestedAt}</dt>
              <dd>{formatDateTime(current.requestedAt, timeZone)}</dd>
            </div>
            {current.readyAt ? (
              <div className="flex flex-wrap justify-between gap-2">
                <dt className="text-muted-foreground">{t.readyAt}</dt>
                <dd>{formatDateTime(current.readyAt, timeZone)}</dd>
              </div>
            ) : null}
            {current.expiresAt ? (
              <div className="flex flex-wrap justify-between gap-2">
                <dt className="text-muted-foreground">{t.expiresAt}</dt>
                <dd>{formatDateTime(current.expiresAt, timeZone)}</dd>
              </div>
            ) : null}
          </dl>
          {current.status === "requested" || current.status === "processing" ? (
            <div className="space-y-2">
              <p className="text-sm">{t.waiting}</p>
              <Button type="button" variant="outline" size="sm" onClick={() => router.refresh()}>
                {t.refresh}
              </Button>
            </div>
          ) : null}
          {current.status === "failed" ? <Alert variant="error">{t.failedText}</Alert> : null}
          {current.status === "expired" ? <Alert variant="warning">{t.expiredText}</Alert> : null}
          {current.status === "ready" ? (
            <div className="space-y-2">
              <Button type="button" onClick={() => setAsking(true)} disabled={isPending}>
                {t.download}
              </Button>
              {link ? (
                <Alert variant="info" className="space-y-2">
                  <p>
                    {t.ready} ({formatDateTime(link.expiresAt, timeZone)})
                  </p>
                  <a
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(
                      buttonVariants({ variant: "outline", size: "sm" }),
                      "text-foreground",
                    )}
                  >
                    {t.open}
                  </a>
                </Alert>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      <Modal open={asking} title={t.downloadTitle} onClose={closeDownload} busy={isPending}>
        <form onSubmit={onDownload} noValidate className="space-y-3" aria-busy={isPending}>
          <p className="text-sm text-muted-foreground">{t.downloadIntro}</p>
          <FormField
            id="export-code"
            label={t.code}
            hint={t.codeHint}
            error={code.formState.errors.code?.message}
          >
            {(control) => (
              <Input
                {...control}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                {...code.register("code")}
              />
            )}
          </FormField>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={closeDownload} disabled={isPending}>
              {MESSAGES.common.cancel}
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? t.getting : t.confirm}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
