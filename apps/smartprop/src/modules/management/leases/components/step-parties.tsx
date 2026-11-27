"use client";

import { MAX_GUARANTORS_PER_CONTRACT } from "@smartprop/shared";
import Link from "next/link";
import { useRef } from "react";
import { useFormContext } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  SearchCombobox,
  type ComboboxItem,
  type ComboboxSearch,
} from "@/components/ui/search-combobox";
import { searchManagedPropertiesAction, searchPeopleAction } from "../actions/lease.actions";
import { formatLocalDay } from "@/modules/management/shared/lib/dates";
import { formatBp } from "@/modules/management/shared/lib/money";
import {
  propertyInfoOf,
  ownersIssue,
  ownersSummary,
  type PropertyInfo,
} from "../lib/property-info";
import type { LeaseFormValues } from "../schemas/lease-form.schema";
import { MESSAGES } from "../messages";

const t = MESSAGES.wizard.step1;

export interface PersonChoice {
  id: string;
  name: string;
}

export interface StepPartiesProps {
  /** Con un borrador ya guardado el inmueble no se cambia. */
  propertyLocked: boolean;
  property: PropertyInfo | null;
  onPropertyChange: (property: PropertyInfo | null) => void;
  lessee: PersonChoice | null;
  onLesseeChange: (lessee: PersonChoice | null) => void;
  guarantors: readonly PersonChoice[];
  onGuarantorsChange: (guarantors: PersonChoice[]) => void;
  /** Ruta para crear una persona nueva (G2, GM2-07). */
  createPersonHref: string;
}

/** Paso 1 · Inmueble y partes: inmueble con sus propietarios, inquilino y garantes opcionales. */
export function StepParties({
  propertyLocked,
  property,
  onPropertyChange,
  lessee,
  onLesseeChange,
  guarantors,
  onGuarantorsChange,
  createPersonHref,
}: StepPartiesProps) {
  const form = useFormContext<LeaseFormValues>();
  const errors = form.formState.errors;
  const found = useRef(new Map<string, PropertyInfo>());

  async function searchProperties(query: string): Promise<ComboboxSearch> {
    const result = await searchManagedPropertiesAction(query);
    if (!result.ok) return { ok: false, message: t.searchFailed };
    return {
      ok: true,
      items: result.data.map((item): ComboboxItem => {
        const info = propertyInfoOf(item);
        found.current.set(info.id, info);
        return { id: info.id, label: info.address, detail: ownersSummary(info.owners) };
      }),
    };
  }

  async function searchPeople(query: string): Promise<ComboboxSearch> {
    const result = await searchPeopleAction(query);
    if (!result.ok) return { ok: false, message: t.searchFailed };
    return {
      ok: true,
      items: result.data.map((person) => ({
        id: person.id,
        label: person.name,
        ...(person.documentNumberMasked ? { detail: person.documentNumberMasked } : {}),
      })),
    };
  }

  const issue = property ? ownersIssue(property) : null;

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        {propertyLocked && property ? (
          <div className="space-y-1.5">
            <p className="text-sm font-medium">{t.property}</p>
            <p className="rounded-md bg-muted px-3 py-2 text-sm break-words">{property.address}</p>
            <p className="text-xs text-muted-foreground">{t.propertyLocked}</p>
          </div>
        ) : (
          <SearchCombobox
            id="lease-property"
            label={t.property}
            hint={t.propertyHint}
            placeholder={t.propertyPlaceholder}
            noResultsText={t.propertyNoResults}
            error={errors.propertyId?.message}
            value={property ? { id: property.id, label: property.address } : null}
            search={searchProperties}
            onSelect={(item) => {
              const info = item ? (found.current.get(item.id) ?? null) : null;
              onPropertyChange(info);
              form.setValue("propertyId", info?.id ?? "", {
                shouldDirty: true,
                shouldValidate: form.formState.isSubmitted,
              });
            }}
          />
        )}

        {property ? (
          <section aria-label={t.owners} className="rounded-lg bg-muted/60 p-3">
            <h3 className="text-sm font-semibold">{t.owners}</h3>
            {property.owners.length > 0 ? (
              <ul className="mt-1 text-sm">
                {property.owners.map((owner) => (
                  <li key={owner.person.id} className="flex justify-between gap-4 py-0.5">
                    <span className="break-words">{owner.person.name}</span>
                    <span className="font-medium whitespace-nowrap">{formatBp(owner.shareBp)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {issue === "none" ? (
              <Alert variant="warning" className="mt-2">
                <p className="font-medium">{t.noOwners}</p>
                <p>{t.noOwnersAction}</p>
              </Alert>
            ) : null}
            {issue === "shares" ? (
              <Alert variant="warning" className="mt-2">
                {t.sharesInvalid}
              </Alert>
            ) : null}
            {property.activeUntil ? (
              <p className="mt-2 text-xs text-muted-foreground">
                {t.activeContract(formatLocalDay(property.activeUntil))}
              </p>
            ) : null}
          </section>
        ) : null}
      </div>

      <div className="space-y-2">
        <SearchCombobox
          id="lease-lessee"
          label={t.lessee}
          hint={t.lesseeHint}
          placeholder={t.lesseePlaceholder}
          noResultsText={t.lesseeNoResults}
          error={errors.lesseeId?.message}
          value={lessee ? { id: lessee.id, label: lessee.name } : null}
          search={searchPeople}
          onSelect={(item) => {
            onLesseeChange(item ? { id: item.id, name: item.label } : null);
            form.setValue("lesseeId", item?.id ?? "", {
              shouldDirty: true,
              shouldValidate: form.formState.isSubmitted,
            });
          }}
        />
        <p className="text-sm">
          <Link href={createPersonHref} className="text-primary underline underline-offset-2">
            {t.createPerson}
          </Link>
        </p>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">{t.guarantors}</p>
        {guarantors.length > 0 ? (
          <ul className="space-y-2">
            {guarantors.map((guarantor) => (
              <li
                key={guarantor.id}
                className="flex items-center justify-between gap-3 rounded-md bg-muted px-3 py-1"
              >
                <span className="text-sm break-words">{guarantor.name}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={t.remove(guarantor.name)}
                  onClick={() => {
                    const next = guarantors.filter((g) => g.id !== guarantor.id);
                    onGuarantorsChange(next);
                    form.setValue(
                      "guarantorIds",
                      next.map((g) => g.id),
                      { shouldDirty: true },
                    );
                  }}
                >
                  Quitar
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        {guarantors.length < MAX_GUARANTORS_PER_CONTRACT ? (
          <SearchCombobox
            // Se vuelve a montar al agregar uno: asi el campo queda vacio para buscar el siguiente.
            key={guarantors.length}
            id="lease-guarantor"
            label={t.guarantorPlaceholder}
            hint={t.guarantorsHint}
            noResultsText={t.lesseeNoResults}
            error={errors.guarantorIds?.message}
            value={null}
            search={searchPeople}
            onSelect={(item) => {
              if (!item || guarantors.some((g) => g.id === item.id)) return;
              const next = [...guarantors, { id: item.id, name: item.label }];
              onGuarantorsChange(next);
              form.setValue(
                "guarantorIds",
                next.map((g) => g.id),
                { shouldDirty: true },
              );
            }}
          />
        ) : null}
      </div>
    </div>
  );
}
