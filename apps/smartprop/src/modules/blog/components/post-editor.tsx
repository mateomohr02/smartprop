"use client";

import {
  DEFAULT_LISTING_LOCALE,
  LISTING_LOCALES,
  MAX_POST_TRANSLATIONS,
  POST_META_DESCRIPTION_MAX,
  POST_META_TITLE_MAX,
  POST_TRANSITIONS,
  POST_EXCERPT_MAX,
  TRANSLATION_STATUSES,
  checkPostTransition,
  parseTiptapDocument,
  tiptapListingIds,
  type ListingLocale,
  type PostDetailDto,
  type PostListingRefDto,
  type PostTransitionTarget,
  type UserRole,
} from "@smartprop/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDeferredValue, useEffect, useState } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select, Textarea } from "@/components/ui/select";
import { BASE_PATH, ROUTES, blogEditPath } from "@/config/routes";
import { cn } from "@/lib/utils";
import { formatDateTime } from "@/modules/lead/lib/datetime";
import { savePostAction, transitionPostAction } from "../actions/post.actions";
import { firstMessage, localesWithErrors } from "../lib/form-errors";
import { cloudNameFromUrl, deliveryUrl } from "../lib/images";
import {
  publishChecklist,
  toPostPublishIssues,
  type PostPublishIssue,
} from "../lib/publish-issues";
import {
  LOCALE_LABELS,
  MESSAGES,
  POST_STATUS_LABELS,
  TRANSITION_LABELS,
  TRANSLATION_STATUS_LABELS,
  failureText,
} from "../messages";
import {
  postFormResolver,
  apiFieldToForm,
  emptyTranslation,
  postToForm,
  type PostFormValues,
  type PostPayload,
} from "../schemas/post-form.schema";
import { CoverField } from "./cover-field";
import { ListingMentions } from "./listing-mentions";
import { PostPreview } from "./post-preview";
import { RichTextEditor } from "./rich-text-editor-lazy";

export interface PostEditorProps {
  /** Nota que se edita; `null` = nota nueva. */
  post: PostDetailDto | null;
  role: UserRole;
  timeZone: string;
}

type Banner = { tone: "success" | "error"; text: string } | null;

const TONES = { draft: "muted", published: "ok", archived: "muted" } as const;

/** Mueve el foco a un control cuando React ya lo dibujo (por ejemplo, tras cambiar de idioma). */
function focusSoon(id: string) {
  setTimeout(() => document.getElementById(id)?.focus(), 0);
}

const FIELD_IDS = {
  cover: "cover-file",
  title: "b-title",
  excerpt: "b-excerpt",
  contentJson: "b-content",
  coverAlt: "b-coveralt",
  translation: "b-lang-status",
} as const;

/**
 * Editor de una nota (alta y edicion). Formulario de React Hook Form validado con el schema compartido
 * (`CreatePostSchema`); el cuerpo de cada idioma es el JSON del editor Tiptap restringido a la lista blanca del
 * contrato. Guarda contra la API (`POST /posts`, `PUT /posts/:id`) y cambia el estado con las transiciones de
 * `checkPostTransition`; los errores 422 por campo (incluido `PUBLISH_VALIDATION_FAILED`) se muestran junto al campo.
 * Que el rol pueda o no pedir una accion lo decide la API en cada llamada: ocultar un boton es solo comodidad.
 */
