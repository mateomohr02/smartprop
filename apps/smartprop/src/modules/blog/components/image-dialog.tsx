"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { uploadBlogImage } from "../lib/upload";
import { MESSAGES } from "../messages";
import { ImageFormSchema, type ImageFormValues } from "../schemas/editor-dialogs.schema";
import { PortalModal } from "./portal-modal";

export interface ImageDialogProps {
  open: boolean;
  /** Imagen ya subida a la carpeta del blog: el editor inserta el nodo `image` con su id y su alt. */
  onInserted: (image: { cloudinaryId: string; alt: string; cloudName: string }) => void;
  onClose: () => void;
}

/**
 * Subir e insertar una imagen en el cuerpo: se sube directo a Cloudinary con la firma de la API (carpeta del tenant,
 * la fija la API) y el documento guarda solo el `cloudinaryId`. El texto alternativo es obligatorio.
 */
export function ImageDialog({ open, onInserted, onClose }: ImageDialogProps) {
  const [busy, setBusy] = useState(false);
  return (
    <PortalModal open={open} title={MESSAGES.image.title} onClose={onClose} busy={busy}>
      <ImageForm onInserted={onInserted} onClose={onClose} onBusy={setBusy} />
    </PortalModal>
  );
}

function ImageForm({
  onInserted,
  onClose,
  onBusy,
}: Omit<ImageDialogProps, "open"> & { onBusy: (busy: boolean) => void }) {
  const t = MESSAGES.image;
  const [status, setStatus] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ImageFormValues>({ resolver: zodResolver(ImageFormSchema) });

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.stopPropagation();
        void handleSubmit(async ({ file, alt }) => {
          const chosen = file[0];
          if (!chosen) return;
          setFailure(null);
          onBusy(true);
          setStatus(MESSAGES.upload.uploading);
          const result = await uploadBlogImage(chosen);
          onBusy(false);
          setStatus(null);
          if (!result.ok) return setFailure(result.message);
          onInserted({
            cloudinaryId: result.publicId,
            alt: alt.trim(),
            cloudName: result.cloudName,
          });
        })(event);
      }}
      className="space-y-3"
    >
      <FormField
        id="image-file"
        label={t.fileLabel}
        hint={MESSAGES.editor.coverHint}
        error={errors.file?.message}
      >
        {(control) => (
          <Input
            {...control}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            {...register("file")}
          />
        )}
      </FormField>
      <FormField id="image-alt" label={t.altLabel} hint={t.altHint} error={errors.alt?.message}>
        {(control) => <Input {...control} autoComplete="off" {...register("alt")} />}
      </FormField>
      {status ? (
        <p role="status" className="text-sm text-muted-foreground">
          {status}
        </p>
      ) : null}
      {failure ? <Alert variant="error">{failure}</Alert> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting}>
          {t.cancel}
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {t.insert}
        </Button>
      </div>
    </form>
  );
}
