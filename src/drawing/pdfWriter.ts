// A minimal PDF writer: one JPEG image filling each page. Enough to export a
// drawing as a document anyone can open or print, with no native library.
// Pure (strings in, base64 out), so it is unit-tested.

export type PdfPage = {
    /** JPEG bytes, base64. */
    jpegBase64: string;
    /** Image size in pixels. */
    pixelWidth: number;
    pixelHeight: number;
    /** Page size in points (1/72 inch). */
    width: number;
    height: number;
};

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Base64 → "binary string" (one char per byte). */
export const base64ToBinary = (base64: string): string => {
    const clean = base64.replace(/[^A-Za-z0-9+/]/g, '');
    let out = '';
    let buffer = 0;
    let bits = 0;
    for (let i = 0; i < clean.length; i += 1) {
        buffer = (buffer << 6) | B64.indexOf(clean[i]);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out += String.fromCharCode((buffer >> bits) & 0xff);
        }
    }
    return out;
};

/** "Binary string" → base64. */
export const binaryToBase64 = (binary: string): string => {
    const parts: string[] = [];
    let i = 0;
    for (; i + 2 < binary.length; i += 3) {
        const n = (binary.charCodeAt(i) << 16) | (binary.charCodeAt(i + 1) << 8) | binary.charCodeAt(i + 2);
        parts.push(B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63]);
    }
    const rest = binary.length - i;
    if (rest === 1) {
        const n = binary.charCodeAt(i) << 16;
        parts.push(`${B64[(n >> 18) & 63]}${B64[(n >> 12) & 63]}==`);
    } else if (rest === 2) {
        const n = (binary.charCodeAt(i) << 16) | (binary.charCodeAt(i + 1) << 8);
        parts.push(`${B64[(n >> 18) & 63]}${B64[(n >> 12) & 63]}${B64[(n >> 6) & 63]}=`);
    }
    return parts.join('');
};

const num = (value: number): string => (Math.round(value * 100) / 100).toString();

/** The PDF file, base64. */
export const buildImagePdf = (pages: PdfPage[]): string => {
    const chunks: string[] = [];
    let length = 0;
    const offsets: number[] = [];
    const write = (text: string) => {
        chunks.push(text);
        length += text.length;
    };
    const object = (id: number, body: string) => {
        offsets[id] = length;
        write(`${id} 0 obj\n${body}\nendobj\n`);
    };
    write('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    // 1: catalog, 2: page tree, then per page: page, contents, image.
    const pageId = (i: number) => 3 + i * 3;
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    object(2, `<< /Type /Pages /Kids [${pages.map((_p, i) => `${pageId(i)} 0 R`).join(' ')}] /Count ${pages.length} >>`);
    pages.forEach((page, i) => {
        const id = pageId(i);
        const jpeg = base64ToBinary(page.jpegBase64);
        const draw = `q ${num(page.width)} 0 0 ${num(page.height)} 0 0 cm /Im0 Do Q`;
        object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(page.width)} ${num(page.height)}] /Resources << /XObject << /Im0 ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`);
        object(id + 1, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
        object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${page.pixelWidth} /Height ${page.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n${jpeg}\nendstream`);
    });
    const count = 3 + pages.length * 3;
    const xref = length;
    write(`xref\n0 ${count}\n0000000000 65535 f \n`);
    for (let id = 1; id < count; id += 1) {
        write(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
    }
    write(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return binaryToBase64(chunks.join(''));
};
