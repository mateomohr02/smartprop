import type { BlogLatestViewProps } from "../../types";
import { EditorialPostCard } from "../post-card";
import { ArrowLink, ED_WRAP, SectionHead } from "../ui";

/**
 * «Del blog»: la primera nota como portada grande a la izquierda y, a su derecha, las demas como una lista de filas con
 * miniatura entre filetes. En pantallas chicas todo va a una columna.
 */
export function EditorialBlogLatest({
  title,
  posts,
  locale,
  defaultLocale,
  viewAllHref,
  viewAllLabel,
}: BlogLatestViewProps) {
  const [lead, ...rest] = posts;
  return (
    <section
      data-section="blog_latest"
      className="bg-surface text-foreground py-20 sm:py-28 lg:py-32"
    >
      <div className={ED_WRAP}>
        <SectionHead title={title}>
          <ArrowLink href={viewAllHref}>{viewAllLabel}</ArrowLink>
        </SectionHead>
        <div className="mt-12 grid gap-12 lg:mt-16 lg:grid-cols-12 lg:gap-x-12">
          {lead ? (
            <div className={rest.length > 0 ? "lg:col-span-7" : "lg:col-span-8 lg:col-start-3"}>
              <EditorialPostCard
                post={lead}
                locale={locale}
                defaultLocale={defaultLocale}
                heading="h3"
                variant="lead"
              />
            </div>
          ) : null}
          {rest.length > 0 ? (
            <ul className="border-foreground self-start border-t lg:col-span-5">
              {rest.map((post) => (
                <li key={post.id} className="border-line border-b py-6">
                  <EditorialPostCard
                    post={post}
                    locale={locale}
                    defaultLocale={defaultLocale}
                    heading="h3"
                    variant="row"
                  />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    </section>
  );
}
