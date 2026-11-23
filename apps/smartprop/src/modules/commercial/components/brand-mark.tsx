import Image from "next/image";
import { BASE_PATH } from "@/config/routes";

/**
 * D38: isotipo de SmartProp (casa con flecha, degradado azul a celeste; `public/brand/smartprop-isotipo.png`).
 * Sobre fondo oscuro (barra lateral de metal, pie comercial) el degradado no contrasta lo suficiente: con
 * `plate` el isotipo va sobre una placa clara redondeada. La imagen pasa por el optimizador de Next (el `src` lleva el
 * `basePath`, como exige Next para las imagenes de `public`): el PNG original pesa 34 KB y se muestra a 20-38 px.
 */
export function BrandMark({ plate = false, size = 32 }: { plate?: boolean; size?: number }) {
  const inner = plate ? Math.round(size * 0.72) : size;
  const image = (
    <Image
      src={`${BASE_PATH}/brand/smartprop-isotipo.png`}
      alt=""
      width={inner}
      height={Math.round((inner * 283) / 256)}
      priority={!plate}
      className="shrink-0"
    />
  );
  if (!plate) return image;
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-lg bg-white shadow-sm"
      style={{ width: size, height: size }}
    >
      {image}
    </span>
  );
}

/**
 * D38: atribucion de la agencia («Un producto de SmartBusiness»), unico lugar del producto donde va la marca de
 * SmartBusiness. `plate` para fondos oscuros.
 */
export function AgencyMark({ plate = false, size = 22 }: { plate?: boolean; size?: number }) {
  const image = (
    <Image
      src={`${BASE_PATH}/brand/smartbusiness-isotipo.png`}
      alt=""
      width={size}
      height={Math.round((size * 228) / 256)}
    />
  );
  if (!plate) return image;
  return (
    <span className="inline-flex shrink-0 items-center justify-center rounded-md bg-white p-1">
      {image}
    </span>
  );
}
