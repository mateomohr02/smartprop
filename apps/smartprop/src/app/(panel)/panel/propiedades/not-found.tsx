import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";

/**
 * El inmueble no existe o es de otra inmobiliaria: la API responde 404 en los dos casos y aca no se distingue
 * (un recurso ajeno nunca se confirma ni se niega).
 */
export default function PropertyNotFound() {
  return (
    <section className="max-w-xl space-y-3">
      <h1 className="text-2xl font-semibold">No encontramos esta propiedad</h1>
      <p className="text-muted-foreground">
        Puede que se haya eliminado o que el enlace no sea correcto.
      </p>
      <Link href={ROUTES.properties} className={cn(buttonVariants())}>
        Volver a propiedades
      </Link>
    </section>
  );
}
