import type { Locale, PublicPrice } from "@smartprop/shared/site";
import { useTranslations } from "next-intl";
import { formatPublicPrice } from "@/lib/format/price";

/** Precio con su moneda, o "Consultar precio" cuando esta oculto (RN-06: ni el monto ni la moneda viajan al sitio). */
export function PriceLabel({
  price,
  locale,
  className,
}: {
  price: PublicPrice;
  locale: Locale;
  className?: string;
}) {
  const t = useTranslations("card");
  return <p className={className}>{formatPublicPrice(price, locale) ?? t("consultPrice")}</p>;
}
