import Link from "next/link";
import { PostGrid } from "@/modules/blog/components/post-card";
import { ArrowRightIcon } from "@/modules/ui/icons";
import type { BlogLatestViewProps } from "../../types";

/** "Del blog" (S1): titulo, enlace «Ver todas» y las ultimas notas. */
export function ClassicBlogLatest({
  title,
  posts,
  locale,
  defaultLocale,
  viewAllHref,
  viewAllLabel,
}: BlogLatestViewProps) {
  return (
    <section data-section="blog_latest" className="bg-surface text-foreground py-16 sm:py-24">
      <div className="sp-wrap">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <h2 className="sp-title">{title}</h2>
          <Link
            href={viewAllHref}
            className="text-primary sp-link inline-flex min-h-11 items-center gap-2 font-semibold"
          >
            {viewAllLabel}
            <ArrowRightIcon width={18} height={18} />
          </Link>
        </div>
        <div className="mt-8 sm:mt-10">
          <PostGrid posts={posts} locale={locale} defaultLocale={defaultLocale} heading="h3" />
        </div>
      </div>
    </section>
  );
}
