const SIZE = 384;

/** Crops the middle of a picture to a small square, ready to save as a profile photo. */
export async function squarePhoto(file: File): Promise<string> {
    if (!file.type.startsWith('image/')) throw new Error('Choose a photo.');
    if (file.size > 25 * 1024 * 1024) throw new Error('Choose a photo under 25 MB.');
    const url = URL.createObjectURL(file);
    try {
        const image = new Image();
        image.src = url;
        await image.decode().catch(() => { throw new Error('This photo could not be opened. Try a JPG or PNG.'); });
        const side = Math.min(image.naturalWidth, image.naturalHeight);
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = SIZE;
        const context = canvas.getContext('2d');
        if (!context || !side) throw new Error('This photo could not be opened. Try a JPG or PNG.');
        context.fillStyle = '#fff';
        context.fillRect(0, 0, SIZE, SIZE);
        context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, SIZE, SIZE);
        return canvas.toDataURL('image/jpeg', .85);
    } finally { URL.revokeObjectURL(url); }
}
