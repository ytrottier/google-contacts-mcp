import {z} from 'zod';
import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import type {Config} from './types.js';
import {makePeopleApiCall} from '../utils/contacts-api.js';
import {checkCompleteImage, decodeBase64} from '../utils/image-check.js';
import {jsonResult} from '../utils/response.js';
import {strictSchemaWithAliases} from '../utils/schema.js';

const inputSchema = strictSchemaWithAliases({
	resourceName: z.string().describe('The resource name of the contact (e.g., "people/c12345")'),
	photoBytes: z.string().describe('The photo as base64-encoded JPEG or PNG data, copied exactly from a command\'s output (e.g. base64 -w 0 photo.jpg). Never written from an image you can see.'),
}, {});

export const outputSchema = z.object({
	person: z.object({
		resourceName: z.string().optional(),
		etag: z.string().optional(),
		photos: z.array(z.object({
			url: z.string().optional(),
			default: z.boolean().optional(),
		})).optional(),
	}).loose().optional(),
}).loose();

/** Which other photo tools this server has, so the description can send Claude to them */
export type OtherPhotoTools = {
	/** contact_photo_update_from_drive and contact_photo_update_from_url */
	driveAndUrl?: boolean;
	/** The photo folder of contact_photo_update_from_file */
	photoRoot?: string | undefined;
};

export function describeContactPhotoUpdate({driveAndUrl = false, photoRoot}: OtherPhotoTools = {}): string {
	return [
		'Set (or replace) the photo for a contact from base64-encoded JPEG or PNG data.',
		...(driveAndUrl ? ['For a photo already in the user\'s Google Drive, use contact_photo_update_from_drive instead. For an image on the web, use contact_photo_update_from_url instead.'] : []),
		...(photoRoot ? [`If you can save files into the photo folder (${photoRoot}), save the image there and use contact_photo_update_from_file instead.`] : []),
		'Never write base64 from an image you can see: you don\'t have its data, and it will be wrong. Copy it exactly from a command\'s output, e.g. shrink the image to about 400 px, then run `base64 -w 0 photo.jpg` in your code sandbox. If you can\'t run commands, tell the user you can\'t set this photo.',
		'Data that is not a complete, undamaged JPEG or PNG is refused. Returns the updated contact with its new photo URL and etag.',
	].join(' ');
}

export function registerContactPhotoUpdate(server: McpServer, config: Config, otherPhotoTools: OtherPhotoTools = {}): void {
	server.registerTool(
		'contact_photo_update',
		{
			title: 'Update contact photo',
			description: describeContactPhotoUpdate(otherPhotoTools),
			inputSchema,
			outputSchema,
			annotations: {
				readOnlyHint: false,
				destructiveHint: true,
				idempotentHint: true,
			},
		},
		async ({resourceName, photoBytes}) => {
			const bytes = decodeBase64(photoBytes);
			checkCompleteImage(bytes);
			const result = await makePeopleApiCall('PATCH', `/${resourceName}:updateContactPhoto`, config.token, {
				photoBytes: bytes.toString('base64'),
				// Without personFields, Google returns an empty response
				personFields: 'photos',
			});
			return jsonResult(outputSchema.parse(result));
		},
	);
}
