import "@/modules/commercial/commercial.css";
import type { Metadata } from "next";
import Link from "next/link";
import { BrandMark } from "@/modules/commercial/components/brand-mark";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * Marco de las pantallas previas a la sesion: marca arriba y una tarjeta blanca de una columna (sombra, sin borde)
 * sobre el lienzo con el halo suave de la marca; sin desborde en movil. La marca vuelve al sitio comercial.
 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="cm-halo-soft flex min-h-screen flex-col items-center justify-center gap-6 px-5 py-10">
      <Link
        href="/"
        className="inline-flex min-h-11 items-center gap-2.5 rounded-md px-1 font-display text-2xl font-extrabold tracking-tight text-brand-900"
      >
        <BrandMark size={38} />
        SmartProp
      </Link>
      <div className="w-full max-w-md min-w-0 rounded-lg bg-white p-6 shadow-raised sm:p-8">
        {children}
      </div>
    </main>
  );
}
