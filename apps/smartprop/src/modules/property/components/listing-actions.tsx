"use client";

import {
  LISTING_TRANSITION_TARGETS,
  canDeleteListing,
  canTransition,
  type ListingClosedReason,
  type ListingOperation,
  type ListingStatus,
  type ListingTransitionTarget,
  type UserRole,
} from "@smartprop/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/utils";
import { propertyEditPath } from "@/config/routes";
import { deleteListingAction, transitionListingAction } from "../actions/listing.actions";
import { duplicatePropertyAction } from "../actions/property.actions";
import { toPublishIssues, type PublishIssue } from "../lib/publish-errors";
import { CLOSE_REASON_BY_OPERATION, MESSAGES, failureText, transitionLabel } from "../messages";

export interface ListingActionsTarget {
  id: string;
  propertyId: string;
  operation: ListingOperation;
  status: ListingStatus;
  title: string;
}

export interface ListingActionsProps {
  listing: ListingActionsTarget;
  /** Solo decide que botones se ofrecen; la API vuelve a validar el rol en cada llamada. */
  role: UserRole;
  /** Fila de P2: suma "Editar" y "Duplicar". En el editor ya se esta editando. */
  showEditAndDuplicate?: boolean;
  /** Despues de un cambio de estado: el editor actualiza su copia; P2 recarga la lista. */
  onChanged?: (status: ListingStatus) => void;
  /** Con 422 `PUBLISH_VALIDATION_FAILED`: el editor marca los campos. En P2 se listan debajo del boton. */
  onPublishIssues?: (issues: PublishIssue[]) => void;
}

const EDIT_CLASS = "basis-full px-5 min-[1180px]:basis-auto";

type Confirm = { kind: "close"; reason: ListingClosedReason } | { kind: "delete" } | null;
type Feedback = { tone: "success" | "error"; text: string; issues?: PublishIssue[] } | null;

/**
 * Acciones de una publicacion segun su estado (L02) y el rol (D10, D22): el agente publica, pausa y reactiva,
 * pero no ve "Marcar vendida/alquilada" ni "Eliminar borrador". Ocultar es solo comodidad: si alguien manda la
 * accion igual, la API responde 403 y aca se muestra.
 */
