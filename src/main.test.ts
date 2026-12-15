import {
	describe, it, expect, vi, beforeEach, afterEach,
} from 'vitest';

const listen = vi.fn(() => ({on: vi.fn()}));

vi.mock('express', () => {
	const app = {
		use: vi.fn(), get: vi.fn(), post: vi.fn(), all: vi.fn(), listen,
	};
	const express = Object.assign(() => app, {json: vi.fn(), urlencoded: vi.fn()});
	return {default: express};
});

describe('HTTP transport', () => {
	beforeEach(() => {
		vi.resetModules();
		listen.mockClear();
		vi.stubEnv('MCP_TRANSPORT', 'http');
		vi.stubEnv('GOOGLE_CLIENT_ID', 'client-id');
		vi.stubEnv('GOOGLE_CLIENT_SECRET', 'client-secret');
		vi.stubEnv('PORT', '4321');
	});

	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it('listens on loopback only by default', async () => {
		vi.stubEnv('HOST', '');
		await import('./main.js');
		await vi.waitFor(() => {
			expect(listen).toHaveBeenCalledWith(4321, '127.0.0.1', expect.any(Function));
		});
	});

	it('listens on the host given in HOST', async () => {
		vi.stubEnv('HOST', '0.0.0.0');
		await import('./main.js');
		await vi.waitFor(() => {
			expect(listen).toHaveBeenCalledWith(4321, '0.0.0.0', expect.any(Function));
		});
	});

	async function metadata<T>(path: string): Promise<T> {
		await import('./main.js');
		const express = (await import('express')).default as unknown as () => {get: ReturnType<typeof vi.fn>};
		const app = express();
		await vi.waitFor(() => {
			expect(listen).toHaveBeenCalled();
		});
		const route = app.get.mock.calls.findLast(([p]) => p === path) as [string, (req: unknown, res: {json: (body: T) => void}) => void];
		let result: T | undefined;
		route[1]({}, {
			json(body) {
				result = body;
			},
		});
		return result!;
	}

	async function advertisedScopes(): Promise<string[]> {
		return (await metadata<{scopes_supported: string[]}>('/.well-known/oauth-authorization-server')).scopes_supported;
	}

	async function advertisedName(): Promise<string | undefined> {
		return (await metadata<{resource_name?: string}>('/.well-known/oauth-protected-resource')).resource_name;
	}

	it('advertises the default display name when MCP_DISPLAY_NAME is not set', async () => {
		vi.stubEnv('MCP_DISPLAY_NAME', '');
		expect(await advertisedName()).toBe('Google Contacts MCP Server');
	});

	it('advertises the display name given in MCP_DISPLAY_NAME', async () => {
		vi.stubEnv('MCP_DISPLAY_NAME', 'Contacts (cloud)');
		expect(await advertisedName()).toBe('Contacts (cloud)');
	});

	it('does not ask for Google Drive access by default', async () => {
		vi.stubEnv('ENABLE_DRIVE_PHOTOS', '');
		expect(await advertisedScopes()).toEqual([
			'https://www.googleapis.com/auth/contacts',
			'https://www.googleapis.com/auth/directory.readonly',
			'https://www.googleapis.com/auth/contacts.other.readonly',
		]);
	});

	it('asks for read-only Google Drive access when Drive photos are enabled', async () => {
		vi.stubEnv('ENABLE_DRIVE_PHOTOS', '1');
		expect(await advertisedScopes()).toContain('https://www.googleapis.com/auth/drive.readonly');
	});
});
