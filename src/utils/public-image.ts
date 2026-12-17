// Downloads an image from a public web address on the server's side, so its bytes never pass through the model.
// The server may run next to private services (e.g. Cloud Run's metadata server), so it only connects to public
// addresses: it checks every address a host name resolves to, connects to the address it checked (so DNS can't
// change in between), and checks each redirect again.

import {lookup as dnsLookup, type LookupAddress, type LookupAllOptions} from 'node:dns';
import {request} from 'node:https';
import {BlockList, isIP, type LookupFunction} from 'node:net';

export const MAX_REDIRECTS = 5;
export const TIMEOUT_MS = 15_000;

// Separate lists, because a BlockList also matches IPv4 addresses against IPv6 rules (as IPv4-mapped addresses)
const blockedV4 = new BlockList();
const blockedV6 = new BlockList();
for (const [network, prefix] of [
	['0.0.0.0', 8], // "this" network
	['10.0.0.0', 8], // private
	['100.64.0.0', 10], // carrier-grade NAT
	['127.0.0.0', 8], // loopback
	['169.254.0.0', 16], // link-local, including cloud metadata servers
	['172.16.0.0', 12], // private
	['192.0.0.0', 24], // IETF protocol assignments
	['192.0.2.0', 24], // documentation
	['192.88.99.0', 24], // 6to4 relay
	['192.168.0.0', 16], // private
	['198.18.0.0', 15], // benchmarking
	['198.51.100.0', 24], // documentation
	['203.0.113.0', 24], // documentation
	['224.0.0.0', 4], // multicast
	['240.0.0.0', 4], // reserved and broadcast
] as const) {
	blockedV4.addSubnet(network, prefix, 'ipv4');
}

for (const [network, prefix] of [
	['::', 128], // unspecified
	['::1', 128], // loopback
	['::ffff:0:0', 96], // IPv4-mapped, which could reach any IPv4 address
	['64:ff9b::', 96], // NAT64, likewise
	['64:ff9b:1::', 48], // local NAT64
	['100::', 64], // discard
	['2001::', 32], // Teredo, which embeds IPv4 addresses
	['2001:db8::', 32], // documentation
	['2002::', 16], // 6to4, which embeds IPv4 addresses
	['fc00::', 7], // unique local
	['fe80::', 10], // link-local
	['ff00::', 8], // multicast
] as const) {
	blockedV6.addSubnet(network, prefix, 'ipv6');
}

/** True for any address that is not a normal public internet address */
export function isBlockedAddress(address: string): boolean {
	const family = isIP(address);
	if (family === 4) {
		return blockedV4.check(address, 'ipv4');
	}

	if (family === 6) {
		return blockedV6.check(address, 'ipv6');
	}

	return true;
}

