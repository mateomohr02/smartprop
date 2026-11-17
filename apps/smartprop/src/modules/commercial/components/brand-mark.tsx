import Image from "next/image";
import { BASE_PATH } from "@/config/routes";

/** Marca de SmartProp (logo real de Smart Business, SVG plano). `tone` elige la version para fondo claro u oscuro. */
export function BrandMark({
  tone = "azul",
  size = 32,
}: {
  tone?: "azul" | "blanco";
  size?: number;
}) {
  return (
    <Image
      src={`${BASE_PATH}/brand/smartprop-${tone}.svg`}
      alt=""
      width={size}
      height={Math.round((size * 108) / 112)}
      priority={tone === "azul"}
      unoptimized
    />
  );
}
