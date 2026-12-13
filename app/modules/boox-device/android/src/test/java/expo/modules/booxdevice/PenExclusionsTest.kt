package expo.modules.booxdevice

import org.junit.Assert.*
import org.junit.Test

class PenExclusionsTest {
  private data class Region(val left: Int, val top: Int, val right: Int, val bottom: Int) {
    fun contains(x: Int, y: Int) = x >= left && x < right && y >= top && y < bottom
  }
  private val margin = Region(0,0,1,1)
  private val row = (0 until 5).map { Region(30+it*100,14,130+it*100,114) }

  // RawInputReader.setExcludeRect in BOOX 1.5.4 only replaces native regions
  // when the supplied list has size > 0. This state also survives reader reopen.
  private class BooxRegions {
    private var excluded = emptyList<Region>()
    fun set(regions: List<Region>) { if (regions.isNotEmpty()) excluded = regions.toList() }
    fun accepts(x: Int, y: Int) = excluded.none { it.contains(x,y) }
  }
  private fun update(sdk: BooxRegions, regions: List<Region>) = sdk.set(penExclusionsForSdk(regions,margin))
  private fun assertRowWritable(sdk: BooxRegions) = row.forEach { assertTrue(sdk.accepts(it.left+50,it.top+50)) }

  @Test fun rowResetReplacesTheConfirmationDialogsFullBlockList() {
    val sdk=BooxRegions()
    update(sdk,row.take(3)) // Three saved a's.
    update(sdk,row) // Reset confirmation temporarily blocks every box.
    row.forEach { assertFalse(sdk.accepts(it.left+50,it.top+50)) }
    update(sdk,emptyList()) // Confirm reset: all five boxes are unused again.
    assertRowWritable(sdk)
  }

  @Test fun dismissingAMenuOnAnEmptyAlphabetRestoresEveryWritingBox() {
    val sdk=BooxRegions()
    update(sdk,emptyList());assertRowWritable(sdk)
    update(sdk,row)
    update(sdk,emptyList())
    assertRowWritable(sdk)
  }

  @Test fun clearingTheFinalSavedCellRemovesItsOldHardwareExclusion() {
    val sdk=BooxRegions()
    update(sdk,listOf(row.first()))
    assertFalse(sdk.accepts(80,64));assertTrue(sdk.accepts(180,64))
    update(sdk,emptyList())
    assertRowWritable(sdk)
  }

  @Test fun reopeningAReaderAlsoReplacesNativeRegionsRetainedFromThePreviousReader() {
    val sdk=BooxRegions()
    update(sdk,row)
    // A new TouchHelper has no local limits cache, but shares the native regions.
    sdk.set(penExclusionsForSdk(emptyList(),margin))
    assertRowWritable(sdk)
  }

  @Test fun remainingSavedCellsStayLockedAfterOtherCellsAreCleared() {
    val sdk=BooxRegions()
    update(sdk,row)
    update(sdk,listOf(row[2]))
    row.forEachIndexed { i,r -> assertEquals(i!=2,sdk.accepts(r.left+50,r.top+50)) }
  }
}
