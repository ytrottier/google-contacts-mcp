import {
	describe, it, expect, vi, beforeEach, afterEach,
} from 'vitest';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {createServer} from '../index.js';
import type * as publicImage from '../utils/public-image.js';
import {downloadPublicFile} from '../utils/public-image.js';

vi.mock('../utils/public-image.js', async (importOriginal) => ({
	...await importOriginal<typeof publicImage>(),
	downloadPublicFile: vi.fn(),
}));

const download = vi.mocked(downloadPublicFile);

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.from('rest-of-png')]);

async function connect() {
	const server = createServer({token: 'test-token'});
	const client = new Client({name: 'test', version: '1.0.0'});
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
	return client;
}

async function callTool(url: string) {
	return (await connect()).callTool({name: 'contact_photo_update_from_url', arguments: {resourceName: 'people/c1', url}});
}

function errorText(result: Awaited<ReturnType<typeof callTool>>): string {
	expect(result.isError).toBe(true);
	return JSON.stringify(result.content);
}

describe('contact_photo_update_from_url', () => {
	let fetchMock: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		vi.stubEnv('ENABLE_DRIVE_PHOTOS', '1');
		download.mockReset();
		fetchMock = vi.fn(async () => new Response(JSON.stringify({person: {resourceName: 'people/c1', etag: 'etag-2'}}), {status: 200, headers: {'content-type': 'application/json'}}));
		vi.stubGlobal('fetch', fetchMock);
	});

	afterEach(() => {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	});

	it('downloads the image and sets it as the photo', async () => {
		download.mockResolvedValue(PNG);

		const result = await callTool('https://example.com/jane.png');

		expect(result.isError).toBeFalsy();
		expect(download).toHaveBeenCalledWith('https://example.com/jane.png', 5 * 1024 * 1024, undefined);
		const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
		expect(url).toBe('https://people.googleapis.com/v1/people/c1:updateContactPhoto');
		expect(JSON.parse(init.body as string)).toEqual({photoBytes: PNG.toString('base64'), personFields: 'photos'});
		expect(result.structuredContent).toEqual({person: {resourceName: 'people/c1', etag: 'etag-2'}});
	});

	it.each([
		['<!DOCTYPE html><html><head>', 'web page'],
		['RIFF\0\0\0\0WEBPVP8 ', 'WebP'],
		['GIF89a', 'GIF'],
		['plain text', 'not a JPEG or PNG'],
	])('explains what came back when it is not a JPEG or PNG (%s)', async (body, message) => {
		download.mockResolvedValue(Buffer.from(body, 'latin1'));

		expect(errorText(await callTool('https://example.com/page'))).toContain(message);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('passes on download errors without calling Google', async () => {
		download.mockRejectedValue(new Error('Only https:// addresses are allowed'));

		expect(errorText(await callTool('http://example.com/a.jpg'))).toContain('Only https');
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('is only available when ENABLE_DRIVE_PHOTOS is set', async () => {
		expect((await (await connect()).listTools()).tools.map((t) => t.name)).toContain('contact_photo_update_from_url');

		vi.stubEnv('ENABLE_DRIVE_PHOTOS', '');
		expect((await (await connect()).listTools()).tools.map((t) => t.name)).not.toContain('contact_photo_update_from_url');
	});
});
