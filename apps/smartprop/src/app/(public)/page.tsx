import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "SmartProp, el sitio y el panel para tu inmobiliaria",
  description: "Sitio web propio, gestion de propiedades y consultas para inmobiliarias.",
};

export default function CommercialHomePage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-16">
      <h1 className="text-3xl font-semibold">SmartProp</h1>
      <p className="mt-4 text-muted-foreground">Sitio comercial: proximamente.</p>
    </main>
  );
}
