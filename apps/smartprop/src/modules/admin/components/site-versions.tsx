"use client";

import type { SiteVersionListDto, TenantSiteVersionDto } from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { rollbackSiteAction } from "../actions/site.actions";
import { formatDateTime } from "../lib/datetime";
import { MESSAGES, failureText } from "../messages";
import { Pager } from "./pager";

export type VersionsNotice = { kind: "success" | "error"; text: string };

export interface SiteVersionsProps {
  tenantId: string;
  versions: SiteVersionListDto;
  timeZone: string;
  /** El borrador tiene cambios sin publicar: volver a una version los descarta (L07), hay que confirmarlo. */
  hasUnpublishedChanges: boolean;
  publishedVersion: number | null;
  hrefFor: (page: number) => string;
  /**
   * Aviso del ultimo rollback. Lo guarda el padre, que no se remonta: tras `router.refresh()` el editor se
   * reconstruye con el borrador nuevo y un estado local se perderia antes de que se vea.
   */
  notice: VersionsNotice | null;
  onNotice: (notice: VersionsNotice | null) => void;
}

/**
 * Historial de versiones (L07): las versiones son permanentes. Volver a una anterior publica una version NUEVA con su
 * contenido (el historial no se reescribe) y reemplaza el borrador; si el borrador tiene cambios sin publicar la API
 * exige `discardDraft` y aca se avisa antes de confirmar.
 */
export function SiteVersions({
  tenantId,
  versions,
  timeZone,
  hasUnpublishedChanges,
  publishedVersion,
  hrefFor,
  notice,
  onNotice,
}: SiteVersionsProps) {
  const t = MESSAGES.editor;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [target, setTarget] = useState<TenantSiteVersionDto | null>(null);
  const [needsDiscard, setNeedsDiscard] = useState(false);

  const discard = hasUnpublishedChanges || needsDiscard;

  function confirm() {
    if (target === null) return;
    const version = target;
    startTransition(async () => {
      const result = await rollbackSiteAction(tenantId, version.version, { discardDraft: discard });
      if (result.ok) {
        setTarget(null);
        setNeedsDiscard(false);
        onNotice({ kind: "success", text: t.rollbackDone(result.data.version) });
        router.refresh();
        return;
      }
      if (result.kind === "conflict" && !discard) {
        // El borrador cambio mientras tanto: se vuelve a pedir la confirmacion, ahora con el aviso.
        setNeedsDiscard(true);
        return;
      }
      setTarget(null);
      onNotice({ kind: "error", text: failureText(result.kind, result.code, result.message) });
    });
  }

  return (
    <section aria-labelledby="versions-title" className="space-y-3 card p-4">
      <h2 id="versions-title" className="text-base font-semibold">
        {t.versionsTitle}
      </h2>
      <div aria-live="polite">
        {notice ? <Alert variant={notice.kind}>{notice.text}</Alert> : null}
      </div>
      {versions.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.versionsEmpty}</p>
      ) : (
        <>
          <ul className="divide-y divide-border card">
            {versions.items.map((item) => {
              const older = publishedVersion !== null && item.version < publishedVersion;
              return (
                <li
                  key={item.version}
                  className="flex flex-wrap items-start justify-between gap-2 px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium">
                      {t.versionLine(item.version)}{" "}
                      {item.isCurrent ? <Badge tone="ok">{t.current}</Badge> : null}{" "}
                      {item.restoredFromVersion !== null ? (
                        <Badge tone="muted">{t.rolledBack(item.restoredFromVersion)}</Badge>
                      ) : null}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {item.publishedAt
                        ? `${t.publishedAt} ${formatDateTime(item.publishedAt, timeZone)}`
                        : null}
                    </p>
                    {item.note ? <p className="text-xs">{item.note}</p> : null}
                  </div>
                  {older ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isPending}
                      aria-label={`${t.rollback}: ${t.versionLine(item.version)}`}
                      onClick={() => {
                        onNotice(null);
                        setNeedsDiscard(false);
                        setTarget(item);
                      }}
                    >
                      {t.rollback}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <Pager
            page={versions.page}
            totalPages={versions.totalPages}
            total={versions.total}
            hrefFor={hrefFor}
            label={t.versionsPageLabel}
          />
        </>
      )}

      <ConfirmDialog
        open={target !== null}
        title={target ? t.rollbackTitle(target.version) : ""}
        confirmLabel={t.rollbackConfirm}
        pending={isPending}
        danger={discard}
        onConfirm={confirm}
        onCancel={() => {
          setTarget(null);
          setNeedsDiscard(false);
        }}
      >
        {target ? <p>{t.rollbackText(target.version)}</p> : null}
        {discard ? (
          <p className="mt-2 font-medium text-err" role="alert">
            {t.rollbackDiscard}
          </p>
        ) : null}
      </ConfirmDialog>
    </section>
  );
}
