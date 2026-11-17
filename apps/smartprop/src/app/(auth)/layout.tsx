import type { Metadata } from "next";
import Link from "next/link";
import { BrandMark } from "@/modules/commercial/components/brand-mark";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * Marco de las pantallas previas a la sesion: marca arriba, una tarjeta blanca de una columna sobre el lienzo,
 * sin desborde en movil. La marca vuelve al sitio comercial.
 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 px-5 py-10">
      <Link
        href="/"
        className="inline-flex min-h-11 items-center gap-2.5 rounded-md px-1 text-xl font-semibold tracking-tight text-primary"
      >
        <BrandMark size={36} />
        SmartProp
      </Link>
      <div className="w-full max-w-md min-w-0 rounded-lg border border-border bg-surface p-6 sm:p-8">
        {children}
      </div>
    </main>
  );
}
