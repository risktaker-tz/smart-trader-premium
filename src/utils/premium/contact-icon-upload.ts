import { MAX_CONTACT_ICON_LENGTH } from '@/components/premium/PremiumContactIcon';

const SOURCES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_SOURCE_BYTES = 1024 * 1024;
const MAX_SOURCE_DIMENSION = 4096;
const ICON_DIMENSION = 96;
const PNG_PREFIX = 'data:image/png;base64,';
const PNG_SIGNATURE = '\x89PNG\r\n\x1a\n';
const PNG_REQUIRED_CHUNKS = new Set(['IHDR', 'IDAT', 'IEND']);

// Canvas encoders may append color-profile or resolution chunks. We use an
// sRGB canvas, so preserve pixels/alpha and discard all ancillary metadata.
export const stripContactIconMetadata = (dataUrl: string): string | null => {
    if (!dataUrl.startsWith(PNG_PREFIX)) return null;
    try {
        const bytes = atob(dataUrl.slice(PNG_PREFIX.length));
        if (!bytes.startsWith(PNG_SIGNATURE)) return null;
        const reduced = [PNG_SIGNATURE];
        const u32 = (i: number) => (((bytes.charCodeAt(i) << 24) >>> 0) +
            (bytes.charCodeAt(i + 1) << 16) + (bytes.charCodeAt(i + 2) << 8) + bytes.charCodeAt(i + 3));
        for (let offset = 8; offset <= bytes.length - 12;) {
            const end = offset + u32(offset) + 12;
            const type = bytes.slice(offset + 4, offset + 8);
            if (end > bytes.length || !/^[A-Za-z]{4}$/.test(type)) return null;
            if (PNG_REQUIRED_CHUNKS.has(type)) {
                reduced.push(bytes.slice(offset, end));
                if (type === 'IEND') {
                    return end === bytes.length ? PNG_PREFIX + btoa(reduced.join('')) : null;
                }
            } else if (!/^[a-z]/.test(type)) {
                // Don't drop a critical chunk that changes how to read pixels.
                return null;
            }
            offset = end;
        }
    } catch {
        return null;
    }
    return null;
};

export const normalizeContactIconUpload = async (file: File): Promise<string> => {
    if (!SOURCES.has(file.type) || file.size === 0 || file.size > MAX_SOURCE_BYTES) {
        throw new Error('Choose a PNG, JPEG, or WebP image up to 1 MB.');
    }

    const source = URL.createObjectURL(file);
    try {
        const image = new Image();
        await new Promise<void>((resolve, reject) => {
            image.onload = () => resolve();
            image.onerror = () => reject(new Error('This image could not be opened.'));
            image.src = source;
        });
        const { naturalWidth: width, naturalHeight: height } = image;
        if (!width || !height || width > MAX_SOURCE_DIMENSION || height > MAX_SOURCE_DIMENSION) {
            throw new Error('Image width and height must not exceed 4096 pixels.');
        }

        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d');
        if (!context) throw new Error('This device cannot process the icon.');
        for (const dimension of [ICON_DIMENSION, 80, 64, 48, 32]) {
            const scale = Math.min(1, dimension / Math.max(width, height));
            canvas.width = Math.max(1, Math.floor(width * scale));
            canvas.height = Math.max(1, Math.floor(height * scale));
            context.drawImage(image, 0, 0, canvas.width, canvas.height);
            // Keep alpha, preserve aspect ratio, and strip original image metadata.
            const output = stripContactIconMetadata(canvas.toDataURL('image/png'));
            if (output && output.length <= MAX_CONTACT_ICON_LENGTH) return output;
        }
        throw new Error('The icon could not be converted. Try a smaller image.');
    } finally {
        URL.revokeObjectURL(source);
    }
};
