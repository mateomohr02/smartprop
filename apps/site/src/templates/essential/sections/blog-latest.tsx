import type { BlogLatestViewProps } from "../../types";
import { SectionHead, WRAP } from "../parts";
import { EssentialPostList } from "../post-card";

/** "Del blog": titulo con filete, «Ver todas» y las ultimas notas como filas. */
export function EssentialBlogLatest({
  title,
  posts,
  locale,
  defaultLocale,
  viewAllHref,
  viewAllLabel,
}: BlogLatestViewProps) {
  return (
    <section data-section="blog_latest" className="bg-background text-foreground pt-10 sm:pt-14">
      <div className={WRAP}>
        <SectionHead title={title} href={viewAllHref} label={viewAllLabel} />
        <div className="mt-4 sm:mt-5">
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
