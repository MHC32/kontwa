package app.kontwa.hardware

import android.nfc.cardemulation.HostApduService
import android.os.Bundle

/**
 * The customer's phone answers like a card. Only while the Pay screen gives it a code: in a pocket, or with the app closed,
 * it has nothing to say to anyone.
 */
class CustomerCardService : HostApduService() {
  override fun processCommandApdu(apdu: ByteArray, extras: Bundle?): ByteArray {
    val now = code
    if (now == null || !KontwaApdu.isSelect(apdu)) return KontwaApdu.NOT_READY
    onRead?.invoke()
    return KontwaApdu.answer(now)
  }

  override fun onDeactivated(reason: Int) = Unit

  companion object {
    // Android starts the service itself, in the app's own process: this is how the screen hands it the code.
    @Volatile var code: String? = null
    @Volatile var onRead: (() -> Unit)? = null
  }
}
