package expo.modules.booxdevice

import org.junit.Assert.*
import org.junit.Test

class InkRefreshGateTest {
  @Test fun ordinaryPenLiftsDoNotPauseHardwareInk() {
    val gate=InkRefreshGate()
    repeat(100) { assertFalse(gate.pending);assertNull(gate.frameDrawn());assertFalse(gate.release(false)) }
  }
  @Test fun undoCannotRestoreHardwareBeforeTheCleanFrameIsCommitted() {
    val gate=InkRefreshGate();gate.request()
    assertFalse(gate.release(false)) // An animation callback before onDraw.
    val ticket=checkNotNull(gate.frameDrawn())
    assertFalse(gate.release(false)) // onDraw alone is not a committed frame.
    assertTrue(gate.frameCommitted(ticket));assertTrue(gate.release(false));assertFalse(gate.pending)
  }
  @Test fun anotherUndoRetiresTheOlderFrameCallback() {
    val gate=InkRefreshGate();gate.request();val old=checkNotNull(gate.frameDrawn())
    gate.request();assertFalse(gate.frameCommitted(old));assertFalse(gate.release(false))
    val latest=checkNotNull(gate.frameDrawn());assertTrue(gate.frameCommitted(latest));assertTrue(gate.release(false))
  }
  @Test fun renderRestorationWaitsForThePhysicalStrokeWithoutBlockingItsInput() {
    val gate=InkRefreshGate();val input=StrokePipeline<String>()
    gate.request();gate.frameCommitted(checkNotNull(gate.frameDrawn()))
    assertFalse(gate.release(true));assertTrue(input.canCapture(false))
    input.enqueue("next-letter","original points")
    assertTrue(input.canCapture(false));assertTrue(gate.release(false))
    assertEquals("original points",input.entries.single().value)
  }
  @Test fun aStrokeFinishedDuringCleanupRequiresItsOwnCompleteFrame() {
    val gate=InkRefreshGate();gate.request();val before=checkNotNull(gate.frameDrawn())
    gate.frameCommitted(before);gate.request() // Pen up adds the completed stroke.
    assertFalse(gate.release(false));assertFalse(gate.frameCommitted(before))
    assertTrue(gate.frameCommitted(checkNotNull(gate.frameDrawn())));assertTrue(gate.release(false))
  }
  @Test fun extraDrawsAndDuplicateCommitsDoNotCreateARefreshLoop() {
    val gate=InkRefreshGate();gate.request();val ticket=checkNotNull(gate.frameDrawn())
    assertNull(gate.frameDrawn());assertTrue(gate.frameCommitted(ticket));assertTrue(gate.release(false))
    assertFalse(gate.frameCommitted(ticket));assertFalse(gate.release(false));assertNull(gate.frameDrawn())
  }
  @Test fun aDetachedSurfaceCanReplaceAnUncommittedCleanupFrame() {
    val gate=InkRefreshGate();gate.request();val detached=checkNotNull(gate.frameDrawn())
    gate.request() // stopCapture retires callbacks from the old surface.
    val resumed=checkNotNull(gate.frameDrawn())
    assertFalse(gate.frameCommitted(detached));assertFalse(gate.release(false))
    assertTrue(gate.frameCommitted(resumed));assertTrue(gate.release(false))
  }
}
