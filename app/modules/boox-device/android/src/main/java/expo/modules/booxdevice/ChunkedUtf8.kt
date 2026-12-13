package expo.modules.booxdevice

import java.io.ByteArrayOutputStream

/** Keep each SQLite result below CursorWindow's row limit, then decode once. */
internal fun readChunkedUtf8(byteLength: Long, read: (offset: Long, count: Int) -> ByteArray): String {
  require(byteLength in 0..Int.MAX_VALUE.toLong()) { "Alphabet data exceeds the supported size" }
  val chunkSize = 64 * 1024
  val output = ByteArrayOutputStream(minOf(byteLength, chunkSize.toLong()).toInt())
  var offset = 0L
  while (offset < byteLength) {
    val count = minOf(chunkSize.toLong(), byteLength - offset).toInt()
    val bytes = read(offset, count)
    check(bytes.size == count) { "Alphabet data could not be read completely" }
    output.write(bytes)
    offset += bytes.size
  }
  // A multibyte character can cross a chunk boundary. Decode the combined
  // bytes, never each individual SQLite substring.
  return output.toString(Charsets.UTF_8.name())
}
