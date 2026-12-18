import dns from 'node:dns/promises'
import { faker } from '@faker-js/faker'
import { http, HttpResponse } from 'msw'
import { type AppLoadContext } from 'react-router'
import { beforeEach, expect, test, vi } from 'vitest'
import { prisma } from '#app/utils/db.server.ts'
import { verifySessionStorage } from '#app/utils/verification.server.ts'
import { server } from '#tests/mocks/index.ts'
import { BASE_URL, convertSetCookieToCookie } from '#tests/utils.ts'
import { type Route } from './+types/$provider.ts'
import { action, prefilledProfileKey, providerIdKey } from './$provider.tsx'
import { onboardingEmailSessionKey } from './index.tsx'

beforeEach(() => {
	vi.spyOn(dns, 'lookup').mockResolvedValue([
		{ address: '140.82.112.4', family: 4 },
	] as unknown as Awaited<ReturnType<typeof dns.lookup>>)
})

const ROUTE_PATH = '/onboarding/github'
const ACTION_ARGS_BASE = {
	params: { provider: 'github' },
	context: {} as AppLoadContext,
	url: new URL(ROUTE_PATH, BASE_URL),
	pattern: ROUTE_PATH,
} satisfies Omit<Route.ActionArgs, 'request'>

test('onboarding action ignores client-supplied imageUrl and uses verifySession prefilledProfile.imageUrl', async () => {
	let attackerUrlFetched = false
	server.use(
		http.get('https://github.com/attacker-supplied.png', () => {
			attackerUrlFetched = true
			return new HttpResponse(new Uint8Array([1, 2, 3]), {
				status: 200,
				headers: { 'content-type': 'image/png' },
			})
		}),
	)

	const email = faker.internet.email().toLowerCase()
	const username =
		faker.internet
			.username()
			.replace(/[^a-zA-Z0-9_]/g, '')
			.slice(0, 15)
			.toLowerCase() || 'testuser1'
	const verifySession = await verifySessionStorage.getSession()
	verifySession.set(onboardingEmailSessionKey, email)
	verifySession.set(providerIdKey, String(faker.number.int()))
	verifySession.set(prefilledProfileKey, {
		email,
		username,
		name: 'Test User',
		imageUrl: 'https://github.com/ghost.png',
	})

	const setCookie = await verifySessionStorage.commitSession(verifySession)
	const cookie = convertSetCookieToCookie(setCookie)

	const formData = new URLSearchParams({
		username,
		name: 'Test User',
		agreeToTermsOfServiceAndPrivacyPolicy: 'on',
		// Attacker attempts to override imageUrl in POST body
		imageUrl: 'https://github.com/attacker-supplied.png',
	})

	const request = new Request(new URL(ROUTE_PATH, BASE_URL), {
		method: 'POST',
		headers: { cookie },
		body: formData,
	})

	const response = await action({
		...ACTION_ARGS_BASE,
		request,
	})

	expect(response).toBeInstanceOf(Response)
	expect((response as Response).status).toBe(302)
	expect(attackerUrlFetched).toBe(false)

	const createdUser = await prisma.user.findUnique({
		where: { email },
		select: { id: true, image: { select: { objectKey: true } } },
	})
	expect(createdUser?.image?.objectKey).toBeTruthy()
})
