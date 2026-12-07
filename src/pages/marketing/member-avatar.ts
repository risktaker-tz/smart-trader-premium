const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
const MAX_JPEG_BYTES = 8 * 1024;

export const normalizeMemberAvatar = async (file: File): Promise<string> => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > MAX_SOURCE_BYTES || !file.size) {
        throw new Error('Choose a JPG, PNG, or WebP photo under 2 MB.');
    }
    const url = URL.createObjectURL(file);
    try {
        const image = new Image();
        image.src = url;
        await image.decode();
        const side = Math.min(image.naturalWidth, image.naturalHeight);
        if (!side || image.naturalWidth * image.naturalHeight > 16000000) throw new Error('Choose a smaller photo.');
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 128;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Could not prepare this photo.');
        context.fillStyle = '#26211b';
        context.fillRect(0, 0, 128, 128);
        context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, 128, 128);
        for (const quality of [0.8, 0.65, 0.5, 0.35]) {
            const result = canvas.toDataURL('image/jpeg', quality);
            if (result.startsWith('data:image/jpeg;base64,') && result.length <= 23 + Math.ceil(MAX_JPEG_BYTES / 3) * 4) return result;
        }
        throw new Error('This photo could not be compressed. Try a simpler image.');
    } finally {
        URL.revokeObjectURL(url);
    }
};
