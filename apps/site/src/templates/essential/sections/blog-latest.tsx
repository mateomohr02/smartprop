import type { BlogLatestViewProps } from "../../types";
import { SectionHead, WRAP } from "../parts";
import { EssentialPostList } from "../post-card";

/** "Del blog": titulo con su linea de medida, «Ver todas» y las ultimas notas como un indice de filas. */
export function EssentialBlogLatest({
  title,
  posts,
  locale,
  defaultLocale,
  viewAllHref,
  viewAllLabel,
}: BlogLatestViewProps) {
  return (
    <section data-section="blog_latest" className="bg-background text-foreground pt-16 sm:pt-24">
      <div className={WRAP}>
        <SectionHead title={title} href={viewAllHref} label={viewAllLabel} />
        <div className="mt-4 sm:mt-8">
          <EssentialPostList
            posts={posts}
            locale={locale}
            defaultLocale={defaultLocale}
            heading="h3"
          />
        </div>
      </div>
    </section>
  );
}
