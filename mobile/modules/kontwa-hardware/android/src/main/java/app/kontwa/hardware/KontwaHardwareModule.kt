package app.kontwa.hardware

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.nfc.NfcAdapter
import android.nfc.cardemulation.CardEmulation
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** What a till and a customer's phone need and React Native has not: the card reader and the phone as a card. The receipt printer is expo-escpos-printer. */
class KontwaHardwareModule : Module() {
  private val context: Context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private var reading = false
  private var cardCode: String? = null
  private val reader = TagReader { sendEvent("onTap", mapOf("kind" to it.kind, "value" to it.value)) }

  override fun definition() = ModuleDefinition {
    Name("KontwaHardware")
    Events("onTap", "onRead")

    OnDestroy {
      CustomerCardService.code = null
      CustomerCardService.onRead = null
    }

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
