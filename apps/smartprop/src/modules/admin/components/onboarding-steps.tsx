import {
  ONBOARDING_STEPS,
  buildOnboardCommand,
  onboardingStepProgress,
  summarizeOnboarding,
  type OnboardingRunDto,
} from "@smartprop/shared";
import { Badge } from "@/components/ui/badge";
import { formatDateTime } from "../lib/datetime";
import {
  MESSAGES,
  ONBOARDING_RUN_LABELS,
  ONBOARDING_STEP_LABELS,
  ONBOARDING_STEP_STATUS_LABELS,
} from "../messages";
import { RetryOnboardingButton } from "./retry-onboarding-button";

const STEP_TONES = {
  pending: "muted",
  running: "neutral",
  succeeded: "ok",
  failed: "err",
} as const;

export interface OnboardingStepsProps {
  tenantId: string;
  slug: string;
  timeZone: string;
  /** `null` = el script todavia no se ejecuto para esta inmobiliaria. */
  run: OnboardingRunDto | null;
}

/**
 * Pasos del script `onboard` (L09, FUN-12). El script es idempotente y se puede volver a ejecutar: retoma desde el
 * ultimo paso que salio bien. Lo que se muestra es tecnico (ids de recursos y codigos de error ya filtrados, sin
 * secretos ni datos personales).
 */
export function OnboardingSteps({ tenantId, slug, timeZone, run }: OnboardingStepsProps) {
  const t = MESSAGES.onboarding;
  const command = buildOnboardCommand(slug);

  if (run === null) {
    return (
      <section
        aria-labelledby="pasos-title"
        className="space-y-3 rounded-md border border-border bg-surface p-4"
      >
        <h2 id="pasos-title" className="text-base font-semibold">
          {t.stepsTitle}
        </h2>
        <p className="font-medium">{t.noRunTitle}</p>
        <p className="text-sm text-muted-foreground">{t.noRunText}</p>
        <pre
          aria-label={t.command}
          className="overflow-x-auto rounded-md border border-border bg-muted p-3 text-sm"
        >
          <code>{command}</code>
        </pre>
      </section>
    );
  }

  const summary = summarizeOnboarding(run.steps);
  return (
    <section
      aria-labelledby="pasos-title"
      className="space-y-3 rounded-md border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="pasos-title" className="text-base font-semibold">
          {t.stepsTitle}
        </h2>
        <Badge
          tone={
            summary.status === "succeeded" ? "ok" : summary.status === "failed" ? "err" : "neutral"
          }
        >
          {ONBOARDING_RUN_LABELS[summary.status]} · {summary.succeeded}/{summary.total}
        </Badge>
      </div>
      <p className="text-sm text-muted-foreground">{t.stepsIntro}</p>
      <p className="text-xs text-muted-foreground">{t.runs(run.runs)}</p>
      <ol className="divide-y divide-border rounded-md border border-border bg-surface">
        {ONBOARDING_STEPS.map((step) => {
          const progress = onboardingStepProgress(run.steps, step);
          return (
            <li key={step} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2">
              <div className="min-w-0">
                <p className="text-sm font-medium">{ONBOARDING_STEP_LABELS[step]}</p>
                {progress.status === "failed" ? (
                  <p className="text-xs text-err">
                    {progress.errorCode}
                    {progress.errorMessage ? ` · ${progress.errorMessage}` : ""}
                  </p>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  {progress.attempts > 0 ? t.attempts(progress.attempts) : null}
                  {progress.finishedAt
                    ? ` · ${formatDateTime(progress.finishedAt, timeZone)}`
                    : null}
                </p>
              </div>
              <Badge tone={STEP_TONES[progress.status]}>
                {ONBOARDING_STEP_STATUS_LABELS[progress.status]}
              </Badge>
            </li>
          );
        })}
      </ol>
      {summary.status !== "succeeded" ? (
        <div className="space-y-2">
          {summary.failedStep ? (
            <p role="status" className="text-sm text-err">
              {t.failedAt(ONBOARDING_STEP_LABELS[summary.failedStep])}
            </p>
          ) : null}
          <p className="text-sm">{t.command}:</p>
          <pre
            aria-label={t.command}
            className="overflow-x-auto rounded-md border border-border bg-muted p-3 text-sm"
          >
            <code>{command}</code>
          </pre>
          {summary.status === "failed" ? <RetryOnboardingButton tenantId={tenantId} /> : null}
        </div>
      ) : null}
    </section>
  );
}
