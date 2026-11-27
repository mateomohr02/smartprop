"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { DocumentDto, LeaseContractDetailDto, UserRole } from "@smartprop/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { FormProvider, useForm, type Path, type Resolver } from "react-hook-form";
import type { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ArrowLeftIcon } from "@/components/ui/icons";
import { BASE_PATH } from "@/config/routes";
import { ContractDocuments } from "@/modules/management/documents/components/contract-documents";
import {
  createLeaseAction,
  replaceGuarantorsAction,
  replaceLineTemplatesAction,
  updateLeaseAction,
} from "../actions/lease.actions";
import { formFieldOf } from "../lib/field-errors";
import { LEASES_PATH, leaseEditPath, leasePath } from "../lib/paths";
import { ownersIssue, propertyInfoOfLease, type PropertyInfo } from "../lib/property-info";
import {
  MESSAGES,
  STATUS_LABELS,
  STATUS_TONES,
  WIZARD_STEPS,
  failureText,
  hasCodeText,
  type WizardStep,
} from "../messages";
import {
  STEP_SCHEMAS,
  createBody,
  emptyLeaseForm,
  leaseToForm,
  step1Body,
  step2Body,
  step3Body,
  step4Body,
  step5DepositBody,
  step5LinesBody,
  type LeaseFormValues,
} from "../schemas/lease-form.schema";
import type { ActionResult } from "../types/action-result";
import { LeaseSummary } from "./lease-summary";
import { StepDepositLines } from "./step-deposit-lines";
import { StepParties, type PersonChoice } from "./step-parties";
import { StepAdjustment, StepFees, StepTerms } from "./step-terms";

export interface LeaseWizardProps {
  role: UserRole;
  /** Borrador que se sigue editando; `null` para un contrato nuevo. */
  lease: LeaseContractDetailDto | null;
  initialStep: WizardStep;
  documents: readonly DocumentDto[] | null;
  timeZone: string;
  /** Ruta para crear una persona nueva (G2). */
  createPersonHref: string;
}

type Banner = { tone: "success" | "error"; text: string } | null;
type Failure = Extract<ActionResult<unknown>, { ok: false }>;

const t = MESSAGES.wizard;

/** Un resolver de `zod` por paso: solo se validan los campos del paso que se guarda. */
const resolverFor = zodResolver as unknown as (schema: z.ZodType) => Resolver<LeaseFormValues>;

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, index) => id === b[index]);

/**
 * G4 · Alta guiada de un contrato en seis pasos. Cada paso se guarda contra la API al avanzar: el borrador se crea al
 * terminar el paso 2 (la API exige inmueble, inquilino, plazo y monto desde el alta) y de ahi en mas cada paso lo
 * actualiza. Formularios con React Hook Form; las reglas por regimen salen de `packages/shared` y los errores por campo de
 * la API (422, incluido `LEASE_REGIME_MISMATCH`) se muestran junto al campo.
 */
