import { useTranslations } from "next-intl";
import { SparkIcon } from "@/modules/ui/icons";

/**
 * S4: una publicacion cerrada (vendida o alquilada) responde 410 y muestra SOLO el aviso (D1.3: sin propiedades
 * similares, el cuerpo no dice el motivo). La navegacion del encabezado y el pie son los del sitio.
 */
export function GoneNotice() {
  const t = useTranslations("gone");
  return (
    <div className="mx-auto flex max-w-3xl flex-col items-center px-4 py-24 text-center sm:py-32">
      <span className="bg-primary text-on-primary mb-6 inline-flex size-16 items-center justify-center rounded-full">
        <SparkIcon width={30} height={30} />
      </span>
      <h1 className="text-3xl font-bold sm:text-4xl">{t("title")}</h1>
    </div>
  );
}
