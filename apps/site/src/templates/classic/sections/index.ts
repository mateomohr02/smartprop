import type { SectionViews } from "../../types";
import { ClassicAbout } from "./about";
import { ClassicBlogLatest } from "./blog-latest";
import { ClassicFeaturedListings } from "./featured-listings";
import { ClassicHero } from "./hero";
import { ClassicServices } from "./services";

/** Vistas de seccion de la plantilla `classic` (D36). */
export const classicSectionViews: SectionViews = {
  hero: ClassicHero,
  featured_listings: ClassicFeaturedListings,
  services: ClassicServices,
  about: ClassicAbout,
  blog_latest: ClassicBlogLatest,
};
