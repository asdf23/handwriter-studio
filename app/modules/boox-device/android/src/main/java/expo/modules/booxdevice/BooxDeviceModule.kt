package expo.modules.booxdevice

import android.os.Build
import android.net.Uri
import android.provider.DocumentsContract
import android.util.Log
import expo.modules.kotlin.Promise
import expo.modules.kotlin.activityresult.AppContextActivityResultLauncher
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.lsposed.hiddenapibypass.HiddenApiBypass
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext

internal val isBoox = listOf(Build.MANUFACTURER, Build.BRAND).any {
  it.contains("onyx", ignoreCase = true) || it.contains("boox", ignoreCase = true)
}
private val onyxDisplayAccess by lazy {
  Build.VERSION.SDK_INT < Build.VERSION_CODES.P || HiddenApiBypass.addHiddenApiExemptions(
    "Landroid/onyx/ViewUpdateHelper;", "Landroid/onyx/hardware/DeviceController;",
    "Landroid/view/View;->invalidate(I)V", "Landroid/view/View;->invalidate(IIIII)V", "Landroid/view/View;->postInvalidate(I)V",
    "Landroid/view/View;->refreshScreen(I)V", "Landroid/view/View;->refreshScreen(IIIII)V"
  )
}
internal fun prepareOnyxDisplay() {
  if (!onyxDisplayAccess) Log.w("Handwriter", "Could not enable Onyx display interfaces")
}
class BooxDeviceModule : Module() {
  private val store get() = AlphabetStore.get(checkNotNull(appContext.reactContext))
  private lateinit var saveAlphabet: AppContextActivityResultLauncher<String, Uri?>
  private val exportMutex = Mutex()
  override fun definition() = ModuleDefinition {
    Name("BooxDevice")
    RegisterActivityContracts { saveAlphabet = registerForActivityResult(SaveAlphabetContract()) }
    Function("getDeviceInfo") { mapOf("isBoox" to isBoox, "model" to Build.MODEL) }
    AsyncFunction("loadLibrary") { promise: Promise ->
      store.load { result -> result.onSuccess { promise.resolve(it) }.onFailure {
        Log.e("Handwriter", "Could not load alphabet library", it)
        val message = if (it is OutOfMemoryError) "The app ran out of memory opening your alphabets. Your saved work is still stored on this device."
          else "Could not read alphabet projects."
        promise.reject("READ_FAILED", message, it)
      } }
    }
    AsyncFunction("saveProject") { id: String, data: String, handledIds: List<String>, selected: Boolean, promise: Promise ->
      store.save(id, data, handledIds, selected) { result -> result.onSuccess { promise.resolve(null) }.onFailure { promise.reject("SAVE_FAILED", "Could not save this alphabet. Your session is still open.", it) } }
    }
    AsyncFunction("selectProject") { id: String, promise: Promise ->
      store.select(id) { result -> result.onSuccess { promise.resolve(null) }.onFailure { promise.reject("SELECT_FAILED", "Could not save the selected alphabet.", it) } }
    }
    AsyncFunction("readExportSnapshot") { id: String, revision: Int, promise: Promise ->
      store.exportSnapshot(id, revision) { result -> result.onSuccess { promise.resolve(it) }
        .onFailure { promise.reject("EXPORT_NOT_READY", it.message ?: "The saved alphabet is not ready to export.", it) } }
    }
    AsyncFunction("saveAlphabetFile") Coroutine { name: String, text: String ->
      check(exportMutex.tryLock()) { "An alphabet export is already open" }
      try {
        val uri = saveAlphabet.launch(name) ?: return@Coroutine false
        val resolver = checkNotNull(appContext.reactContext).contentResolver
        withContext(Dispatchers.IO) {
          try {
            checkNotNull(resolver.openOutputStream(uri, "wt")) { "Could not open the alphabet file" }
              .bufferedWriter(Charsets.UTF_8).use { it.write(text) }
          } catch (error: Exception) {
            // ACTION_CREATE_DOCUMENT creates a new file. Remove an incomplete
            // copy if the provider allows it; never touch the saved project.
            runCatching { DocumentsContract.deleteDocument(resolver, uri) }
            throw IllegalStateException("Could not save the alphabet file. Try another location.", error)
          }
        }
        true
      } finally { exportMutex.unlock() }
    }
    View(BooxPenView::class) {
      Events("onPenStatus", "onStroke", "onPenActivity", "onSelect")
      Prop("scene") { view: BooxPenView, value: String -> view.setScene(value) }
      Prop("retryCount") { view: BooxPenView, value: Int -> view.retryJournal(value) }
    }
  }
}
