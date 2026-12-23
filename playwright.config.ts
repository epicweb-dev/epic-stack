import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'
import 'dotenv/config'

const PORT = process.env.PORT || '3000'

// e2e tests get their own databases, so they don't touch your development data.
// Set here so both the app server and the test fixtures use them.
const E2E_DATABASE_PATH = path.join(process.cwd(), 'tests/prisma/e2e.db')
const E2E_CACHE_DATABASE_PATH = path.join(
	process.cwd(),
	'tests/prisma/e2e-cache.db',
)
process.env.DATABASE_PATH = E2E_DATABASE_PATH
process.env.DATABASE_URL = `file:${E2E_DATABASE_PATH}?connection_limit=1`
process.env.CACHE_DATABASE_PATH = E2E_CACHE_DATABASE_PATH

// every run starts with empty databases
const removeDatabases = `node -e "for (const file of process.argv.slice(1)) require('node:fs').rmSync(file, { force: true })" "${E2E_DATABASE_PATH}" "${E2E_CACHE_DATABASE_PATH}"`
export default defineConfig({
	testDir: './tests/e2e',
	timeout: 15 * 1000,
	expect: {
		timeout: 5 * 1000,
	},
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 2 : 0,
	workers: process.env.CI ? 1 : undefined,
	reporter: 'html',
	use: {
		baseURL: `http://localhost:${PORT}/`,
		trace: 'on-first-retry',
	},

	projects: [
		{
			name: 'chromium',
			use: {
				...devices['Desktop Chrome'],
			},
		},
	],

	webServer: {
		command: `${removeDatabases} && npx prisma migrate deploy && npm run ${process.env.CI ? 'start:mocks' : 'dev'}`,
		port: Number(PORT),
		timeout: 60 * 1000,
		// an already running server would be using the development database
		reuseExistingServer: false,
		stdout: 'pipe',
		stderr: 'pipe',
		env: {
			PORT,
			NODE_ENV: 'test',
		},
	},
})
