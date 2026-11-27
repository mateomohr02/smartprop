"use client";

import { maskCbu } from "@smartprop/shared";
import { useState } from "react";
import { PEOPLE_MESSAGES } from "../messages";

/**
 * CBU de la ficha: enmascarado por defecto (`••••1234`) y visible solo si la persona lo pide. El valor completo ya lo
 * entrego la API solo a dueño y administrador (SEC-38): este boton solo evita que quede a la vista de quien mira la
 * pantalla por encima del hombro.
 */
export function RevealCbu({ cbu }: { cbu: string }) {
  const t = PEOPLE_MESSAGES.detail;
  const [shown, setShown] = useState(false);
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="font-mono tabular-nums break-all">{shown ? cbu : maskCbu(cbu)}</span>
      <button
        type="button"
        aria-pressed={shown}
        onClick={() => setShown((value) => !value)}
        className="inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-2"
      >
        {shown ? t.hideCbu : t.showCbu}
      </button>
    </span>
  );
}
