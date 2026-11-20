import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";

/**
 * El inmueble no existe o es de otra inmobiliaria: la API responde 404 en los dos casos y aca no se distingue
 * (un recurso ajeno nunca se confirma ni se niega).
 */
export default function PropertyNotFound() {
  return (
    <StateCard
      titleAs="h1"
      icon={<NavIcon name="search" className="size-7" />}
      title="No encontramos esta propiedad"
      action={
        <Link href={ROUTES.properties} className={cn(buttonVariants())}>
          Volver a propiedades
        </Link>
      }
    >
      Puede que se haya eliminado o que el enlace no sea correcto.
    </StateCard>
  );
}
