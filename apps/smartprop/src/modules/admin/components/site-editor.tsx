"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  LOCALES,
  PublishSiteRequestSchema,
  type FeatureKey,
  type SiteDraftDto,
  type SitePreviewDto,
  type SiteVersionListDto,
  type TenantSite,
} from "@smartprop/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { FormProvider, useForm, useWatch, type Resolver } from "react-hook-form";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { adminTenantPath } from "@/config/routes";
import { cn } from "@/lib/utils";
import {
  createSitePreviewAction,
  publishSiteAction,
  saveSiteDraftAction,
} from "../actions/site.actions";
import { formatDateTime } from "../lib/datetime";
import {
  SiteFormResolverSchema,
  editableLocales,
  sameSiteConfig,
  toFormValues,
} from "../lib/site-config";
import { MESSAGES, failureText } from "../messages";
import { NoteDialog } from "./note-dialog";
import { LocalizedField, SelectField, TextField, sitePath } from "./site-fields";
import { SiteBrandAssets } from "./site-brand-assets";
import { SiteSections } from "./site-sections";
import { SiteThemeFields } from "./site-theme-fields";
import { SiteVersions, type VersionsNotice } from "./site-versions";

const PublishNoteSchema = z
  .object({ note: z.string() })
  .transform((values): z.input<typeof PublishSiteRequestSchema> =>
    values.note.trim() === "" ? {} : { note: values.note.trim() },
  )
  .pipe(PublishSiteRequestSchema);

const SOCIALS = ["instagram", "facebook", "tiktok", "youtube", "linkedin"] as const;

export interface SiteEditorProps {
  tenantId: string;
  tenantName: string;
  timeZone: string;
  draft: SiteDraftDto;
  versions: SiteVersionListDto;
  /** Funcionalidades efectivas de la inmobiliaria: deciden que secciones se pueden activar. */
  features: readonly FeatureKey[];
  /** Ruta de esta pantalla: las paginas de versiones se piden con `?versiones=N`. */
  versionsBasePath: string;
  /** Cuenta de Cloudinary para ver los logos ya cargados (`null`/ausente: solo se ven los que se suben en esta sesion). */
  cloudName?: string | null;
}

type Banner = { kind: "success" | "error" | "warning" | "info"; text: string };

/**
 * Editor de la configuracion del sitio (B2, L07, UC-14): borrador con guardado, secciones y tema, vista previa
 * protegida, publicacion con version e historial con rollback. Solo lo usa el superadmin (D1.7) y la API decide el
 * permiso en cada llamada. La configuracion se valida campo por campo con `TenantSiteSchema` de `packages/shared`
 * (la misma que usa la API) y el guardado manda `expectedUpdatedAt` para no pisar el trabajo de otra persona.
 * El logo claro, el oscuro y el favicon se suben desde la seccion Marca (D46.3); las demas imagenes (fondo, fotos de
 * las secciones) se conservan sin tocar y las carga el onboarding.
 */
export function SiteEditor(props: SiteEditorProps) {
  // El aviso vive afuera del formulario: cuando el servidor entrega otro borrador (recarga, publicacion, rollback,
  // otra pestaña) el formulario se reconstruye desde ese borrador y el aviso de la accion sigue visible.
  // Lo mismo vale para el aviso del rollback, que se muestra junto al historial.
  const [banner, setBanner] = useState<Banner | null>(null);
  const [versionsNotice, setVersionsNotice] = useState<VersionsNotice | null>(null);
  return (
    <SiteEditorForm
      key={`${props.draft.updatedAt}|${props.draft.publishedVersion ?? 0}`}
      {...props}
      banner={banner}
      setBanner={setBanner}
      versionsNotice={versionsNotice}
      setVersionsNotice={setVersionsNotice}
    />
  );
}

