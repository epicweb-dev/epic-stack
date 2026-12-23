import { type SitemapEntry } from '@forge42/seo-tools/sitemap'

export type SEOHandle = {
	/**
	 * Controls how a route shows up in `sitemap.xml`. Return `null` to exclude
	 * the route, or a list of entries (e.g. one per blog post).
	 */
	getSitemapEntries?: (
		request: Request,
	) =>
		| Promise<Array<SitemapRouteEntry> | null>
		| Array<SitemapRouteEntry>
		| null
}

type SitemapRouteEntry = Pick<
	SitemapEntry,
	'route' | 'lastmod' | 'changefreq' | 'priority'
>
