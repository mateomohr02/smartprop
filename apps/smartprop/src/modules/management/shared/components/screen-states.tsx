import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { SHARED_MESSAGES } from "../messages";

/**
 * Estado "sin feature": el modulo de gestion esta apagado para la inmobiliaria. No es un error de la pantalla (la API
 * responde 403 `FEATURE_NOT_AVAILABLE`), por eso es neutro y no se anuncia como alerta.
 */
export function FeatureUnavailable() {
  const t = SHARED_MESSAGES.featureOff;
  return (
    <StateCard
      titleAs="h1"
      icon={<NavIcon name="lock" className="size-7" />}
      title={t.title}
      action={
        <Link href={ROUTES.panelHome} className={cn(buttonVariants())}>
          {t.back}
        </Link>
      }
    >
      {t.text}
    </StateCard>
  );
}

/** La API respondio 403 por el rol: se explica y se vuelve al inicio (la decision es de la API, no de este texto). */
export function NoPermission() {
  const t = SHARED_MESSAGES.noPermission;
  return (
    <StateCard
      titleAs="h1"
      icon={<NavIcon name="lock" className="size-7" />}
      title={t.title}
      action={
        <Link href={ROUTES.panelHome} className={cn(buttonVariants({ variant: "outline" }))}>
          {SHARED_MESSAGES.featureOff.back}
        </Link>
      }
    >
      {t.text}
    </StateCard>
  );
}

/** Error al cargar una lista o una ficha: texto en español, sin detalle tecnico, con reintento. */
export function LoadError({ href }: { href: string }) {
  const t = SHARED_MESSAGES.loadError;
  return (
    <StateCard
      role="alert"
      tone="error"
      icon={<NavIcon name="alert" className="size-7" />}
      title={t.title}
      action={
        <Link href={href} className={cn(buttonVariants())}>
          {t.retry}
        </Link>
      }
    >
      {t.text}
    </StateCard>
  );
}

/** El recurso no existe o es de otra inmobiliaria: la API responde 404 en los dos casos y aca no se distingue. */
export function ResourceNotFound({ backHref, backLabel }: { backHref: string; backLabel: string }) {
  const t = SHARED_MESSAGES.notFound;
  return (
    <StateCard
      titleAs="h1"
      icon={<NavIcon name="search" className="size-7" />}
      title={t.title}
      action={
        <Link href={backHref} className={cn(buttonVariants())}>
          {backLabel}
        </Link>
      }
    >
      {t.text}
    </StateCard>
  );
}
