import { MAX_CONTACT_ICON_LENGTH } from '@/components/premium/PremiumContactIcon';

const SOURCES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_SOURCE_BYTES = 1024 * 1024;
const MAX_SOURCE_DIMENSION = 4096;
const ICON_DIMENSION = 96;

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
            const output = canvas.toDataURL('image/png');
            if (output.startsWith('data:image/png;base64,') && output.length <= MAX_CONTACT_ICON_LENGTH) return output;
        }
        throw new Error('The icon could not be converted. Try a smaller image.');
    } finally {
        URL.revokeObjectURL(source);
    }
};