function SiteEditorForm({
  tenantId,
  tenantName,
  timeZone,
  draft: serverDraft,
  versions,
  features,
  versionsBasePath,
  cloudName,
  banner,
  setBanner,
  versionsNotice,
  setVersionsNotice,
}: SiteEditorProps & {
  banner: Banner | null;
  setBanner: (banner: Banner | null) => void;
  versionsNotice: VersionsNotice | null;
  setVersionsNotice: (notice: VersionsNotice | null) => void;
}) {
  const t = MESSAGES.editor;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [draft, setDraft] = useState(serverDraft);
  const [conflict, setConflict] = useState(false);
  const [planIssues, setPlanIssues] = useState(serverDraft.featureIssues);
  const [preview, setPreview] = useState<SitePreviewDto | null>(null);
  const [publishing, setPublishing] = useState(false);

  const form = useForm<TenantSite, unknown, TenantSite>({
    resolver: zodResolver(SiteFormResolverSchema) as unknown as Resolver<
      TenantSite,
      unknown,
      TenantSite
    >,
    defaultValues: toFormValues(serverDraft.config),
  });
  const {
    handleSubmit,
    reset,
    setError,
    register,
    control,
    formState: { errors },
  } = form;

  const defaultLocale = useWatch({ control, name: "locales.default" });
  const enabledLocales = useWatch({ control, name: "locales.enabled" });
  const locales = editableLocales({
    default: defaultLocale,
    enabled: enabledLocales,
  });
  // "Cambios sin guardar": se compara lo que hay en el formulario con el borrador guardado, ya limpio (un campo opcional que
  // falta en el borrador es "" en el formulario y no es un cambio). El `isDirty` de React Hook Form no sirve para esto.
  const current = useWatch({ control });
  const isDirty = !sameSiteConfig(current, draft.config);
  const hasErrors = Object.keys(errors).length > 0;

  const onSave = handleSubmit(
    (config) => {
      setBanner(null);
      startTransition(async () => {
        const result = await saveSiteDraftAction(tenantId, {
          config,
          expectedUpdatedAt: draft.updatedAt,
        });
        if (result.ok) {
          setDraft(result.data);
          setPlanIssues(result.data.featureIssues);
          setConflict(false);
          setPreview(null);
          reset(toFormValues(result.data.config));
          setBanner({ kind: "success", text: t.saved });
          return;
        }
        if (result.kind === "conflict") {
          setConflict(true);
          setBanner({ kind: "error", text: t.conflict });
          return;
        }
        if (result.kind === "validation" || result.kind === "feature") {
          const issues = result.fieldErrors;
          for (const issue of issues) {
            setError(sitePath(issue.field), { type: "server", message: issue.message });
          }
          setPlanIssues(
            issues
              .filter((issue) => issue.code === "FEATURE_NOT_AVAILABLE")
              .map((issue) => ({
                field: issue.field,
                code: "FEATURE_NOT_AVAILABLE" as const,
                message: issue.message,
              })),
          );
          setBanner({ kind: "error", text: issues.length > 0 ? t.fixFields : result.message });
          return;
        }
        setBanner({ kind: "error", text: failureText(result.kind, result.code, result.message) });
      });
    },
    () => setBanner({ kind: "error", text: t.fixFields }),
  );

  function openPreview() {
    setBanner(null);
    startTransition(async () => {
      const result = await createSitePreviewAction(tenantId);
      if (result.ok) {
        setPreview(result.data);
        return;
      }
      setBanner({ kind: "error", text: failureText(result.kind, result.code, result.message) });
    });
  }

  const canPublish =
    !isDirty && draft.hasUnpublishedChanges && planIssues.length === 0 && !conflict;

  return (
    <FormProvider {...form}>
      <div className="space-y-4">
        <header className="space-y-2">
          <p className="text-sm">
            <Link
              href={adminTenantPath(tenantId)}
              className="text-primary underline underline-offset-2"
            >
              {t.back}
            </Link>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold md:text-3xl">{t.title(tenantName)}</h1>
            {draft.hasUnpublishedChanges ? (
              <Badge tone="warn">{t.draftBadge}</Badge>
            ) : (
              <Badge tone="muted">{t.cleanBadge}</Badge>
            )}
            {draft.publishedVersion !== null ? (
              <Badge>{t.currentVersion(draft.publishedVersion)}</Badge>
            ) : (
              <Badge tone="muted">{t.neverPublished}</Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {formatDateTime(draft.updatedAt, timeZone)}
            {isDirty ? <> · {t.unsavedWarning}</> : null}
          </p>
        </header>

        <div aria-live="polite" className="space-y-2">
          {banner ? <Alert variant={banner.kind}>{banner.text}</Alert> : null}
          {conflict ? (
            <Button type="button" variant="outline" size="sm" onClick={() => router.refresh()}>
              {t.reload}
            </Button>
          ) : null}
        </div>

        {planIssues.length > 0 ? (
          <Alert variant="warning" className="space-y-1">
            <p className="font-medium">{t.planIssuesTitle}</p>
            <p>{t.planIssuesText}</p>
            <ul className="list-disc pl-5">
              {planIssues.map((issue) => (
                <li key={`${issue.field}-${issue.message}`}>{issue.message}</li>
              ))}
            </ul>
          </Alert>
        ) : null}

        <form onSubmit={onSave} noValidate aria-label={t.title(tenantName)} className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={isPending || conflict}>
              {isPending ? t.saving : t.save}
            </Button>
            <Button type="button" variant="outline" disabled={isPending} onClick={openPreview}>
              {t.preview}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={isPending || !canPublish}
              onClick={() => setPublishing(true)}
            >
              {t.publish}
            </Button>
            {isDirty ? (
              <span className="text-xs text-muted-foreground">{t.publishUnsaved}</span>
            ) : null}
          </div>
          {hasErrors ? (
            <p role="alert" className="text-sm text-err">
              {t.fixFields}
            </p>
          ) : null}

          {preview ? (
            <Alert variant="info" className="space-y-2">
              <p>{t.previewReady}</p>
              {isDirty ? <p>{t.previewUnsaved}</p> : null}
              <a
                href={preview.url}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" }),
                  "text-foreground",
                )}
              >
                {t.previewOpen}
              </a>
              <span className="ml-2 text-xs">{t.previewNote}</span>
            </Alert>
          ) : null}

          <Group id="grp-marca" title={t.sections.brand}>
            <TextField name="brand.name" label={t.sections.brandName} maxLength={120} />
            <SiteBrandAssets
              tenantId={tenantId}
              cloudName={cloudName ?? null}
              disabled={isPending || conflict}
            />
            <p className="text-xs text-muted-foreground">{t.fields.imagesNote}</p>
          </Group>

          <Group id="grp-tema" title={t.sections.theme}>
            <SiteThemeFields />
          </Group>

          <Group id="grp-idiomas" title={t.sections.languages}>
            <div className="grid gap-3 sm:grid-cols-2">
              <SelectField
                name="locales.default"
                label={t.fields.defaultLocale}
                options={LOCALES.map((value) => ({ value, label: t.locales[value] }))}
              />
              <fieldset className="space-y-1">
                <legend className="text-sm font-medium">{t.fields.enabledLocales}</legend>
                {LOCALES.map((locale) => (
                  <label key={locale} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      value={locale}
                      className="size-4 accent-[var(--primary)]"
                      {...register("locales.enabled")}
                    />
                    {t.locales[locale]}
                  </label>
                ))}
                {errors.locales?.enabled?.message ? (
                  <p className="text-xs text-err">{String(errors.locales.enabled.message)}</p>
                ) : null}
              </fieldset>
            </div>
          </Group>

          <Group id="grp-secciones" title={t.sections.sections} hint={t.sections.sectionsHint}>
            <SiteSections locales={locales} features={features} />
          </Group>

          <Group id="grp-contacto" title={t.sections.contact}>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField
                name="contact.phone"
                label={t.fields.phone}
                hint={t.fields.phoneHint}
                type="tel"
                inputMode="tel"
              />
              <TextField
                name="contact.whatsapp"
                label={t.fields.whatsapp}
                hint={t.fields.phoneHint}
                type="tel"
                inputMode="tel"
              />
              <TextField
                name="contact.address"
                label={t.fields.address}
                maxLength={200}
                className="sm:col-span-2"
              />
              {SOCIALS.map((network) => (
                <TextField
                  key={network}
                  name={`contact.social.${network}`}
                  label={t.fields[network]}
                  type="url"
                  inputMode="url"
                  maxLength={200}
                />
              ))}
            </div>
            <LocalizedField
              name="contact.hours"
              label="Horarios de atención"
              locales={locales}
              maxLength={200}
              optional
            />
          </Group>

          <Group id="grp-tracking" title={t.sections.tracking} hint={t.sections.trackingHint}>
            <div className="grid gap-3 sm:grid-cols-3">
              <TextField name="tracking.ga4MeasurementId" label={t.fields.ga4} maxLength={14} />
              <TextField name="tracking.metaPixelId" label={t.fields.pixel} maxLength={20} />
              <TextField name="tracking.gtmContainerId" label={t.fields.gtm} maxLength={14} />
            </div>
          </Group>

          <Group id="grp-legal" title={t.sections.legal}>
            {(["terms", "privacy"] as const).map((doc) => (
              <div key={doc} className="space-y-3 card p-3">
                <h4 className="text-sm font-semibold">
                  {doc === "terms" ? t.fields.termsTitle : t.fields.privacyTitle}
                </h4>
                <TextField
                  name={`legal.${doc}.version`}
                  label={t.fields.version}
                  type="number"
                  inputMode="numeric"
                />
                <LocalizedField
                  name={`legal.${doc}.title`}
                  label={t.fields.title}
                  locales={locales}
                  maxLength={120}
                />
                <LocalizedField
                  name={`legal.${doc}.body`}
                  label={t.fields.body}
                  locales={locales}
                  maxLength={20000}
                  multiline
                />
              </div>
            ))}
          </Group>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={isPending || conflict}>
              {isPending ? t.saving : t.save}
            </Button>
          </div>
        </form>

        <SiteVersions
          tenantId={tenantId}
          versions={versions}
          timeZone={timeZone}
          hasUnpublishedChanges={draft.hasUnpublishedChanges}
          publishedVersion={draft.publishedVersion}
          notice={versionsNotice}
          onNotice={setVersionsNotice}
          hrefFor={(target) =>
            target > 1 ? `${versionsBasePath}?versiones=${target}` : versionsBasePath
          }
        />

        <NoteDialog
          open={publishing}
          title={t.publishTitle}
          description={t.publishText}
          noteLabel={t.publishNote}
          hint="Hasta 200 caracteres."
          submitLabel={t.publishConfirm}
          schema={PublishNoteSchema}
          run={(payload) =>
            publishSiteAction(tenantId, { ...payload, expectedUpdatedAt: draft.updatedAt })
          }
          onClose={() => setPublishing(false)}
          onDone={(published) => {
            setPublishing(false);
            setBanner({ kind: "success", text: t.published(published.version) });
            router.refresh();
          }}
        />
      </div>
    </FormProvider>
  );
}

function Group({
  id,
  title,
  hint,
  children,
}: {
  id: string;
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="space-y-3 card p-4">
      <h2 id={id} className="text-base font-semibold">
        {title}
      </h2>
      {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
      {children}
    </section>
  );
}
