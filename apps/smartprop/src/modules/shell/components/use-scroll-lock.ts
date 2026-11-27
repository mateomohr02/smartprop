"use client";

import * as React from "react";

/**
 * Bloquea el scroll de la pagina mientras `active` es true, sin salto de layout y compatible con iOS Safari y
 * Chrome Android (donde `overflow: hidden` en el body no alcanza): fija el body en su posicion actual y restaura
 * el scroll exacto al soltar. Compensa el ancho de la barra de scroll cuando no es superpuesta.
 */
export function useScrollLock(active: boolean) {
  React.useEffect(() => {
    if (!active) return;
    const { body, documentElement } = document;
    const scrollY = window.scrollY;
    const scrollbar = window.innerWidth - documentElement.clientWidth;
    const previous = {
      position: body.style.position,
      top: body.style.top,
      left: body.style.left,
      right: body.style.right,
      width: body.style.width,
      paddingRight: body.style.paddingRight,
      scrollBehavior: documentElement.style.scrollBehavior,
    };
    body.style.position = "fixed";
    body.style.top = `-${scrollY}px`;
    body.style.left = "0";
    body.style.right = "0";
    body.style.width = "100%";
    if (scrollbar > 0) body.style.paddingRight = `${scrollbar}px`;

    return () => {
      body.style.position = previous.position;
      body.style.top = previous.top;
      body.style.left = previous.left;
      body.style.right = previous.right;
      body.style.width = previous.width;
      body.style.paddingRight = previous.paddingRight;
      // Sin animacion: si el CSS usa scroll suave, la restauracion no debe verse como un salto animado.
      documentElement.style.scrollBehavior = "auto";
      window.scrollTo(0, scrollY);
      documentElement.style.scrollBehavior = previous.scrollBehavior;
    };
  }, [active]);
}
