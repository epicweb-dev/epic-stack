import { generateRobotsTxt } from '@forge42/seo-tools/robots'
import { getDomainUrl } from '#app/utils/misc.tsx'
import { type Route } from './+types/robots[.]txt.ts'

export function loader({ request }: Route.LoaderArgs) {
	const robots = generateRobotsTxt([
		{
			userAgent: '*',
			allow: ['/'],
			sitemap: [`${getDomainUrl(request)}/sitemap.xml`],
		},
	])

	return new Response(robots, {
		headers: {
			'Content-Type': 'text/plain',
			'Cache-Control': `public, max-age=${60 * 5}`,
		},
	})
}
