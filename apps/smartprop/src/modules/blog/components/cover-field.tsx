"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { uploadBlogImage } from "../lib/upload";
import { MESSAGES } from "../messages";

export interface CoverFieldProps {
  /** `cloudinaryId` actual de la portada (`null` = sin portada). */
  coverId: string | null;
  /** URL para mostrarla (la de la API o la de la ultima subida); `null` = sin vista. */
  previewUrl: string | null;
  /** Texto alternativo del idioma que se esta editando (la imagen es una sola; el alt es por idioma). */
  altText: string;
  /** Mensaje de error de la portada (validacion o dato faltante para publicar). */
  error?: string | undefined;
  disabled?: boolean;
  onUploaded: (cover: { cloudinaryId: string; cloudName: string }) => void;
  onRemove: () => void;
}

/**
 * Portada de la nota. Se sube directo a Cloudinary con la firma de `POST /posts/media/sign` (carpeta del tenant: la
 * fija la API desde la sesion). La portada se guarda con la nota (`coverCloudinaryId`); el texto alternativo se edita
 * por idioma en cada traduccion y es obligatorio para publicar.
 */
export function CoverField({
  coverId,
  previewUrl,
  altText,
  error,
  disabled,
  onUploaded,
  onRemove,
}: CoverFieldProps) {
  const t = MESSAGES.editor;
  const [progress, setProgress] = useState<number | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  async function onFile(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    setFailure(null);
    setProgress(0);
    const result = await uploadBlogImage(file, setProgress);
    setProgress(null);
    if (!result.ok) return setFailure(result.message);
    onUploaded({ cloudinaryId: result.publicId, cloudName: result.cloudName });
  }

  return (
    <fieldset className="space-y-3 rounded-md border border-border bg-surface p-4">
      <legend className="px-1 text-base font-semibold">{t.coverTitle}</legend>
      <div className="flex flex-wrap items-start gap-4">
        {coverId && previewUrl ? (
          // La imagen sale del CDN de Cloudinary (permitido en el CSP); su alt es el del idioma que se edita.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={previewUrl}
            alt={altText}
            className="h-32 w-48 rounded-md border border-border object-cover"
          />
        ) : (
          <div className="flex h-32 w-48 items-center justify-center rounded-md border border-dashed border-border text-sm text-muted-foreground">
            {coverId ? "Portada cargada" : t.coverNone}
          </div>
        )}
        <div className="min-w-0 flex-1 space-y-2">
          <FormField
            id="cover-file"
            label={coverId ? t.coverReplace : t.coverUpload}
            hint={t.coverHint}
            error={error}
          >
            {(control) => (
              <Input
                {...control}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={disabled || progress !== null}
                onChange={(event) => {
                  void onFile(event.target.files);
                  event.target.value = "";
                }}
              />
            )}
          </FormField>
          {progress !== null ? (
            <p role="status" className="text-sm text-muted-foreground">
              {MESSAGES.upload.uploading} {Math.round(progress * 100)} %
            </p>
          ) : null}
          {coverId ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRemove}
              disabled={disabled}
            >
              {t.coverRemove}
            </Button>
          ) : null}
        </div>
      </div>
      {failure ? <Alert variant="error">{failure}</Alert> : null}
    </fieldset>
  );
}
