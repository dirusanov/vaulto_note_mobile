package expo.modules.inkinput

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import java.io.File
import java.io.FileOutputStream

/**
 * Renders the pages of a PDF to JPEG files in the cache, for placing them on a
 * drawing to write over. Uses the platform's PdfRenderer (no library).
 */
object PdfPages {
  /**
   * Up to `maxPages` pages, each `width` pixels wide, as
   * [{ uri, width, height }]; `total` pages in the file is reported too.
   */
  fun render(context: Context, source: String, width: Int, maxPages: Int, quality: Int): Map<String, Any> {
    val uri = Uri.parse(if (source.startsWith("/")) "file://$source" else source)
    val descriptor: ParcelFileDescriptor = context.contentResolver.openFileDescriptor(uri, "r")
      ?: throw IllegalArgumentException("Cannot open the PDF")
    val dir = File(context.cacheDir, "pdf-pages").apply { mkdirs() }
    val stamp = System.currentTimeMillis()
    descriptor.use { fd ->
      PdfRenderer(fd).use { renderer ->
        val pages = ArrayList<Map<String, Any>>()
        val count = minOf(renderer.pageCount, maxPages)
        for (index in 0 until count) {
          renderer.openPage(index).use { page ->
            val height = maxOf(1, Math.round(width.toFloat() * page.height / page.width))
            val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            // Pages are transparent where nothing is printed: paper is white.
            bitmap.eraseColor(Color.WHITE)
            page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
            val file = File(dir, "page-$stamp-$index.jpg")
            FileOutputStream(file).use { out -> bitmap.compress(Bitmap.CompressFormat.JPEG, quality, out) }
            bitmap.recycle()
            pages.add(mapOf("uri" to Uri.fromFile(file).toString(), "width" to width, "height" to height))
          }
        }
        return mapOf("pages" to pages, "total" to renderer.pageCount)
      }
    }
  }
}