export function ListingActions({
  listing,
  role,
  showEditAndDuplicate = false,
  onChanged,
  onPublishIssues,
}: ListingActionsProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const reason = CLOSE_REASON_BY_OPERATION[listing.operation];
  const targets = LISTING_TRANSITION_TARGETS.filter((to) =>
    canTransition(listing.status, to, role),
  );
  const mayDelete = canDeleteListing(listing.status, role);
  const title = listing.title || MESSAGES.list.untitled;

  function finish(status: ListingStatus, text: string) {
    setFeedback({ tone: "success", text });
    onChanged?.(status);
    router.refresh();
  }

  function transition(to: ListingTransitionTarget) {
    startTransition(async () => {
      setFeedback(null);
      const input = to === "closed" ? { to, reason } : { to };
      const result = await transitionListingAction(listing.id, input);
      setConfirm(null);
      if (result.ok) {
        const text =
          to === "closed"
            ? MESSAGES.done.closed
            : to === "paused"
              ? MESSAGES.done.paused
              : listing.status === "paused"
                ? MESSAGES.done.reactivated
                : MESSAGES.done.published;
        finish(result.data.status, text);
        return;
      }
      const issues =
        result.code === "PUBLISH_VALIDATION_FAILED" ? toPublishIssues(result.fieldErrors) : null;
      if (issues !== null) {
        onPublishIssues?.(issues);
        setFeedback({ tone: "error", text: MESSAGES.failures.publish(issues.length), issues });
        return;
      }
      setFeedback({ tone: "error", text: failureText(result.kind, result.code, result.message) });
      // 409: la publicacion cambio mientras tanto; recargamos para mostrar el estado real.
      if (result.kind === "conflict") router.refresh();
    });
  }

  function remove() {
    startTransition(async () => {
      setFeedback(null);
      const result = await deleteListingAction(listing.id);
      setConfirm(null);
      if (result.ok) {
        setFeedback({ tone: "success", text: MESSAGES.done.deleted });
        router.refresh();
        return;
      }
      setFeedback({ tone: "error", text: failureText(result.kind, result.code, result.message) });
    });
  }

  function duplicate() {
    startTransition(async () => {
      setFeedback(null);
      const result = await duplicatePropertyAction(listing.propertyId);
      if (result.ok) {
        router.push(propertyEditPath(result.data.id));
        return;
      }
      setFeedback({ tone: "error", text: failureText(result.kind, result.code, result.message) });
    });
  }

  // Fila consistente: "Editar" es la primaria (fila propia en el celular); el resto, secundarios iguales que se
  // reparten el ancho de la fila de abajo. Desde 1180 px (tabla completa) todo va en una linea con su ancho natural.
  const secondaryClass = showEditAndDuplicate
    ? "min-w-[6.5rem] flex-1 px-4 min-[1180px]:flex-none"
    : undefined;

  const label = (verb: string) => MESSAGES.actions.forListing(verb, title);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {showEditAndDuplicate ? (
          <>
            <Button asChild size="sm" className={EDIT_CLASS}>
              <Link
                href={propertyEditPath(listing.propertyId, { listing: listing.id })}
                aria-label={label(MESSAGES.actions.edit)}
              >
                {MESSAGES.actions.edit}
              </Link>
            </Button>
            <Button
              size="sm"
              variant="outline"
              className={secondaryClass}
              disabled={isPending}
              aria-label={label(MESSAGES.actions.duplicate)}
              onClick={duplicate}
            >
              {MESSAGES.actions.duplicate}
            </Button>
          </>
        ) : null}

        {targets.map((to) => {
          const closing = to === "closed";
          const text = transitionLabel(listing.status, to, closing ? reason : undefined);
          return (
            <Button
              key={to}
              size="sm"
              variant={
                !showEditAndDuplicate && to === "published" && listing.status === "draft"
                  ? "default"
                  : "outline"
              }
              className={secondaryClass}
              disabled={isPending}
              aria-label={label(text)}
              onClick={() => (closing ? setConfirm({ kind: "close", reason }) : transition(to))}
            >
              {text}
            </Button>
          );
        })}

        {mayDelete ? (
          <Button
            size="sm"
            variant="outline"
            className={cn(secondaryClass, "text-err hover:bg-err-soft hover:text-err")}
            disabled={isPending}
            aria-label={label(MESSAGES.actions.deleteDraft)}
            onClick={() => setConfirm({ kind: "delete" })}
          >
            {MESSAGES.actions.deleteDraft}
          </Button>
        ) : null}
      </div>

      {feedback ? (
        <Alert variant={feedback.tone === "success" ? "success" : "error"} className="text-xs">
          {feedback.text}
          {feedback.issues ? (
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {feedback.issues.map((issue) => (
                <li key={`${issue.field}-${issue.code}`}>{issue.message}</li>
              ))}
            </ul>
          ) : null}
          {feedback.issues && showEditAndDuplicate ? (
            <Link
              href={propertyEditPath(listing.propertyId, { listing: listing.id, step: 1 })}
              className="mt-1 inline-block font-medium underline underline-offset-2"
            >
              Completar los datos
            </Link>
          ) : null}
        </Alert>
      ) : null}

      <ConfirmDialog
        open={confirm?.kind === "close"}
        title={MESSAGES.confirm.closeTitle(title, reason)}
        confirmLabel={MESSAGES.confirm.closeYes(reason)}
        danger
        pending={isPending}
        onCancel={() => setConfirm(null)}
        onConfirm={() => transition("closed")}
      >
        {MESSAGES.confirm.closeText}
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm?.kind === "delete"}
        title={MESSAGES.confirm.deleteTitle(title)}
        confirmLabel={MESSAGES.confirm.deleteYes}
        danger
        pending={isPending}
        onCancel={() => setConfirm(null)}
        onConfirm={remove}
      >
        {MESSAGES.confirm.deleteText}
      </ConfirmDialog>
    </div>
  );
}
