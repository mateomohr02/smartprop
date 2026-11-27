"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  PERSON_DOCUMENT_TYPES,
  PERSON_KINDS,
  PERSON_ROLES,
  type PersonDto,
} from "@smartprop/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Checkbox, Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { applyFieldErrors } from "@/modules/lead/lib/form-errors";
import { failureText } from "../../shared/messages";
import { MANAGEMENT_ROUTES, personPath } from "../../shared/routes";
import {
  convertContactAction,
  createPersonAction,
  updatePersonAction,
} from "../actions/people.actions";
import { DOCUMENT_TYPE_LABELS, KIND_LABELS, PEOPLE_MESSAGES, ROLE_LABELS } from "../messages";
import {
  buildPersonBody,
  EMPTY_PERSON,
  PERSON_FIELDS,
  personResolverSchema,
  personToFormValues,
  type PersonFormValues,
} from "../schemas/person-form.schema";

export interface PersonFormProps {
  /** `create`: alta; `edit`: edicion de `person`; `contact`: «convertir contacto» (`contactId`). */
  mode: "create" | "edit" | "contact";
  person?: PersonDto;
  contactId?: string;
  /**
   * El rol puede cargar el CBU y el alias (dueño y administrador). Para el agente los campos no se muestran ni viajan:
   * ocultarlos es comodidad, la API responde 403 si llegaran (SEC-38).
   */
  canEditBank: boolean;
}

interface Duplicate {
  existingId: string | null;
}

/**
 * Alta y edicion de una persona (G2) con React Hook Form y los schemas de `packages/shared` (la API vuelve a validar).
 * El 409 `PERSON_DUPLICATE` ofrece ir a la persona existente en vez de duplicarla (L14-04).
 */
