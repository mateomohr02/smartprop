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
  /** Los pedidos de la inmobiliaria (los 20 mas recientes, el mas nuevo primero). */
  exports: readonly ExportDto[];
}

/**
 * Exportacion de datos (D25): pedir, seguir el estado y descargar. La descarga pide el codigo 2FA en CADA vez (no se
 * recuerda ni se reusa: la API lo rechaza si ya se uso), devuelve una direccion firmada de 15 minutos y la API limita las
 * descargas a 3 por pedido y a un pedido activo por inmobiliaria. La direccion vive solo en memoria de esta pantalla.
 */
export function ExportPanel({ tenantId, timeZone, exports }: ExportPanelProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [asking, setAsking] = useState<ExportDto | null>(null);
  const [links, setLinks] = useState<Record<string, ExportDownloadDto>>({});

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
        router.refresh();
        return;
      }
      if (result.code === "EXPORT_ALREADY_ACTIVE") {
        setError(t.activeConflict);
        router.refresh();
        return;
      }
      if (result.code === "INVALID_TRANSITION") {
        setError(t.notAllowed);
        return;
      }
      setError(failureText(result.kind, result.code, result.message));
    });
  });

  function closeDownload() {
    setAsking(null);
    code.reset({ code: "" });
  }

  const onDownload = code.handleSubmit((payload) => {
    if (asking === null) return;
    const target = asking;
    setError(null);
    startTransition(async () => {
      const result = await downloadExportAction(tenantId, target.id, payload);
      code.reset({ code: "" });
      if (result.ok) {
        setLinks((previous) => ({ ...previous, [target.id]: result.data }));
        setAsking(null);
        router.refresh();
        return;
      }
      if (result.kind === "forbidden") code.setError("code", { message: t.badCode });
      else if (result.kind === "conflict") {
        setAsking(null);
        setError(result.code === "EXPORT_DOWNLOAD_LIMIT_REACHED" ? t.limitReached : t.unavailable);
        router.refresh();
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
        className="space-y-3 rounded-md border border-border bg-surface p-4"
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

      <section
        aria-labelledby="export-list"
        className="space-y-3 rounded-md border border-border bg-surface p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="export-list" className="text-base font-semibold">
            {t.listTitle}
          </h2>
          <Button type="button" variant="outline" size="sm" onClick={() => router.refresh()}>
            {t.refresh}
          </Button>
        </div>
        {exports.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.empty}</p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border bg-surface">
            {exports.map((item) => {
              const label = formatDateTime(item.requestedAt, timeZone);
              const remaining = item.downloadsRemaining;
              const noneLeft = remaining === 0;
              const link = links[item.id];
              return (
                <li key={item.id} className="space-y-2 px-3 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium">
                      {t.requestedAt} {label}
                    </p>
                    <Badge
                      tone={
                        item.status === "ready" ? "ok" : item.status === "failed" ? "err" : "muted"
                      }
                    >
                      {EXPORT_STATUS_LABELS[item.status]}
                    </Badge>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {item.datasets.map((d) => EXPORT_DATASET_LABELS[d]).join(", ")}
                    {item.expiresAt
                      ? ` · ${t.expiresAt} ${formatDateTime(item.expiresAt, timeZone)}`
                      : ""}
                  </p>
                  {item.status === "requested" || item.status === "processing" ? (
                    <p className="text-sm">{t.waiting}</p>
                  ) : null}
                  {item.status === "failed" ? (
                    <p className="text-sm text-err">{t.failedText}</p>
                  ) : null}
                  {item.status === "expired" ? <p className="text-sm">{t.expiredText}</p> : null}
                  {item.status === "ready" ? (
                    <div className="space-y-2">
                      {remaining !== undefined && item.downloadLimit !== undefined ? (
                        <p className="text-sm">{t.remaining(remaining, item.downloadLimit)}</p>
                      ) : null}
                      <Button
                        type="button"
                        size="sm"
                        disabled={isPending || noneLeft}
                        aria-label={`${t.download}: ${label}`}
                        onClick={() => {
                          setError(null);
                          setAsking(item);
                        }}
                      >
                        {t.download}
                      </Button>
                      {noneLeft ? (
                        <p className="text-sm text-muted-foreground">{t.limitReached}</p>
                      ) : null}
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
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Modal
        open={asking !== null}
        title={t.downloadTitle}
        onClose={closeDownload}
        busy={isPending}
      >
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
