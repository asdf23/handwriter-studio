package expo.modules.booxdevice

/**
 * BOOX 1.5.4 ignores an empty exclusion list instead of clearing its previous
 * native/panel regions. Replace it with a real, nonempty region in the paper's
 * unused margin so clearing the final locked cell also replaces the old list.
 */
internal fun <T> penExclusionsForSdk(excluded: List<T>, unusedMargin: T): List<T> =
  excluded.ifEmpty { listOf(unusedMargin) }
