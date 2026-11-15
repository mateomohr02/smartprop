import { buildSmokeResult, SMOKE_PROFILES } from "./smoke.js";
import {
  initialOnboardingSteps,
  startOnboardingStep,
  succeedOnboardingStep,
  type OnboardingSteps,
} from "./onboarding.js";
import { ONBOARDING_CHECKLIST_ITEMS, ONBOARDING_STEPS } from "../enums/onboarding.enum.js";

/** Ids y valores de prueba para los contratos del backoffice (M9-01). */
export const T_ID = "550e8400-e29b-41d4-a716-446655440001";
export const T_ID_B = "550e8400-e29b-41d4-a716-446655440002";
export const USER_ID = "550e8400-e29b-41d4-a716-446655440003";
export const RUN_ID = "550e8400-e29b-41d4-a716-446655440004";
export const DEPLOY_ID = "550e8400-e29b-41d4-a716-446655440005";
export const JTI = "550e8400-e29b-41d4-a716-446655440006";
export const COMMIT_A = "a1b2c3d";
export const COMMIT_B = "0123456789abcdef0123456789abcdef01234567";
export const NOW = new Date("2026-11-15T12:00:00.000Z");
export const NOW_ISO = NOW.toISOString();

/** Pasos del onboarding todos exitosos. */
export function allStepsSucceeded(): OnboardingSteps {
  let steps: OnboardingSteps = initialOnboardingSteps();
  for (const step of ONBOARDING_STEPS) {
    const started = startOnboardingStep(steps, step, NOW);
    if (!started.ok) throw new Error("fixture inválida");
    const done = succeedOnboardingStep(started.steps, step, NOW, `res-${step}`);
    if (!done.ok) throw new Error("fixture inválida");
    steps = done.steps;
  }
  return steps;
}

/** Filas de la checklist con todos los ítems hechos. */
export function allChecklistDone() {
  return ONBOARDING_CHECKLIST_ITEMS.map((item) => ({ item, status: "done" as const }));
}

export function passingOnboardingSmoke() {
  return buildSmokeResult(
    "onboarding",
    SMOKE_PROFILES.onboarding.map((check) => ({ check, passed: true })),
    NOW,
  );
}

export function passingReleaseSmoke() {
  return buildSmokeResult(
    "release",
    SMOKE_PROFILES.release.map((check) => ({ check, passed: true })),
    NOW,
  );
}

export function validDeployment(overrides: Record<string, unknown> = {}) {
  return {
    id: DEPLOY_ID,
    tenantId: T_ID,
    tenantSlug: "mohr",
    version: COMMIT_A,
    branch: "main",
    wave: 0,
    status: "succeeded",
    startedAt: NOW_ISO,
    finishedAt: NOW_ISO,
    smoke: passingReleaseSmoke(),
    rolledBackTo: null,
    ...overrides,
  };
}

export function validHealth() {
  return {
    level: "ok",
    signals: [],
    openErrors: 0,
    failedJobs: 0,
    lastDeploymentStatus: "succeeded",
  };
}

export function validTenantListItem(overrides: Record<string, unknown> = {}) {
  return {
    id: T_ID,
    slug: "mohr",
    name: "Inmobiliaria Mohr",
    status: "active",
    planSlug: "premium",
    domain: "inmobiliariamohr.com.ar",
    emailDomainStatus: "verified",
    siteVersion: 7,
    deployedVersion: COMMIT_A,
    wave: 0,
    onboarding: null,
    healthLevel: "ok",
    createdAt: NOW_ISO,
    ...overrides,
  };
}

export function validTenantDetail(overrides: Record<string, unknown> = {}) {
  return {
    id: T_ID,
    slug: "mohr",
    name: "Inmobiliaria Mohr",
    timezone: "America/Argentina/Cordoba",
    status: "active",
    statusReason: null,
    access: { panel: "full", site: "online", blockReason: null },
    domain: "inmobiliariamohr.com.ar",
    siteUrl: "https://inmobiliariamohr.com.ar",
    vercelProjectId: "prj_abc123",
    wave: 0,
    branch: "main",
    legalName: "Mohr Propiedades S.R.L.",
    cuit: "30712345671",
    brokerLicense: "CPI 1234",
    emailSender: {
      fromAddress: "consultas@inmobiliariamohr.com.ar",
      fromName: "Inmobiliaria Mohr",
      replyTo: null,
      domainStatus: "verified",
    },
    subscription: {
      planSlug: "premium",
      status: "active",
      billingCycle: "monthly",
      price: { amount: 5_000_000, currency: "ARS" },
      paymentProvider: "mercadopago",
      currentPeriodEnd: "2026-11-30",
    },
    notices: [],
    features: { fromPlan: ["blog", "i18n"], overrides: [], effective: ["blog", "i18n"] },
    site: {
      publishedVersion: 7,
      publishedAt: NOW_ISO,
      hasUnpublishedChanges: false,
      draftUpdatedAt: NOW_ISO,
    },
    health: validHealth(),
    lastDeployment: { version: COMMIT_A, status: "succeeded", branch: "main", finishedAt: NOW_ISO },
    onboarding: {
      steps: { status: "succeeded", succeeded: 8, total: 8, nextStep: null, failedStep: null },
      checklistDone: 14,
      checklistTotal: 14,
    },
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    ...overrides,
  };
}
