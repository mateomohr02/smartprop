"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  FEATURE_KEYS,
  UpdateTenantFeaturesSchema,
  type AdminTenantFeaturesDto,
  type FeatureKey,
} from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { updateTenantFeaturesAction } from "../actions/tenant.actions";
import { FEATURE_LABELS, FEATURE_SOURCE_LABELS, MESSAGES, failureText } from "../messages";
import { FeatureRowsSchema, type FeatureRowsValues } from "../schemas/tenant-forms.schema";

export interface TenantFeaturesFormProps {
  tenantId: string;
  features: AdminTenantFeaturesDto;
}

type ManualSource = "addon" | "custom";

function manualSource(source: string | undefined): ManualSource {
  return source === "custom" ? "custom" : "addon";
}

/**
 * Funcionalidades (B1, D1.1, D5): las del plan vienen de la suscripcion y no se tocan; el superadmin suma
 * complementos o funcionalidades a medida. Se envia la lista COMPLETA (`PUT /admin/tenants/:id/features`): se
 * conservan las filas existentes (con su configuracion) aunque no se editen. La API decide el permiso.
 */
export function TenantFeaturesForm({ tenantId, features }: TenantFeaturesFormProps) {
  const t = MESSAGES.features;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const planKeys = new Set<FeatureKey>(features.fromPlan);
  const editable = FEATURE_KEYS.filter((key) => !planKeys.has(key));
  const existing = new Map(features.overrides.map((row) => [row.featureKey, row]));

  const { register, handleSubmit } = useForm<FeatureRowsValues, unknown, FeatureRowsValues>({
    resolver: zodResolver(FeatureRowsSchema),
    defaultValues: {
      rows: editable.map((key) => ({
        featureKey: key,
        enabled: existing.get(key)?.enabled ?? false,
        source: manualSource(existing.get(key)?.source),
      })),
    },
  });

  const onSubmit = handleSubmit((values) => {
    setMessage(null);
    const payload: {
      featureKey: FeatureKey;
      enabled: boolean;
      source: ManualSource;
      config: Record<string, string | number | boolean | null>;
    }[] = [];
    for (const row of values.rows) {
      const key = row.featureKey as FeatureKey;
      const before = existing.get(key);
      if (!row.enabled && before === undefined) continue;
      payload.push({
        featureKey: key,
        enabled: row.enabled,
        source: manualSource(row.source),
        config: before?.config ?? {},
      });
    }
    // Las filas de funcionalidades que ya trae el plan se conservan tal cual (no se editan aca).
    for (const key of planKeys) {
      const before = existing.get(key);
      if (before) {
        payload.push({
          featureKey: key,
          enabled: before.enabled,
          source: manualSource(before.source),
          config: before.config,
        });
      }
    }
    const parsed = UpdateTenantFeaturesSchema.safeParse({ features: payload });
    if (!parsed.success) {
      setMessage({
        kind: "error",
        text: parsed.error.issues[0]?.message ?? MESSAGES.failures.unknown,
      });
      return;
    }
    startTransition(async () => {
      const result = await updateTenantFeaturesAction(tenantId, parsed.data);
      if (result.ok) {
        setMessage({ kind: "success", text: t.done });
        router.refresh();
        return;
      }
      setMessage({ kind: "error", text: failureText(result.kind, result.code, result.message) });
    });
  });

  return (
    <section
      aria-labelledby="features-title"
      className="space-y-3 rounded-md border border-border bg-surface p-4"
    >
      <h2 id="features-title" className="text-base font-semibold">
        {t.title}
      </h2>
      <p className="text-sm text-muted-foreground">{t.intro}</p>
      <p className="text-sm">
        {t.effective}:{" "}
        <strong>
          {features.effective.length === 0
            ? t.none
            : features.effective.map((key) => FEATURE_LABELS[key]).join(", ")}
        </strong>
      </p>
      {message ? <Alert variant={message.kind}>{message.text}</Alert> : null}
      <form onSubmit={onSubmit} noValidate aria-label={t.title} className="space-y-3">
        <ul className="divide-y divide-border rounded-md border border-border bg-surface">
          {FEATURE_KEYS.map((key) => {
            const index = editable.indexOf(key);
            const inPlan = planKeys.has(key);
            return (
              <li key={key} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                {inPlan || index < 0 ? (
                  <>
                    <span className="text-sm">{FEATURE_LABELS[key]}</span>
                    <span className="text-xs text-muted-foreground">{t.fromPlan}</span>
                  </>
                ) : (
                  <>
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="size-4 accent-[var(--primary)]"
                        {...register(`rows.${index}.enabled`)}
                      />
                      {FEATURE_LABELS[key]}
                    </label>
                    <input type="hidden" {...register(`rows.${index}.featureKey`)} />
                    <div className="flex items-center gap-2">
                      <label htmlFor={`feature-source-${index}`} className="sr-only">
                        {`${t.source}: ${FEATURE_LABELS[key]}`}
                      </label>
                      <Select
                        id={`feature-source-${index}`}
                        className="h-9 w-auto"
                        {...register(`rows.${index}.source`)}
                      >
                        <option value="addon">{FEATURE_SOURCE_LABELS.addon}</option>
                        <option value="custom">{FEATURE_SOURCE_LABELS.custom}</option>
                      </Select>
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
        <Button type="submit" disabled={isPending}>
          {isPending ? MESSAGES.common.saving : t.submit}
        </Button>
      </form>
    </section>
  );
}
