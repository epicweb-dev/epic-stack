import dns from 'node:dns/promises'
import { isIP } from 'node:net'

const MAX_RETRIES = 3
const MAX_REDIRECTS = 3
const DOWNLOAD_TIMEOUT_MS = 10_000
export const MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024 // 5 MB
const ALLOWED_IMAGE_CONTENT_TYPES =
	/^image\/(jpeg|jpg|png|gif|webp|avif)(?:$|\s*;)/i

class DownloadValidationError extends Error {
	constructor(message: string) {
		super(message)
		this.name = 'DownloadValidationError'
	}
}

function isPrivateOrReservedIpv4(ip: string): boolean {
	const parts = ip.split('.').map(Number)
	if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
		return true
	}
	const [a, b, c] = parts as [number, number, number, number]
	if (a === 0) return true // 0.0.0.0/8
	if (a === 10) return true // 10.0.0.0/8
	if (a === 100 && b >= 64 && b <= 127) return true // 100.64.0.0/10 (CGNAT)
	if (a === 127) return true // 127.0.0.0/8 (loopback)
	if (a === 169 && b === 254) return true // 169.254.0.0/16 (link-local / cloud metadata)
	if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12
	if (a === 192 && b === 0 && c === 0) return true // 192.0.0.0/24
	if (a === 192 && b === 0 && c === 2) return true // 192.0.2.0/24 (TEST-NET-1)
	if (a === 192 && b === 168) return true // 192.168.0.0/16
	if (a === 198 && (b === 18 || b === 19)) return true // 198.18.0.0/15
	if (a === 198 && b === 51 && c === 100) return true // 198.51.100.0/24 (TEST-NET-2)
	if (a === 203 && b === 0 && c === 113) return true // 203.0.113.0/24 (TEST-NET-3)
	if (a >= 224) return true // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
	return false
}

function parseIpv6Groups(rawIp: string): number[] | null {
	const ip = rawIp.replace(/^\[|\]$/g, '').split('%')[0]?.toLowerCase() ?? ''
	if (!ip) return null

	let expanded = ip
	const lastColon = expanded.lastIndexOf(':')
	if (lastColon !== -1 && expanded.slice(lastColon + 1).includes('.')) {
		const ipv4Part = expanded.slice(lastColon + 1)
		const octets = ipv4Part.split('.').map(Number)
		if (
			octets.length !== 4 ||
			octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
		) {
			return null
		}
		const [o0, o1, o2, o3] = octets as [number, number, number, number]
		const hi = ((o0 << 8) | o1).toString(16)
		const lo = ((o2 << 8) | o3).toString(16)
		expanded = `${expanded.slice(0, lastColon)}:${hi}:${lo}`
	}

	const halves = expanded.split('::')
	if (halves.length > 2) return null

	const left = halves[0] ? halves[0].split(':') : []
	const right = halves.length === 2 && halves[1] ? halves[1].split(':') : []
	const missing = 8 - (left.length + right.length)
	if (halves.length === 2 ? missing < 0 : missing !== 0) return null

	const groups = [...left, ...Array<string>(Math.max(0, missing)).fill('0'), ...right]
	if (groups.length !== 8) return null

	const parsed: number[] = []
	for (const g of groups) {
		if (!/^[0-9a-f]{1,4}$/.test(g)) return null
		parsed.push(parseInt(g, 16))
	}
	return parsed
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
	const bareIp = rawIp.replace(/^\[|\]$/g, '').split('%')[0] ?? ''
	const version = isIP(bareIp)
	if (version === 4) return isPrivateOrReservedIpv4(bareIp)
	if (version !== 6) return true

	const groups = parseIpv6Groups(bareIp)
	if (!groups) return true

	const isAllZero = groups.every((g) => g === 0)
	if (isAllZero) return true // ::

	const isLoopback =
		groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1
	if (isLoopback) return true // ::1

	// IPv4-mapped IPv6 ::ffff:0:0/96
	const isIpv4Mapped =
		groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff
	if (isIpv4Mapped) {
		const g6 = groups[6]!
		const g7 = groups[7]!
		const ipv4 = `${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`
		return isPrivateOrReservedIpv4(ipv4)
	}

	// NAT64 well-known prefix 64:ff9b::/96
	const isNat64 =
		groups[0] === 0x0064 &&
		groups[1] === 0xff9b &&
		groups.slice(2, 6).every((g) => g === 0)
	if (isNat64) {
		const g6 = groups[6]!
		const g7 = groups[7]!
		const ipv4 = `${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`
		return isPrivateOrReservedIpv4(ipv4)
	}

	const first = groups[0]!
	if ((first & 0xfe00) === 0xfc00) return true // fc00::/7 (ULA, incl. Fly.io fdaa::/16)
	if ((first & 0xffc0) === 0xfe80) return true // fe80::/10 (link-local)
	if ((first & 0xff00) === 0xff00) return true // ff00::/8 (multicast)
	if (first === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) {
		return true // 100::/64 (discard-only)
	}
	if (first === 0x2001 && groups[1] === 0x0db8) return true // 2001:db8::/32 (documentation)

	return false
}

