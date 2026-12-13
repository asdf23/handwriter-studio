package expo.modules.booxdevice

import org.junit.Assert.*
import org.junit.Test

class ProjectMetadataTest {
  @Test fun onlyTopLevelFieldsAreUsedRegardlessOfOrderAndEscaping() {
    val text = """{"groups":[{"id":"wrong","revision":999,"activeSampleId":"nested"}],"revision":47,"id":"筆者 \"Alice\" 🖋","invalidSampleId":null,"schemaVersion":1,"activeSampleId":"g0/4"}"""
    assertEquals(ProjectMetadata("筆者 \"Alice\" 🖋", 1, 47, "g0/4", null), readProjectMetadata(text))
  }

  @Test fun missingFieldsRemainMissingAndCannotPassIdentityOrRevisionGuards() {
    assertEquals(ProjectMetadata(null, null, null, null, null), readProjectMetadata("{}"))
    assertEquals("g0/2", readProjectMetadata("""{"invalidSampleId":"g0/2"}""").invalidSampleId)
  }

  @Test fun largeHandwritingIsSkippedWithoutBuildingAPointObjectGraph() {
    val point = """{"x":20.123,"y":80.456,"pressure":0.7,"time":123456}"""
    val text = """{"groups":[{"points":[""" + ("$point,").repeat(400_000) + point + """ ]}],"id":"large","schemaVersion":1,"revision":500,"activeSampleId":null,"invalidSampleId":null}"""
    assertTrue(text.length > 20 * 1024 * 1024)
    assertEquals(ProjectMetadata("large", 1, 500, null, null), readProjectMetadata(text))
  }

  @Test fun malformedOrTruncatedHandwritingDoesNotPassTheStoreGuards() {
    for (text in listOf(
      """{"id":"valid","schemaVersion":1,"groups":[""",
      """{"id":"valid","schemaVersion":1,"groups":[1,]}""",
      """{"id":"valid","schemaVersion":1} {}""",
      """{"id":"valid","schemaVersion":1,"groups":[NaN]}""",
      """{"id":"valid","schemaVersion":1,"groups":["unterminated]}""",
      """{"id":[],"schemaVersion":1}""",
      "[]"
    )) {
      try { readProjectMetadata(text); fail("Invalid JSON must fail: $text") }
      catch (expected: Exception) { /* The transaction must not start. */ }
    }
  }
}
