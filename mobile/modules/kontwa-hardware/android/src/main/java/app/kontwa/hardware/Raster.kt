package app.kontwa.hardware

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import java.net.URL

/** A shop's logo as thermal paper can show it: black dots or nothing. */
internal object Raster {
  /** The ESC/POS command "GS v 0" for the image at this address, at most `width` dots wide and as many high. */
  fun fromUrl(url: String, width: Int): ByteArray {
    val bytes = URL(url).openConnection().apply {
      connectTimeout = 4000
      readTimeout = 4000
    }.getInputStream().use { it.readBytes() }
    val image = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: throw IllegalArgumentException("Not an image")
    val scale = minOf(width.toFloat() / image.width, width.toFloat() / image.height)
    val columns = (image.width * scale).toInt().coerceAtLeast(8) / 8 * 8 // whole bytes
    val rows = (image.height * scale).toInt().coerceAtLeast(1)
    // On white: a transparent logo would come out as a black square.
    val page = Bitmap.createBitmap(columns, rows, Bitmap.Config.ARGB_8888)
    Canvas(page).apply {
      drawColor(Color.WHITE)
      drawBitmap(Bitmap.createScaledBitmap(image, columns, rows, true), 0f, 0f, null)
    }
    return command(page)
  }

  private fun command(page: Bitmap): ByteArray {
    val columns = page.width
    val rows = page.height
    val pixels = IntArray(columns * rows).also { page.getPixels(it, 0, columns, 0, 0, columns, rows) }
    val light = FloatArray(pixels.size) { 0.299f * Color.red(pixels[it]) + 0.587f * Color.green(pixels[it]) + 0.114f * Color.blue(pixels[it]) }
    val dots = ByteArray(columns / 8 * rows)
    // Floyd-Steinberg: what a dot gets wrong is passed on to its neighbours, so greys become more or fewer dots.
    for (y in 0 until rows) for (x in 0 until columns) {
      val at = y * columns + x
      val black = light[at] < 128
      if (black) dots[at / 8] = (dots[at / 8].toInt() or (0x80 shr (x % 8))).toByte()
      val error = light[at] - if (black) 0f else 255f
      if (x + 1 < columns) light[at + 1] += error * 7 / 16
      if (y + 1 < rows) {
        if (x > 0) light[at + columns - 1] += error * 3 / 16
        light[at + columns] += error * 5 / 16
        if (x + 1 < columns) light[at + columns + 1] += error / 16
      }
    }
    val wide = columns / 8
    val head = byteArrayOf(0x1D, 0x76, 0x30, 0, (wide and 0xFF).toByte(), (wide shr 8).toByte(), (rows and 0xFF).toByte(), (rows shr 8).toByte())
    return head + dots
  }
}
