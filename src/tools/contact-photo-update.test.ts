import {
	describe, it, expect, vi, afterEach,
} from 'vitest';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createServer} from '../index.js';

const JPEG_B64 = readFileSync(join(__dirname, '../utils/fixtures/photo.jpg')).toString('base64');

async function description(): Promise<string> {
	const server = createServer({token: 'test-token'});
	const client = new Client({name: 'test', version: '1.0.0'});
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
	return (await client.listTools()).tools.find((t) => t.name === 'contact_photo_update')!.description!;
}

async function callTool(args: Record<string, unknown>) {
	const server = createServer({token: 'test-token'});
	const client = new Client({name: 'test', version: '1.0.0'});
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
	return client.callTool({name: 'contact_photo_update', arguments: args});
}

describe('contact_photo_update', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
	});

	it('asks Google to return the updated photo and passes it back', async () => {
		const person = {resourceName: 'people/c1', etag: 'etag-2', photos: [{url: 'https://lh3.googleusercontent.com/contacts/photo'}]};
		const fetchMock = vi.fn(async () => new Response(JSON.stringify({person}), {status: 200, headers: {'content-type': 'application/json'}}));
		vi.stubGlobal('fetch', fetchMock);

		const result = await callTool({resourceName: 'people/c1', photoBytes: JPEG_B64});

		expect(result.isError).toBeFalsy();
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe('https://people.googleapis.com/v1/people/c1:updateContactPhoto');
		expect(init.method).toBe('PATCH');
		expect(JSON.parse(init.body as string)).toEqual({photoBytes: JPEG_B64, personFields: 'photos'});
		expect(result.structuredContent).toEqual({person});
	});

	it.each([
		['a cut-off copy', JPEG_B64.slice(0, 400), 'not a complete JPEG or PNG'],
		['data that is not an image', 'aGVsbG8=', 'not a complete JPEG or PNG'],
		['text that is not base64', 'this is not base64', 'not valid base64'],
	])('refuses %s without calling Google', async (_name, photoBytes, message) => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);

		const result = await callTool({resourceName: 'people/c1', photoBytes});

		expect(result.isError).toBe(true);
		expect(JSON.stringify(result.content)).toContain(message);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	describe('description', () => {
		it('on the cloud server, only says how to copy the data', async () => {
			vi.stubEnv('ENABLE_DRIVE_PHOTOS', '');
			vi.stubEnv('PHOTO_ROOT', '');
			vi.stubEnv('PHOTO_DIR', '');
			const text = await description();
			expect(text).toContain('Never write base64 from an image you can see');
			expect(text).toContain('base64 -w 0');
			expect(text).not.toContain('contact_photo_update_from');
		});

		it('on the Drive photos server, sends Drive and web photos to their tools', async () => {
			vi.stubEnv('ENABLE_DRIVE_PHOTOS', '1');
			vi.stubEnv('PHOTO_ROOT', '');
			vi.stubEnv('PHOTO_DIR', '');
			const text = await description();
			expect(text).toContain('contact_photo_update_from_drive');
			expect(text).toContain('contact_photo_update_from_url');
			expect(text).not.toContain('contact_photo_update_from_file');
		});

		it('on the laptop server, offers the photo folder', async () => {
			vi.stubEnv('ENABLE_DRIVE_PHOTOS', '');
			vi.stubEnv('PHOTO_ROOT', '/home/me/Pictures');
			const text = await description();
			expect(text).toContain('save the image there and use contact_photo_update_from_file');
			expect(text).toContain('/home/me/Pictures');
			expect(text).not.toContain('contact_photo_update_from_drive');
		});
	});
});
