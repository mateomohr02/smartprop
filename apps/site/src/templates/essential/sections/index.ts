import type { SectionViews } from "../../types";
import { EssentialAbout } from "./about";
import { EssentialBlogLatest } from "./blog-latest";
import { EssentialFeaturedListings } from "./featured-listings";
import { EssentialHero } from "./hero";
import { EssentialServices } from "./services";

/** Vistas de seccion de la plantilla `essential` (D44). */
export const essentialSectionViews: SectionViews = {
  hero: EssentialHero,
  featured_listings: EssentialFeaturedListings,
  services: EssentialServices,
  about: EssentialAbout,
  blog_latest: EssentialBlogLatest,
};
