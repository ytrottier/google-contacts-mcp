import {
	describe, it, expect, vi, beforeEach, afterEach,
} from 'vitest';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {createServer} from '../index.js';

// What people.get returns for a contact with a photo set on it, and the placeholder from the person's Google profile
const PERSON = {
	resourceName: 'people/c1',
	etag: 'etag-1',
	photos: [
		{metadata: {primary: true, source: {type: 'CONTACT', id: 'c1'}}, url: 'https://lh3.googleusercontent.com/contact-photo'},
		{metadata: {source: {type: 'PROFILE', id: '123'}}, url: 'https://lh3.googleusercontent.com/placeholder', default: true},
	],
};

async function getContact() {
	const server = createServer({token: 'test-token'});
	const client = new Client({name: 'test', version: '1.0.0'});
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
	const tool = (await client.listTools()).tools.find((t) => t.name === 'contact_get')!;
	const result = await client.callTool({name: 'contact_get', arguments: {resourceName: 'people/c1'}});
	return {tool, result};
}

describe('contact_get photo details', () => {
	beforeEach(() => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(PERSON), {status: 200, headers: {'content-type': 'application/json'}})));
	});

	afterEach(() => {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	});

	it('shows which photos are placeholders, and their source, on the photo-work server', async () => {
		vi.stubEnv('ENABLE_DRIVE_PHOTOS', '1');

		const {tool, result} = await getContact();

		expect(tool.description).toContain('placeholder');
		expect((result.structuredContent as typeof PERSON).photos).toEqual([
			{metadata: {primary: true, source: {type: 'CONTACT'}}, url: 'https://lh3.googleusercontent.com/contact-photo', default: false},
			{metadata: {source: {type: 'PROFILE'}}, url: 'https://lh3.googleusercontent.com/placeholder', default: true},
		]);
	});

	it('keeps photos to their URL on the other servers', async () => {
		vi.stubEnv('ENABLE_DRIVE_PHOTOS', '');

		const {tool, result} = await getContact();

		expect(tool.description).not.toContain('placeholder');
		expect((result.structuredContent as typeof PERSON).photos).toEqual([
			{url: 'https://lh3.googleusercontent.com/contact-photo'},
			{url: 'https://lh3.googleusercontent.com/placeholder'},
		]);
	});
});
