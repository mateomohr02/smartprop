"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { normalizeLinkHref } from "@smartprop/shared";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { MESSAGES } from "../messages";
import { LinkFormSchema, type LinkFormValues } from "../schemas/editor-dialogs.schema";
import { PortalModal } from "./portal-modal";

export interface LinkDialogProps {
  open: boolean;
  initialHref: string;
  onApply: (href: string) => void;
  onClose: () => void;
}

/** Dialogo del enlace (React Hook Form + Zod). Solo acepta http, https y mailto; la API lo vuelve a validar. */
export function LinkDialog({ open, initialHref, onApply, onClose }: LinkDialogProps) {
  const t = MESSAGES.link;
  return (
    <PortalModal open={open} title={t.title} onClose={onClose}>
      <LinkForm initialHref={initialHref} onApply={onApply} onClose={onClose} />
    </PortalModal>
  );
}

function LinkForm({ initialHref, onApply, onClose }: Omit<LinkDialogProps, "open">) {
  const t = MESSAGES.link;
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LinkFormValues>({
    resolver: zodResolver(LinkFormSchema),
    defaultValues: { href: initialHref },
  });
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.stopPropagation();
        void handleSubmit(({ href }) => {
          const clean = normalizeLinkHref(href);
          if (clean !== null) onApply(clean);
        })(event);
      }}
      className="space-y-3"
    >
      <FormField id="link-href" label={t.urlLabel} hint={t.urlHint} error={errors.href?.message}>
        {(control) => (
          <Input
            {...control}
            type="text"
            inputMode="url"
            autoComplete="off"
            autoFocus
            {...register("href")}
          />
        )}
      </FormField>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose}>
          {t.cancel}
        </Button>
        <Button type="submit">{t.apply}</Button>
      </div>
    </form>
  );
}
