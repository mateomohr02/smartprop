"use client";

import { StarIcon, ArrowLeftIcon, ArrowRightIcon } from "@/components/ui/icons";
import {
  ALT_TEXT_MAX,
  LISTING_LOCALES,
  MAX_MEDIA_PER_PROPERTY,
  MEDIA_MAX_BYTES,
  MEDIA_MIME_TYPES,
  MediaSignRequestSchema,
  UpdateMediaSchema,
  type MediaType,
  type PropertyMediaDto,
  type UploadableMediaType,
} from "@smartprop/shared";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { UploadError, uploadToCloudinary } from "@/lib/api/cloudinary-upload";
import { cn } from "@/lib/utils";
import {
  deleteMediaAction,
  registerMediaAction,
  reorderMediaAction,
  signMediaAction,
  updateMediaAltAction,
} from "../actions/media.actions";
import { normalizeImage } from "../lib/normalize-image";
import { LOCALE_LABELS, failureText } from "../messages";

/** Camara (sacar foto). Decorativa: el texto del boton la nombra. */
function CameraIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M4 8h3l1.5-2.5h7L17 8h3v11H4z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  );
}

const KIND_LABELS: Record<UploadableMediaType, string> = {
  image: "Foto",
  floorplan: "Plano",
  video: "Video (mp4)",
};

type Upload = {
  key: number;
  name: string;
  progress: number;
  phase: "signing" | "uploading" | "registering" | "error";
  error?: string;
};

export interface MediaManagerProps {
  propertyId: string;
  media: readonly PropertyMediaDto[];
  onMediaChange: (media: PropertyMediaDto[]) => void;
  /** Mensaje del 422 de publicar sobre las fotos (falta portada o su texto alternativo). */
  publishMessage?: string | undefined;
}

/**
 * Paso 3 · Fotos. La foto se sube directo a Cloudinary con la firma de la API (`/media/sign`), reenviando
 * exactamente los parametros firmados, y despues se registra (`/media`). Se puede ordenar con el mouse
 * (arrastrar) o con los botones "Mover", editar el texto alternativo por idioma (obligatorio en la portada)
 * y borrar.
 */
