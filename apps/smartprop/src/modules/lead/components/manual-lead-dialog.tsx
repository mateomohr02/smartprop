"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  MANUAL_LEAD_SOURCES,
  type ListingListItemDto,
  type UserLookupDto,
} from "@smartprop/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Select, Textarea } from "@/components/ui/select";
import { leadPath } from "@/config/routes";
import { createManualLeadAction } from "../actions/lead.actions";
import { applyFieldErrors } from "../lib/form-errors";
import { MANUAL_SOURCE_OPTIONS, MESSAGES, failureText } from "../messages";
import {
  EMPTY_MANUAL_LEAD,
  ManualLeadFormResolverSchema,
  type ManualLeadFormValues,
  type ManualLeadPayload,
} from "../schemas/manual-lead-form.schema";

const FIELDS = ["name", "phone", "email", "source", "listingId", "assignedUserId", "message"];

export interface ManualLeadDialogProps {
  listings: readonly Pick<ListingListItemDto, "id" | "title">[];
  /** Compañeros activos para asignar (`GET /users/lookup`, tambien para el rol agente; la API decide si puede). */
  agents: readonly UserLookupDto[];
  /** Texto del boton que abre el dialogo (el vacio de P4 usa otro). */
  triggerLabel?: string;
  triggerVariant?: "default" | "outline";
}

/**
 * Carga manual (P4, D6): consulta recibida por WhatsApp, telefono u oficina, "solo lo minimo para que se use".
 * Formulario con React Hook Form y el `CreateManualLeadSchema` de `packages/shared`; la API vuelve a validar.
 */
export function ManualLeadDialog({
  listings,
  agents,
  triggerLabel = MESSAGES.list.manualButton,
  triggerVariant = "default",
}: ManualLeadDialogProps) {
  const t = MESSAGES.manual;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ id: string } | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError: setFieldError,
    formState: { errors },
  } = useForm<ManualLeadFormValues, unknown, ManualLeadPayload>({
    resolver: zodResolver(ManualLeadFormResolverSchema),
    defaultValues: EMPTY_MANUAL_LEAD,
  });

  function close() {
    setOpen(false);
    setError(null);
    reset(EMPTY_MANUAL_LEAD);
  }

  const onSubmit = handleSubmit((values) => {
    setError(null);
    startTransition(async () => {
      const result = await createManualLeadAction(values);
      if (result.ok) {
        setCreated({ id: result.data.id });
        close();
        router.refresh();
        return;
      }
      if (result.kind === "validation") {
        const general = applyFieldErrors(result.fieldErrors, setFieldError, FIELDS);
        setError(general[0] ?? (result.fieldErrors.length === 0 ? result.message : null));
        return;
      }
      setError(failureText(result.kind, result.code, result.message));
    });
  });

  return (
    <>
      <Button
        type="button"
        variant={triggerVariant}
        onClick={() => {
          setCreated(null);
          setOpen(true);
        }}
      >
        {triggerLabel}
      </Button>
      {created ? (
        <Alert variant="success" className="basis-full">
          {t.saved}{" "}
          <Link href={leadPath(created.id)} className="font-medium underline underline-offset-2">
            Abrir el lead
          </Link>
        </Alert>
      ) : null}

      <Modal open={open} title={t.title} onClose={close} busy={isPending}>
        <form onSubmit={onSubmit} noValidate className="space-y-3" aria-busy={isPending}>
          {error ? <Alert variant="error">{error}</Alert> : null}
          <FormField id="mm-name" label={t.name} error={errors.name?.message}>
            {(control) => (
              <Input {...control} autoComplete="off" maxLength={120} {...register("name")} />
            )}
          </FormField>
          <FormField id="mm-phone" label={t.phone} error={errors.phone?.message}>
            {(control) => (
              <Input
                {...control}
                type="tel"
                inputMode="tel"
                autoComplete="off"
                maxLength={30}
                {...register("phone")}
              />
            )}
          </FormField>
          <FormField id="mm-email" label={t.email} error={errors.email?.message} hint={t.hint}>
            {(control) => (
              <Input
                {...control}
                type="email"
                inputMode="email"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                {...register("email")}
              />
            )}
          </FormField>
          <FormField id="mm-source" label={t.source} error={errors.source?.message}>
            {(control) => (
              <Select {...control} {...register("source")}>
                {MANUAL_LEAD_SOURCES.map((source) => (
                  <option key={source} value={source}>
                    {MANUAL_SOURCE_OPTIONS[source]}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <FormField id="mm-listing" label={t.listing} error={errors.listingId?.message}>
            {(control) => (
              <Select {...control} {...register("listingId")}>
                <option value="">{t.noListing}</option>
                {listings.map((listing) => (
                  <option key={listing.id} value={listing.id}>
                    {listing.title ?? MESSAGES.list.noListing}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          {agents.length > 0 ? (
            <FormField id="mm-agent" label={t.assignee} error={errors.assignedUserId?.message}>
              {(control) => (
                <Select {...control} {...register("assignedUserId")}>
                  <option value="">{t.unassigned}</option>
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
          ) : null}
          <FormField id="mm-message" label={t.message} error={errors.message?.message}>
            {(control) => <Textarea {...control} rows={3} {...register("message")} />}
          </FormField>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={close} disabled={isPending}>
              {t.cancel}
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? t.saving : t.save}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
