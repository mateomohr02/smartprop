"use client";

import {
  HEX_COLOR_REGEX,
  THEME_COLOR_KEYS,
  THEME_FONTS,
  THEME_RADII,
  checkThemeContrast,
  type ThemeColorKey,
  type ThemeColors,
  type TenantSite,
} from "@smartprop/shared";
import { useFormContext } from "react-hook-form";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { MESSAGES } from "../messages";
import { SelectField, sitePath, useFieldMessage } from "./site-fields";

function ColorField({ colorKey }: { colorKey: ThemeColorKey }) {
  const { register, watch } = useFormContext<TenantSite>();
  const name = `theme.colors.${colorKey}`;
  const error = useFieldMessage(name);
  const value = watch(sitePath(name)) as unknown;
  const valid = typeof value === "string" && HEX_COLOR_REGEX.test(value);
  const label = MESSAGES.editor.colors[colorKey];
  return (
    <FormField
      id={`sf-theme-colors-${colorKey}`}
      label={label}
      hint="Formato #RRGGBB"
      error={error}
    >
      {(control) => (
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="size-8 shrink-0 rounded border border-border"
            style={valid ? { backgroundColor: value } : undefined}
          />
          <Input
            {...control}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={7}
            {...register(sitePath(name))}
          />
        </div>
      )}
    </FormField>
  );
}

/** Tema del sitio (D1, D8): colores `#RRGGBB` con su contraste AA en vivo, tipografias y bordes de listas cerradas. */
export function SiteThemeFields() {
  const t = MESSAGES.editor;
  const { watch } = useFormContext<TenantSite>();
  const colors = watch("theme.colors") as Partial<ThemeColors> | undefined;
  const allValid =
    colors !== undefined &&
    THEME_COLOR_KEYS.every((key) => {
      const value = colors[key];
      return typeof value === "string" && HEX_COLOR_REGEX.test(value);
    });
  const failing = allValid
    ? checkThemeContrast(colors as ThemeColors).filter((result) => !result.ok)
    : [];

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {THEME_COLOR_KEYS.map((key) => (
          <ColorField key={key} colorKey={key} />
        ))}
      </div>
      <div role="status" className="text-sm">
        {allValid ? (
          failing.length === 0 ? (
            <p className="text-ok">{t.contrastOk}</p>
          ) : (
            <ul className="list-disc space-y-1 pl-5 text-err">
              {failing.map((result) => (
                <li key={`${result.foreground}-${result.background}`}>
                  {t.colors[result.foreground]} sobre {t.colors[result.background]}:{" "}
                  {t.contrastFail(
                    (Math.floor(result.ratio * 10) / 10).toFixed(1).replace(".", ","),
                  )}
                </li>
              ))}
            </ul>
          )
        ) : null}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <SelectField
          name="theme.fontHeading"
          label={t.fields.fontHeading}
          options={THEME_FONTS.map((value) => ({ value, label: t.fonts[value] }))}
        />
        <SelectField
          name="theme.fontBody"
          label={t.fields.fontBody}
          options={THEME_FONTS.map((value) => ({ value, label: t.fonts[value] }))}
        />
        <SelectField
          name="theme.radius"
          label={t.fields.radius}
          options={THEME_RADII.map((value) => ({ value, label: t.radii[value] }))}
        />
      </div>
    </div>
  );
}