export function LeaseWizard({
  role,
  lease: initialLease,
  initialStep,
  documents,
  timeZone,
  createPersonHref,
}: LeaseWizardProps) {
  const router = useRouter();
  const [lease, setLease] = useState<LeaseContractDetailDto | null>(initialLease);
  const [step, setStep] = useState<WizardStep>(initialLease ? initialStep : 1);
  const [banner, setBanner] = useState<Banner>(null);
  const [busy, setBusy] = useState(false);
  const [property, setProperty] = useState<PropertyInfo | null>(
    initialLease ? propertyInfoOfLease(initialLease) : null,
  );
  const [lessee, setLessee] = useState<PersonChoice | null>(
    initialLease ? { id: initialLease.lessee.id, name: initialLease.lessee.name } : null,
  );
  const [guarantors, setGuarantors] = useState<PersonChoice[]>(
    initialLease ? initialLease.guarantors.map((g) => ({ id: g.id, name: g.name })) : [],
  );

  const stepRef = useRef<WizardStep>(step);
  useEffect(() => {
    stepRef.current = step;
  }, [step]);

  const form = useForm<LeaseFormValues>({
    resolver: (values, context, options) => {
      const current = stepRef.current;
      if (current < 1 || current > 5) return { values, errors: {} };
      const schema = STEP_SCHEMAS[current as 1 | 2 | 3 | 4 | 5];
      return resolverFor(schema)(values, context, options);
    },
    defaultValues: initialLease ? leaseToForm(initialLease) : emptyLeaseForm(),
  });

  /** Pone los errores por campo de la API en el formulario y arma el aviso general. */
  function reportFailure(result: Failure) {
    const texts: string[] = [];
    for (const error of result.fieldErrors) {
      const field = formFieldOf(error.field);
      if (field)
        form.setError(field as Path<LeaseFormValues>, { type: "server", message: error.message });
      texts.push(error.message);
    }
    const text =
      result.kind === "validation" && texts.length > 0 && !hasCodeText(result.code)
        ? `Revisá los datos: ${texts.join(" ")}`
        : failureText(result.kind, result.code, result.message);
    setBanner({ tone: "error", text });
  }

  function syncUrl(leaseId: string, nextStep: WizardStep) {
    // Mantiene la URL real (recargar o compartir vuelve al mismo lugar) sin recargar la pagina.
    window.history.replaceState(null, "", `${BASE_PATH}${leaseEditPath(leaseId, nextStep)}`);
  }

  /** Guarda el paso actual. `true` si se guardo (o no habia nada que guardar), `false` si hubo errores ya mostrados. */
  async function persist(values: LeaseFormValues): Promise<boolean> {
    // El contrato guardado hasta ahora: cada llamada lo reemplaza por la respuesta de la API.
    const box: { lease: LeaseContractDetailDto | null } = { lease };
    const take = (result: ActionResult<LeaseContractDetailDto>): boolean => {
      if (!result.ok) {
        // Un guardado a medias (paso 5) no pierde lo que ya quedo guardado.
        if (box.lease) setLease(box.lease);
        reportFailure(result);
        return false;
      }
      box.lease = result.data;
      return true;
    };

    const current = box.lease;
    switch (step) {
      case 1: {
        if (current === null) {
          const issue = property ? ownersIssue(property) : null;
          if (issue !== null) {
            setBanner({
              tone: "error",
              text: failureText(
                "validation",
                issue === "none" ? "OWNERS_REQUIRED" : "OWNER_SHARES_INVALID",
                "",
              ),
            });
            return false;
          }
          return true; // se guarda junto con el paso 2
        }
        if (values.lesseeId !== current.lessee.id) {
          if (!take(await updateLeaseAction(current.id, step1Body(values)))) return false;
        }
        const saved = current.guarantors.map((g) => g.id);
        if (!sameIds(saved, values.guarantorIds)) {
          if (!take(await replaceGuarantorsAction(current.id, values.guarantorIds))) return false;
        }
        break;
      }
      case 2: {
        if (current === null) {
          if (!take(await createLeaseAction(createBody(values)))) return false;
          if (box.lease) syncUrl(box.lease.id, 3);
        } else if (!take(await updateLeaseAction(current.id, step2Body(values)))) return false;
        break;
      }
      case 3:
      case 4: {
        if (current === null) return false;
        const body = step === 3 ? step3Body(values) : step4Body(values);
        if (!take(await updateLeaseAction(current.id, body))) return false;
        break;
      }
      case 5: {
        if (current === null) return false;
        if (!take(await updateLeaseAction(current.id, step5DepositBody(values)))) return false;
        if (!take(await replaceLineTemplatesAction(current.id, step5LinesBody(values))))
          return false;
        break;
      }
      default:
        return true;
    }
    if (box.lease) {
      setLease(box.lease);
      form.reset(leaseToForm(box.lease));
    }
    return true;
  }

  /** Valida y guarda el paso actual. */
  async function saveStep(): Promise<boolean> {
    if (step === 6) return true;
    let ok = false;
    // `handleSubmit` entrega solo los campos del paso (el schema de cada paso descarta el resto): se leen todos del formulario.
    await form.handleSubmit(async () => {
      ok = await persist(form.getValues());
    })();
    return ok;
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

  const canOpen = (target: WizardStep) => target <= 2 || lease !== null;

  async function goTo(target: WizardStep) {
    if (target === step || busy) return;
    await run(async () => {
      // Con cambios sin guardar de un contrato ya creado se guardan antes de salir del paso.
      if (lease !== null && form.formState.isDirty && !(await saveStep())) return;
      setStep(target);
      if (lease) syncUrl(lease.id, target);
    });
  }

  const next = () =>
    run(async () => {
      if (!(await saveStep())) return;
      const target = Math.min(step + 1, 6) as WizardStep;
      setStep(target);
      // `lease` todavia no refleja el alta recien hecha: la URL ya se actualizo en `persist`.
      if (lease) syncUrl(lease.id, target);
    });

  const saveDraft = () =>
    run(async () => {
      if (step === 1 && lease === null) {
        setBanner({ tone: "error", text: t.draftNote });
        return;
      }
      if (await saveStep()) setBanner({ tone: "success", text: t.saved });
    });

  const status = lease?.status ?? "draft";

  if (lease !== null && lease.status !== "draft") {
    return (
      <div className="max-w-2xl space-y-3">
        <Alert variant="warning">{t.onlyDraft}</Alert>
        <Link
          href={leasePath(lease.id)}
          className="text-sm font-medium text-primary underline underline-offset-2"
        >
          {t.onlyDraftCta}
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-3xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm">
            <Link href={LEASES_PATH} className="text-primary underline underline-offset-2">
              <ArrowLeftIcon className="mr-1 inline size-4 align-text-bottom" />
              {t.back}
            </Link>
          </p>
          <h1 className="mt-1 text-2xl font-bold md:text-3xl">
            {lease === null ? t.newTitle : t.editTitle}
          </h1>
          {lease ? (
            <p className="text-sm text-muted-foreground">{`Contrato N.º ${lease.number}`}</p>
          ) : null}
        </div>
        {lease ? <Badge tone={STATUS_TONES[status]}>{STATUS_LABELS[status]}</Badge> : null}
      </div>

      <nav aria-label={t.stepsLabel}>
        <ol className="flex flex-wrap gap-2">
          {WIZARD_STEPS.map(({ step: target, label }) => (
            <li key={target}>
              <button
                type="button"
                aria-current={target === step ? "step" : undefined}
                disabled={!canOpen(target) || busy}
                onClick={() => void goTo(target)}
                className="chip disabled:opacity-50"
              >
                {target} · {label}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      {lease === null ? <p className="text-sm text-muted-foreground">{t.draftNote}</p> : null}

      {banner ? (
        <Alert variant={banner.tone === "success" ? "success" : "error"}>{banner.text}</Alert>
      ) : null}

      <FormProvider {...form}>
        <form
          noValidate
          aria-label={WIZARD_STEPS[step - 1]?.label}
          className="space-y-5 card p-4 md:p-5"
          onSubmit={(event) => {
            event.preventDefault();
            void next();
          }}
        >
          <h2 className="text-lg font-semibold">{WIZARD_STEPS[step - 1]?.label}</h2>
          {step === 1 ? (
            <StepParties
              propertyLocked={lease !== null}
              property={property}
              onPropertyChange={setProperty}
              lessee={lessee}
              onLesseeChange={setLessee}
              guarantors={guarantors}
              onGuarantorsChange={setGuarantors}
              createPersonHref={createPersonHref}
            />
          ) : null}
          {step === 2 ? <StepTerms /> : null}
          {step === 3 ? <StepAdjustment /> : null}
          {step === 4 ? <StepFees /> : null}
          {step === 5 ? <StepDepositLines /> : null}
          {step === 6 && lease ? (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">{t.step6.text}</p>
              <LeaseSummary lease={lease} timeZone={timeZone} />
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
            {step > 1 ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void goTo((step - 1) as WizardStep)}
              >
                {t.previous}
              </Button>
            ) : null}
            {step < 6 ? (
              <Button type="submit" disabled={busy}>
                {busy ? t.working : t.next}
              </Button>
            ) : lease ? (
              <Button type="button" onClick={() => router.push(leasePath(lease.id))}>
                {t.finish}
              </Button>
            ) : null}
            {step < 6 ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void saveDraft()}
              >
                {t.saveDraft}
              </Button>
            ) : null}
          </div>
        </form>
      </FormProvider>

      {step === 6 && lease ? (
        <div className="space-y-3">
          <ContractDocuments
            leaseId={lease.id}
            role={role}
            documents={documents}
            timeZone={timeZone}
          />
          <p className="text-sm text-muted-foreground">{t.step6.activateNote}</p>
        </div>
      ) : null}
    </div>
  );
}
