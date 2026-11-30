import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { InkImage, InkStroke, InkText } from './ink';
import { PaperStyle } from './paper';
import { renderDrawingForExport } from './DrawingCanvas';
import { buildImagePdf } from './pdfWriter';

/** A4 width in points; pages keep the drawing's own proportions (its pages are √2, as A4). */
const PDF_PAGE_WIDTH = 595;

type Content = { strokes: InkStroke[]; texts: InkText[]; paper: PaperStyle; images?: InkImage[] };

/**
 * Shares the drawing through the system sheet: a PDF with one page per page
 * (a canvas is one page around what is drawn), or a PNG cropped to the ink.
 * The file is a plain copy outside the app's encryption, made at the user's request.
 */
export const shareDrawing = async (content: Content, docWidth: number, kind: 'pdf' | 'png', title: string): Promise<void> => {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const dir = `${FileSystem.cacheDirectory}share/`;
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined);
    let uri: string;
    let mimeType: string;
    if (kind === 'pdf') {
        const pages = renderDrawingForExport(content, docWidth, 'jpeg');
        const pdf = buildImagePdf(pages.map((page) => ({
            jpegBase64: page.base64,
            pixelWidth: page.width,
            pixelHeight: page.height,
            width: PDF_PAGE_WIDTH,
            height: (PDF_PAGE_WIDTH * page.docHeight) / page.docWidth,
        })));
        uri = `${dir}drawing-${stamp}.pdf`;
        mimeType = 'application/pdf';
        await FileSystem.writeAsStringAsync(uri, pdf, { encoding: FileSystem.EncodingType.Base64 });
    } else {
        const [page] = renderDrawingForExport({ ...content, paper: { ...content.paper, layout: 'canvas' } }, docWidth, 'png');
        uri = `${dir}drawing-${stamp}.png`;
        mimeType = 'image/png';
        await FileSystem.writeAsStringAsync(uri, page.base64, { encoding: FileSystem.EncodingType.Base64 });
    }
    try {
        await Sharing.shareAsync(uri, { mimeType, dialogTitle: title, UTI: kind === 'pdf' ? 'com.adobe.pdf' : 'public.png' });
    } finally {
        // The share sheet has its own copy (or the user cancelled): leave no plain file behind for long.
        setTimeout(() => { void FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined); }, 60_000);
    }
};
