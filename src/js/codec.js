// Share codes: a whole round packed into one line of text that can go in a link, a chat
// message or an email.   petal1.<base64url(deflate(json))>   or   petal0.<base64url(json)>
//
// Decoding treats the text as hostile: size caps on both the packed and unpacked form, and the
// result still goes through sanitizeRound before the app uses it.

export const SHARE_PREFIX_PLAIN = 'petal0.';
export const SHARE_PREFIX_DEFLATE = 'petal1.';
export const MAX_CODE_LENGTH = 6_000_000;
export const MAX_DECODED_BYTES = 24_000_000;

export function bytesToBase64Url(bytes) {
	let bin = '';
	const chunk = 0x8000;
	for (let i = 0; i < bytes.length; i += chunk) {
		bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
	}
	return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(text) {
	const clean = text.replace(/\s+/g, '');
	if (!/^[A-Za-z0-9_-]*$/.test(clean)) throw new Error('Share code has characters that do not belong in it');
	const b64 = clean.replace(/-/g, '+').replace(/_/g, '/');
	const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
	const bytes = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
	return bytes;
}

export function canCompress() {
	return typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
}

async function pump(stream, limit) {
	const reader = stream.getReader();
	const chunks = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.length;
		if (total > limit) {
			await reader.cancel().catch(() => {});
			throw new Error('Share code unpacks to more data than Petal accepts');
		}
		chunks.push(value);
	}
	const out = new Uint8Array(total);
	let offset = 0;
	for (const c of chunks) {
		out.set(c, offset);
		offset += c.length;
	}
	return out;
}

export async function deflate(bytes) {
	const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
	return pump(stream, Infinity);
}

export async function inflate(bytes, limit = MAX_DECODED_BYTES) {
	const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
	return pump(stream, limit);
}

/** Any JSON value -> share code. Compresses when the browser can. */
export async function encodeShare(value) {
	const json = JSON.stringify(value);
	const raw = new TextEncoder().encode(json);
	if (canCompress()) {
		try {
			const packed = await deflate(raw);
			if (packed.length < raw.length) return SHARE_PREFIX_DEFLATE + bytesToBase64Url(packed);
		} catch {
			// fall through to the uncompressed form
		}
	}
	return SHARE_PREFIX_PLAIN + bytesToBase64Url(raw);
}

/** Share code -> parsed JSON value. Throws a readable Error on anything malformed. */
export async function decodeShare(code) {
	const text = extractShareCode(code);
	if (!text) throw new Error('That is not a Petal share code');
	if (text.length > MAX_CODE_LENGTH) throw new Error('Share code is too long');
	let bytes;
	if (text.startsWith(SHARE_PREFIX_DEFLATE)) {
		if (!canCompress()) throw new Error('This browser cannot unpack compressed share codes. Ask for a file instead.');
		const packed = base64UrlToBytes(text.slice(SHARE_PREFIX_DEFLATE.length));
		try {
			bytes = await inflate(packed);
		} catch (err) {
			if (err instanceof Error && /more data/.test(err.message)) throw err;
			throw new Error('Share code is damaged or incomplete');
		}
	} else {
		bytes = base64UrlToBytes(text.slice(SHARE_PREFIX_PLAIN.length));
		if (bytes.length > MAX_DECODED_BYTES) throw new Error('Share code unpacks to more data than Petal accepts');
	}
	let json;
	try {
		json = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		throw new Error('Share code is damaged or incomplete');
	}
	try {
		return JSON.parse(json);
	} catch {
		throw new Error('Share code is damaged or incomplete');
	}
}

/** Pull a share code out of pasted text: the bare code, or a link with #share=<code>. */
export function extractShareCode(input) {
	if (typeof input !== 'string') return null;
	const text = input.trim();
	const m = /(petal[01]\.[A-Za-z0-9_-]+)/.exec(text);
	return m ? m[1] : null;
}

export function shareLink(baseUrl, code) {
	return baseUrl.replace(/#.*$/, '') + '#share=' + code;
}
