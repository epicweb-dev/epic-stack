import { getDomainUrl } from '#app/utils/misc.tsx'
import { generateSitemapXml } from '#app/utils/sitemap.server.ts'
import { type Route } from './+types/sitemap[.]xml.ts'

export async function loader({ request, context }: Route.LoaderArgs) {
	const { routes } = context.serverBuild
	const sitemap = await generateSitemapXml(
		request,
		routes,
		getDomainUrl(request),
	)

	return new Response(sitemap, {
		headers: {
			'Content-Type': 'application/xml',
			'Cache-Control': `public, max-age=${60 * 5}`,
		},
	})
}
