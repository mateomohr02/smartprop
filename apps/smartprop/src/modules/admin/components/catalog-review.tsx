"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  CorrectCatalogNameSchema,
  type CatalogReviewItemDto,
  type CorrectCatalogNameInput,
  type LocationSearchResultDto,
} from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import {
  approveNeighborhoodAction,
  correctNeighborhoodAction,
  mergeNeighborhoodAction,
} from "../actions/review.actions";
import { MESSAGES, failureText } from "../messages";

const t = MESSAGES.review.locations;

const CorrectFormSchema = z.object({ name: z.string() }).pipe(CorrectCatalogNameSchema);

export interface CatalogReviewProps {
  items: readonly CatalogReviewItemDto[];
}

/** Barrios parecidos contra los que se puede fusionar: solo barrios ya aprobados (un pendiente no es destino). */
function mergeTargets(item: CatalogReviewItemDto): LocationSearchResultDto[] {
  return item.similar.filter(
    (candidate) =>
      candidate.kind === "neighborhood" &&
      candidate.reviewStatus === "approved" &&
      candidate.id !== item.neighborhood.id,
  );
}

/**
 * Ubicaciones pendientes (B3, D9, L13): barrios que propuso una inmobiliaria. Aprobar, corregir el nombre o fusionar
 * con uno parecido (los registros que lo usaban pasan al destino y el nombre viejo queda como alias). El creador se
 * muestra solo por el identificador de su inmobiliaria: ningun dato de personas (D20). Si otra persona ya lo resolvio
 * (`ALREADY_REVIEWED`) se avisa y se actualiza la lista.
 */
