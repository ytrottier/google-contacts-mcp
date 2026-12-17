import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {describe, it, expect} from 'vitest';
import {checkCompleteImage, decodeBase64} from './image-check.js';

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name));
const JPEG = fixture('photo.jpg');
const PROGRESSIVE_JPEG = fixture('photo-progressive.jpg');
const PNG = fixture('photo.png');

describe('decodeBase64', () => {
	it('decodes base64, ignoring whitespace and a data: URL prefix', () => {
		const b64 = PNG.toString('base64');
		expect(decodeBase64(b64)).toEqual(PNG);
		expect(decodeBase64(`data:image/png;base64,${b64.slice(0, 20)}\n${b64.slice(20)}`)).toEqual(PNG);
	});

	it.each(['', 'not base64!', 'aGVsbG8', 'aGVs*G8='])('refuses %j', (text) => {
		expect(() => decodeBase64(text)).toThrow('not valid base64');
	});
});

describe('checkCompleteImage', () => {
	it.each([['JPEG', JPEG], ['progressive JPEG', PROGRESSIVE_JPEG], ['PNG', PNG]])('accepts a complete %s', (_name, bytes) => {
		expect(() => {
			checkCompleteImage(bytes);
		}).not.toThrow();
	});

	it('accepts a JPEG with padding after its end', () => {
		expect(() => {
			checkCompleteImage(Buffer.concat([JPEG, Buffer.alloc(16)]));
		}).not.toThrow();
	});

	it.each([['JPEG', JPEG], ['PNG', PNG]])('refuses a %s that is cut short', (_name, bytes) => {
		for (const length of [10, Math.floor(bytes.length / 2), bytes.length - 1]) {
			expect(() => {
				checkCompleteImage(bytes.subarray(0, length));
			}).toThrow('not a complete JPEG or PNG');
		}
	});

	it('refuses a PNG with any changed byte', () => {
		for (let i = 8; i < PNG.length; i++) {
			const damaged = Buffer.from(PNG);
			damaged[i] = (damaged[i]! + 1) % 256;
			expect(() => {
				checkCompleteImage(damaged);
			}).toThrow('not a complete JPEG or PNG');
		}
	});

	it('refuses a JPEG whose header segments are garbled', () => {
		const damaged = Buffer.from(JPEG);
		// The first segment's length
		damaged[4] = 0x7F;
		expect(() => {
			checkCompleteImage(damaged);
		}).toThrow('not a complete JPEG or PNG');
	});

	it('refuses a JPEG that starts right but continues with made-up data', () => {
		const madeUp = Buffer.concat([JPEG.subarray(0, 40), Buffer.from('made-up data that is not a JPEG at all'.repeat(10))]);
		expect(() => {
			checkCompleteImage(madeUp);
		}).toThrow('not a complete JPEG or PNG');
	});

	it('refuses data that is not a JPEG or PNG', () => {
		expect(() => {
			checkCompleteImage(Buffer.from('hello'));
		}).toThrow('does not start like a JPEG or PNG');
	});
});
