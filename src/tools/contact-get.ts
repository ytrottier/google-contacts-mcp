import {z} from 'zod';
import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import type {Config} from './types.js';
import {makePeopleApiCall} from '../utils/contacts-api.js';
import {jsonResult} from '../utils/response.js';
import {strictSchemaWithAliases} from '../utils/schema.js';

const inputSchema = strictSchemaWithAliases({
	resourceName: z.string().describe('The resource name of the contact (e.g., "people/c12345")'),
}, {});

const basicPhotoSchema = z.object({
	url: z.string().optional(),
});

// On the photo-work server, also say which photos are Google's generated placeholders and where each comes from
const detailedPhotoSchema = basicPhotoSchema.extend({
	default: z.boolean().optional(),
	metadata: z.object({
		primary: z.boolean().optional(),
		source: z.object({
			type: z.string().optional(),
		}).optional(),
	}).optional(),
});

const makeOutputSchema = <T extends z.ZodType>(photoSchema: T) => z.object({
	resourceName: z.string(),
	etag: z.string().optional(),
	names: z.array(z.object({
		displayName: z.string().optional(),
		givenName: z.string().optional(),
		familyName: z.string().optional(),
		middleName: z.string().optional(),
	})).optional(),
	emailAddresses: z.array(z.object({
		value: z.string().optional(),
		type: z.string().optional(),
	})).optional(),
	phoneNumbers: z.array(z.object({
		value: z.string().optional(),
		type: z.string().optional(),
	})).optional(),
	addresses: z.array(z.object({
		formattedValue: z.string().optional(),
		type: z.string().optional(),
		streetAddress: z.string().optional(),
		city: z.string().optional(),
		region: z.string().optional(),
		postalCode: z.string().optional(),
		country: z.string().optional(),
	})).optional(),
	organizations: z.array(z.object({
		name: z.string().optional(),
		title: z.string().optional(),
		department: z.string().optional(),
	})).optional(),
	biographies: z.array(z.object({
		value: z.string().optional(),
	})).optional(),
	birthdays: z.array(z.object({
		date: z.object({
			year: z.number().optional(),
			month: z.number().optional(),
			day: z.number().optional(),
		}).optional(),
	})).optional(),
	events: z.array(z.object({
		date: z.object({
			year: z.number().optional(),
			month: z.number().optional(),
			day: z.number().optional(),
		}).optional(),
		type: z.string().optional(),
	})).optional(),
	urls: z.array(z.object({
		value: z.string().optional(),
		type: z.string().optional(),
	})).optional(),
	userDefined: z.array(z.object({
		key: z.string().optional(),
		value: z.string().optional(),
	})).optional(),
	photos: z.array(photoSchema).optional(),
	memberships: z.array(z.object({
		contactGroupMembership: z.object({
			contactGroupResourceName: z.string().optional(),
		}).optional(),
	})).optional(),
	nicknames: z.array(z.object({
		value: z.string().optional(),
		type: z.string().optional(),
	})).optional(),
	relations: z.array(z.object({
		person: z.string().optional(),
		type: z.string().optional(),
	})).optional(),
	imClients: z.array(z.object({
		username: z.string().optional(),
		protocol: z.string().optional(),
		type: z.string().optional(),
	})).optional(),
	genders: z.array(z.object({
		value: z.string().optional(),
		formattedValue: z.string().optional(),
		addressMeAs: z.string().optional(),
	})).optional(),
	externalIds: z.array(z.object({
		value: z.string().optional(),
		type: z.string().optional(),
	})).optional(),
	clientData: z.array(z.object({
		key: z.string().optional(),
		value: z.string().optional(),
	})).optional(),
}).loose();

const PHOTO_DETAILS_NOTE = ' Each photo has default: true if it is a placeholder Google generated (e.g. the initial on a coloured background), false if it is a real photo, and metadata.source.type CONTACT if it was set on the contact, or PROFILE if it comes from the person\'s own Google profile.';

export function registerContactGet(server: McpServer, config: Config, {photoDetails = false}: {photoDetails?: boolean} = {}): void {
	const outputSchema = makeOutputSchema(photoDetails ? detailedPhotoSchema : basicPhotoSchema);
	server.registerTool(
		'contact_get',
		{
			title: 'Get contact',
			description: `Get detailed information about a single contact by resource name.${photoDetails ? PHOTO_DETAILS_NOTE : ''}`,
			inputSchema,
			outputSchema,
			annotations: {
				readOnlyHint: true,
			},
		},
		async ({resourceName}) => {
			const params = new URLSearchParams();
			params.set('personFields', 'names,emailAddresses,phoneNumbers,addresses,organizations,biographies,birthdays,events,urls,userDefined,photos,memberships,nicknames,relations,imClients,genders,externalIds,clientData');

			const result = await makePeopleApiCall('GET', `/${resourceName}?${params.toString()}`, config.token) as {photos?: {default?: boolean}[]};
			if (photoDetails && result.photos) {
				// Google leaves out default when it is false: say so, so a missing value isn't read as unknown
				result.photos = result.photos.map((photo) => ({...photo, default: photo.default ?? false}));
			}

			return jsonResult(outputSchema.parse(result));
		},
	);
}