export function CatalogReview({ items }: CatalogReviewProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState<{
    kind: "success" | "error" | "warning";
    text: string;
  } | null>(null);
  const [correcting, setCorrecting] = useState<CatalogReviewItemDto | null>(null);
  const [merging, setMerging] = useState<{
    source: CatalogReviewItemDto;
    target: LocationSearchResultDto;
  } | null>(null);

  function fail(result: {
    kind: Parameters<typeof failureText>[0];
    code?: string | undefined;
    message: string;
  }) {
    if (result.code === "ALREADY_REVIEWED") {
      setMessage({ kind: "warning", text: t.alreadyReviewed });
      router.refresh();
      return;
    }
    setMessage({ kind: "error", text: failureText(result.kind, result.code, result.message) });
  }

  function approve(item: CatalogReviewItemDto) {
    setMessage(null);
    startTransition(async () => {
      const result = await approveNeighborhoodAction(item.neighborhood.id);
      if (result.ok) {
        setMessage({ kind: "success", text: t.approved });
        router.refresh();
        return;
      }
      fail(result);
    });
  }

  function merge() {
    if (merging === null) return;
    const { source, target } = merging;
    startTransition(async () => {
      const result = await mergeNeighborhoodAction(source.neighborhood.id, target.id);
      setMerging(null);
      if (result.ok) {
        const moved = Object.values(result.data.reassigned).reduce((sum, n) => sum + n, 0);
        setMessage({ kind: "success", text: `${t.merged} ${t.reassigned(moved)}.` });
        router.refresh();
        return;
      }
      fail(result);
    });
  }

  return (
    <div className="space-y-3">
      <div aria-live="polite">
        {message ? <Alert variant={message.kind}>{message.text}</Alert> : null}
      </div>
      <div className="stack-wrap bg-surface overflow-x-auto rounded-md border border-border">
        <table className="stack-table w-full min-w-[52rem] border-collapse text-left text-sm">
          <caption className="sr-only">{t.title}</caption>
          <thead className="bg-muted text-xs uppercase text-muted-foreground">
            <tr>
              {[
                t.columns.name,
                t.columns.locality,
                t.columns.by,
                t.columns.similar,
                t.columns.actions,
              ].map((label) => (
                <th key={label} scope="col" className="px-3 py-2 font-medium">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const targets = mergeTargets(item);
              return (
                <tr key={item.neighborhood.id} className="border-t border-border align-top">
                  <th scope="row" className="px-3 py-3 text-left font-medium">
                    {item.neighborhood.name}
                  </th>
                  <td data-label={t.columns.locality} className="px-3 py-3">
                    {item.neighborhood.locality.name}
                  </td>
                  <td data-label={t.columns.by} className="px-3 py-3">
                    {item.createdByTenant?.slug ?? t.noTenant}
                  </td>
                  <td data-label={t.columns.similar} className="px-3 py-3">
                    {item.similar.length === 0 ? (
                      <span className="text-muted-foreground">{t.noSimilar}</span>
                    ) : (
                      <ul className="space-y-1">
                        {item.similar.map((similar) => (
                          <li key={similar.id}>
                            {similar.name} ({Math.round(similar.similarity * 100)}%)
                            <span className="block text-xs text-muted-foreground">
                              {similar.path.join(" · ")}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td data-label={""} className="px-3 py-3">
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isPending}
                        aria-label={`${t.approve}: ${item.neighborhood.name}`}
                        onClick={() => approve(item)}
                      >
                        {t.approve}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isPending}
                        aria-label={`${t.correct}: ${item.neighborhood.name}`}
                        onClick={() => {
                          setMessage(null);
                          setCorrecting(item);
                        }}
                      >
                        {t.correct}
                      </Button>
                      {targets.map((target) => (
                        <Button
                          key={target.id}
                          type="button"
                          size="sm"
                          disabled={isPending}
                          onClick={() => {
                            setMessage(null);
                            setMerging({ source: item, target });
                          }}
                        >
                          {t.merge(target.name)}
                        </Button>
                      ))}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <CorrectDialog
        item={correcting}
        onClose={() => setCorrecting(null)}
        onDone={() => {
          setCorrecting(null);
          setMessage({ kind: "success", text: t.corrected });
          router.refresh();
        }}
        onFail={fail}
      />

      <ConfirmDialog
        open={merging !== null}
        title={merging ? t.mergeTitle(merging.source.neighborhood.name, merging.target.name) : ""}
        confirmLabel={t.mergeConfirm}
        danger
        pending={isPending}
        onConfirm={merge}
        onCancel={() => setMerging(null)}
      >
        <p>{t.mergeText}</p>
      </ConfirmDialog>
    </div>
  );
}

function CorrectDialog({
  item,
  onClose,
  onDone,
  onFail,
}: {
  item: CatalogReviewItemDto | null;
  onClose: () => void;
  onDone: () => void;
  onFail: (result: {
    kind: Parameters<typeof failureText>[0];
    code?: string | undefined;
    message: string;
  }) => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError: setFieldError,
    formState: { errors },
  } = useForm<{ name: string }, unknown, CorrectCatalogNameInput>({
    resolver: zodResolver(CorrectFormSchema),
    values: { name: item?.neighborhood.name ?? "" },
  });

  function close() {
    setError(null);
    reset();
    onClose();
  }

  const onSubmit = handleSubmit((payload) => {
    if (item === null) return;
    setError(null);
    startTransition(async () => {
      const result = await correctNeighborhoodAction(item.neighborhood.id, payload);
      if (result.ok) {
        onDone();
        return;
      }
      const nameError = result.fieldErrors.find((fieldError) => fieldError.field === "name");
      if (result.kind === "validation" && nameError) {
        setFieldError("name", { type: "server", message: nameError.message });
        return;
      }
      if (result.code === "ALREADY_REVIEWED") {
        onFail(result);
        close();
        return;
      }
      setError(failureText(result.kind, result.code, result.message));
    });
  });

  return (
    <Modal open={item !== null} title={t.correctTitle} onClose={close} busy={isPending}>
      <form onSubmit={onSubmit} noValidate className="space-y-3" aria-busy={isPending}>
        {error ? <Alert variant="error">{error}</Alert> : null}
        <FormField id="cr-name" label={t.correctLabel} error={errors.name?.message}>
          {(control) => (
            <Input {...control} autoComplete="off" maxLength={80} {...register("name")} />
          )}
        </FormField>
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={close} disabled={isPending}>
            {MESSAGES.common.cancel}
          </Button>
          <Button type="submit" disabled={isPending}>
            {t.correctSubmit}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
