import { expect, test } from 'vitest'
import { bufferReplacer, bufferReviver } from './cache-buffer.server.ts'

function roundTrip(value: unknown) {
	return JSON.parse(JSON.stringify(value, bufferReplacer), bufferReviver)
}

test('buffers survive being stored as JSON', () => {
	const image = Buffer.from([0, 137, 80, 255])

	expect(roundTrip(image)).toEqual(image)
	expect(roundTrip({ image })).toEqual({ image })
	expect(roundTrip(new Uint8Array(image))).toEqual(image)
	expect(roundTrip(Buffer.alloc(0))).toEqual(Buffer.alloc(0))
})

test('other values are left alone', () => {
	const value = { name: 'kody', tags: ['a', null], count: 2 }

	expect(roundTrip(value)).toEqual(value)
})
