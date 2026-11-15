import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { MESSAGES } from "@/modules/blog/messages";

/**
 * La nota no existe o es de otra inmobiliaria: la API responde 404 en los dos casos y aca no se distingue (un
 * recurso ajeno nunca se confirma ni se niega).
 */
export default function PostNotFound() {
  const t = MESSAGES.editor;
  return (
    <section className="max-w-xl space-y-3">
      <h1 className="text-2xl font-semibold">{t.notFoundTitle}</h1>
      <p className="text-muted-foreground">{t.notFoundText}</p>
      <Link href={ROUTES.blog} className={cn(buttonVariants())}>
        {t.notFoundCta}
      </Link>
    </section>
  );
}
