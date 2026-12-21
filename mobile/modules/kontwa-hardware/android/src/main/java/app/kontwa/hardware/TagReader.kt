package app.kontwa.hardware

import android.app.Activity
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.nfc.tech.IsoDep
import android.nfc.tech.Ndef
import android.os.Bundle
import java.io.IOException

/** What was held against the till: a shop card, a customer's phone, or something that is not ours. */
internal data class Tap(val kind: String, val value: String?)

/** Reads both. Android's own "new tag" screens stay away; its beep stays, so both people hear that the card was seen. */
internal class TagReader(private val onTap: (Tap) -> Unit) {
  fun start(activity: Activity) {
    val options = Bundle().apply { putInt(NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY, 250) }
    NfcAdapter.getDefaultAdapter(activity)?.enableReaderMode(
      activity,
      { tag -> onTap(read(tag)) },
      NfcAdapter.FLAG_READER_NFC_A or NfcAdapter.FLAG_READER_NFC_B,
      options,
    )
  }

  fun stop(activity: Activity) {
    NfcAdapter.getDefaultAdapter(activity)?.disableReaderMode(activity)
  }

  private fun read(tag: Tag): Tap =
    try {
      cardToken(tag)?.let { Tap("card", it) } ?: phoneCode(tag)?.let { Tap("phone", it) } ?: Tap("unknown", null)
    } catch (_: IOException) {
      Tap("moved", null) // taken away too soon
    }

  /** The record written by the back-office (back-office/src/cards/reader.ts). Android has already read it when the tag is found. */
  private fun cardToken(tag: Tag): String? {
    val message = Ndef.get(tag)?.cachedNdefMessage ?: return null
    val ours = message.records.firstOrNull { it.toMimeType() == CARD_TYPE } ?: return null
    return String(ours.payload, Charsets.UTF_8)
  }

  private fun phoneCode(tag: Tag): String? {
    val phone = IsoDep.get(tag) ?: return null
    return phone.use {
      it.connect()
      it.timeout = 1000
      KontwaApdu.codeIn(it.transceive(KontwaApdu.SELECT))
    }
  }

  private companion object {
    const val CARD_TYPE = "application/vnd.kontwa.card"
  }
}
