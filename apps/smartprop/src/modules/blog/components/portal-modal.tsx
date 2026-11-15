"use client";

import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Modal, type ModalProps } from "@/components/ui/modal";

/**
 * `Modal` montado en `document.body`. Los dialogos del editor llevan su propio formulario: dentro del formulario de la
 * nota quedarian anidados (HTML invalido). Los eventos de React igual suben por el arbol, por eso cada formulario del
 * dialogo corta la propagacion de su `submit`.
 */
export function PortalModal(props: ModalProps) {
  // Falso en el servidor y en la hidratacion; verdadero ya en el navegador (el portal necesita `document`).
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  if (!mounted) return null;
  return createPortal(<Modal {...props} />, document.body);
}
