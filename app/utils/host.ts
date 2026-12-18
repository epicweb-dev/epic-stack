/**
 * Hosts we trust to appear in the Host/X-Forwarded-Host headers. The first one
 * is the canonical host used when the request's host is not trusted.
 */
export function getAllowedHosts() {
	const hosts = (process.env.ALLOWED_HOSTS ?? '')
		.split(',')
		.map((host) => host.trim().toLowerCase())
		.filter(Boolean)
	if (process.env.FLY_APP_NAME) {
		hosts.push(`${process.env.FLY_APP_NAME}.fly.dev`.toLowerCase())
	}
	return hosts
}

export function isLocalhost(host: string) {
	const hostname = host.replace(/:\d+$/, '')
	return ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
}

/**
 * Returns a trusted host for the request: the request's host if it is in
 * ALLOWED_HOSTS, is the Fly.io app hostname, or is localhost; otherwise the
 * canonical host (the first allowed host), or null if no allowed host is
 * configured.
 */
export function getTrustedHost(requestHost?: string | null) {
	const normalizedHost = requestHost?.trim().toLowerCase() ?? ''
	const allowedHosts = getAllowedHosts()
	if (
		normalizedHost &&
		(allowedHosts.includes(normalizedHost) || isLocalhost(normalizedHost))
	) {
		return normalizedHost
	}
	return allowedHosts[0] ?? null
}

/**
 * Returns the HTTPS redirect target for plain HTTP GET requests, using only a
 * trusted host so untrusted Host / X-Forwarded-Host headers cannot cause an
 * open redirect.
 */
export function getHttpsRedirectUrl(req: {
	method?: string
	originalUrl: string
	get: (key: string) => string | undefined
}) {
	if (req.method !== 'GET') return null
	if (req.get('X-Forwarded-Proto') !== 'http') return null
	const host = getTrustedHost(req.get('X-Forwarded-Host') ?? req.get('host'))
	if (!host) return null
	return `https://${host}${req.originalUrl}`
}
