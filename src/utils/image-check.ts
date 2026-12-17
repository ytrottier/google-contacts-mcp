// Checks that base64 photo data, which the model has to copy into the tool call, arrived whole and undamaged.
// A copy that goes wrong is usually cut short or garbled; both break the file's structure, which this walks.

import {crc32} from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

/** Decodes base64, refusing anything that is not clean base64. A data: URL prefix and whitespace are allowed. */
export function decodeBase64(text: string): Buffer {
	const data = text.replace(/^data:image\/[a-z+.-]+;base64,/i, '').replace(/\s+/g, '');
	if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data) || data.length % 4 !== 0 || data.length === 0) {
		throw new Error('The photo data is not valid base64. It was probably mistyped: copy it exactly from a command\'s output, e.g. base64 -w 0 photo.jpg');
	}

	return Buffer.from(data, 'base64');
}

/** Returns a reason the PNG is damaged, or undefined. Checks every chunk's length and CRC, and that it ends with IEND. */
function pngProblem(bytes: Buffer): string | undefined {
	let offset = PNG_SIGNATURE.length;
	while (offset + 12 <= bytes.length) {
		const length = bytes.readUInt32BE(offset);
		const end = offset + 12 + length;
		if (end > bytes.length) {
			return 'it is cut short';
		}

		const typeAndData = bytes.subarray(offset + 4, offset + 8 + length);
		if (crc32(typeAndData) !== bytes.readUInt32BE(offset + 8 + length)) {
			return `its ${typeAndData.subarray(0, 4).toString('latin1')} chunk is damaged`;
		}

		if (typeAndData.subarray(0, 4).toString('latin1') === 'IEND') {
			return end === bytes.length ? undefined : 'it has extra data after its end';
		}

		offset = end;
	}

	return 'it is cut short';
}

/** Returns a reason the JPEG is damaged, or undefined. Walks the header segments up to the image data, then checks the end marker. */
function jpegProblem(bytes: Buffer): string | undefined {
	let offset = 2;
	for (;;) {
		if (offset + 4 > bytes.length) {
			return 'it is cut short';
		}

		if (bytes[offset] !== 0xFF) {
			return 'its header is damaged';
		}

		const marker = bytes[offset + 1]!;
		if (marker === 0xFF) {
			// Fill byte before a marker
			offset += 1;
			continue;
		}

		if (marker === 0x01 || (marker >= 0xD0 && marker <= 0xD8)) {
			// Markers without a length
			offset += 2;
			continue;
		}

		const length = bytes.readUInt16BE(offset + 2);
		if (length < 2) {
			return 'its header is damaged';
		}

		offset += 2 + length;
		if (marker === 0xDA) {
			// Start of scan: compressed image data follows, up to the end marker
			break;
		}
	}

	// Allow padding after the end marker, which some encoders add
	let end = bytes.length;
	while (end > offset && bytes[end - 1] === 0x00) {
		end -= 1;
	}

	if (end < offset + 2 || bytes[end - 2] !== 0xFF || bytes[end - 1] !== 0xD9) {
		return 'it is cut short or damaged (it does not end with the JPEG end marker)';
	}

	return undefined;
}

/** Throws unless the bytes are a complete, undamaged JPEG or PNG */
export function checkCompleteImage(bytes: Buffer): void {
	let problem: string | undefined;
	if (bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
		problem = pngProblem(bytes);
	} else if (bytes.length >= 3 && bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
		problem = jpegProblem(bytes);
	} else {
		problem = 'it does not start like a JPEG or PNG';
	}

	if (problem) {
		throw new Error(`The photo data is not a complete JPEG or PNG: ${problem}. If it was copied, copy it again exactly from a command's output, e.g. base64 -w 0 photo.jpg. Never write it from an image you can see.`);
	}
}
