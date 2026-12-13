package expo.modules.booxdevice

import com.google.gson.Strictness
import com.google.gson.stream.JsonReader
import com.google.gson.stream.JsonToken
import java.io.StringReader

internal data class ProjectMetadata(
  val id: String?, val schemaVersion: Int?, val revision: Int?,
  val activeSampleId: String?, val invalidSampleId: String?
)

/** Validate the JSON and read only the top-level store guards. Skipping the
 * handwriting avoids allocating a native object for every saved pen point. */
internal fun readProjectMetadata(text: String): ProjectMetadata {
  var id: String? = null
  var schemaVersion: Int? = null
  var revision: Int? = null
  var activeSampleId: String? = null
  var invalidSampleId: String? = null
  JsonReader(StringReader(text)).use { reader ->
    reader.strictness = Strictness.STRICT
    fun string(): String? = when (reader.peek()) {
      JsonToken.NULL -> { reader.nextNull(); null }
      JsonToken.STRING -> reader.nextString()
      else -> error("Invalid alphabet metadata")
    }
    fun integer(): Int? = when (reader.peek()) {
      JsonToken.NULL -> { reader.nextNull(); null }
      JsonToken.NUMBER -> reader.nextInt()
      else -> error("Invalid alphabet metadata")
    }
    reader.beginObject()
    while (reader.hasNext()) when (reader.nextName()) {
      "id" -> id = string()
      "schemaVersion" -> schemaVersion = integer()
      "revision" -> revision = integer()
      "activeSampleId" -> activeSampleId = string()
      "invalidSampleId" -> invalidSampleId = string()
      else -> reader.skipValue()
    }
    reader.endObject()
    check(reader.peek() == JsonToken.END_DOCUMENT) { "Unexpected data after alphabet project" }
  }
  return ProjectMetadata(id, schemaVersion, revision, activeSampleId, invalidSampleId)
}
