"use client";

import type { ImportJobDto, OpeningBalanceDto } from "@smartprop/shared";
import { useState } from "react";
import { BASE_PATH } from "@/config/routes";
import { importHref } from "../lib/paths";
import { PreviewStep } from "./preview-step";
import { ResultStep } from "./result-step";
import { StepIndicator } from "./step-indicator";
import { TemplateStep } from "./template-step";
import { UploadStep } from "./upload-step";

type Stage =
  | { name: "start" }
  | { name: "preview"; job: ImportJobDto; opening: readonly OpeningBalanceDto[] | null }
  | { name: "result"; job: ImportJobDto };

export interface ImportWizardProps {
  /** La importacion que se abrio por la URL (`?importacion=`), si hay una. */
  initialJob: ImportJobDto | null;
  timeZone: string | undefined;
}

function initialStage(job: ImportJobDto | null): Stage {
  if (!job) return { name: "start" };
  if (job.status === "validated") return { name: "preview", job, opening: null };
  return { name: "result", job };
}

/** Deja la importacion abierta en la URL (sin recargar ni pedir nada al servidor) para poder volver recargando. */
function rememberInUrl(importId?: string): void {
  try {
    window.history.replaceState(window.history.state, "", `${BASE_PATH}${importHref(importId)}`);
  } catch {
    // Sin historial (entornos sin ventana): la pantalla funciona igual, solo no se puede recargar.
  }
}

/**
 * Los cuatro pasos de G14 en una sola pantalla: plantilla y subida juntas (1 y 2), la vista previa (3) y el resultado (4). El
 * estado de la importacion vive en el servidor; aca solo se recuerda en que paso se esta. Nada se carga en el libro hasta
 * confirmar en el paso 3.
 */
export function ImportWizard({ initialJob, timeZone }: ImportWizardProps) {
  const [stage, setStage] = useState<Stage>(() => initialStage(initialJob));

  function restart() {
    rememberInUrl();
    setStage({ name: "start" });
  }

  function settle(job: ImportJobDto) {
    rememberInUrl(job.id);
    setStage({ name: "result", job });
  }

  const current = stage.name === "start" ? 1 : stage.name === "preview" ? 3 : 4;
  return (
    <div className="space-y-5">
      <StepIndicator current={current} />
      {stage.name === "start" ? (
        <div className="space-y-4">
          <TemplateStep />
          <UploadStep
            onUploaded={(preview) => {
              rememberInUrl(preview.job.id);
              setStage({ name: "preview", job: preview.job, opening: preview.opening });
              window.scrollTo?.({ top: 0 });
            }}
          />
        </div>
      ) : null}
      {stage.name === "preview" ? (
        <PreviewStep
          job={stage.job}
          opening={stage.opening}
          timeZone={timeZone}
          onSettled={settle}
        />
      ) : null}
      {stage.name === "result" ? (
        <ResultStep
          job={stage.job}
          onRestart={restart}
          onUpdate={(job) => setStage({ name: "result", job })}
        />
      ) : null}
    </div>
  );
}
