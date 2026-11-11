import { getSessionView } from "@/lib/auth/session";

export default async function PanelHomePage() {
  const session = await getSessionView();
  const name = session?.profile.name.split(" ")[0] ?? "";
  return (
    <section className="max-w-3xl space-y-3">
      <h1 className="text-2xl font-semibold">{name ? `Hola, ${name}` : "Hola"}</h1>
      <p className="text-muted-foreground">Próximamente.</p>
    </section>
  );
}
