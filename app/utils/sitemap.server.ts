import { generateSitemap } from '@forge42/seo-tools/sitemap'
import { type ServerBuild } from 'react-router'
import { type SEOHandle } from './seo.ts'

const removeTrailingSlash = (path: string) => path.replace(/\/$/, '')

/**
 * Collects the sitemap entries of all pages. Resource routes and dynamic routes
 * are only included if they define `getSitemapEntries` on their `handle`.
 */
async function getSitemapEntries(
	request: Request,
	routes: ServerBuild['routes'],
) {
	const entries = await Promise.all(
		Object.entries(routes).map(async ([id, route]) => {
			if (!route || id === 'root') return null

			const handle = route.module.handle as SEOHandle | undefined
			if (handle?.getSitemapEntries) return handle.getSitemapEntries(request)

			if (!('default' in route.module)) return null
			// pathless layouts are not pages
			if (!route.path && !route.index) return null

			let path = removeTrailingSlash(route.path ?? '')
			let parent = routes[route.parentId ?? '']
			while (parent) {
				path = `${removeTrailingSlash(parent.path ?? '')}/${path}`
				parent = routes[parent.parentId ?? '']
			}
			if (path.includes(':')) return null

			return { route: removeTrailingSlash(path) }
		}),
	)

	return entries.flat().filter((entry) => entry !== null)
}

export async function generateSitemapXml(
	request: Request,
	routes: ServerBuild['routes'],
	domain: string,
) {
	const entries = await getSitemapEntries(request, routes)
	const uniqueEntries = new Map(entries.map((entry) => [entry.route, entry]))

	return generateSitemap({
		domain,
		routes: Array.from(uniqueEntries.values(), ({ route, ...entry }) => ({
			priority: 0.7 as const,
			...entry,
			url: route,
		})),
		// the home page is listed as the domain without a trailing slash
		urlTransformer: removeTrailingSlash,
	})
}
