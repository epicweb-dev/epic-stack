// JSON.stringify calls Buffer.prototype.toJSON before it calls the replacer, so
// the replacer has to look at the original value on the holder (`this`).
export function bufferReplacer(this: any, key: string, value: unknown) {
	const original = this[key]
	if (original instanceof Uint8Array) {
		return {
			__isBuffer: true,
			data: Buffer.from(original).toString('base64'),
		}
	}
	return value
}

export function bufferReviver(_key: string, value: unknown) {
	if (
		value &&
		typeof value === 'object' &&
		'__isBuffer' in value &&
		typeof (value as any).data === 'string'
	) {
		return Buffer.from((value as any).data, 'base64')
	}
	return value
}
