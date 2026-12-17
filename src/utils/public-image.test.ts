import {Readable} from 'node:stream';
import type {LookupAddress} from 'node:dns';
import {describe, it, expect} from 'vitest';
import {
	checkPublicUrl, createPublicLookup, downloadPublicFile, isBlockedAddress, type FetchOnce, type FetchedResponse,
} from './public-image.js';

function respond(status: number, options: {location?: string; body?: Buffer; contentLength?: number} = {}): FetchedResponse {
	return {
		status,
		location: options.location,
		contentLength: options.contentLength,
		body: Readable.from(options.body ? [options.body] : []),
		discard() {/* nothing to close */},
	};
}

/** A fetcher that answers each URL from a table, and records what was asked for */
function fakeFetcher(table: Record<string, FetchedResponse>) {
	const requested: string[] = [];
	const fetcher: FetchOnce = async (url) => {
		requested.push(url.href);
		const response = table[url.href];
		if (!response) {
			throw new Error(`Unexpected request: ${url.href}`);
		}

		return response;
	};

	return {fetcher, requested};
}

describe('isBlockedAddress', () => {
	it.each([
		'127.0.0.1',
		'10.1.2.3',
		'172.16.0.1',
		'192.168.1.1',
		'169.254.169.254',
		'100.64.0.1',
		'0.0.0.0',
		'224.0.0.1',
		'::1',
		'::',
		'fe80::1',
		'fd00::1',
		'::ffff:127.0.0.1',
		'::ffff:10.0.0.1',
		'64:ff9b::a00:1',
		'2002:a00:1::1',
		'not-an-ip',
	])('blocks %s', (address) => {
		expect(isBlockedAddress(address)).toBe(true);
	});

	it.each(['8.8.8.8', '142.250.72.14', '2607:f8b0:4004:c07::64', '2a03:2880:f12f:83:face:b00c::25de'])('allows %s', (address) => {
		expect(isBlockedAddress(address)).toBe(false);
	});
});

describe('checkPublicUrl', () => {
	it('accepts a normal https address', () => {
		expect(checkPublicUrl('https://example.com/a.jpg').href).toBe('https://example.com/a.jpg');
	});

	it.each([
		['http://example.com/a.jpg', 'Only https'],
		['ftp://example.com/a.jpg', 'Only https'],
		['file:///etc/passwd', 'Only https'],
		['https://example.com:8443/a.jpg', 'standard https port'],
		['https://user:pw@example.com/a.jpg', 'user name or password'],
		['https://127.0.0.1/a.jpg', 'not a public'],
		['https://2130706433/a.jpg', 'not a public'],
		['https://[::1]/a.jpg', 'not a public'],
		['https://169.254.169.254/computeMetadata/v1/', 'not a public'],
		['not a url', 'Not a valid'],
	])('refuses %s', (address, message) => {
		expect(() => checkPublicUrl(address)).toThrow(message);
	});
});

describe('createPublicLookup', () => {
	const resolveTo = (addresses: LookupAddress[]) => (_host: string, _options: unknown, callback: (error: null, addresses: LookupAddress[]) => void) => {
		callback(null, addresses);
	};

	async function lookUp(addresses: LookupAddress[], all: boolean) {
		const lookup = createPublicLookup(resolveTo(addresses));
		return new Promise<{error: Error | null; result: unknown}>((resolve) => {
			lookup('example.com', {all}, (error, address, family) => {
				resolve({error, result: all ? address : {address, family}});
			});
		});
	}

	it('passes public addresses through, in both callback styles', async () => {
		const addresses = [{address: '93.184.215.14', family: 4}, {address: '2606:2800:21f:cb07:6820:80da:af6b:8b2c', family: 6}];
		expect(await lookUp(addresses, true)).toEqual({error: null, result: addresses});
		expect(await lookUp(addresses, false)).toEqual({error: null, result: {address: '93.184.215.14', family: 4}});
	});

	it('refuses a host if any of its addresses is private', async () => {
		const {error} = await lookUp([{address: '93.184.215.14', family: 4}, {address: '10.0.0.5', family: 4}], true);
		expect(error?.message).toContain('not a public internet address');
	});

	it('refuses a host that resolves to the cloud metadata server', async () => {
		const {error} = await lookUp([{address: '169.254.169.254', family: 4}], false);
		expect(error?.message).toContain('not a public internet address');
	});
});

