// "Convert to plain photo": helpers to find the primary image inside a JPEG that carries extra images after it
// (Google / OnePlus / Xiaomi / Samsung motion photo video, Ultra HDR gain map, MPF secondary images).
// The primary image bytes are kept as-is (no re-encode); everything after its EOI marker is dropped.

export type JpegExtras = {
  /** byte length of the primary image (SOI..EOI), or null if it cannot be determined */
  primaryLength: number | null;
  motion: boolean;
  hdr: boolean;
};

const XMP_HEADER = 'http://ns.adobe.com/xap/1.0/\0';

export const isJpeg = (buffer: Buffer) => buffer.length > 4 && buffer[0] === 0xff && buffer[1] === 0xd8;

export const getJpegExtras = (buffer: Buffer): JpegExtras | null => {
  if (!isJpeg(buffer)) {
    return null;
  }

  let offset = 2;
  let xmp = '';
  let mpf: Buffer | null = null;
  while (offset + 4 <= buffer.length && buffer[offset] === 0xff) {
    const marker = buffer[offset + 1];
    if (marker === 0xd9 || marker === 0xda) {
      break;
    }
    const length = buffer.readUInt16BE(offset + 2);
    const segment = buffer.subarray(offset + 4, offset + 2 + length);
    if (marker === 0xe1 && segment.subarray(0, XMP_HEADER.length).toString('latin1') === XMP_HEADER) {
      xmp += segment.toString('utf8');
    }
    if (marker === 0xe2 && segment.subarray(0, 4).toString('latin1') === 'MPF\0') {
      mpf = segment.subarray(4);
    }
    offset += 2 + length;
  }

  let primaryLength: number | null = null;

  // GContainer directory: the primary comes first, the other items are stored back to back after it
  const items = [...xmp.matchAll(/<Container:Item\b([^>]*?)\/?>/gs)].map(
    (match) => Number(/Item:Length="(\d+)"/.exec(match[1])?.[1] ?? 0),
  );
  if (items.length > 1) {
    primaryLength = buffer.length - items.slice(1).reduce((sum, length) => sum + length, 0);
  }

  // old Google MicroVideo: offset of the video counted from the end of the file
  const microVideoOffset = /MicroVideoOffset="(\d+)"/.exec(xmp);
  if (primaryLength === null && microVideoOffset) {
    primaryLength = buffer.length - Number(microVideoOffset[1]);
  }

  // MPF index: entry 0 is the primary image
  if (mpf && mpf.length >= 8) {
    try {
      const littleEndian = mpf.subarray(0, 2).toString('latin1') === 'II';
      const u16 = (at: number) => (littleEndian ? mpf.readUInt16LE(at) : mpf.readUInt16BE(at));
      const u32 = (at: number) => (littleEndian ? mpf.readUInt32LE(at) : mpf.readUInt32BE(at));
      const ifd = u32(4);
      const count = u16(ifd);
      for (let index = 0; index < count; index++) {
        const entry = ifd + 2 + index * 12;
        if (u16(entry) === 0xb0_02 && u32(entry + 4) >= 32) {
          const mpEntryLength = u32(u32(entry + 8) + 4);
          if (mpEntryLength > 0 && (primaryLength === null || mpEntryLength < primaryLength)) {
            primaryLength = mpEntryLength;
          }
        }
      }
    } catch {
      // malformed MPF, ignore
    }
  }

  if (primaryLength !== null && (primaryLength <= 4 || primaryLength > buffer.length)) {
    primaryLength = null;
  }

  const motion = /MotionPhoto|MicroVideo/.test(xmp);
  const hdr = /hdrgm:|HDRGainMap|GainMap/.test(xmp) || (mpf !== null && primaryLength !== null && primaryLength < buffer.length);
  return { primaryLength, motion, hdr };
};

/** XMP / MPF groups that describe the dropped secondary images */
export const PLAIN_PHOTO_EXIFTOOL_ARGS = [
  '-XMP-GContainer:all=',
  '-XMP-GCamera:all=',
  '-XMP-hdrgm:all=',
  '-XMP-HDRGainMap:all=',
  '-MPF:all=',
  '-trailer:all=',
];

/** returns the primary image bytes, or null when there is nothing to remove */
export const getPlainJpeg = (buffer: Buffer): Buffer | null => {
  const extras = getJpegExtras(buffer);
  if (!extras) {
    return null;
  }
  const end = extras.primaryLength ?? buffer.length;
  if (end >= buffer.length && !extras.motion && !extras.hdr) {
    return null;
  }
  if (buffer[end - 2] !== 0xff || buffer[end - 1] !== 0xd9) {
    throw new Error(`primary image does not end with an EOI marker at ${end}`);
  }
  return buffer.subarray(0, end);
};
