package expo.modules.booxdevice

/** Main-thread FIFO. Storage and JS acknowledgements never gate normal input. */
internal class StrokePipeline<T> {
  data class Entry<T>(val id: String, val value: T, var journaled: Boolean = false, var processed: Boolean = false)
  private val pending = linkedMapOf<String, Entry<T>>()
  private var inFlight: String? = null
  private var failed = false
  val busy get() = pending.isNotEmpty()
  val entries get() = pending.values.toList()
  fun canCapture(blocked: Boolean) = !blocked && !failed

  fun enqueue(id: String, value: T) { check(id !in pending); pending[id] = Entry(id, value) }
  fun nextJournal(): Entry<T>? {
    if (inFlight != null || failed) return null
    return pending.values.firstOrNull { !it.journaled }?.also { inFlight = it.id }
  }
  fun journaled(id: String): Entry<T> {
    check(inFlight == id)
    val entry = checkNotNull(pending[id]); entry.journaled = true; inFlight = null
    return entry
  }
  fun journalFailed(id: String) { check(inFlight == id); inFlight = null; failed = true }
  fun retry() { failed = false }

  // React may batch receipts, so the most recent saved ID acknowledges a prefix.
  fun acknowledgeThrough(id: String) {
    if (id !in pending) return
    val ids = pending.keys.takeWhile { it != id } + id
    if (ids.any { pending[it]?.journaled != true }) return
    ids.forEach { pending.remove(it) }
  }
  fun processThrough(id: String): List<Entry<T>> {
    if (id !in pending) return emptyList()
    val result = mutableListOf<Entry<T>>()
    for (entry in pending.values) {
      if (!entry.processed) { entry.processed = true; result.add(entry) }
      if (entry.id == id) break
    }
    return result
  }
}