export function MediaManager({
  propertyId,
  media,
  onMediaChange,
  publishMessage,
}: MediaManagerProps) {
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [kind, setKind] = useState<UploadableMediaType>("image");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<PropertyMediaDto | null>(null);
  const [busy, setBusy] = useState(false);
  const counter = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  // Siempre la lista mas nueva: las subidas son asincronas y no deben pisar cambios hechos mientras tanto.
  const current = useRef(media);
  useEffect(() => {
    current.current = media;
  });

  const patch = (key: number, changes: Partial<Upload>) =>
    setUploads((list) => list.map((u) => (u.key === key ? { ...u, ...changes } : u)));

  async function uploadOne(original: File, fromCamera: boolean) {
    const key = ++counter.current;
    setUploads((list) => [...list, { key, name: file.name, progress: 0, phase: "signing" }]);
    const fail = (error: string) => patch(key, { phase: "error", error });

    if (current.current.length >= MAX_MEDIA_PER_PROPERTY) {
      return fail(`Ya llegaste al máximo de ${MAX_MEDIA_PER_PROPERTY} archivos.`);
    }
    let file = original;
    if (kind !== "video") {
      // Fotos de camara (8-15 MB, a veces HEIC) o por encima del maximo: se recomprimen antes de firmar.
      const normalized = await normalizeImage(original, { kind, fromCamera });
      // Sin poder decodificarla: un formato valido pero grande sigue al contrato (error de tamano);
      // cualquier otro (p. ej. HEIC) es formato no admitido.
      if (normalized) file = normalized;
      else if (!(MEDIA_MIME_TYPES[kind] as readonly string[]).includes(original.type)) {
        return fail("Solo se admiten fotos jpg, png o webp.");
      }
    }
    const request = MediaSignRequestSchema.safeParse({
      type: kind,
      contentType: file.type,
      sizeBytes: file.size,
    });
    if (!request.success) {
      const issue = request.error.issues[0]?.message ?? "El archivo no se puede subir.";
      return fail(
        issue.includes("Solo se admiten") && kind !== "video"
          ? "Solo se admiten fotos jpg, png o webp."
          : issue,
      );
    }

    const signed = await signMediaAction(propertyId, request.data);
    if (!signed.ok) return fail(failureText(signed.kind, signed.code, signed.message));

    patch(key, { phase: "uploading" });
    let publicId: string;
    try {
      ({ publicId } = await uploadToCloudinary(file, signed.data, {
        onProgress: (fraction) => patch(key, { progress: fraction }),
      }));
    } catch (error) {
      const rejected = error instanceof UploadError && error.kind === "rejected";
      return fail(
        rejected
          ? "El servicio de fotos rechazó el archivo. Probá con otro."
          : "No pudimos subir el archivo. Revisá tu conexión y probá de nuevo.",
      );
    }

    patch(key, { phase: "registering", progress: 1 });
    const registered = await registerMediaAction(propertyId, {
      type: kind,
      cloudinaryId: publicId,
    });
    if (!registered.ok) {
      const detail = registered.fieldErrors[0]?.message;
      return fail(detail ?? failureText(registered.kind, registered.code, registered.message));
    }
    onMediaChange([...current.current, registered.data]);
    setUploads((list) => list.filter((u) => u.key !== key));
  }

  async function onFiles(files: FileList | null, fromCamera = false) {
    if (!files || files.length === 0) return;
    setFeedback(null);
    // De a uno: el orden de carga es el orden de las fotos y evita saturar el limite de registros.
    for (const file of Array.from(files)) await uploadOne(file, fromCamera);
    if (input.current) input.current.value = "";
    if (cameraInput.current) cameraInput.current.value = "";
  }

  async function applyOrder(ids: string[]) {
    setFeedback(null);
    const result = await reorderMediaAction(propertyId, { mediaIds: ids });
    if (result.ok) onMediaChange(result.data);
    else setFeedback(failureText(result.kind, result.code, result.message));
  }

  function move(id: string, delta: number) {
    const ids = current.current.map((m) => m.id);
    const from = ids.indexOf(id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= ids.length) return;
    ids.splice(to, 0, ...ids.splice(from, 1));
    void applyOrder(ids);
  }

  function dropOn(targetId: string) {
    if (dragging === null || dragging === targetId) return;
    const ids = current.current.map((m) => m.id);
    const from = ids.indexOf(dragging);
    const to = ids.indexOf(targetId);
    setDragging(null);
    if (from < 0 || to < 0) return;
    ids.splice(to, 0, ...ids.splice(from, 1));
    void applyOrder(ids);
  }

  async function confirmDelete() {
    if (!toDelete) return;
    setBusy(true);
    const result = await deleteMediaAction(propertyId, toDelete.id);
    setBusy(false);
    if (result.ok) {
      onMediaChange(current.current.filter((m) => m.id !== toDelete.id));
      setFeedback(null);
    } else {
      setFeedback(failureText(result.kind, result.code, result.message));
    }
    setToDelete(null);
  }

  const maxMb = Math.floor(MEDIA_MAX_BYTES[kind] / (1024 * 1024));

  return (
    <div className="space-y-4">
      <div className="space-y-3 card p-4">
        <div className="grid gap-3 sm:grid-cols-[12rem_1fr] sm:items-end">
          <FormField id="m-kind" label="Tipo de archivo">
            {(control) => (
              <Select
                {...control}
                value={kind}
                onChange={(event) => setKind(event.target.value as UploadableMediaType)}
              >
                {(Object.keys(KIND_LABELS) as UploadableMediaType[]).map((type) => (
                  <option key={type} value={type}>
                    {KIND_LABELS[type]}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <div
            onDragOver={(event) => {
              if (event.dataTransfer.types.includes("Files")) event.preventDefault();
            }}
            onDrop={(event) => {
              if (!event.dataTransfer.types.includes("Files")) return;
              event.preventDefault();
              void onFiles(event.dataTransfer.files);
            }}
            className="card p-3 text-sm"
          >
            <label htmlFor="m-files" className="block font-medium">
              Elegí archivos o arrastralos acá
            </label>
            <input
              ref={input}
              id="m-files"
              type="file"
              multiple
              accept={kind === "video" ? "video/mp4" : "image/jpeg,image/png,image/webp"}
              onChange={(event) => void onFiles(event.target.files)}
              className="mt-1 block w-full text-sm"
            />
            {kind !== "video" ? (
              <>
                {/* Solo en pantallas tactiles: en escritorio la camara no aporta. */}
                <input
                  ref={cameraInput}
                  id="m-camera"
                  type="file"
                  accept="image/*"
                  capture="environment"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(event) => void onFiles(event.target.files, true)}
                  className="hidden"
                />
                <Button
                  type="button"
                  variant="outline"
                  className="mt-2 hidden [@media(pointer:coarse)]:inline-flex"
                  onClick={() => cameraInput.current?.click()}
                >
                  <CameraIcon className="size-5" />
                  Sacar foto
                </Button>
              </>
            ) : null}
            <p className="mt-1 text-xs text-muted-foreground">
              Hasta {maxMb} MB por archivo. La primera foto es la portada.
            </p>
          </div>
        </div>
      </div>

      {publishMessage ? <Alert variant="error">{publishMessage}</Alert> : null}
      {feedback ? <Alert variant="error">{feedback}</Alert> : null}

      {uploads.length > 0 ? (
        <ul className="space-y-2" aria-label="Subidas en curso">
          {uploads.map((upload) => (
            <li key={upload.key} className="card p-2 text-sm">
              <p className="font-medium">{upload.name}</p>
              {upload.phase === "error" ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p role="alert" className="text-err">
                    {upload.error}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setUploads((list) => list.filter((u) => u.key !== upload.key))}
                  >
                    Descartar
                  </Button>
                </div>
              ) : (
                <>
                  <progress
                    value={Math.round(upload.progress * 100)}
                    max={100}
                    aria-label={`Subiendo ${upload.name}`}
                    className="mt-1 w-full"
                  />
                  <p className="text-xs text-muted-foreground" role="status">
                    {upload.phase === "signing"
                      ? "Preparando la subida…"
                      : upload.phase === "uploading"
                        ? `Subiendo ${Math.round(upload.progress * 100)}%`
                        : "Registrando…"}
                  </p>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : null}

      {media.length === 0 && uploads.length === 0 ? (
        <p className="card p-6 text-center text-sm text-muted-foreground">
          Todavía no cargaste fotos. Para publicar necesitás al menos una, con su texto alternativo.
        </p>
      ) : null}

      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Fotos y archivos">
        {media.map((item, index) => (
          <li
            key={item.id}
            draggable
            onDragStart={() => setDragging(item.id)}
            onDragEnd={() => setDragging(null)}
            onDragOver={(event) => {
              if (dragging !== null) event.preventDefault();
            }}
            onDrop={(event) => {
              event.preventDefault();
              dropOn(item.id);
            }}
            className={cn("space-y-2 card p-2", dragging === item.id && "opacity-50")}
          >
            <MediaCard
              propertyId={propertyId}
              item={item}
              position={index + 1}
              total={media.length}
              onMove={(delta) => move(item.id, delta)}
              onDelete={() => setToDelete(item)}
              onUpdated={(updated) =>
                onMediaChange(current.current.map((m) => (m.id === updated.id ? updated : m)))
              }
            />
          </li>
        ))}
      </ul>

      <ConfirmDialog
        open={toDelete !== null}
        title="¿Borrar este archivo?"
        confirmLabel="Sí, borrar"
        danger
        pending={busy}
        onCancel={() => setToDelete(null)}
        onConfirm={() => void confirmDelete()}
      >
        El archivo se borra de la publicación y no se puede recuperar.
      </ConfirmDialog>
    </div>
  );
}

const TYPE_LABELS: Record<MediaType, string> = {
  image: "Foto",
  floorplan: "Plano",
  video: "Video",
  tour: "Recorrido",
};

type AltForm = Record<(typeof LISTING_LOCALES)[number], string>;

function MediaCard({
  propertyId,
  item,
  position,
  total,
  onMove,
  onDelete,
  onUpdated,
}: {
  propertyId: string;
  item: PropertyMediaDto;
  position: number;
  total: number;
  onMove: (delta: number) => void;
  onDelete: () => void;
  onUpdated: (item: PropertyMediaDto) => void;
}) {
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<AltForm>({
    defaultValues: {
      es: item.altByLocale.es ?? "",
      en: item.altByLocale.en ?? "",
      pt: item.altByLocale.pt ?? "",
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    setMessage(null);
    // Un idioma vacio no se envia (el texto alternativo no puede estar vacio): se borra al reemplazar.
    const altByLocale = Object.fromEntries(
      LISTING_LOCALES.filter((code) => values[code].trim() !== "").map((code) => [
        code,
        values[code].trim(),
      ]),
    );
    const parsed = UpdateMediaSchema.safeParse({ altByLocale });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const code = issue.path[1];
        if (typeof code === "string" && (LISTING_LOCALES as readonly string[]).includes(code)) {
          setError(code as keyof AltForm, { message: issue.message });
        }
      }
      return;
    }
    const result = await updateMediaAltAction(propertyId, item.id, parsed.data);
    if (result.ok) {
      onUpdated(result.data);
      setMessage({ tone: "success", text: "Guardamos el texto alternativo." });
    } else {
      setMessage({ tone: "error", text: failureText(result.kind, result.code, result.message) });
    }
  });

  const label = `${TYPE_LABELS[item.type]} ${position}`;
  return (
    <>
      <div className="relative">
        {item.type === "video" ? (
          <div className="flex aspect-[4/3] items-center justify-center rounded bg-muted text-sm text-muted-foreground">
            Video
          </div>
        ) : (
          // Miniatura derivada de Cloudinary. El texto alternativo se edita abajo: aca es decorativa.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={item.thumbnailUrl}
            alt=""
            loading="lazy"
            className="aspect-[4/3] w-full rounded object-cover"
          />
        )}
        {item.isCover ? (
          <Badge tone="ok" className="absolute top-1 left-1 bg-surface">
            Portada
            <StarIcon className="ml-1 size-3" />
          </Badge>
        ) : null}
      </div>
      <p className="text-sm font-medium">{label}</p>

      <div className="flex flex-wrap gap-1">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={position === 1}
          onClick={() => onMove(-1)}
          aria-label={`Mover ${label} antes`}
        >
          <ArrowLeftIcon className="size-4" />
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={position === total}
          onClick={() => onMove(1)}
          aria-label={`Mover ${label} después`}
        >
          <ArrowRightIcon className="size-4" />
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={onDelete}
          aria-label={`Borrar ${label}`}
        >
          Borrar
        </Button>
      </div>

      {item.type === "video" ? null : (
        <form onSubmit={onSubmit} noValidate className="space-y-2">
          <FormField
            id={`alt-${item.id}-es`}
            label={`Texto alternativo (${LOCALE_LABELS.es})${item.isCover ? " · obligatorio" : ""}`}
            error={errors.es?.message}
          >
            {(control) => <Input {...control} maxLength={ALT_TEXT_MAX} {...register("es")} />}
          </FormField>
          <details>
            <summary className="cursor-pointer text-xs">Otros idiomas</summary>
            <div className="mt-2 space-y-2">
              {(["en", "pt"] as const).map((code) => (
                <FormField
                  key={code}
                  id={`alt-${item.id}-${code}`}
                  label={`Texto alternativo (${LOCALE_LABELS[code]})`}
                  error={errors[code]?.message}
                >
                  {(control) => <Input {...control} maxLength={ALT_TEXT_MAX} {...register(code)} />}
                </FormField>
              ))}
            </div>
          </details>
          <Button type="submit" size="sm" variant="outline" disabled={isSubmitting}>
            Guardar texto
          </Button>
          {message ? (
            <p
              role={message.tone === "error" ? "alert" : "status"}
              className={cn("text-xs", message.tone === "error" ? "text-err" : "text-ok")}
            >
              {message.text}
            </p>
          ) : null}
        </form>
      )}
    </>
  );
}
