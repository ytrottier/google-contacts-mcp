import {z} from 'zod';
import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import type {Config} from './types.js';
import {makePeopleApiCall} from '../utils/contacts-api.js';
import {downloadPublicFile, type FetchOnce} from '../utils/public-image.js';
import {jsonResult} from '../utils/response.js';
import {strictSchemaWithAliases} from '../utils/schema.js';
import {outputSchema} from './contact-photo-update.js';
import {MAX_PHOTO_BYTES, isJpegOrPng} from './contact-photo-update-from-file.js';

const inputSchema = strictSchemaWithAliases({
	resourceName: z.string().describe('The resource name of the contact (e.g., "people/c12345")'),
	url: z.string().describe('The https:// address of the image file itself (e.g. "https://example.com/team/jane.jpg"), not of the web page that shows it'),
}, {});

/** Names what a download is when it is not a JPEG or PNG, so the error can say what to do */
function describeNonPhoto(bytes: Buffer): string {
	const start = bytes.subarray(0, 512).toString('latin1').trimStart().toLowerCase();
	if (start.startsWith('<!doctype html') || start.startsWith('<html') || start.includes('<head')) {
		return 'a web page, not an image. Use the address of the image file itself';
	}

	if (bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') {
		return 'a WebP image. Only JPEG and PNG are accepted';
	}

	if (bytes.subarray(0, 4).toString('latin1') === 'GIF8') {
		return 'a GIF image. Only JPEG and PNG are accepted';
	}

	if (bytes.subarray(4, 12).toString('latin1').startsWith('ftypavif')) {
		return 'an AVIF image. Only JPEG and PNG are accepted';
	}

	return 'not a JPEG or PNG image';
}

/** Downloads a photo from a public web address, refusing anything that is not a JPEG or PNG of at most 5 MB */
export async function readPhotoFromUrl(url: string, fetcher?: FetchOnce): Promise<Buffer> {
	const bytes = await downloadPublicFile(url, MAX_PHOTO_BYTES, fetcher);
	if (!isJpegOrPng(bytes)) {
		throw new Error(`The address returned ${describeNonPhoto(bytes)}: ${url}`);
	}

	return bytes;
}

export function registerContactPhotoUpdateFromUrl(server: McpServer, config: Config): void {
	server.registerTool(
		'contact_photo_update_from_url',
		{
			title: 'Update contact photo from web address',
			description: 'Set (or replace) the photo for a contact from a JPEG or PNG image (max 5 MB) at a public https:// web address. The server downloads the image itself, so its data never needs to be copied. Give the address of the image file, not of the page that shows it. Returns the updated contact with its new photo URL and etag.',
			inputSchema,
			outputSchema,
			annotations: {
				readOnlyHint: false,
				destructiveHint: true,
				idempotentHint: true,
				openWorldHint: true,
			},
		},
		async ({resourceName, url}) => {
			const bytes = await readPhotoFromUrl(url);
			const result = await makePeopleApiCall('PATCH', `/${resourceName}:updateContactPhoto`, config.token, {
				photoBytes: bytes.toString('base64'),
				// Without personFields, Google returns an empty response
				personFields: 'photos',
			});
			return jsonResult(outputSchema.parse(result));
		},
	);
}
