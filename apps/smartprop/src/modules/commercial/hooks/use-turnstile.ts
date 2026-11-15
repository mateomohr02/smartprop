"use client";

import { useCallback, useEffect, useRef } from "react";
import { createTurnstileController, type TurnstileController } from "../lib/turnstile";

export type TurnstileControllerFactory = (
  container: HTMLElement,
  siteKey: string,
) => TurnstileController;

/**
 * Ciclo de vida del widget de Turnstile: se crea al montar (sin descargar nada), `prepare` descarga el script
 * al primer toque del formulario y `getToken` corre el desafio al enviar. Se libera al desmontar.
 */
export function useTurnstile(
  siteKey: string | undefined,
  factory: TurnstileControllerFactory = createTurnstileController,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<TurnstileController | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !siteKey) return;
    const controller = factory(container, siteKey);
    controllerRef.current = controller;
    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, [siteKey, factory]);

  const prepare = useCallback(() => {
    controllerRef.current?.prepare().catch(() => undefined);
  }, []);

  /** Token de un solo uso; rechaza si el desafio falla o si no hay widget. */
  const getToken = useCallback((): Promise<string> => {
    const controller = controllerRef.current;
    return controller ? controller.getToken() : Promise.reject(new Error("turnstile"));
  }, []);

  return { containerRef, prepare, getToken };
}