type Resolver = (hostname: string, options: LookupAllOptions, callback: (error: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void) => void;

/** A DNS lookup for https.request that fails unless every address the host resolves to is public */
export function createPublicLookup(resolve: Resolver = dnsLookup): LookupFunction {
	return (hostname, options, callback) => {
		resolve(hostname, {family: options.family, hints: options.hints, all: true}, (error, addresses) => {
			if (error) {
				callback(error, '', 4);
				return;
			}

			const refused = addresses.find((a) => isBlockedAddress(a.address));
			if (refused || addresses.length === 0) {
				callback(Object.assign(new Error(`${hostname} is not a public internet address`), {code: 'EPRIVATEADDRESS'}), '', 4);
				return;
			}

			if (options.all) {
				(callback as unknown as (error: null, addresses: LookupAddress[]) => void)(null, addresses);
			} else {
				callback(null, addresses[0]!.address, addresses[0]!.family);
			}
		});
	};
}

/** Parses and checks a web address before connecting to it: https on the standard port, and no private IP literal */
export function checkPublicUrl(address: string): URL {
	let url: URL;
	try {
		url = new URL(address);
	} catch {
		throw new Error(`Not a valid web address: ${address}`);
	}

	if (url.protocol !== 'https:') {
		throw new Error(`Only https:// addresses are allowed: ${address}`);
	}

	if (url.port !== '') {
		throw new Error(`Only the standard https port is allowed: ${address}`);
	}

	if (url.username || url.password) {
		throw new Error(`Addresses with a user name or password are not allowed: ${address}`);
	}

	// IP literals skip the DNS lookup, so check them here. IPv6 literals keep their brackets in URL.hostname.
	const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
	if (isIP(host) && isBlockedAddress(host)) {
		throw new Error(`${address} is not a public internet address`);
	}

	return url;
}

export type FetchedResponse = {
	status: number;
	location?: string | undefined;
	contentLength?: number | undefined;
	body: AsyncIterable<Buffer>;
	/** Stops reading the body and closes the connection */
	discard: () => void;
};

export type FetchOnce = (url: URL, signal: AbortSignal) => Promise<FetchedResponse>;

/** One GET request, connecting only to public addresses. Follows no redirects. */
export const fetchOnce: FetchOnce = async (url, signal) => new Promise((resolve, reject) => {
	const req = request(url, {
		method: 'GET',
		lookup: createPublicLookup(),
		signal,
		headers: {
			'User-Agent': 'google-contacts-mcp (contact photo download)',
			Accept: 'image/jpeg, image/png;q=0.9, image/*;q=0.5',
		},
	}, (res) => {
		const length = Number(res.headers['content-length']);
		resolve({
			status: res.statusCode ?? 0,
			location: res.headers.location,
			contentLength: Number.isFinite(length) ? length : undefined,
			body: res,
			discard() {
				res.destroy();
			},
		});
	});
	req.on('error', reject);
	req.end();
});

function describeError(error: unknown, url: URL): Error {
	const err = error as NodeJS.ErrnoException;
	if (err.code === 'EPRIVATEADDRESS') {
		return new Error(`${url.hostname} is not a public internet address`);
	}

	if (err.name === 'AbortError' || err.name === 'TimeoutError' || err.code === 'ABORT_ERR') {
		return new Error(`Timed out after ${TIMEOUT_MS / 1000} seconds downloading ${url.href}`);
	}

	if (err.code === 'ENOTFOUND') {
		return new Error(`No such host: ${url.hostname}`);
	}

	return new Error(`Could not download ${url.href}: ${err.message}`);
}

/** Downloads at most maxBytes from a public https address, following up to MAX_REDIRECTS redirects */
export async function downloadPublicFile(address: string, maxBytes: number, fetcher: FetchOnce = fetchOnce): Promise<Buffer> {
	const signal = AbortSignal.timeout(TIMEOUT_MS);
	let url = checkPublicUrl(address);

	for (let redirects = 0; ; redirects++) {
		let response: FetchedResponse;
		try {
			// eslint-disable-next-line no-await-in-loop -- each redirect depends on the previous response
			response = await fetcher(url, signal);
		} catch (error) {
			throw describeError(error, url);
		}

		if (response.status >= 300 && response.status < 400 && response.location) {
			response.discard();
			if (redirects >= MAX_REDIRECTS) {
				throw new Error(`Too many redirects downloading ${address}`);
			}

			url = checkPublicUrl(new URL(response.location, url).href);
			continue;
		}

		if (response.status !== 200) {
			response.discard();
			// The body is not included: it could be anything, and is not needed to explain the failure
			throw new Error(`The web server answered ${response.status} for ${url.href}`);
		}

		if (response.contentLength !== undefined && response.contentLength > maxBytes) {
			response.discard();
			throw new Error(`Photo is too large (${response.contentLength} bytes, max ${maxBytes}): ${url.href}`);
		}

		const chunks: Buffer[] = [];
		let total = 0;
		try {
			// eslint-disable-next-line no-await-in-loop -- reads the final response only
			for await (const chunk of response.body) {
				total += chunk.length;
				if (total > maxBytes) {
					response.discard();
					throw new Error(`Photo is too large (over ${maxBytes} bytes): ${url.href}`);
				}

				chunks.push(chunk);
			}
		} catch (error) {
			if (error instanceof Error && error.message.startsWith('Photo is too large')) {
				throw error;
			}

			throw describeError(error, url);
		}

		return Buffer.concat(chunks);
	}
}
