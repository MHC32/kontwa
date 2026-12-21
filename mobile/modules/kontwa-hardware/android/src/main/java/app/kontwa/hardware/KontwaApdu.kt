package app.kontwa.hardware

/** What the till and the customer's phone say to each other over NFC (ISO 7816-4): one question, one answer. */
internal object KontwaApdu {
  private val AID = byteArrayOf(0xF0.toByte()) + "KONTWA".toByteArray(Charsets.US_ASCII)
  val SELECT: ByteArray = byteArrayOf(0x00, 0xA4.toByte(), 0x04, 0x00, AID.size.toByte()) + AID + 0x00

  private val OK = byteArrayOf(0x90.toByte(), 0x00)
  val NOT_READY: ByteArray = byteArrayOf(0x69, 0x85.toByte()) // conditions not met: the Pay screen is closed

  /** Some readers leave out the last byte, the length they expect back. */
  fun isSelect(apdu: ByteArray): Boolean = apdu.contentEquals(SELECT) || apdu.contentEquals(SELECT.copyOf(SELECT.size - 1))

  fun answer(code: String): ByteArray = code.toByteArray(Charsets.US_ASCII) + OK

  /** The code in an answer, or null when the phone gave none. */
  fun codeIn(answer: ByteArray): String? {
    if (answer.size <= OK.size || !answer.copyOfRange(answer.size - OK.size, answer.size).contentEquals(OK)) return null
    return String(answer, 0, answer.size - OK.size, Charsets.US_ASCII)
  }
}
