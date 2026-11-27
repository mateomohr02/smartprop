"use client";

import type { DocumentDto, UserRole } from "@smartprop/shared";
import { useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { formatInstant } from "@/modules/management/shared/lib/dates";
import { formatBytes } from "@/modules/management/shared/lib/files";
import { failureText } from "@/modules/management/leases/messages";
import {
  deleteDocumentAction,
  getDocumentLinkAction,
  uploadDocumentAction,
} from "../actions/documents.actions";
import { DOCUMENT_ACCEPT, prepareDocumentFile, startDownload } from "../lib/prepare-file";
import { DOCUMENT_MESSAGES as t } from "../messages";

export interface ContractDocumentsProps {
  leaseId: string;
  role: UserRole;
  /** Documentos ya cargados; `null` si la lectura fallo. */
  documents: readonly DocumentDto[] | null;
  timeZone: string;
}

type Feedback = { tone: "success" | "error"; text: string } | null;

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

/**
 * Documentos del contrato (G5): subir (PDF, JPEG o PNG, hasta 10 MB; en el celular tambien con la camara), listar,
 * descargar con el enlace firmado y borrar con confirmacion. El archivo pasa por una Server Action: el navegador
 * nunca habla con la API ni toca un token. El enlace se pide al descargar y se abre al momento, no se guarda.
 * Siempre sube con `kind = contract` (no hay selector de tipo). El agente puede ver, subir y descargar los de tipo
 * contrato (la API ya filtra los de identidad) pero no borrar: el boton solo se ofrece a dueño y admin.
 */
export function ContractDocuments({ leaseId, role, documents, timeZone }: ContractDocumentsProps) {
  const [items, setItems] = useState<DocumentDto[]>(documents ? [...documents] : []);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<DocumentDto | null>(null);
  const [deleting, setDeleting] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);

  // Borrar es de dueño y admin; el agente ve, sube (solo `contract`) y descarga. La API decide: esto ordena la pantalla.
  const canDelete = role !== "agent";

  async function upload(files: FileList | null, fromCamera: boolean) {
    const file = files?.[0];
    if (fileInput.current) fileInput.current.value = "";
    if (cameraInput.current) cameraInput.current.value = "";
    if (!file) return;
    setFeedback(null);
    setUploading(file.name);
    try {
      const prepared = await prepareDocumentFile(file, fromCamera);
      if (!prepared.ok) {
        setFeedback({
          tone: "error",
          text: prepared.code === "DOCUMENT_TOO_LARGE" ? t.tooLarge : t.badType,
        });
        return;
      }
      const body = new FormData();
      body.set("kind", "contract");
      body.set("ownerType", "lease_contract");
      body.set("ownerId", leaseId);
      body.set("file", prepared.file, prepared.file.name);
      const result = await uploadDocumentAction(body);
      if (result.ok) {
        setItems((list) => [result.data, ...list]);
        setFeedback({ tone: "success", text: t.uploaded(result.data.fileName) });
      } else {
        setFeedback({ tone: "error", text: failureText(result.kind, result.code, result.message) });
      }
    } finally {
      setUploading(null);
    }
  }

  async function download(document: DocumentDto) {
    setFeedback(null);
    setDownloading(document.id);
    try {
      const result = await getDocumentLinkAction(document.id);
      if (result.ok) startDownload(result.data.url);
      else
        setFeedback({ tone: "error", text: failureText(result.kind, result.code, result.message) });
    } finally {
      setDownloading(null);
    }
  }

  async function remove() {
    if (!toDelete) return;
    setDeleting(true);
    try {
      const result = await deleteDocumentAction(toDelete.id);
      if (result.ok) {
        setItems((list) => list.filter((item) => item.id !== toDelete.id));
        setFeedback({ tone: "success", text: t.removed });
      } else {
        setFeedback({ tone: "error", text: failureText(result.kind, result.code, result.message) });
      }
    } finally {
      setDeleting(false);
      setToDelete(null);
    }
  }

  return (
    <section aria-labelledby="documentos-titulo" className="card space-y-4 p-4 md:p-5">
      <div>
        <h2 id="documentos-titulo" className="text-base font-semibold md:text-lg">
          {t.title}
        </h2>
        <p id="documentos-ayuda" className="mt-1 text-sm text-muted-foreground">
          {canDelete ? t.intro : t.introAgent}
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={uploading !== null}
          aria-describedby="documentos-ayuda"
          onClick={() => fileInput.current?.click()}
        >
          {t.chooseFile}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={uploading !== null}
          aria-describedby="documentos-ayuda"
          onClick={() => cameraInput.current?.click()}
        >
          <CameraIcon className="size-4" />
          {t.takePhoto}
        </Button>
        <input
          ref={fileInput}
          type="file"
          accept={DOCUMENT_ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-label={t.chooseFile}
          data-testid="document-file-input"
          onChange={(event) => void upload(event.target.files, false)}
        />
        <input
          ref={cameraInput}
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          tabIndex={-1}
          aria-label={t.takePhoto}
          data-testid="document-camera-input"
          onChange={(event) => void upload(event.target.files, true)}
        />
      </div>

      <div aria-live="polite">
        {uploading ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t.uploading(uploading)}
          </p>
        ) : null}
        {feedback ? (
          <Alert variant={feedback.tone === "success" ? "success" : "error"}>{feedback.text}</Alert>
        ) : null}
      </div>

      {documents === null ? (
        <Alert variant="error">
          <p className="font-medium">{t.loadErrorTitle}</p>
          <p>{t.loadErrorText}</p>
        </Alert>
      ) : items.length === 0 ? (
        <p className="rounded-lg bg-muted px-4 py-6 text-center text-sm text-muted-foreground">
          {t.empty}
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((document) => (
            <li
              key={document.id}
              className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="font-medium break-words">{document.fileName}</p>
                <p className="text-xs text-muted-foreground">
                  {formatBytes(document.sizeBytes)} · {formatInstant(document.createdAt, timeZone)}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={downloading === document.id}
                  aria-label={t.downloadFor(document.fileName)}
                  onClick={() => void download(document)}
                >
                  {downloading === document.id ? t.downloading : t.download}
                </Button>
                {canDelete ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={t.removeFor(document.fileName)}
                    onClick={() => setToDelete(document)}
                  >
                    {t.remove}
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={toDelete !== null}
        title={t.removeTitle}
        confirmLabel={t.removeConfirm}
        danger
        pending={deleting}
        onConfirm={() => void remove()}
        onCancel={() => setToDelete(null)}
      >
        {toDelete ? t.removeText(toDelete.fileName) : null}
      </ConfirmDialog>
    </section>
  );
}