export function PostEditor({ post: initialPost, role, timeZone }: PostEditorProps) {
  const router = useRouter();
  const t = MESSAGES.editor;
  const [post, setPost] = useState<PostDetailDto | null>(initialPost);
  const [mentions, setMentions] = useState<PostListingRefDto[]>(initialPost?.listings ?? []);
  const [cloudName, setCloudName] = useState<string | null>(
    cloudNameFromUrl(initialPost?.cover?.url),
  );
  const [coverPreview, setCoverPreview] = useState<string | null>(initialPost?.cover?.url ?? null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [banner, setBanner] = useState<Banner>(null);
  const [issues, setIssues] = useState<PostPublishIssue[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  const form = useForm<PostFormValues, unknown, PostPayload>({
    resolver: postFormResolver(),
    defaultValues: postToForm(initialPost),
  });
  const {
    register,
    control,
    setValue,
    setError,
    clearErrors,
    getValues,
    formState: { errors, isDirty },
  } = form;
  const translations = useFieldArray({ control, name: "translations" });
  const watched = useWatch({ control }) as PostFormValues;
  // La lista "para publicar" valida los documentos completos: se calcula con un valor diferido para no frenar el tipeo.
  const deferred = useDeferredValue(watched);
  const checklist = publishChecklist({
    coverCloudinaryId: deferred.coverCloudinaryId ?? null,
    listingIds: deferred.listingIds ?? [],
    translations: deferred.translations ?? [],
  });
  const savedLocales = new Set((post?.translations ?? []).map((entry) => entry.locale));

  // Aviso del navegador si se cierra la pestana con cambios sin guardar.
  useEffect(() => {
    if (!isDirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isDirty]);

  const status = post?.status ?? "draft";
  const index = Math.min(activeIndex, Math.max(translations.fields.length - 1, 0));
  const current = translations.fields[index];
  const locale: ListingLocale = current?.locale ?? DEFAULT_LISTING_LOCALE;
  const isPrimary = locale === DEFAULT_LISTING_LOCALE;
  const fieldErrors = errors.translations?.[index];
  const withErrors = localesWithErrors(errors.translations);
  const listingTitles = new Map(
    mentions.map((mention) => [mention.id, mention.title ?? MESSAGES.list.untitled]),
  );
  const content = useDeferredValue(watched.translations?.[index]?.contentJson);

  function apply(detail: PostDetailDto) {
    setPost(detail);
    setMentions(detail.listings);
    setCoverPreview(detail.cover?.url ?? null);
    setCloudName((previous) => cloudNameFromUrl(detail.cover?.url) ?? previous);
    form.reset(postToForm(detail));
  }

  function syncUrl(id: string) {
    // Mantiene la URL real (recargar o compartir vuelve a la nota) sin recargar la pagina.
    window.history.replaceState(null, "", `${BASE_PATH}${blogEditPath(id)}`);
  }

  /** Guarda la nota. Devuelve la nota guardada o `null` si hubo errores (ya mostrados). */
  async function persist(): Promise<PostDetailDto | null> {
    let saved: PostDetailDto | null = null;
    await form.handleSubmit(
      async (payload) => {
        const wasNew = post === null;
        const result = await savePostAction(post?.id ?? null, payload);
        if (result.ok) {
          saved = result.data;
          apply(result.data);
          if (wasNew) syncUrl(result.data.id);
          return;
        }
        const texts: string[] = [];
        for (const error of result.fieldErrors) {
          const field = apiFieldToForm(error.field);
          if (field !== null) {
            setError(field as never, { type: "server", message: error.message });
          }
          texts.push(error.message);
        }
        setBanner({
          tone: "error",
          text:
            texts.length > 0
              ? `${t.reviewErrors} ${texts.join(" ")}`
              : failureText(result.kind, result.code, result.message),
        });
      },
      () => setBanner({ tone: "error", text: t.reviewErrors }),
    )();
    return saved;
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

  const save = () =>
    run(async () => {
      setIssues([]);
      const wasNew = post === null;
      const saved = await persist();
      if (saved) setBanner({ tone: "success", text: wasNew ? t.created : t.saved });
    });

  const transition = (to: PostTransitionTarget) =>
    run(async () => {
      setIssues([]);
      let id = post?.id ?? null;
      if (post === null || isDirty) {
        const saved = await persist();
        if (!saved) return;
        id = saved.id;
      }
      if (id === null) return;
      const result = await transitionPostAction(id, { to });
      if (result.ok) {
        apply(result.data);
        setBanner({
          tone: "success",
          text: to === "published" ? t.published : to === "archived" ? t.archived : t.restored,
        });
        router.refresh();
        return;
      }
      const found =
        result.code === "PUBLISH_VALIDATION_FAILED"
          ? toPostPublishIssues(result.fieldErrors)
          : null;
      if (found) {
        setIssues(found);
        return;
      }
      setBanner({ tone: "error", text: failureText(result.kind, result.code, result.message) });
    });

  function goTo(issue: PostPublishIssue) {
    if (issue.locale !== null) {
      const target = translations.fields.findIndex((entry) => entry.locale === issue.locale);
      if (target >= 0) setActiveIndex(target);
    }
    focusSoon(FIELD_IDS[issue.target]);
  }

  function addLocale(next: ListingLocale) {
    translations.append(emptyTranslation(next));
    setActiveIndex(translations.fields.length);
    focusSoon(FIELD_IDS.title);
  }

  function removeLocale(at: number) {
    translations.remove(at);
    setActiveIndex(0);
  }

  /** Quitar una mencion no puede dejar una tarjeta huerfana en el texto (la API lo rechaza con 422). */
  function removeMention(listingId: string): string | null {
    const used = (getValues("translations") ?? []).some((entry) => {
      const parsed = parseTiptapDocument(entry.contentJson);
      return parsed.ok && tiptapListingIds(parsed.doc).includes(listingId);
    });
    if (used)
      return "Esa publicación tiene una tarjeta en el texto. Quitá la tarjeta antes de sacarla de la lista.";
    const next = mentions.filter((mention) => mention.id !== listingId);
    setMentions(next);
    setValue(
      "listingIds",
      next.map((mention) => mention.id),
      { shouldDirty: true },
    );
    return null;
  }

  const titleError = fieldErrors?.title?.message;
  const excerptError = fieldErrors?.excerpt?.message;
  const contentError = firstMessage(fieldErrors?.contentJson);
  const coverAltError = fieldErrors?.coverAlt?.message;
  const metaTitleError = fieldErrors?.metaTitle?.message;
  const metaDescriptionError = fieldErrors?.metaDescription?.message;
  const missing = (target: PostPublishIssue["target"]) =>
    issues.find(
      (issue) => issue.target === target && (issue.locale === null || issue.locale === locale),
    )?.message;

  const metaTitleLength = watched.translations?.[index]?.metaTitle?.length ?? 0;
  const metaDescriptionLength = watched.translations?.[index]?.metaDescription?.length ?? 0;
  const excerptLength = watched.translations?.[index]?.excerpt?.length ?? 0;

  // Una nota sin guardar todavia no tiene estados a los que pasar: primero se guarda.
  const targets =
    post === null
      ? []
      : POST_TRANSITIONS[status].filter((to) => checkPostTransition(status, to, role).ok);
  const freeLocales = LISTING_LOCALES.filter(
    (candidate) => !translations.fields.some((entry) => entry.locale === candidate),
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm">
            <Link href={ROUTES.blog} className="text-primary underline underline-offset-2">
              {t.back}
            </Link>
          </p>
          <h1 className="mt-1 text-2xl font-semibold">
            {post === null ? t.newTitle : t.editTitle}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={TONES[status]}>{POST_STATUS_LABELS[status]}</Badge>
          <span className="text-xs text-muted-foreground">
            {post?.publishedAt
              ? t.publishedAt(formatDateTime(post.publishedAt, timeZone))
              : t.notPublished}
          </span>
        </div>
      </div>

      {banner ? (
        <Alert variant={banner.tone === "success" ? "success" : "error"}>{banner.text}</Alert>
      ) : null}

      {issues.length > 0 ? (
        <Alert variant="error">
          <p className="font-medium">{t.publishTitle(issues.length)}</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {issues.map((issue) => (
              <li key={`${issue.field}-${issue.code}`}>
                {issue.locale && issue.locale !== DEFAULT_LISTING_LOCALE
                  ? `${LOCALE_LABELS[issue.locale]}: `
                  : ""}
                {issue.message}{" "}
                <button
                  type="button"
                  className="font-medium underline underline-offset-2"
                  onClick={() => goTo(issue)}
                >
                  Ir al campo
                </button>
              </li>
            ))}
          </ul>
        </Alert>
      ) : null}

      <form
        noValidate
        aria-label="Datos de la nota"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        className="space-y-5"
      >
        <CoverField
          coverId={watched.coverCloudinaryId ?? null}
          previewUrl={coverPreview}
          altText={watched.translations?.[index]?.coverAlt ?? ""}
          error={errors.coverCloudinaryId?.message ?? missing("cover")}
          disabled={busy}
          onUploaded={({ cloudinaryId, cloudName: name }) => {
            setCloudName(name);
            setCoverPreview(deliveryUrl(name, cloudinaryId, 640));
            setValue("coverCloudinaryId", cloudinaryId, { shouldDirty: true });
            clearErrors("coverCloudinaryId");
          }}
          onRemove={() => {
            setCoverPreview(null);
            setValue("coverCloudinaryId", null, { shouldDirty: true });
          }}
        />

        <section aria-labelledby="idiomas-titulo" className="space-y-3">
          <h2 id="idiomas-titulo" className="text-base font-semibold">
            {t.languages}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label={t.languages} className="flex flex-wrap gap-2">
              {translations.fields.map((entry, position) => (
                <button
                  key={entry.id}
                  type="button"
                  aria-current={position === index ? "true" : undefined}
                  onClick={() => setActiveIndex(position)}
                  className={cn(
                    "rounded-md border px-3 py-2 text-sm",
                    position === index ? "border-primary bg-muted font-semibold" : "border-border",
                  )}
                >
                  {LOCALE_LABELS[entry.locale]}
                  {withErrors.has(position) ? (
                    <span className="ml-1 text-err">(revisar)</span>
                  ) : null}
                </button>
              ))}
            </div>
            {translations.fields.length < MAX_POST_TRANSLATIONS
              ? freeLocales.map((candidate) => (
                  <Button
                    key={candidate}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => addLocale(candidate)}
                    disabled={busy}
                  >
                    {t.addLanguage(LOCALE_LABELS[candidate])}
                  </Button>
                ))
              : null}
          </div>

          {current ? (
            <fieldset
              key={current.id}
              className="space-y-4 rounded-md border border-border bg-surface p-4"
            >
              <legend className="px-1 text-base font-semibold">{LOCALE_LABELS[locale]}</legend>
              {isPrimary ? (
                <p className="text-xs text-muted-foreground">{t.primaryHint}</p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-[16rem_1fr] sm:items-end">
                  <FormField
                    id={FIELD_IDS.translation}
                    label={t.languageStatus}
                    hint={t.languageStatusHint}
                    error={missing("translation")}
                  >
                    {(controlProps) => (
                      <Select {...controlProps} {...register(`translations.${index}.status`)}>
                        {TRANSLATION_STATUSES.map((value) => (
                          <option key={value} value={value}>
                            {TRANSLATION_STATUS_LABELS[value]}
                          </option>
                        ))}
                      </Select>
                    )}
                  </FormField>
                  {!savedLocales.has(locale) ? (
                    <div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => removeLocale(index)}
                        disabled={busy}
                      >
                        Quitar este idioma
                      </Button>
                    </div>
                  ) : null}
                </div>
              )}

              <FormField
                id={FIELD_IDS.title}
                label={t.titleLabel}
                error={titleError ?? missing("title")}
              >
                {(controlProps) => (
                  <Input
                    {...controlProps}
                    autoComplete="off"
                    {...register(`translations.${index}.title`)}
                  />
                )}
              </FormField>

              <FormField
                id={FIELD_IDS.excerpt}
                label={t.excerptLabel}
                hint={`${t.excerptHint} ${t.counter(excerptLength, POST_EXCERPT_MAX)}`}
                error={excerptError ?? missing("excerpt")}
              >
                {(controlProps) => (
                  <Textarea
                    {...controlProps}
                    rows={3}
                    {...register(`translations.${index}.excerpt`)}
                  />
                )}
              </FormField>

              <FormField
                id={FIELD_IDS.coverAlt}
                label={t.coverAltLabel}
                hint={t.coverAltHint}
                error={coverAltError ?? missing("coverAlt")}
              >
                {(controlProps) => (
                  <Input
                    {...controlProps}
                    autoComplete="off"
                    {...register(`translations.${index}.coverAlt`)}
                  />
                )}
              </FormField>

              <div className="space-y-1.5">
                <label htmlFor={FIELD_IDS.contentJson} className="block text-sm font-medium">
                  {t.contentLabel}
                </label>
                <RichTextEditor
                  id={FIELD_IDS.contentJson}
                  value={getValues(`translations.${index}.contentJson`)}
                  onChange={(doc) => {
                    setValue(`translations.${index}.contentJson`, doc, { shouldDirty: true });
                    clearErrors(`translations.${index}.contentJson`);
                  }}
                  invalid={Boolean(contentError ?? missing("contentJson"))}
                  describedBy="b-content-hint b-content-error"
                  cloudName={cloudName}
                  onCloudName={setCloudName}
                  mentions={mentions.map((mention) => ({
                    id: mention.id,
                    title: mention.title ?? MESSAGES.list.untitled,
                  }))}
                />
                <p id="b-content-hint" className="text-xs text-muted-foreground">
                  {t.contentHint}
                </p>
                <p id="b-content-error" className="text-xs text-err">
                  {contentError ?? missing("contentJson")}
                </p>
              </div>

              <fieldset className="space-y-3 rounded-md border border-border bg-surface p-3">
                <legend className="px-1 text-sm font-semibold">{t.seoTitle}</legend>
                <p className="text-xs text-muted-foreground">{t.seoHint}</p>
                <FormField
                  id="b-metatitle"
                  label={t.metaTitleLabel}
                  hint={t.counter(metaTitleLength, POST_META_TITLE_MAX)}
                  error={metaTitleError}
                >
                  {(controlProps) => (
                    <Input
                      {...controlProps}
                      autoComplete="off"
                      {...register(`translations.${index}.metaTitle`)}
                    />
                  )}
                </FormField>
                <FormField
                  id="b-metadesc"
                  label={t.metaDescriptionLabel}
                  hint={t.counter(metaDescriptionLength, POST_META_DESCRIPTION_MAX)}
                  error={metaDescriptionError}
                >
                  {(controlProps) => (
                    <Textarea
                      {...controlProps}
                      rows={2}
                      {...register(`translations.${index}.metaDescription`)}
                    />
                  )}
                </FormField>
              </fieldset>

              <div className="space-y-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-expanded={showPreview}
                  aria-controls="b-preview"
                  onClick={() => setShowPreview((open) => !open)}
                >
                  {t.previewTitle}
                </Button>
                {showPreview ? (
                  <section
                    id="b-preview"
                    aria-label={t.previewTitle}
                    className="space-y-2 rounded-md border border-border bg-surface p-4"
                  >
                    <p className="text-xs text-muted-foreground">{t.previewHint}</p>
                    <h3 className="text-xl font-semibold">
                      {watched.translations?.[index]?.title || MESSAGES.list.untitled}
                    </h3>
                    <PostPreview
                      contentJson={content}
                      cloudName={cloudName}
                      listingTitles={listingTitles}
                    />
                  </section>
                ) : null}
              </div>
            </fieldset>
          ) : null}
        </section>

        <ListingMentions
          mentions={mentions}
          disabled={busy}
          error={errors.listingIds?.message}
          onAdd={(listing) => {
            const next = [...mentions, listing];
            setMentions(next);
            setValue(
              "listingIds",
              next.map((mention) => mention.id),
              { shouldDirty: true },
            );
          }}
          onRemove={removeMention}
        />

        {status !== "published" ? (
          <section
            aria-labelledby="checklist-titulo"
            className="space-y-2 rounded-md border border-border bg-surface p-4"
          >
            <h2 id="checklist-titulo" className="text-base font-semibold">
              Para publicar
            </h2>
            {checklist.length === 0 ? (
              <p className="text-sm text-ok">La nota está lista para publicar.</p>
            ) : (
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {checklist.map((issue) => (
                  <li key={`${issue.field}-${issue.code}`}>
                    {issue.locale && issue.locale !== DEFAULT_LISTING_LOCALE
                      ? `${LOCALE_LABELS[issue.locale]}: `
                      : ""}
                    {issue.message}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : (
          <p className="text-sm text-muted-foreground">
            Los cambios que guardes se ven en el sitio en unos segundos.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
          <Button type="submit" disabled={busy}>
            {post === null ? t.saveDraft : t.save}
          </Button>
          {targets.map((to) => (
            <Button
              key={to}
              type="button"
              variant={to === "published" ? "default" : "outline"}
              disabled={busy}
              onClick={() => (to === "archived" ? setConfirmArchive(true) : void transition(to))}
            >
              {TRANSITION_LABELS[to]}
            </Button>
          ))}
          {isDirty ? (
            <span className="text-sm text-muted-foreground">{t.unsavedWarning}</span>
          ) : null}
        </div>
      </form>

      <ConfirmDialog
        open={confirmArchive}
        title={t.confirmArchiveTitle}
        confirmLabel={t.confirmArchiveYes}
        pending={busy}
        onCancel={() => setConfirmArchive(false)}
        onConfirm={() => {
          setConfirmArchive(false);
          void transition("archived");
        }}
      >
        {t.confirmArchiveText}
      </ConfirmDialog>
    </div>
  );
}
