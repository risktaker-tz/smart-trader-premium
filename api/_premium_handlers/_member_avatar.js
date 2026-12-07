const MAX_JPEG_BYTES = 8192;
const JPEG_PREFIX = 'data:image/jpeg;base64,';

const validMemberAvatar = value => {
    if (value === null) return true;
    const maxLength = JPEG_PREFIX.length + Math.ceil(MAX_JPEG_BYTES / 3) * 4;
    if (typeof value !== 'string' || value.length > maxLength || !value.startsWith(JPEG_PREFIX)) return false;
    const encoded = value.slice(JPEG_PREFIX.length);
    if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return false;
    const image = Buffer.from(encoded, 'base64');
    if (image.toString('base64') !== encoded || image.length < 20 || image.length > MAX_JPEG_BYTES ||
        image[0] !== 0xff || image[1] !== 0xd8 || image.at(-2) !== 0xff || image.at(-1) !== 0xd9) return false;
    let frame = false;
    for (let pos = 2; pos < image.length - 3;) {
        if (image[pos++] !== 0xff) return false;
        while (image[pos] === 0xff) pos++;
        const marker = image[pos++];
        if (pos + 2 > image.length) return false;
        const length = image.readUInt16BE(pos);
        if (length < 2 || pos + length >= image.length) return false;
        if (marker === 0xc0 || marker === 0xc2) {
            if (frame || length < 8 || image[pos + 2] !== 8 ||
                image.readUInt16BE(pos + 3) !== 128 || image.readUInt16BE(pos + 5) !== 128) return false;
            frame = true;
        } else if (marker === 0xda) {
            return frame && length >= 6;
        } else if (marker >= 0xe0 && marker <= 0xef) {
            // Canvas JPEGs may attach JFIF or ICC metadata, not arbitrary EXIF or application payloads.
            const tag = image.subarray(pos + 2, pos + Math.min(length, 16)).toString('ascii');
            if (!(marker === 0xe0 && tag.startsWith('JFIF\0')) && !(marker === 0xe2 && tag.startsWith('ICC_PROFILE\0'))) return false;
        } else if (![0xc4, 0xdb, 0xdd].includes(marker)) {
            return false;
        }
        pos += length;
    }
    return false;
};

module.exports = { validMemberAvatar };
