import { Container } from "./container";
import { Icon } from "./icons";
import { USE_CASES } from "../content/use-cases";

const h2Class =
  "font-display text-[1.875rem] font-extrabold leading-[1.12] tracking-[-0.015em] sm:text-4xl";

/** Casos de uso: cada situacion con la respuesta del producto. Se usa en la home y en «Cómo funciona». */
export function UseCasesSection({ className }: { className?: string }) {
  return (
    <section aria-labelledby="use-cases-title" className={className ?? "bg-white"}>
      <Container className="space-y-10 py-16 sm:space-y-12 sm:py-24">
        <div className="max-w-2xl space-y-4">
          <h2 id="use-cases-title" className={h2Class}>
            {USE_CASES.title}
          </h2>
          <p className="text-lg text-muted-foreground">{USE_CASES.lead}</p>
        </div>
        <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {USE_CASES.items.map((item) => (
            <li
              key={item.situation}
              className="flex flex-col gap-4 rounded-lg bg-background p-6 shadow-card sm:p-7"
            >
              <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary-soft text-brand-700">
                <Icon name={item.icon} size={22} />
              </span>
              <h3 className="font-display text-lg font-bold leading-snug text-brand-950">
                {item.situation}
              </h3>
              <p className="text-muted-foreground">{item.answer}</p>
            </li>
          ))}
        </ul>
      </Container>
    </section>
  );
}
