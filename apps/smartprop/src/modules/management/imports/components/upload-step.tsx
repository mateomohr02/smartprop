"use client";

import type { ImportPreviewDto } from "@smartprop/shared";
import { useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatBytes } from "@/modules/management/shared/lib/files";
import { uploadImportAction } from "../actions/imports.actions";
import { IMPORT_ACCEPT, checkImportFile } from "../lib/file-check";
import { IMPORT_MESSAGES, uploadFailureText } from "../messages";

export interface UploadStepProps {
  onUploaded: (preview: ImportPreviewDto) => void;
}

/** Hoja de calculo (decorativa: el texto del boton la nombra). */
function SheetIcon({ className }: { className?: string }) {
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
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
      <path d="M9 12h6M9 16h6" />
    </svg>
  );
}

/**
 * Paso 2 de G14: elegir o arrastrar la planilla y mandarla a revisar. El navegador no habla con la API: el archivo pasa por
 * una Server Action que lo reenvia con el token de la cookie httpOnly. Antes de enviar se avisa lo que no va a pasar (vacio,
 * mas de 5 MB, ni xlsx ni texto); la API vuelve a verificar y es la que manda. Subir no carga nada: devuelve la vista previa.
 */
export function UploadStep({ onUploaded }: UploadStepProps) {
  const t = IMPORT_MESSAGES.upload;
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [pending, setPending] = useState(false);

  async function pick(candidate: File | undefined) {
    if (input.current) input.current.value = "";
    if (!candidate) return;
    const found = await checkImportFile(candidate);
    if (found) {
      setFile(null);
      setProblem(t.problems[found]);
      return;
    }
    setProblem(null);
    setFile(candidate);
  }

  async function submit() {
    if (!file || pending) return;
    setProblem(null);
    setPending(true);
    try {
      const body = new FormData();
      body.set("file", file, file.name);
      const result = await uploadImportAction(body);
      if (result.ok) {
        onUploaded(result.data);
        return;
      }
      setProblem(uploadFailureText(result.kind, result.code, result.message));
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby="importar-subir" className="card space-y-4 p-4 md:p-5">
      <div className="space-y-1">
        <h2 id="importar-subir" className="font-display text-lg font-semibold">
          {t.title}
        </h2>
        <p className="text-sm text-muted-foreground">{t.intro}</p>
      </div>

      <div
        onDragOver={(event) => {
          event.preventDefault();
          if (!pending) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (!pending) void pick(event.dataTransfer.files[0]);
        }}
        className={cn(
          "flex flex-col items-center gap-3 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors",
          dragging ? "border-primary bg-primary-soft" : "border-input bg-muted/40",
        )}
      >
        <SheetIcon className="size-9 text-primary" />
        {file ? (
          <div className="min-w-0 space-y-0.5">
            <p className="text-xs text-muted-foreground">{t.selected}</p>
            <p className="font-medium break-all">{file.name}</p>
            <p className="text-sm text-muted-foreground tabular-nums">{formatBytes(file.size)}</p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t.drop}
            <span className="mx-1.5" aria-hidden="true">
              {t.or}
            </span>
          </p>
        )}
        <input
          ref={input}
          type="file"
          accept={IMPORT_ACCEPT}
          aria-label={t.choose}
          tabIndex={-1}
          className="sr-only"
          onChange={(event) => void pick(event.target.files?.[0])}
        />
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => input.current?.click()}
        >
          {file ? t.change : t.choose}
        </Button>
      </div>

      {problem ? <Alert variant="error">{problem}</Alert> : null}

      {pending ? (
        <div role="status" className="space-y-0.5 text-sm">
          <p className="font-medium">{t.working}</p>
          <p className="text-muted-foreground">{t.workingHint}</p>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={!file || pending} onClick={() => void submit()}>
          {pending ? t.working : t.submit}
        </Button>
        <p className="text-xs text-muted-foreground">{t.nothingLoaded}</p>
      </div>
    </section>
  );
}
