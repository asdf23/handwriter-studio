package expo.modules.booxdevice

import org.junit.Assert.*
import org.junit.Test

class StrokePipelineTest {
  @Test fun secondStrokeIsAcceptedWhileFirstIsStillBeingJournaledOrSaved() {
    val queue=StrokePipeline<String>()
    queue.enqueue("stem","first stroke")
    assertEquals("stem",queue.nextJournal()?.id)
    assertTrue(queue.busy)
    assertTrue(queue.canCapture(false))
    queue.enqueue("crossbar","second stroke")
    assertEquals(listOf("stem","crossbar"),queue.entries.map { it.id })
    assertNull(queue.nextJournal())
    queue.journaled("stem")
    assertTrue(queue.canCapture(false))
    assertEquals("crossbar",queue.nextJournal()?.id)
    queue.journaled("crossbar")
    assertTrue(queue.canCapture(false))
    queue.acknowledgeThrough("crossbar")
    assertFalse(queue.busy)
  }
  @Test fun rapidStrokesKeepPhysicalOrderAndEachIsJournaledOnce() {
    val queue=StrokePipeline<Int>()
    repeat(100) { queue.enqueue("stroke-$it",it) }
    repeat(100) { i ->
      val entry=checkNotNull(queue.nextJournal())
      assertEquals(i,entry.value)
      assertNull(queue.nextJournal())
      queue.journaled(entry.id)
    }
    assertNull(queue.nextJournal())
    assertEquals(100,queue.entries.size)
    queue.acknowledgeThrough("stroke-99")
    assertFalse(queue.busy)
  }
  @Test fun aMergedReceiptRetiresOnlyTheSavedPrefix() {
    val queue=StrokePipeline<Int>()
    repeat(3) { queue.enqueue("s$it",it) }
    repeat(2) { queue.journaled(checkNotNull(queue.nextJournal()).id) }
    queue.acknowledgeThrough("s2") // Cannot acknowledge an unjournaled stroke.
    assertEquals(3,queue.entries.size)
    queue.acknowledgeThrough("s1")
    assertEquals(listOf("s2"),queue.entries.map { it.id })
  }
  @Test fun validationClassifiesPreviewsWithoutDiscardingUnsavedOriginals() {
    val queue=StrokePipeline<Int>()
    repeat(3) { queue.enqueue("s$it",it) }
    assertEquals(listOf("s0","s1"),queue.processThrough("s1").map { it.id })
    assertEquals(listOf(false,false,true),queue.entries.map { !it.processed })
    assertEquals(3,queue.entries.size)
    assertTrue(queue.processThrough("s1").isEmpty())
    assertTrue(queue.processThrough("unknown").isEmpty())
  }
  @Test fun actualInvalidModeStillBlocksNewInput() {
    val queue=StrokePipeline<Int>()
    assertFalse(queue.canCapture(true))
    queue.enqueue("s0",0)
    assertFalse(queue.canCapture(true))
    assertTrue(queue.canCapture(false))
  }
  @Test fun storageFailureRetainsAllStrokesAndRetryRestartsInOrder() {
    val queue=StrokePipeline<Int>()
    queue.enqueue("s0",0);queue.enqueue("s1",1)
    assertEquals("s0",queue.nextJournal()?.id)
    queue.journalFailed("s0")
    assertFalse(queue.canCapture(false));assertNull(queue.nextJournal())
    assertEquals(2,queue.entries.size)
    queue.retry()
    assertTrue(queue.canCapture(false))
    assertEquals("s0",queue.nextJournal()?.id)
    queue.journaled("s0")
    assertEquals("s1",queue.nextJournal()?.id)
    queue.journaled("s1")
    queue.acknowledgeThrough("s1");assertFalse(queue.busy)
  }
}
