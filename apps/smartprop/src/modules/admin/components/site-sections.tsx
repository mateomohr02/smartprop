"use client";

import {
  SECTION_REGISTRY,
  SERVICES_MAX_ITEMS,
  isSectionAvailable,
  type FeatureKey,
  type Locale,
  type TenantSite,
} from "@smartprop/shared";
import { useFieldArray, useFormContext } from "react-hook-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MESSAGES } from "../messages";
import { CheckField, LocalizedField, TextField, sitePath, useFieldMessage } from "./site-fields";

export interface SiteSectionsProps {
  locales: readonly Locale[];
  /** Funcionalidades que tiene hoy la inmobiliaria (plan + complementos): decide que secciones puede activar. */
  features: readonly FeatureKey[];
}

/**
 * Secciones de la home (D1.1): el orden de la lista es el orden en la home y cada una se activa o no. «Visible = el
 * plan la habilita Y el tenant la tiene activa»: una seccion que el plan no incluye no se puede activar (la API
 * tambien lo rechaza al guardar y al publicar). Se ordenan con botones «Subir» y «Bajar» (accesibles por teclado).
 */
export function SiteSections({ locales, features }: SiteSectionsProps) {
  const t = MESSAGES.editor;
  const { control, watch } = useFormContext<TenantSite>();
  const { fields, move } = useFieldArray({ control, name: "sections" });
  const sections = watch("sections");

  return (
    <ol className="space-y-3">
      {fields.map((field, index) => {
        const section = sections?.[index];
        const type = section?.type ?? field.type;
        const label = t.sectionTypes[type];
        const available = isSectionAvailable(type, features);
        const enabled = section?.enabled === true;
        return (
          <li key={field.id} className="space-y-3 rounded-md border border-border bg-surface p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold">
                {index + 1}. {label}
                {!available ? (
                  <Badge className="ml-2" tone="warn">
                    {t.fields.planLocked}
                  </Badge>
                ) : null}
              </h4>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={index === 0}
                  aria-label={`${t.fields.moveUp}: ${label}`}
                  onClick={() => move(index, index - 1)}
                >
                  {t.fields.moveUp}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={index === fields.length - 1}
                  aria-label={`${t.fields.moveDown}: ${label}`}
                  onClick={() => move(index, index + 1)}
                >
                  {t.fields.moveDown}
                </Button>
              </div>
            </div>
            <CheckField
              name={`sections.${index}.enabled`}
              label={`${t.fields.enabled}: ${label}`}
              disabled={!available && !enabled}
              {...(!available
                ? {
                    hint: SECTION_REGISTRY[type].requiredFeature
                      ? `Requiere la funcionalidad «${SECTION_REGISTRY[type].requiredFeature}» en el plan del cliente.`
                      : "",
                  }
                : {})}
            />
            <SectionProps index={index} type={type} locales={locales} />
          </li>
        );
      })}
    </ol>
  );
}

function SectionProps({
  index,
  type,
  locales,
}: {
  index: number;
  type: keyof typeof SECTION_REGISTRY;
  locales: readonly Locale[];
}) {
  const t = MESSAGES.editor.fields;
  const base = `sections.${index}.props`;
  switch (type) {
    case "hero":
      return (
        <div className="space-y-3">
          <LocalizedField
            name={`${base}.headline`}
            label={t.headline}
            locales={locales}
            maxLength={120}
          />
          <LocalizedField
            name={`${base}.subheadline`}
            label={t.subheadline}
            locales={locales}
            maxLength={240}
            optional
          />
          <CheckField name={`${base}.showSearch`} label={t.showSearch} />
        </div>
      );
    case "featured_listings":
      return (
        <div className="space-y-3">
          <LocalizedField name={`${base}.title`} label={t.title} locales={locales} maxLength={80} />
          <TextField
            name={`${base}.maxItems`}
            label={t.maxItems}
            type="number"
            inputMode="numeric"
          />
        </div>
      );
    case "blog_latest":
      return (
        <div className="space-y-3">
          <LocalizedField name={`${base}.title`} label={t.title} locales={locales} maxLength={80} />
          <TextField
            name={`${base}.maxItems`}
            label={t.maxItems}
            type="number"
            inputMode="numeric"
          />
        </div>
      );
    case "about":
      return (
        <div className="space-y-3">
          <LocalizedField name={`${base}.title`} label={t.title} locales={locales} maxLength={80} />
          <LocalizedField
            name={`${base}.body`}
            label={t.body}
            locales={locales}
            maxLength={3000}
            multiline
          />
        </div>
      );
    case "services":
      return <ServicesProps index={index} locales={locales} />;
  }
}

function ServicesProps({ index, locales }: { index: number; locales: readonly Locale[] }) {
  const t = MESSAGES.editor.fields;
  const base = `sections.${index}.props`;
  const { control } = useFormContext<TenantSite>();
  const { fields, append, remove } = useFieldArray({
    control,
    name: sitePath(`${base}.items`) as "sections",
  });
  const listError = useFieldMessage(`${base}.items`);
  return (
    <div className="space-y-3">
      <LocalizedField name={`${base}.title`} label={t.title} locales={locales} maxLength={80} />
      <ul className="space-y-3">
        {fields.map((field, itemIndex) => (
          <li
            key={field.id}
            className="space-y-3 rounded-md border border-dashed border-border bg-surface p-3"
          >
            <LocalizedField
              name={`${base}.items.${itemIndex}.title`}
              label={`${t.serviceTitle} ${itemIndex + 1}`}
              locales={locales}
              maxLength={80}
            />
            <LocalizedField
              name={`${base}.items.${itemIndex}.description`}
              label={`${t.serviceDescription} ${itemIndex + 1}`}
              locales={locales}
              maxLength={400}
              multiline
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => remove(itemIndex)}
              aria-label={`${t.removeService} ${itemIndex + 1}`}
            >
              {t.removeService}
            </Button>
          </li>
        ))}
      </ul>
      {listError ? <p className="text-xs text-err">{listError}</p> : null}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={fields.length >= SERVICES_MAX_ITEMS}
        onClick={() => append({ title: {}, description: {} } as never)}
      >
        {t.addService}
      </Button>
    </div>
  );
}
