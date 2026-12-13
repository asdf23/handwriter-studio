package expo.modules.booxdevice

import org.junit.Assert.*
import org.junit.Test

class ChunkedUtf8Test {
  @Test fun aLargeAlphabetLoadsWithEveryDatabaseReadBelowTheRowLimit() {
    val json = "{\"strokes\":[" + List(100_000) { "{\"x\":20.123,\"y\":80.456,\"pressure\":0.7,\"time\":123456}" }.joinToString(",") + "]}"
    val bytes = json.toByteArray(Charsets.UTF_8)
    assertTrue(bytes.size > 2 * 1024 * 1024)
    var reads = 0
    val restored = readChunkedUtf8(bytes.size.toLong()) { offset, count ->
      assertTrue(count in 1..65_536); reads++
      bytes.copyOfRange(offset.toInt(), offset.toInt() + count)
    }
    assertEquals(json, restored); assertTrue(reads > 1)
  }
  @Test fun japaneseAndSupplementaryCharactersSurviveByteBoundaries() {
    val text = "a".repeat(65_535) + "筆🖋者" + "b".repeat(65_530) + "あいうえお"
    val bytes = text.toByteArray(Charsets.UTF_8)
    assertEquals(text, readChunkedUtf8(bytes.size.toLong()) { offset, count ->
      bytes.copyOfRange(offset.toInt(), offset.toInt() + count)
    })
  }
  @Test fun anExactChunkAndItsFinalByteArePreserved() {
    for (length in listOf(65_536, 65_537)) {
      val text = "a".repeat(length - 1) + "z"
      val bytes = text.toByteArray(Charsets.UTF_8)
      assertEquals(text, readChunkedUtf8(bytes.size.toLong()) { offset, count ->
        bytes.copyOfRange(offset.toInt(), offset.toInt() + count)
      })
    }
  }
  @Test fun emptyDataDoesNotRequestAChunk() {
    assertEquals("", readChunkedUtf8(0) { _, _ -> fail("No data to read"); byteArrayOf() })
  }
  @Test fun anIncompleteChunkFailsInsteadOfReturningPartialHandwriting() {
    assertThrows(IllegalStateException::class.java) { readChunkedUtf8(100) { _, _ -> ByteArray(99) } }
  }
  @Test fun impossibleLengthsFailBeforeReadingOrAllocatingThePayload() {
    for (length in listOf(-1L, Int.MAX_VALUE.toLong() + 1)) {
      assertThrows(IllegalArgumentException::class.java) { readChunkedUtf8(length) { _, _ -> fail("Invalid length"); byteArrayOf() } }
    }
  }
}
