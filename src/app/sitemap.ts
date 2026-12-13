import type { MetadataRoute } from "next";

/** Event pages are closed and must not be advertised to search engines. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [];
}
