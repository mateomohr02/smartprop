"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  UTM_PLACEMENTS,
  UTM_PLACEMENT_LABELS,
  UtmCampaignSchema,
  buildUtmParams,
  type ListingListItemDto,
} from "@smartprop/shared";
import { useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { applyFieldErrors } from "@/modules/lead/lib/form-errors";
import { createUtmLinkAction } from "../actions/utm.actions";
import { MESSAGES, PLACEMENT_HINTS, utmFailureText } from "../messages";
import {
  EMPTY_UTM_FORM,
  HOME_DESTINATION,
  UtmFormResolverSchema,
  type UtmFormValues,
  type UtmPayload,
} from "../schemas/utm-form.schema";

const FIELDS = ["destination", "placement", "campaign"];

export interface UtmGeneratorProps {
  /** Publicaciones activas (`published`): lo unico que tiene una pagina publica a la que enlazar. */
  listings: readonly Pick<ListingListItemDto, "id" | "title">[];
}

/**
 * P7 · Generador de links con UTM (UC-10, D3). Formulario con React Hook Form y el `UtmLinkRequestSchema` de
 * `packages/shared`; la API arma el link con el dominio del tenant. El link se muestra SIEMPRE como texto (React lo
 * escapa; nunca se arma HTML ni se usa como `href`), venga lo que venga del servidor o de la campana.
 */
export function UtmGenerator({ listings }: UtmGeneratorProps) {
  const t = MESSAGES.utm;
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [copy, setCopy] = useState<"idle" | "ok" | "failed">("idle");
  const {
    register,
    handleSubmit,
    control: formControl,
    setError: setFieldError,
    formState: { errors },
  } = useForm<UtmFormValues, unknown, UtmPayload>({
    resolver: zodResolver(UtmFormResolverSchema),
    defaultValues: EMPTY_UTM_FORM,
  });

  // Vista previa de los parametros que se agregan: mismo generador y misma regla que la API (`shared`).
  const placement = useWatch({ control: formControl, name: "placement" });
  const campaignText = useWatch({ control: formControl, name: "campaign" });
  const campaign = UtmCampaignSchema.safeParse(campaignText);
  const params = buildUtmParams(
    UTM_PLACEMENTS.includes(placement) ? placement : EMPTY_UTM_FORM.placement,
    campaignText.trim() !== "" && campaign.success ? campaign.data : undefined,
  );

  const onSubmit = handleSubmit((values) => {
    setError(null);
    setUrl(null);
    setCopy("idle");
    startTransition(async () => {
      const result = await createUtmLinkAction(values);
      if (result.ok) {
        setUrl(result.data.url);
        return;
      }
      if (result.kind === "validation") {
        const general = applyFieldErrors(result.fieldErrors, setFieldError, FIELDS, (field) =>
          field.startsWith("destination") ? "destination" : field,
        );
        setError(general[0] ?? utmFailureText(result.kind, result.code, result.message));
        return;
      }
      setError(utmFailureText(result.kind, result.code, result.message));
    });
  });

  async function copyLink() {
    if (url === null) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopy("ok");
    } catch {
      setCopy("failed");
    }
  }

  return (
    <div className="space-y-4">
      <form onSubmit={onSubmit} noValidate aria-busy={isPending} className="space-y-4">
        <div className="grid gap-3 md:grid-cols-3">
          <FormField id="utm-destino" label={t.destination} error={errors.destination?.message}>
            {(control) => (
              <Select {...control} {...register("destination")}>
                <option value={HOME_DESTINATION}>{t.destinationHome}</option>
                {listings.map((listing) => (
                  <option key={listing.id} value={listing.id}>
                    {listing.title ?? MESSAGES.report.untitled}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <FormField
            id="utm-lugar"
            label={t.placement}
            error={errors.placement?.message}
            hint={PLACEMENT_HINTS[UTM_PLACEMENTS.includes(placement) ? placement : "instagram_bio"]}
          >
            {(control) => (
              <Select {...control} {...register("placement")}>
                {UTM_PLACEMENTS.map((option) => (
                  <option key={option} value={option}>
                    {UTM_PLACEMENT_LABELS[option]}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <FormField
            id="utm-campana"
            label={t.campaign}
            error={errors.campaign?.message}
            hint={t.campaignHint}
          >
            {(control) => (
              <Input
                {...control}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={100}
                placeholder={t.campaignPlaceholder}
                {...register("campaign")}
              />
            )}
          </FormField>
        </div>
        {listings.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.destinationNoListings}</p>
        ) : null}
        <Button type="submit" disabled={isPending}>
          {isPending ? t.generating : t.generate}
        </Button>
      </form>

      <div aria-live="polite" className="space-y-3">
        {error ? (
          <Alert variant="error">
            <p className="font-medium">{t.errorTitle}</p>
            <p>{error}</p>
          </Alert>
        ) : null}
        {url !== null ? (
          <section
            aria-labelledby="utm-resultado"
            className="space-y-2 rounded-md border border-border bg-surface p-4"
          >
            <h2 id="utm-resultado" className="text-base font-semibold">
              {t.resultTitle}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <code
                data-testid="utm-url"
                className="min-w-0 flex-1 rounded-md bg-muted px-3 py-2 text-sm break-all"
              >
                {url}
              </code>
              <Button type="button" onClick={() => void copyLink()}>
                {t.copy}
              </Button>
            </div>
            {copy === "ok" ? <p className="text-sm text-ok">{t.copied}</p> : null}
            {copy === "failed" ? <p className="text-sm text-err">{t.copyFailed}</p> : null}
          </section>
        ) : null}
      </div>

      <section aria-labelledby="utm-parametros" className="space-y-2">
        <h2 id="utm-parametros" className="text-base font-semibold">
          {t.paramsTitle}
        </h2>
        <div
          role="region"
          tabIndex={0}
          aria-label={MESSAGES.shared.tableOf(t.paramsTitle)}
          className="relative overflow-x-auto rounded-md border border-border bg-surface"
        >
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">{t.paramsTitle}</caption>
            <thead className="bg-muted text-xs uppercase text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t.paramsColumns.name}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t.paramsColumns.value}
                </th>
              </tr>
            </thead>
            <tbody>
              {params.map(([name, value]) => (
                <tr key={name} className="border-t border-border">
                  <th scope="row" className="px-3 py-2 font-normal">
                    <code>{name}</code>
                  </th>
                  <td className="px-3 py-2 break-all">
                    <code>{value}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-sm text-muted-foreground">{t.hint}</p>
      </section>
    </div>
  );
}
