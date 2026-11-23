"use client";

import { ArrowLeftIcon } from "@/components/ui/icons";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  LISTING_OPERATIONS,
  type ListingDetailDto,
  type ListingDto,
  type ListingOperation,
  type PropertyDto,
  type PropertyMediaDto,
  type UserDto,
  type UserRole,
} from "@smartprop/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  FormProvider,
  useForm,
  type FieldValues,
  type Path,
  type UseFormSetError,
} from "react-hook-form";
import type { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BASE_PATH, ROUTES, propertyEditPath, propertyPath } from "@/config/routes";
import { saveListingAction, transitionListingAction } from "../actions/listing.actions";
import { savePropertyAction } from "../actions/property.actions";
import { toPublishIssues, type PublishIssue, type WizardStep } from "../lib/publish-errors";
import { MESSAGES, OPERATION_LABELS, STATUS_LABELS, failureText } from "../messages";
import {
  ListingFormResolverSchema,
  listingFieldToForm,
  listingToForm,
  sentLocales,
  type ListingFormValues,
} from "../schemas/listing-form.schema";
import {
  PropertyFormResolverSchema,
  propertyToForm,
  type PropertyFormValues,
} from "../schemas/property-form.schema";
import type { ActionResult, FieldError } from "../types/action-result";
import type { Catalogs } from "../server/loaders";
import { ListingActions } from "./listing-actions";
import { MediaManager } from "./media-manager";
import { StepListing } from "./step-listing";
import { StepProperty } from "./step-property";

export interface PropertyWizardProps {
  role: UserRole;
  catalogs: Catalogs;
  agents: readonly UserDto[];
  property: PropertyDto | null;
  /** Publicacion que se edita; `null` si todavia no hay (se crea en el paso 2). */
  listing: ListingDetailDto | null;
  /** Operacion de la publicacion nueva (cuando el inmueble ya tiene otras). */
  newOperation?: ListingOperation | undefined;
  initialStep: WizardStep;
}

const STEPS: { step: WizardStep; label: string }[] = [
  { step: 1, label: "Inmueble" },
  { step: 2, label: "Publicación" },
  { step: 3, label: "Fotos" },
];

type Banner = { tone: "success" | "error"; text: string } | null;
type PropertyPayload = z.output<typeof PropertyFormResolverSchema>;
type ListingPayload = z.output<typeof ListingFormResolverSchema>;

/** Pone los errores por campo de la API (422) en el formulario. Devuelve los textos para el aviso general. */
function applyFieldErrors<T extends FieldValues>(
  errors: readonly FieldError[],
  setError: UseFormSetError<T>,
  rename: (field: string) => string = (field) => field,
): string[] {
  for (const error of errors) {
    setError(rename(error.field) as Path<T>, { type: "server", message: error.message });
  }
  return errors.map((error) => error.message);
}

/**
 * P3 · Alta y edicion en tres pasos (Inmueble, Publicacion, Fotos). Cada paso se guarda contra la API al pasar al
 * siguiente o con "Guardar borrador"; "Publicar" guarda lo pendiente y hace la transicion de L02. Los formularios
 * son de React Hook Form y validan con los schemas de `packages/shared`; los errores por campo de la API (422,
 * incluido `PUBLISH_VALIDATION_FAILED`) se muestran junto al campo.
 */