function isBlockedHostname(hostname: string): boolean {
	const normalized = hostname.toLowerCase().replace(/\.+$/, '')
	if (!normalized) return true
	if (
		normalized === 'localhost' ||
		normalized.endsWith('.localhost') ||
		normalized.endsWith('.internal') ||
		normalized.endsWith('.local')
	) {
		return true
	}
	return false
}

export async function assertSafeRemoteUrl(rawUrl: string): Promise<URL> {
	let parsed: URL
	try {
		parsed = new URL(rawUrl)
	} catch {
		throw new DownloadValidationError('Invalid download URL')
	}

	if (parsed.protocol !== 'https:') {
		throw new DownloadValidationError('Only HTTPS URLs are allowed')
	}
	if (parsed.username || parsed.password) {
		throw new DownloadValidationError('Credentials in URL are not allowed')
	}

	const bareHost = parsed.hostname.replace(/^\[|\]$/g, '')
	if (isBlockedHostname(bareHost)) {
		throw new DownloadValidationError('Blocked download host')
	}

	if (isIP(bareHost)) {
		if (isPrivateOrReservedIp(bareHost)) {
			throw new DownloadValidationError('Private or reserved IP address is not allowed')
		}
		return parsed
	}

	let records: Array<{ address: string }>
	try {
		records = await dns.lookup(bareHost, { all: true, verbatim: true })
	} catch {
		throw new DownloadValidationError('Could not resolve download host')
	}

	if (!records.length || records.some((r) => isPrivateOrReservedIp(r.address))) {
		throw new DownloadValidationError('Download host resolved to a private or reserved IP address')
	}

	return parsed
}

async function readResponseWithLimit(
	response: Response,
	maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
	const contentLengthHeader = response.headers.get('content-length')
	if (contentLengthHeader) {
		const contentLength = Number(contentLengthHeader)
		if (Number.isFinite(contentLength) && contentLength > maxBytes) {
			void response.body?.cancel().catch(() => {})
			throw new DownloadValidationError(`Image exceeds maximum size of ${maxBytes} bytes`)
		}
	}

	if (!response.body) {
		const buffer = await response.arrayBuffer()
		if (buffer.byteLength > maxBytes) {
			throw new DownloadValidationError(`Image exceeds maximum size of ${maxBytes} bytes`)
		}
		return new Uint8Array(buffer)
	}

	const reader = response.body.getReader()
	const chunks: Uint8Array[] = []
	let totalBytes = 0

	try {
		while (true) {
			const { done, value } = await reader.read()
			if (done) break
			if (!value) continue
			totalBytes += value.byteLength
			if (totalBytes > maxBytes) {
				void reader.cancel().catch(() => {})
				throw new DownloadValidationError(`Image exceeds maximum size of ${maxBytes} bytes`)
			}
			chunks.push(value)
		}
	} finally {
		reader.releaseLock()
	}

	const combined = new Uint8Array(new ArrayBuffer(totalBytes))
	let offset = 0
	for (const chunk of chunks) {
		combined.set(chunk, offset)
		offset += chunk.byteLength
	}
	return combined
}

export async function downloadFile(
	url: string,
	retries: number = 0,
	options: { maxBytes?: number } = {},
): Promise<File> {
	const maxBytes = options.maxBytes ?? MAX_DOWNLOAD_BYTES
	try {
		let currentUrl = (await assertSafeRemoteUrl(url)).toString()
		let response: Response | null = null

		for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
			response = await fetch(currentUrl, {
				redirect: 'manual',
				signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
			})

			if (
				response.status >= 300 &&
				response.status < 400 &&
				response.headers.get('location')
			) {
				void response.body?.cancel().catch(() => {})
				if (redirectCount === MAX_REDIRECTS) {
					throw new DownloadValidationError('Too many redirects while downloading image')
				}
				const nextUrl = new URL(
					response.headers.get('location')!,
					currentUrl,
				).toString()
				currentUrl = (await assertSafeRemoteUrl(nextUrl)).toString()
				continue
			}
			break
		}

		if (!response || !response.ok) {
			throw new Error(
				`Failed to fetch image with status ${response?.status ?? 'unknown'}`,
			)
		}

		const contentType = response.headers.get('content-type') ?? ''
		if (!ALLOWED_IMAGE_CONTENT_TYPES.test(contentType)) {
			void response.body?.cancel().catch(() => {})
			throw new DownloadValidationError(
				`Unsupported image content-type: ${contentType || 'missing'}`,
			)
		}

		const bytes = await readResponseWithLimit(response, maxBytes)
		return new File([bytes], 'downloaded-file', {
			type: contentType.split(';')[0]!.trim(),
		})
	} catch (e) {
		if (e instanceof DownloadValidationError || retries >= MAX_RETRIES) {
			throw e
		}
		return downloadFile(url, retries + 1, options)
	}
}
