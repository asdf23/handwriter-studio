package expo.modules.booxdevice

import kotlin.math.hypot

/** A review selection requires a short, stationary, single-finger contact. */
internal class ReviewTapTracker(private val slop: Float, private val timeoutMillis: Long) {
  private data class Contact(val areaId: String, val pointer: Int, val x: Float, val y: Float, val time: Long)
  private var contact: Contact? = null
  fun down(areaId: String?, pointer: Int, x: Float, y: Float, time: Long, available: Boolean) {
    contact=if(available&&areaId!=null) Contact(areaId,pointer,x,y,time) else null
  }
  fun move(pointer: Int, x: Float, y: Float) {
    val c=contact ?: return
    if(c.pointer!=pointer || hypot(x-c.x,y-c.y)>slop) cancel()
  }
  fun up(areaId: String?, pointer: Int, time: Long, available: Boolean): String? {
    val c=contact; contact=null
    return c?.areaId?.takeIf { available && it==areaId && pointer==c.pointer && time-c.time in 0..timeoutMillis }
  }
  fun cancel() { contact=null }
}
