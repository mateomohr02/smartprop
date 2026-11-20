import Image from "next/image";
import { BASE_PATH } from "@/config/routes";

/**
 * Marca de Smart Business (logo SMART, dos flechas). `azul` es la version en metal para fondo claro; `blanco`, la
 * plana para fondo oscuro. Con `unoptimized` Next no antepone el basePath, por eso se suma `BASE_PATH` al `src`.
 */
export function BrandMark({
  tone = "azul",
  size = 32,
}: {
  tone?: "azul" | "blanco";
  size?: number;
}) {
  return (
    <Image
      src={`${BASE_PATH}/brand/${tone === "azul" ? "smart-metal" : "smartprop-blanco"}.svg`}
      alt=""
      width={size}
      height={Math.round((size * 108) / 112)}
      priority={tone === "azul"}
      unoptimized
    />
  );
}
