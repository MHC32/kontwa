package app.kontwa.hardware

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.nfc.NfcAdapter
import android.nfc.cardemulation.CardEmulation
import androidx.core.content.ContextCompat
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

private class BluetoothOffException : CodedException("BLUETOOTH_OFF", "Bluetooth is off", null)
private class PrinterUnreachableException(cause: Throwable) : CodedException("PRINTER_UNREACHABLE", "The printer does not answer", cause)

/** What a till and a customer's phone need and React Native has not: the receipt printer, the card reader and the phone as a card. */
class KontwaHardwareModule : Module() {
  private val context: Context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private val printer = ReceiptPrinter()
  private val oneAtATime = Mutex()
  private var reading = false
  private var cardCode: String? = null
  private val reader = TagReader { sendEvent("onTap", mapOf("kind" to it.kind, "value" to it.value)) }

  @SuppressLint("MissingPermission")
  private val printerLeft = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      @Suppress("DEPRECATION")
      val device = intent.getParcelableExtra<BluetoothDevice>(BluetoothDevice.EXTRA_DEVICE)
      if (device == null || device.address != printer.connectedTo) return
      printer.close()
      sendEvent("onPrinter", mapOf("connected" to false))
    }
  }

  private fun bluetooth(): BluetoothAdapter {
    val adapter = context.getSystemService(BluetoothManager::class.java)?.adapter
    if (adapter?.isEnabled != true) throw BluetoothOffException()
    return adapter
  }

  @SuppressLint("MissingPermission")
  private fun paired() = bluetooth().bondedDevices.map { mapOf("address" to it.address, "name" to (it.name ?: it.address)) }

  private suspend fun <T> withPrinter(work: (BluetoothAdapter) -> T): T =
    oneAtATime.withLock {
      withContext(Dispatchers.IO) {
        try {
          work(bluetooth()).also { sendEvent("onPrinter", mapOf("connected" to true)) }
        } catch (error: IOException) {
          sendEvent("onPrinter", mapOf("connected" to false))
          throw PrinterUnreachableException(error)
        }
      }
    }

  override fun definition() = ModuleDefinition {
    Name("KontwaHardware")
    Events("onTap", "onRead", "onPrinter")

    OnCreate {
      ContextCompat.registerReceiver(
        context,
        printerLeft,
        IntentFilter(BluetoothDevice.ACTION_ACL_DISCONNECTED),
        ContextCompat.RECEIVER_EXPORTED, // sent by the system
      )
    }
    OnDestroy {
      runCatching { context.unregisterReceiver(printerLeft) }
      printer.close()
      CustomerCardService.code = null
      CustomerCardService.onRead = null
    }

    // The printer is paired in Android's own settings: the list only holds what the person chose there.
    Function("pairedDevices") { paired() }
    Function("connectedPrinter") { printer.connectedTo }
    AsyncFunction("connectPrinter") Coroutine { address: String -> withPrinter { printer.connect(it, address) } }
    AsyncFunction("print") Coroutine { address: String, data: ByteArray -> withPrinter { printer.print(it, address, data) } }
    AsyncFunction("forgetPrinter") Coroutine { -> oneAtATime.withLock { printer.close() } }
    AsyncFunction("rasterImage") Coroutine { url: String, width: Int -> withContext(Dispatchers.IO) { Raster.fromUrl(url, width) } }

    Function("nfcState") {
      when (NfcAdapter.getDefaultAdapter(context)?.isEnabled) {
        null -> "none"
        false -> "off"
        true -> "on"
      }
    }
    Function("canBeCard") { context.packageManager.hasSystemFeature(PackageManager.FEATURE_NFC_HOST_CARD_EMULATION) }
    Function("startReading") {
      reading = true
      appContext.currentActivity?.let { reader.start(it) }
    }
    Function("stopReading") {
      reading = false
      appContext.currentActivity?.let { reader.stop(it) }
    }

    // Null closes the shop: the phone stops answering.
    Function("beCard") { code: String? ->
      cardCode = code
      CustomerCardService.code = code
      CustomerCardService.onRead = if (code == null) null else ({ sendEvent("onRead") })
      preferUs(code != null)
    }

    OnActivityEntersForeground {
      if (reading) appContext.currentActivity?.let { reader.start(it) }
      CustomerCardService.code = cardCode
      if (cardCode != null) preferUs(true)
    }
    OnActivityEntersBackground {
      if (reading) appContext.currentActivity?.let { reader.stop(it) }
      CustomerCardService.code = null // the screen is no longer in front of its owner
    }
  }

  /** While the Pay screen is open, this app answers first, whatever wallet the phone uses the rest of the time. */
  private fun preferUs(on: Boolean) {
    val activity = appContext.currentActivity ?: return
    val adapter = NfcAdapter.getDefaultAdapter(context) ?: return
    if (!context.packageManager.hasSystemFeature(PackageManager.FEATURE_NFC_HOST_CARD_EMULATION)) return
    val cards = CardEmulation.getInstance(adapter)
    activity.runOnUiThread {
      // Android refuses when the screen is not in front: the next return to it asks again.
      runCatching { if (on) cards.setPreferredService(activity, ComponentName(context, CustomerCardService::class.java)) else cards.unsetPreferredService(activity) }
    }
  }
}
