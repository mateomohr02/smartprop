import type { SectionViews } from "../../types";
import { EditorialAbout } from "./about";
import { EditorialBlogLatest } from "./blog-latest";
import { EditorialFeaturedListings } from "./featured-listings";
import { EditorialHero } from "./hero";
import { EditorialServices } from "./services";

/** Vistas de seccion de la variante `editorial` (D44). */
export const editorialSectionViews: SectionViews = {
  hero: EditorialHero,
  featured_listings: EditorialFeaturedListings,
  services: EditorialServices,
  about: EditorialAbout,
  blog_latest: EditorialBlogLatest,
};
