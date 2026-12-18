import dns from 'node:dns/promises'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { server } from '#tests/mocks/index.ts'
import {
	assertSafeRemoteUrl,
	downloadFile,
	isPrivateOrReservedIp,
} from './download.server.ts'

beforeEach(() => {
	vi.spyOn(dns, 'lookup').mockImplementation((async (hostname: string) => {
		if (hostname === 'github.com') {
			return [{ address: '140.82.112.4', family: 4 }]
		}
		if (hostname === 'private-dns.example') {
			return [{ address: '169.254.169.254', family: 4 }]
		}
		if (hostname === 'fly-internal-dns.example') {
			return [{ address: 'fdaa:0:1::1', family: 6 }]
		}
		throw new Error(`ENOTFOUND ${hostname}`)
	}) as unknown as typeof dns.lookup)
})

describe('isPrivateOrReservedIp', () => {
	test('blocks private, loopback, link-local, CGNAT, and internal IPv4/IPv6 addresses', () => {
		const blocked = [
			'0.0.0.0',
			'10.0.0.1',
			'100.64.0.1',
			'127.0.0.1',
			'169.254.169.254',
			'172.16.0.1',
			'192.168.1.1',
			'224.0.0.1',
			'255.255.255.255',
			'::',
			'::1',
			'::ffff:127.0.0.1',
			'::ffff:169.254.169.254',
			'::ffff:7f00:1',
			'fc00::1',
			'fdaa:0:1::1',
			'fe80::1',
			'ff02::1',
		]
		for (const ip of blocked) {
			expect(isPrivateOrReservedIp(ip), `expected ${ip} to be blocked`).toBe(
				true,
			)
		}
	})

	test('allows public IPv4 and IPv6 addresses', () => {
		const allowed = [
			'1.1.1.1',
			'8.8.8.8',
			'140.82.112.4',
			'2606:4700:4700::1111',
		]
		for (const ip of allowed) {
			expect(isPrivateOrReservedIp(ip), `expected ${ip} to be allowed`).toBe(
				false,
			)
		}
	})
})

describe('assertSafeRemoteUrl', () => {
	test('rejects non-HTTPS schemes, credentials, internal hostnames, private IPs, and DNS resolving to private IPs', async () => {
		const rejected = [
			'http://github.com/ghost.png',
			'file:///etc/passwd',
			'data:image/png;base64,iVBORw0KGgo=',
			'https://user:pass@github.com/ghost.png',
			'https://localhost/avatar.png',
			'https://sub.localhost/avatar.png',
			'https://app.internal/secret',
			'https://metadata.google.internal/computeMetadata/v1/',
			'https://127.0.0.1/avatar.png',
			'https://169.254.169.254/latest/meta-data/',
			'https://10.0.0.1/avatar.png',
			'https://[::1]/avatar.png',
			'https://[::ffff:127.0.0.1]/avatar.png',
			'https://[fdaa:0:1::1]/avatar.png',
			'https://private-dns.example/avatar.png',
			'https://fly-internal-dns.example/avatar.png',
		]
		for (const url of rejected) {
			await expect(
				assertSafeRemoteUrl(url),
				`expected ${url} to reject`,
			).rejects.toThrow()
		}
	})
})

describe('downloadFile', () => {
	test('downloads a valid HTTPS image', async () => {
		const file = await downloadFile('https://github.com/ghost.png')
		expect(file).toBeInstanceOf(File)
		expect(file.type).toBe('image/jpg')
		expect(file.size).toBeGreaterThan(0)
	})

	test('rejects redirects to internal or non-HTTPS destinations', async () => {
		server.use(
			http.get('https://github.com/ssrf-redirect-meta.png', () => {
				return new HttpResponse(null, {
					status: 302,
					headers: { Location: 'http://169.254.169.254/latest/meta-data/' },
				})
			}),
			http.get('https://github.com/ssrf-redirect-loopback.png', () => {
				return new HttpResponse(null, {
					status: 302,
					headers: { Location: 'https://127.0.0.1/secret' },
				})
			}),
			http.get('https://github.com/ssrf-redirect-dns.png', () => {
				return new HttpResponse(null, {
					status: 302,
					headers: { Location: 'https://private-dns.example/secret' },
				})
			}),
		)

		await expect(
			downloadFile('https://github.com/ssrf-redirect-meta.png'),
		).rejects.toThrow(/Only HTTPS URLs are allowed/)
		await expect(
			downloadFile('https://github.com/ssrf-redirect-loopback.png'),
		).rejects.toThrow(/Private or reserved IP address/)
		await expect(
			downloadFile('https://github.com/ssrf-redirect-dns.png'),
		).rejects.toThrow(/private or reserved IP address/)
	})

	test('rejects non-image and SVG content types', async () => {
		server.use(
			http.get('https://github.com/not-an-image', () => {
				return new HttpResponse('<html>secret</html>', {
					status: 200,
					headers: { 'content-type': 'text/html' },
				})
			}),
			http.get('https://github.com/vector.svg', () => {
				return new HttpResponse('<svg xmlns="http://www.w3.org/2000/svg"/>', {
					status: 200,
					headers: { 'content-type': 'image/svg+xml' },
				})
			}),
		)

		await expect(
			downloadFile('https://github.com/not-an-image'),
		).rejects.toThrow(/Unsupported image content-type/)
		await expect(
			downloadFile('https://github.com/vector.svg'),
		).rejects.toThrow(/Unsupported image content-type/)
	})

	test('rejects responses exceeding maxBytes via Content-Length or streamed body', async () => {
		server.use(
			http.get('https://github.com/too-large-header.png', () => {
				return new HttpResponse(new Uint8Array(32), {
					status: 200,
					headers: {
						'content-type': 'image/png',
						'content-length': '999999',
					},
				})
			}),
			http.get('https://github.com/too-large-stream.png', () => {
				const stream = new ReadableStream({
					start(controller) {
						controller.enqueue(new Uint8Array(64))
						controller.enqueue(new Uint8Array(64))
						controller.close()
					},
				})
				return new HttpResponse(stream, {
					status: 200,
					headers: { 'content-type': 'image/png' },
				})
			}),
		)

		await expect(
			downloadFile('https://github.com/too-large-header.png', 0, {
				maxBytes: 100,
			}),
		).rejects.toThrow(/exceeds maximum size/)
		await expect(
			downloadFile('https://github.com/too-large-stream.png', 0, {
				maxBytes: 100,
			}),
		).rejects.toThrow(/exceeds maximum size/)
	})
})