describe('downloadPublicFile', () => {
	const image = Buffer.from('image-bytes');

	it('downloads the file', async () => {
		const {fetcher} = fakeFetcher({'https://example.com/a.jpg': respond(200, {body: image})});
		expect(await downloadPublicFile('https://example.com/a.jpg', 100, fetcher)).toEqual(image);
	});

	it('follows redirects, including relative ones', async () => {
		const {fetcher, requested} = fakeFetcher({
			'https://example.com/a.jpg': respond(301, {location: 'https://cdn.example.com/x/a.jpg'}),
			'https://cdn.example.com/x/a.jpg': respond(302, {location: '../b.jpg'}),
			'https://cdn.example.com/b.jpg': respond(200, {body: image}),
		});
		expect(await downloadPublicFile('https://example.com/a.jpg', 100, fetcher)).toEqual(image);
		expect(requested).toEqual(['https://example.com/a.jpg', 'https://cdn.example.com/x/a.jpg', 'https://cdn.example.com/b.jpg']);
	});

	it.each([
		['http://example.com/a.jpg', 'Only https'],
		['https://169.254.169.254/computeMetadata/v1/', 'not a public'],
		['https://example.com:8080/a.jpg', 'standard https port'],
	])('checks redirects again, refusing %s', async (location, message) => {
		const {fetcher, requested} = fakeFetcher({'https://example.com/a.jpg': respond(302, {location})});
		await expect(downloadPublicFile('https://example.com/a.jpg', 100, fetcher)).rejects.toThrow(message);
		expect(requested).toHaveLength(1);
	});

	it('stops after too many redirects', async () => {
		const table: Record<string, FetchedResponse> = {};
		for (let i = 0; i < 10; i++) {
			table[`https://example.com/${i}`] = respond(302, {location: `/${i + 1}`});
		}

		const {fetcher, requested} = fakeFetcher(table);
		await expect(downloadPublicFile('https://example.com/0', 100, fetcher)).rejects.toThrow('Too many redirects');
		expect(requested).toHaveLength(6);
	});

	it('reports error statuses without the body', async () => {
		const {fetcher} = fakeFetcher({'https://example.com/a.jpg': respond(403, {body: Buffer.from('secret internal text')})});
		const error = await downloadPublicFile('https://example.com/a.jpg', 100, fetcher).catch((e: unknown) => e as Error);
		expect(error.message).toContain('403');
		expect(error.message).not.toContain('secret');
	});

	it('refuses files whose declared size is too large', async () => {
		const {fetcher} = fakeFetcher({'https://example.com/a.jpg': respond(200, {contentLength: 101, body: image})});
		await expect(downloadPublicFile('https://example.com/a.jpg', 100, fetcher)).rejects.toThrow('too large');
	});

	it('stops reading files that turn out too large', async () => {
		const {fetcher} = fakeFetcher({'https://example.com/a.jpg': respond(200, {body: Buffer.alloc(101)})});
		await expect(downloadPublicFile('https://example.com/a.jpg', 100, fetcher)).rejects.toThrow('too large');
	});

	it('refuses private hosts with the real network code, without connecting', async () => {
		await expect(downloadPublicFile('https://localhost/a.jpg', 100)).rejects.toThrow('not a public internet address');
		await expect(downloadPublicFile('https://127.0.0.1/a.jpg', 100)).rejects.toThrow('not a public internet address');
	});
});
