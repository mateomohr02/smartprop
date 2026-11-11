import type { Metadata } from "next";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/** Marco de las pantallas previas a la sesion: tarjeta centrada, una columna, sin desborde en movil. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-8">
      <div className="w-full max-w-md min-w-0 rounded-lg border border-border bg-surface p-6 shadow-sm">
        <p className="mb-4 text-sm font-semibold text-muted-foreground">SmartProp</p>
        {children}
      </div>
    </main>
  );
}