export function PersonForm({ mode, person, contactId, canEditBank }: PersonFormProps) {
  const t = PEOPLE_MESSAGES.form;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<Duplicate | null>(null);
  const fromContact = mode === "contact";
  const resolverSchema = useMemo(
    () => personResolverSchema(mode, { bank: canEditBank }),
    [mode, canEditBank],
  );
  const {
    register,
    handleSubmit,
    getValues,
    setError: setFieldError,
    formState: { errors },
  } = useForm<PersonFormValues, unknown, Record<string, unknown>>({
    resolver: zodResolver(resolverSchema),
    defaultValues: person ? personToFormValues(person) : EMPTY_PERSON,
  });
  const rolesError = errors.roles?.message;

  const onSubmit = handleSubmit(() => {
    // El resolver ya valido con el schema compartido; la accion manda el mismo cuerpo y la API vuelve a validar.
    const body = buildPersonBody(getValues(), { bank: canEditBank, fromContact });
    setError(null);
    setDuplicate(null);
    startTransition(async () => {
      const result =
        mode === "edit" && person
          ? await updatePersonAction(person.id, body)
          : mode === "contact" && contactId
            ? await convertContactAction(contactId, body)
            : await createPersonAction(body);
      if (result.ok) {
        router.push(personPath(result.data.id));
        router.refresh();
        return;
      }
      if (result.code === "PERSON_DUPLICATE") {
        setDuplicate({ existingId: result.existingId ?? null });
        return;
      }
      if (result.kind === "validation") {
        const general = applyFieldErrors(result.fieldErrors, setFieldError, [...PERSON_FIELDS]);
        setError(general[0] ?? (result.fieldErrors.length === 0 ? result.message : null));
        return;
      }
      setError(failureText(result.kind, result.code, result.message));
    });
  });

  const cancelHref = person ? personPath(person.id) : MANAGEMENT_ROUTES.people;

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-5" aria-busy={isPending}>
      {fromContact ? <Alert variant="info">{t.fromContactText}</Alert> : null}
      {duplicate ? (
        <Alert variant="warning">
          <p className="font-medium">{t.duplicateTitle}</p>
          <p>{t.duplicateText}</p>
          {duplicate.existingId ? (
            <p className="mt-1">
              <Link
                href={personPath(duplicate.existingId)}
                className="font-medium underline underline-offset-2"
              >
                {t.duplicateLink}
              </Link>
            </p>
          ) : null}
        </Alert>
      ) : null}
      {error ? <Alert variant="error">{error}</Alert> : null}

      <div className="grid gap-4 md:grid-cols-2">
        <FormField id="pf-kind" label={t.kind} error={errors.kind?.message}>
          {(control) => (
            <Select {...control} {...register("kind")}>
              {PERSON_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {KIND_LABELS[kind]}
                </option>
              ))}
            </Select>
          )}
        </FormField>
        {fromContact ? null : (
          <FormField id="pf-name" label={t.name} error={errors.name?.message}>
            {(control) => (
              <Input {...control} autoComplete="off" maxLength={160} {...register("name")} />
            )}
          </FormField>
        )}
      </div>

      <fieldset
        className="space-y-2"
        aria-describedby="pf-roles-hint"
        aria-invalid={rolesError ? true : undefined}
      >
        <legend className="text-sm font-medium">{t.roles}</legend>
        <p id="pf-roles-hint" className="text-xs text-muted-foreground">
          {t.rolesHint}
        </p>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          {PERSON_ROLES.map((role) => (
            <Checkbox
              key={role}
              value={role}
              label={ROLE_LABELS[role]}
              className="min-h-11 items-center rounded-md bg-surface px-3 shadow-card"
              {...register("roles")}
            />
          ))}
        </div>
        {rolesError ? (
          <p role="alert" className="text-xs text-err">
            {rolesError}
          </p>
        ) : null}
      </fieldset>

      <div className="grid gap-4 md:grid-cols-2">
        <FormField id="pf-doctype" label={t.documentType} error={errors.documentType?.message}>
          {(control) => (
            <Select {...control} {...register("documentType")}>
              <option value="">{t.noDocumentType}</option>
              {PERSON_DOCUMENT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {DOCUMENT_TYPE_LABELS[type]}
                </option>
              ))}
            </Select>
          )}
        </FormField>
        <FormField
          id="pf-docnumber"
          label={t.documentNumber}
          error={errors.documentNumber?.message}
          hint={t.documentHint}
        >
          {(control) => (
            <Input
              {...control}
              inputMode="text"
              autoComplete="off"
              maxLength={40}
              {...register("documentNumber")}
            />
          )}
        </FormField>
        {fromContact ? null : (
          <>
            <FormField id="pf-email" label={t.email} error={errors.email?.message}>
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
            <FormField
              id="pf-phone"
              label={t.phone}
              error={errors.phone?.message}
              hint={t.phoneHint}
            >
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
          </>
        )}
        <FormField
          id="pf-address"
          label={t.address}
          error={errors.address?.message}
          className="md:col-span-2"
        >
          {(control) => (
            <Input {...control} autoComplete="off" maxLength={200} {...register("address")} />
          )}
        </FormField>
      </div>

      {canEditBank ? (
        <div className="grid gap-4 md:grid-cols-2">
          <FormField id="pf-cbu" label={t.cbu} error={errors.cbu?.message} hint={t.cbuHint}>
            {(control) => (
              <Input
                {...control}
                inputMode="numeric"
                autoComplete="off"
                maxLength={30}
                {...register("cbu")}
              />
            )}
          </FormField>
          <FormField id="pf-alias" label={t.cbuAlias} error={errors.cbuAlias?.message}>
            {(control) => (
              <Input
                {...control}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={20}
                {...register("cbuAlias")}
              />
            )}
          </FormField>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{t.bankNote}</p>
      )}

      <div className="flex flex-wrap justify-end gap-2 pt-2">
        <Link href={cancelHref} className={cn(buttonVariants({ variant: "outline" }))}>
          {t.cancel}
        </Link>
        <Button type="submit" disabled={isPending}>
          {isPending ? t.saving : t.save}
        </Button>
      </div>
    </form>
  );
}
