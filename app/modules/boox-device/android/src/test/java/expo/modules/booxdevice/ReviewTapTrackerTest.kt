package expo.modules.booxdevice

import org.junit.Assert.*
import org.junit.Test

class ReviewTapTrackerTest {
  private fun tracker()=ReviewTapTracker(8f,500)
  @Test fun fingerReleaseAloneCannotSelectAnotherSample() {
    assertNull(tracker().up("g5/3",1,200,true))
  }
  @Test fun deliberateTapReviewsTheSameArea() {
    val tap=tracker();tap.down("g5/3",1,30f,40f,100,true)
    tap.move(1,32f,41f)
    assertEquals("g5/3",tap.up("g5/3",1,250,true))
    assertNull(tap.up("g5/3",1,260,true))
  }
  @Test fun penContactCancelsARestingPalmEvenWhenItsReleaseHappensAfterSaving() {
    val tap=tracker();tap.down("g5/3",1,30f,40f,100,true)
    tap.cancel() // BooxPenView.begin cancels on every physical pen contact.
    assertNull(tap.up("g5/3",1,250,true))
  }
  @Test fun contactsDuringCaptureOrInvalidModeCannotBecomeReviewTaps() {
    val tap=tracker();tap.down("g5/3",1,30f,40f,100,false)
    assertNull(tap.up("g5/3",1,200,true))
    tap.down("g5/3",1,30f,40f,300,true)
    assertNull(tap.up("g5/3",1,400,false))
  }
  @Test fun draggingOrRestingAFingerIsNotATap() {
    val tap=tracker();tap.down("g5/3",1,30f,40f,100,true)
    tap.move(1,55f,40f);tap.move(1,30f,40f)
    assertNull(tap.up("g5/3",1,200,true))
    tap.down("g5/3",1,30f,40f,300,true)
    assertNull(tap.up("g5/3",1,801,true))
  }
  @Test fun crossingIntoAnotherAreaOrChangingPointersCannotSelectIt() {
    val tap=tracker();tap.down("g5/3",1,30f,40f,100,true)
    assertNull(tap.up("g5/4",1,200,true))
    tap.down("g5/3",1,30f,40f,300,true)
    assertNull(tap.up("g5/3",2,400,true))
  }
  @Test fun multitouchAndCancelledGesturesDoNotProduceSelections() {
    val tap=tracker();tap.down("g5/3",1,30f,40f,100,true)
    tap.cancel() // ACTION_POINTER_DOWN / ACTION_CANCEL.
    assertNull(tap.up("g5/3",1,200,true))
    tap.down(null,1,30f,40f,300,true)
    assertNull(tap.up("g5/3",1,400,true))
  }
}
