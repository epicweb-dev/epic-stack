import { type ServerBuild } from 'react-router'
import { expect, test } from 'vitest'
import { generateSitemapXml } from './sitemap.server.ts'

const page = (route: object, module: object = { default: () => null }) =>
	({ module, ...route }) as ServerBuild['routes'][string]

test('lists pages and respects getSitemapEntries', async () => {
	const routes: ServerBuild['routes'] = {
		root: page({ id: 'root', path: '' }),
		home: page({ id: 'home', parentId: 'root', index: true }),
		about: page({ id: 'about', parentId: 'root', path: 'about' }),
		user: page({ id: 'user', parentId: 'root', path: 'users/:name' }),
		resource: page({ id: 'resource', parentId: 'root', path: 'img' }, {}),
		hidden: page(
			{ id: 'hidden', parentId: 'root', path: 'login' },
			{ default: () => null, handle: { getSitemapEntries: () => null } },
		),
		blog: page(
			{ id: 'blog', parentId: 'root', path: 'blog/:slug' },
			{
				handle: {
					getSitemapEntries: () => [{ route: '/blog/hello', priority: 0.5 }],
				},
			},
		),
	}

	const xml = await generateSitemapXml(
		new Request('https://example.com/sitemap.xml'),
		routes,
		'https://example.com',
	)

	const locations = Array.from(xml.matchAll(/<loc>(.*?)<\/loc>/g), (m) => m[1])
	expect(locations).toEqual([
		'https://example.com',
		'https://example.com/about',
		'https://example.com/blog/hello',
	])
})
