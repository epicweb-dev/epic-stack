import { afterEach, expect, test, vi } from 'vitest'
import { getHttpsRedirectUrl, getTrustedHost } from './host.ts'

afterEach(() => {
	vi.unstubAllEnvs()
})

function createMockRequest({
	method = 'GET',
	originalUrl = '/notes?page=1',
	headers = {},
}: {
	method?: string
	originalUrl?: string
	headers?: Record<string, string>
}) {
	const normalizedHeaders = new Map(
		Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
	)
	return {
		method,
		originalUrl,
		get: (key: string) => normalizedHeaders.get(key.toLowerCase()),
	}
}

test('getTrustedHost allows configured hosts, Fly app host, and localhost', () => {
	vi.stubEnv('ALLOWED_HOSTS', 'www.epicstack.dev, epicstack.dev')
	vi.stubEnv('FLY_APP_NAME', 'epic-stack-prod')

	expect(getTrustedHost('EpicStack.dev')).toBe('epicstack.dev')
	expect(getTrustedHost('epic-stack-prod.fly.dev')).toBe(
		'epic-stack-prod.fly.dev',
	)
	expect(getTrustedHost('localhost:3000')).toBe('localhost:3000')
	expect(getTrustedHost('127.0.0.1:8080')).toBe('127.0.0.1:8080')
	expect(getTrustedHost('[::1]:3000')).toBe('[::1]:3000')
})

test('getTrustedHost falls back to canonical host or null for untrusted hosts', () => {
	vi.stubEnv('ALLOWED_HOSTS', 'www.epicstack.dev,epicstack.dev')
	vi.stubEnv('FLY_APP_NAME', '')
	expect(getTrustedHost('attacker.example')).toBe('www.epicstack.dev')
	expect(getTrustedHost('localhost@attacker.example')).toBe('www.epicstack.dev')

	vi.stubEnv('ALLOWED_HOSTS', '')
	expect(getTrustedHost('attacker.example')).toBeNull()
})

test('getHttpsRedirectUrl redirects trusted HTTP GET requests to HTTPS', () => {
	vi.stubEnv('ALLOWED_HOSTS', 'www.epicstack.dev,epicstack.dev')
	vi.stubEnv('FLY_APP_NAME', '')

	const req = createMockRequest({
		originalUrl: '/login?redirectTo=%2Fnotes',
		headers: {
			'X-Forwarded-Proto': 'http',
			'X-Forwarded-Host': 'epicstack.dev',
		},
	})
	expect(getHttpsRedirectUrl(req)).toBe(
		'https://epicstack.dev/login?redirectTo=%2Fnotes',
	)
})

test('getHttpsRedirectUrl refuses to redirect to untrusted X-Forwarded-Host', () => {
	vi.stubEnv('ALLOWED_HOSTS', 'www.epicstack.dev')
	vi.stubEnv('FLY_APP_NAME', '')

	const req = createMockRequest({
		originalUrl: '/dashboard',
		headers: {
			'X-Forwarded-Proto': 'http',
			'X-Forwarded-Host': 'attacker.example',
			host: 'www.epicstack.dev',
		},
	})
	expect(getHttpsRedirectUrl(req)).toBe('https://www.epicstack.dev/dashboard')
})

test('getHttpsRedirectUrl returns null when host is untrusted and no allowed host is configured', () => {
	vi.stubEnv('ALLOWED_HOSTS', '')
	vi.stubEnv('FLY_APP_NAME', '')

	const req = createMockRequest({
		originalUrl: '/dashboard',
		headers: {
			'X-Forwarded-Proto': 'http',
			'X-Forwarded-Host': 'attacker.example',
		},
	})
	expect(getHttpsRedirectUrl(req)).toBeNull()
})

test('getHttpsRedirectUrl ignores non-GET requests and non-http protocols', () => {
	vi.stubEnv('ALLOWED_HOSTS', 'www.epicstack.dev')

	expect(
		getHttpsRedirectUrl(
			createMockRequest({
				method: 'POST',
				headers: {
					'X-Forwarded-Proto': 'http',
					host: 'www.epicstack.dev',
				},
			}),
		),
	).toBeNull()

	expect(
		getHttpsRedirectUrl(
			createMockRequest({
				method: 'GET',
				headers: {
					'X-Forwarded-Proto': 'https',
					host: 'www.epicstack.dev',
				},
			}),
		),
	).toBeNull()
})