export function PropertyWizard({
  role,
  catalogs,
  agents,
  property: initialProperty,
  listing: initialListing,
  newOperation,
  initialStep,
}: PropertyWizardProps) {
  const router = useRouter();
  const [property, setProperty] = useState<PropertyDto | null>(initialProperty);
  const [listing, setListing] = useState<ListingDto | ListingDetailDto | null>(initialListing);
  const [media, setMedia] = useState<PropertyMediaDto[]>(initialProperty?.media ?? []);
  const [step, setStep] = useState<WizardStep>(
    initialProperty === null ? 1 : initialStep === 3 && initialListing === null ? 2 : initialStep,
  );
  const [banner, setBanner] = useState<Banner>(null);
  const [issues, setIssues] = useState<PublishIssue[]>([]);
  const [busy, setBusy] = useState(false);

  const propertyForm = useForm<PropertyFormValues, unknown, PropertyPayload>({
    resolver: zodResolver(PropertyFormResolverSchema),
    defaultValues: propertyToForm(initialProperty),
  });
  const listingForm = useForm<ListingFormValues, unknown, ListingPayload>({
    resolver: zodResolver(ListingFormResolverSchema),
    defaultValues: listingToForm(initialListing, newOperation),
  });
  const propertyDirty = propertyForm.formState.isDirty;
  const listingDirty = listingForm.formState.isDirty;

  const closed = listing?.status === "closed";

  function syncUrl(propertyId: string, listingId: string | null, nextStep: WizardStep) {
    // Mantiene la URL real (recargar o compartir vuelve al mismo lugar) sin recargar la pagina.
    const path = propertyEditPath(propertyId, {
      ...(listingId ? { listing: listingId } : {}),
      step: nextStep,
    });
    window.history.replaceState(null, "", `${BASE_PATH}${path}`);
  }

  /** Guarda el paso 1. Devuelve el inmueble guardado o `null` si hubo errores (ya mostrados). */
  async function saveProperty(): Promise<PropertyDto | null> {
    let saved: PropertyDto | null = null;
    await propertyForm.handleSubmit(async (payload) => {
      const result: ActionResult<PropertyDto> = await savePropertyAction(
        property?.id ?? null,
        payload,
      );
      if (result.ok) {
        saved = result.data;
        setProperty(result.data);
        propertyForm.reset(propertyToForm(result.data));
        return;
      }
      const texts = applyFieldErrors(result.fieldErrors, propertyForm.setError);
      setBanner({
        tone: "error",
        text:
          texts.length > 0
            ? `Revisá los datos: ${texts.join(" ")}`
            : failureText(result.kind, result.code, result.message),
      });
    })();
    return saved;
  }

  /** Guarda el paso 2 (necesita el inmueble ya guardado). */
  async function saveListing(propertyId: string): Promise<ListingDto | null> {
    let saved: ListingDto | null = null;
    await listingForm.handleSubmit(async (payload) => {
      const locales = sentLocales(listingForm.getValues());
      const result = await saveListingAction(listing?.id ?? null, propertyId, payload);
      if (result.ok) {
        saved = result.data;
        setListing(result.data);
        listingForm.reset(listingToForm(result.data));
        return;
      }
      const texts = applyFieldErrors(result.fieldErrors, listingForm.setError, (field) =>
        listingFieldToForm(field, locales),
      );
      setBanner({
        tone: "error",
        text:
          texts.length > 0
            ? `Revisá los datos: ${texts.join(" ")}`
            : failureText(result.kind, result.code, result.message),
      });
    })();
    return saved;
  }

  async function saveCurrent(): Promise<{ propertyId: string; listingId: string | null } | null> {
    if (step === 1) {
      const saved = !property || propertyDirty ? await saveProperty() : property;
      return saved ? { propertyId: saved.id, listingId: listing?.id ?? null } : null;
    }
    if (property === null) return null;
    if (step === 2) {
      const saved = !listing || listingDirty ? await saveListing(property.id) : listing;
      return saved ? { propertyId: property.id, listingId: saved.id } : null;
    }
    return { propertyId: property.id, listingId: listing?.id ?? null };
  }

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setBanner(null);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  }

  const canOpen = (target: WizardStep) =>
    target === 1 || (target === 2 && property !== null) || (target === 3 && listing !== null);

  function goTo(target: WizardStep, ids?: { propertyId: string; listingId: string | null }) {
    setStep(target);
    const propertyId = ids?.propertyId ?? property?.id;
    if (propertyId) syncUrl(propertyId, ids?.listingId ?? listing?.id ?? null, target);
  }

  const next = () =>
    run(async () => {
      const ids = await saveCurrent();
      if (ids && step < 3) goTo((step + 1) as WizardStep, ids);
    });

  const saveDraft = () =>
    run(async () => {
      const ids = await saveCurrent();
      if (ids) {
        goTo(step, ids);
        setBanner({
          tone: "success",
          text:
            status === undefined || status === "draft"
              ? MESSAGES.done.saved
              : MESSAGES.done.savedChanges,
        });
      }
    });

  const publish = () =>
    run(async () => {
      setIssues([]);
      const savedProperty = !property || propertyDirty ? await saveProperty() : property;
      if (!savedProperty) return setStep(1);
      const savedListing = !listing || listingDirty ? await saveListing(savedProperty.id) : listing;
      if (!savedListing) return setStep(2);
      goTo(step, { propertyId: savedProperty.id, listingId: savedListing.id });

      const result = await transitionListingAction(savedListing.id, { to: "published" });
      if (result.ok) {
        setListing({ ...savedListing, ...result.data });
        setBanner({ tone: "success", text: MESSAGES.done.published });
        router.refresh();
        return;
      }
      const found =
        result.code === "PUBLISH_VALIDATION_FAILED" ? toPublishIssues(result.fieldErrors) : null;
      if (found) {
        setIssues(found);
        return;
      }
      setBanner({ tone: "error", text: failureText(result.kind, result.code, result.message) });
    });

  const operationsInUse = new Set((property?.listings ?? []).map((l) => l.operation));
  const freeOperations = LISTING_OPERATIONS.filter((operation) => !operationsInUse.has(operation));
  const status = listing?.status;
  const stepIssues = (target: WizardStep) => issues.filter((issue) => issue.step === target);

  return (
    <div className="max-w-4xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm">
            <Link href={ROUTES.properties} className="text-primary underline underline-offset-2">
              <ArrowLeftIcon className="mr-1 inline size-4 align-text-bottom" />
              Propiedades
            </Link>
            {property ? (
              <>
                {" · "}
                <Link
                  href={propertyPath(property.id, listing ? { listing: listing.id } : {})}
                  className="text-primary underline underline-offset-2"
                >
                  Ver la ficha
                </Link>
              </>
            ) : null}
          </p>
          <h1 className="mt-1 text-2xl font-bold md:text-3xl">
            {property === null ? "Nueva propiedad" : "Editar propiedad"}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {status ? (
            <Badge tone={status === "published" ? "ok" : status === "paused" ? "warn" : "muted"}>
              {status === "closed" && listing?.closedReason
                ? listing.closedReason === "sold"
                  ? "Vendida"
                  : "Alquilada"
                : STATUS_LABELS[status]}
            </Badge>
          ) : null}
          {listing && listing.status !== "draft" ? (
            <ListingActions
              role={role}
              listing={{
                id: listing.id,
                propertyId: listing.propertyId,
                operation: listing.operation,
                status: listing.status,
                title: listing.translations.find((t) => t.locale === "es")?.title ?? "",
              }}
              onChanged={(to) => setListing({ ...listing, status: to })}
            />
          ) : null}
        </div>
      </div>

      {property && (property.listings.length > 0 || freeOperations.length > 0) ? (
        <nav aria-label="Publicaciones del inmueble" className="flex flex-wrap gap-2 text-sm">
          {property.listings.map((summary) => (
            <Link
              key={summary.id}
              href={propertyEditPath(property.id, { listing: summary.id, step: 2 })}
              aria-current={summary.id === listing?.id ? "true" : undefined}
              className="chip"
            >
              {OPERATION_LABELS[summary.operation]} · {STATUS_LABELS[summary.status]}
            </Link>
          ))}
          {freeOperations.map((operation) => (
            <Link
              key={operation}
              href={propertyEditPath(property.id, { listing: "nueva", operation, step: 2 })}
              className="chip text-primary"
            >
              + Publicar en {OPERATION_LABELS[operation].toLowerCase()}
            </Link>
          ))}
        </nav>
      ) : null}

      <ol aria-label="Pasos" className="flex flex-wrap gap-2">
        {STEPS.map(({ step: target, label }) => (
          <li key={target}>
            <button
              type="button"
              aria-current={target === step ? "step" : undefined}
              disabled={!canOpen(target) || busy}
              onClick={() => goTo(target)}
              className="chip disabled:opacity-50"
            >
              {target} · {label}
              {stepIssues(target).length > 0 ? (
                <span className="ml-1 text-err">({stepIssues(target).length})</span>
              ) : null}
            </button>
          </li>
        ))}
      </ol>

      {banner ? (
        <Alert variant={banner.tone === "success" ? "success" : "error"}>
          {banner.text}
          {banner.tone === "success" && status === "published" ? (
            <>
              {" "}
              <Link href={ROUTES.properties} className="font-medium underline underline-offset-2">
                Volver a propiedades
              </Link>
            </>
          ) : null}
        </Alert>
      ) : null}

      {issues.length > 0 ? (
        <Alert variant="error">
          <p className="font-medium">{MESSAGES.failures.publish(issues.length)}</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {issues.map((issue) => (
              <li key={`${issue.field}-${issue.code}`}>
                {issue.message}
                {issue.step ? (
                  <>
                    {" "}
                    <button
                      type="button"
                      className="font-medium underline underline-offset-2"
                      onClick={() => goTo(issue.step as WizardStep)}
                    >
                      Ir al paso {issue.step}
                    </button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </Alert>
      ) : null}

      <FormProvider {...propertyForm}>
        <form
          noValidate
          hidden={step !== 1}
          aria-label="Datos del inmueble"
          onSubmit={(event) => {
            event.preventDefault();
            void next();
          }}
        >
          <StepProperty
            propertyTypes={catalogs.propertyTypes}
            amenities={catalogs.amenities}
            roomTypes={catalogs.roomTypes}
            initialLocation={{
              locality: initialProperty?.locality ?? null,
              neighborhood: initialProperty?.neighborhood ?? null,
            }}
            publishIssues={issues}
          />
        </form>
      </FormProvider>

      <FormProvider {...listingForm}>
        <form
          noValidate
          hidden={step !== 2}
          aria-label="Datos de la publicación"
          onSubmit={(event) => {
            event.preventDefault();
            void next();
          }}
        >
          <StepListing
            agents={agents}
            operationLocked={listing !== null}
            readOnly={closed}
            publishIssues={issues}
          />
        </form>
      </FormProvider>

      {step === 3 && property ? (
        <MediaManager
          propertyId={property.id}
          media={media}
          onMediaChange={setMedia}
          publishMessage={
            issues
              .filter((issue) => issue.step === 3)
              .map((issue) => issue.message)
              .join(" ") || undefined
          }
        />
      ) : null}

      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
        {step > 1 ? (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => goTo((step - 1) as WizardStep)}
          >
            Anterior
          </Button>
        ) : null}
        {step < 3 ? (
          <Button
            type="button"
            disabled={busy || (step === 2 && closed)}
            onClick={() => void next()}
          >
            {busy ? MESSAGES.actions.working : "Guardar y seguir"}
          </Button>
        ) : null}
        {step < 3 && !(step === 2 && closed) ? (
          <Button type="button" variant="outline" disabled={busy} onClick={() => void saveDraft()}>
            {status === undefined || status === "draft" ? "Guardar borrador" : "Guardar cambios"}
          </Button>
        ) : null}
        {!closed && (status === undefined || status === "draft") ? (
          <Button type="button" disabled={busy} onClick={() => void publish()}>
            {MESSAGES.actions.publish}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
