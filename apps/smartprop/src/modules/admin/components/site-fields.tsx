"use client";

import type { Locale, TenantSite } from "@smartprop/shared";
import { get, useFormContext, type FieldError, type Path } from "react-hook-form";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Checkbox, Select, Textarea } from "@/components/ui/select";
import { MESSAGES } from "../messages";

/**
 * Campos del editor de `TenantSite` (B2) sobre React Hook Form: leen sus errores del formulario por la ruta del
 * campo (`sections.0.props.headline.es`), que es la misma que usa la API en los errores por campo.
 */

export type SitePath = Path<TenantSite>;
export const sitePath = (path: string): SitePath => path as SitePath;

const idOf = (name: string) => `sf-${name.replace(/[^a-zA-Z0-9]+/g, "-")}`;

export function useFieldMessage(name: string): string | undefined {
  const {
    formState: { errors },
  } = useFormContext<TenantSite>();
  const error = get(errors, name) as FieldError | undefined;
  return typeof error?.message === "string" ? error.message : undefined;
}

export interface TextFieldProps {
  name: string;
  label: string;
  hint?: string;
  maxLength?: number;
  type?: "text" | "number" | "tel" | "url";
  inputMode?: "text" | "numeric" | "tel" | "url";
  className?: string;
}

export function TextField({
  name,
  label,
  hint,
  maxLength,
  type = "text",
  inputMode,
  className,
}: TextFieldProps) {
  const { register } = useFormContext<TenantSite>();
  const error = useFieldMessage(name);
  return (
    <FormField
      id={idOf(name)}
      label={label}
      hint={hint}
      error={error}
      {...(className ? { className } : {})}
    >
      {(control) => (
        <Input
          {...control}
          type={type}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          {...(maxLength ? { maxLength } : {})}
          {...(inputMode ? { inputMode } : {})}
          {...register(sitePath(name), type === "number" ? { valueAsNumber: true } : {})}
        />
      )}
    </FormField>
  );
}

export function SelectField({
  name,
  label,
  options,
}: {
  name: string;
  label: string;
  options: readonly { value: string; label: string }[];
}) {
  const { register } = useFormContext<TenantSite>();
  const error = useFieldMessage(name);
  return (
    <FormField id={idOf(name)} label={label} error={error}>
      {(control) => (
        <Select {...control} {...register(sitePath(name))}>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      )}
    </FormField>
  );
}

export function CheckField({
  name,
  label,
  disabled = false,
  hint,
}: {
  name: string;
  label: string;
  disabled?: boolean;
  hint?: string;
}) {
  const { register } = useFormContext<TenantSite>();
  const error = useFieldMessage(name);
  return (
    <div className="space-y-1">
      <Checkbox label={label} disabled={disabled} {...register(sitePath(name))} />
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      {error ? <p className="text-xs text-err">{error}</p> : null}
    </div>
  );
}

export interface LocalizedFieldProps {
  /** Ruta del texto por idioma (`sections.0.props.headline`); cada idioma es una subruta. */
  name: string;
  label: string;
  locales: readonly Locale[];
  maxLength: number;
  multiline?: boolean;
  optional?: boolean;
}

/**
 * Texto por idioma (D1.4): un campo por idioma habilitado, el principal primero. El idioma principal es el respaldo
 * de los demas, asi que `TenantSiteSchema` lo exige; los demas pueden quedar vacios (el sitio usa el principal).
 */
export function LocalizedField({
  name,
  label,
  locales,
  maxLength,
  multiline = false,
  optional = false,
}: LocalizedFieldProps) {
  const { register } = useFormContext<TenantSite>();
  const groupError = useFieldMessage(name);
  return (
    <fieldset
      className="space-y-2"
      aria-describedby={groupError ? `${idOf(name)}-error` : undefined}
    >
      <legend className="text-sm font-medium">
        {label}
        {optional ? (
          <span className="ml-1 text-xs font-normal text-muted-foreground">(opcional)</span>
        ) : null}
      </legend>
      {locales.map((locale, index) => (
        <LocaleInput
          key={locale}
          path={`${name}.${locale}`}
          label={`${label} (${MESSAGES.editor.locales[locale]}${index === 0 ? ", principal" : ""})`}
          maxLength={maxLength}
          multiline={multiline}
          register={register}
        />
      ))}
      {groupError ? (
        <p id={`${idOf(name)}-error`} className="text-xs text-err">
          {groupError}
        </p>
      ) : null}
    </fieldset>
  );
}

function LocaleInput({
  path,
  label,
  maxLength,
  multiline,
  register,
}: {
  path: string;
  label: string;
  maxLength: number;
  multiline: boolean;
  register: ReturnType<typeof useFormContext<TenantSite>>["register"];
}) {
  const error = useFieldMessage(path);
  return (
    <FormField id={idOf(path)} label={label} error={error}>
      {(control) =>
        multiline ? (
          <Textarea {...control} rows={4} maxLength={maxLength} {...register(sitePath(path))} />
        ) : (
          <Input
            {...control}
            autoComplete="off"
            maxLength={maxLength}
            {...register(sitePath(path))}
          />
        )
      }
    </FormField>
  );
}
