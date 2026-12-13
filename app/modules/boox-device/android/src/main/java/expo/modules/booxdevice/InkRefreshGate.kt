package expo.modules.booxdevice

/** Coordinates hardware ink with a committed clean UI frame; never gates input. */
internal class InkRefreshGate {
  private var generation = 0L
  private var submitted: Long? = null
  private var committed: Long? = null
  var pending = false
    private set

  fun request() { generation++; pending = true; committed = null }
  fun frameDrawn(): Long? {
    if (!pending || submitted == generation) return null
    submitted = generation
    return generation
  }
  fun frameCommitted(ticket: Long): Boolean {
    if (!pending || ticket != generation || ticket != submitted) return false
    committed = ticket
    return true
  }
  fun ready(penDown: Boolean) = pending && committed == generation && !penDown
  fun release(penDown: Boolean): Boolean {
    if (!ready(penDown)) return false
    pending = false; submitted = null; committed = null
    return true
  }
}
