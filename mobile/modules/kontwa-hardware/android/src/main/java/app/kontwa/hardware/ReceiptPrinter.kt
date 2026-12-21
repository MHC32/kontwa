package app.kontwa.hardware

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothSocket
import java.io.IOException
import java.util.UUID

/**
 * A thermal printer over classic Bluetooth: a serial line (SPP), as on the PT-210. The line stays open between two receipts,
 * because opening it takes a second or two that a queue notices. Not safe for two threads: the module calls it one at a time.
 */
@SuppressLint("MissingPermission") // asked by the screen before anything here is called (src/lib/printer.ts)
internal class ReceiptPrinter {
  private var socket: BluetoothSocket? = null
  private var address: String? = null

  val connectedTo: String? get() = address.takeIf { socket?.isConnected == true }

  fun connect(adapter: BluetoothAdapter, to: String) {
    if (connectedTo == to) return
    close()
    val opened = adapter.getRemoteDevice(to).createRfcommSocketToServiceRecord(SERIAL_PORT)
    try {
      opened.connect()
    } catch (error: IOException) {
      runCatching { opened.close() }
      throw error
    }
    socket = opened
    address = to
  }

  /** A printer switched off since the last receipt only shows when writing: then once more, on a new line. */
  fun print(adapter: BluetoothAdapter, to: String, data: ByteArray) {
    val wasOpen = connectedTo == to
    connect(adapter, to)
    try {
      write(data)
    } catch (error: IOException) {
      close()
      if (!wasOpen) throw error
      connect(adapter, to)
      write(data)
    }
  }

  private fun write(data: ByteArray) {
    val out = socket?.outputStream ?: throw IOException("Printer not connected")
    // These printers have a small memory and never say that it is full: too fast, and an image comes out broken.
    for (start in data.indices step CHUNK) {
      out.write(data, start, minOf(CHUNK, data.size - start))
      out.flush()
      Thread.sleep(PAUSE_MS)
    }
  }

  fun close() {
    runCatching { socket?.close() }
    socket = null
    address = null
  }

  private companion object {
    val SERIAL_PORT: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")

    // To slow down if a printer skips lines on a logo: about 12 kB a second, faster than the paper moves.
    const val CHUNK = 256
    const val PAUSE_MS = 20L
  }
}
