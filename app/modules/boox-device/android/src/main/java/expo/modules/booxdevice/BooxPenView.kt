package expo.modules.booxdevice

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.hardware.display.DisplayManager
import android.os.Handler
import android.os.Looper
import android.os.Build
import android.util.Log
import android.view.MotionEvent
import android.view.Display
import android.view.View
import android.view.ViewConfiguration
import com.onyx.android.sdk.api.device.epd.EpdController
import com.onyx.android.sdk.api.device.epd.UpdateMode
import com.onyx.android.sdk.data.note.TouchPoint
import com.onyx.android.sdk.pen.RawInputCallback
import com.onyx.android.sdk.pen.TouchHelper
import com.onyx.android.sdk.pen.data.TouchPointList
import com.onyx.android.sdk.rx.RxBaseAction
import com.onyx.android.sdk.utils.ResManager
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

private data class PenPoint(val x: Float, val y: Float, val pressure: Float, val time: Long)

// The TouchHelper setup, hidden display access, callback-session guard, and
// display/focus lifecycle are adapted from WritableCalendar's BooxPenView.
class BooxPenView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onPenStatus by EventDispatcher()
  private val onStroke by EventDispatcher()
  private val onPenActivity by EventDispatcher()
  private val onSelect by EventDispatcher()
  private val density = resources.displayMetrics.density
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND }
  private var scene = JSONObject()
  private var deferredScene: String? = null
  private var helper: TouchHelper? = null
  private var session = 0
  private var drawing = false
  private var originSeen = false
  private var penAllowed = false
  private var owner: JSONObject? = null
  private var strokeScene: JSONObject? = null
  private val points = mutableListOf<PenPoint>()
  private var batch: List<PenPoint>? = null
  private val pending = StrokePipeline<JSONObject>()
  private val mainHandler = Handler(Looper.getMainLooper())
  private val inkRefresh = InkRefreshGate()
  private var refreshBounds: Rect? = null
  private val restoreRendering = Runnable { finishInkRefresh() }
  private var limitsKey: String? = null
  private var inputEnabled: Boolean? = null
  private var renderEnabled: Boolean? = null
  private var lastActivity = false
  private var pendingLayout = false
  private val reviewTap = ReviewTapTracker(ViewConfiguration.get(context).scaledTouchSlop.toFloat(),ViewConfiguration.getLongPressTimeout().toLong())
  private var journalFailure: String? = null
  private var retryCount = 0
  private var pointerId = MotionEvent.INVALID_POINTER_ID
  private var lastRotation: Int? = null
  private val store by lazy { AlphabetStore.get(context) }
  private val displayManager = context.getSystemService(DisplayManager::class.java)
  private val capture = Runnable { startCapture() }
  private val displayListener = object : DisplayManager.DisplayListener {
    override fun onDisplayAdded(displayId: Int) = Unit
    override fun onDisplayRemoved(displayId: Int) = Unit
    override fun onDisplayChanged(displayId: Int) {
      val current = display ?: return
      if (current.displayId != displayId) return
      if (current.state != Display.STATE_ON) { stopCapture(); return }
      if (current.displayId == displayId && current.rotation != lastRotation) {
        lastRotation = current.rotation; stopCapture(); scheduleCapture()
      } else scheduleCapture()
    }
  }
  init { setWillNotDraw(false) }

  fun setScene(value: String) {
    if (drawing) { deferredScene = value; return }
    val next = JSONObject(value)
    val visibleIds = strokeIds(next)
    val removedInk = strokeIds(scene).any { it !in visibleIds }
    val erasedAreas = erasedAreas(scene,next)
    val rejected = pending.processThrough(next.optString("processedStrokeId")).any {
      it.value.optString("projectId") == next.optString("projectId") && it.id !in visibleIds
    }
    pending.acknowledgeThrough(next.optString("acknowledgedStrokeId"))
    val moved = geometryKey(scene) != geometryKey(next)
    scene = next
    // Undo and cleared edit/error outlines need a real panel repaint, not just an Android
    // invalidate while the firmware still holds its previous scribble buffer.
    // Pause hardware rendering only: the raw input reader stays open.
    if (moved) stopCapture()
    if (moved || rejected || removedInk || erasedAreas != null) {
      requestInkRefresh(if(moved || rejected) Rect(0,0,width,height) else erasedAreas)
    }
    configureCapture()
    invalidate(); publishActivity()
    if (helper == null) scheduleCapture()
  }
  fun retryJournal(value: Int) {
    if (retryCount == value) return
    retryCount = value
    if (pending.busy) {
      journalFailure = null; pending.retry(); commitJournal(); configureCapture()
    } else { stopCapture(); scheduleCapture() }
  }
  private fun status(message: String, error: Boolean = false) = onPenStatus(mapOf("message" to message, "isError" to error))
  private fun scheduleCapture() {
    removeCallbacks(capture)
    if (inkRefresh.pending) {
      invalidate()
      removeCallbacks(restoreRendering); postOnAnimation(restoreRendering)
    }
    postOnAnimation(capture)
  }
  private fun surfaceReady() = isAttachedToWindow && hasWindowFocus() && windowVisibility == View.VISIBLE && display?.state == Display.STATE_ON && width > 0 && height > 0
  private fun eligible() = pending.canCapture(scene.optBoolean("blocked", true))
  private fun publishActivity() {
    val busy = drawing || pending.busy
    if (busy != lastActivity) { lastActivity = busy; onPenActivity(mapOf("active" to busy)) }
  }
  private fun geometryKey(value: JSONObject): String {
    val positions = JSONArray()
    val areas = value.optJSONArray("areas") ?: JSONArray()
    for (i in 0 until areas.length()) {
      val a = areas.getJSONObject(i)
      positions.put(JSONArray(listOf(a.getString("id"),a.getDouble("x"),a.getDouble("y"),a.getDouble("width"),a.getDouble("height"))))
    }
    return listOf(value.optString("projectId"),value.optDouble("scale",1.0),value.optJSONObject("paper"),positions).joinToString("|")
  }
  private fun strokeIds(value: JSONObject): Set<String> {
    val ids = hashSetOf<String>(); val areas = value.optJSONArray("areas") ?: JSONArray()
    for (i in 0 until areas.length()) {
      val strokes = areas.getJSONObject(i).getJSONArray("strokes")
      for (j in 0 until strokes.length()) ids.add(strokes.getJSONObject(j).getString("id"))
    }
    return ids
  }
  private fun erasedAreas(previous: JSONObject, next: JSONObject): Rect? {
    val oldAreas=previous.optJSONArray("areas") ?: return null
    val newAreas=next.optJSONArray("areas") ?: JSONArray()
    val byId=(0 until newAreas.length()).map { newAreas.getJSONObject(it) }.associateBy { it.getString("id") }
    var dirty: Rect?=null
    for(i in 0 until oldAreas.length()) {
      val old=oldAreas.getJSONObject(i);val updated=byId[old.getString("id")]
      val oldHighlight=old.optString("highlight")
      val erasedOutline=oldHighlight in listOf("undo","invalid") && updated?.optString("highlight")!=oldHighlight
      val oldInk=old.getJSONArray("strokes")
      val updatedInk=updated?.getJSONArray("strokes")
      val keptIds=if(updatedInk==null) emptySet() else (0 until updatedInk.length()).map { updatedInk.getJSONObject(it).getString("id") }.toSet()
      val erasedStroke=(0 until oldInk.length()).any { oldInk.getJSONObject(it).getString("id") !in keptIds }
      if(erasedOutline || erasedStroke) {
        val bounds=rect(old).apply { inset(-4,-4) }
        if(dirty==null) dirty=bounds else dirty.union(bounds)
      }
    }
    return dirty
  }
  private fun requestInkRefresh(bounds: Rect?) {
    removeCallbacks(restoreRendering)
    inkRefresh.request()
    val dirty=bounds ?: Rect(0,0,width,height)
    if(refreshBounds==null) refreshBounds=Rect(dirty) else refreshBounds?.union(dirty)
    setRendering(false)
    invalidate()
  }
  private fun cleanFrameDrawn(canvas: Canvas) {
    val ticket=inkRefresh.frameDrawn() ?: return
    Log.d("Handwriter","Submitting ink cleanup frame $ticket (hardware=${canvas.isHardwareAccelerated})")
    val committed=Runnable { mainHandler.post {
      if(inkRefresh.frameCommitted(ticket)) {
        Log.d("Handwriter","Ink cleanup frame $ticket committed")
        removeCallbacks(restoreRendering);postOnAnimation(restoreRendering)
      }
    } }
    if(Build.VERSION.SDK_INT>=Build.VERSION_CODES.Q && canvas.isHardwareAccelerated) {
      viewTreeObserver.registerFrameCommitCallback(committed)
      // ViewRoot may have captured its commit callbacks before this child's
      // onDraw. Ensure another frame consumes the newly registered callback.
      postInvalidateOnAnimation()
    } else postOnAnimation(committed)
  }
  private fun finishInkRefresh() {
    if(!surfaceReady() || !inkRefresh.ready(drawing)) return
    val dirty=refreshBounds
    if(isBoox && dirty!=null && dirty.intersect(0,0,width,height)) {
      try {
        prepareOnyxDisplay()
        EpdController.refreshScreenRegion(this,dirty.left,dirty.top,dirty.right,dirty.bottom,UpdateMode.GC)
      } catch(error: Exception) { Log.w("Handwriter","Could not request a regional ink refresh",error) }
      catch(error: LinkageError) { Log.w("Handwriter","Regional ink refresh unavailable",error) }
    }
    if(inkRefresh.release(drawing)) {
      Log.d("Handwriter","Ink cleanup finished; restoring pen rendering")
      refreshBounds=null;configureCapture()
      if(helper==null) scheduleCapture()
    }
  }
  private fun applyLimits(pen: TouchHelper) {
    val blockedAreas = mutableListOf<Rect>(); val areas = scene.optJSONArray("areas") ?: JSONArray()
    for (i in 0 until areas.length()) {
      val area = areas.getJSONObject(i)
      if (!area.optBoolean("eligible")) blockedAreas.add(rect(area))
    }
    // Every manuscript has a 14 dp outer margin. Its first pixel is never a
    // writing cell; a positive-size rect also maps correctly in every rotation.
    val exclusions = penExclusionsForSdk(blockedAreas, Rect(0,0,1,1))
    val key = "$width,$height|${exclusions.joinToString()}"
    if (limitsKey != key) {
      pen.setLimitRect(Rect(0,0,width,height),exclusions); limitsKey = key
      Log.d("Handwriter","Pen limits updated: ${blockedAreas.size} locked areas (blocked=${scene.optBoolean("blocked",true)})")
    }
  }
  private fun setRendering(enabled: Boolean) {
    val pen = helper ?: return
    val actual=enabled&&!inkRefresh.pending
    if (renderEnabled != actual) { pen.setRawDrawingRenderEnabled(actual); renderEnabled = actual }
  }
  private fun configureCapture() {
    val pen = helper ?: return
    if (drawing) return
    applyLimits(pen)
    val enabled = eligible()
    if (inputEnabled != enabled) {
      // This SDK call changes both the reader and renderer. Reapply our render
      // state even if only the reader's eligibility changed during cleanup.
      pen.setRawDrawingEnabled(enabled); inputEnabled = enabled; renderEnabled = null
    }
    setRendering(enabled)
  }
  private fun startCapture() {
    if (inkRefresh.pending || !surfaceReady() || helper != null) return
    if (!isBoox) { status("Android stylus input · BOOX hardware ink requires a BOOX device"); return }
    try {
      prepareOnyxDisplay(); ResManager.init(context.applicationContext); RxBaseAction.init(context.applicationContext)
      val pen = TouchHelper.create(this, TouchHelper.FEATURE_SF_TOUCH_RENDER, PenCallback(session))
      helper = pen
      val bounds = Rect(0, 0, width, height)
      check(EpdController.mapToRawTouchPoint(this, RectF(bounds))?.isEmpty == false) { "Could not map the pen surface" }
      applyLimits(pen)
      pen.openRawDrawing()
      check(pen.isRawDrawingCreated) { "Could not open BOOX pen input" }
      pen.enableFingerTouch(false)
      pen.setStrokeStyle(TouchHelper.STROKE_STYLE_PENCIL).setStrokeWidth(2.5f * density).setStrokeColor(Color.BLACK)
      configureCapture()
      val error = journalFailure
      if (error != null) status(error, true) else status("BOOX pen ready")
    } catch (error: Exception) { captureError(error) } catch (error: LinkageError) { captureError(error) }
  }
  private fun captureError(error: Throwable) { stopCapture(); status("BOOX pen unavailable: ${error.message}", true) }
  private fun stopCapture() {
    removeCallbacks(capture);removeCallbacks(restoreRendering); session++
    // A detached surface may never commit its submitted frame. Retire its
    // callback so the next visible draw can submit a fresh cleanup frame.
    if (inkRefresh.pending) inkRefresh.request()
    helper?.let { runCatching { it.setRawDrawingEnabled(false) }; runCatching { it.closeRawDrawing() } }
    helper = null; limitsKey = null; inputEnabled = null; renderEnabled = null; setOnTouchListener(null)
    pendingLayout = false
    cancelContact()
  }
  private fun cancelContact() {
    reviewTap.cancel()
    drawing = false; originSeen = false; penAllowed = false; owner = null; strokeScene = null; points.clear(); batch = null; pointerId = MotionEvent.INVALID_POINTER_ID
    publishActivity()
    invalidate()
  }
  private fun begin(point: PenPoint?, pen: Boolean) {
    reviewTap.cancel()
    if (drawing) return
    if (!eligible()) { setRendering(false); return }
    drawing = true; strokeScene = scene; points.clear(); batch = null; originSeen = point != null; penAllowed = pen
    owner = point?.let { areaAt(it.x, it.y) }?.takeIf { pen && it.optBoolean("eligible") }
    setRendering(owner != null)
    publishActivity()
    if (point != null && owner != null) points.add(point)
  }
  private fun resolveOrigin(point: PenPoint) {
    if (originSeen) return
    originSeen = true
    owner = areaAt(point.x,point.y)?.takeIf { penAllowed && it.optBoolean("eligible") }
    setRendering(owner != null)
  }
  private fun move(point: PenPoint?) {
    if (!drawing || point == null) return
    resolveOrigin(point)
    if (owner != null) { points.add(point); if (!isBoox || renderEnabled!=true) postInvalidateOnAnimation() }
  }
  private fun end(point: PenPoint?) {
    if (!drawing) return
    if (point != null) { resolveOrigin(point); if (owner != null) points.add(point) }
    val area = owner; val capturedScene = strokeScene; val samples = batch ?: points.toList()
    val event = if (area != null && capturedScene != null && samples.isNotEmpty()) {
      val scale = capturedScene.getDouble("scale")
      val encoded = JSONArray()
      for (p in samples) encoded.put(JSONObject().put("x", (p.x / density - area.getDouble("x")) / scale)
        .put("y", (p.y / density - area.getDouble("y")) / scale).put("pressure", p.pressure.toDouble()).put("time", p.time))
      JSONObject().put("id", UUID.randomUUID().toString()).put("projectId", capturedScene.getString("projectId"))
        .put("revision", capturedScene.getInt("revision")).put("inputEpoch",capturedScene.optInt("inputEpoch",0))
        .put("areaId", area.getString("id")).put("tool", "pen").put("points", encoded)
    } else null
    drawing = false; owner = null; strokeScene = null; points.clear(); batch = null
    if (event != null) {
      pending.enqueue(event.getString("id"),event)
      commitJournal()
      if(inkRefresh.pending) requestInkRefresh(refreshBounds)
    }
    // Leave TouchHelper open after ordinary pen lifts. A quick crossbar/dot is
    // collected immediately, even before the preceding stroke reaches JS/disk.
    val deferred = deferredScene; deferredScene = null
    if (event == null || pendingLayout) { stopCapture();requestInkRefresh(null) }
    if (deferred != null) setScene(deferred) else {
      configureCapture(); invalidate(); publishActivity(); if (helper == null) scheduleCapture()
    }
  }
  private fun commitJournal() {
    val entry = pending.nextJournal() ?: return
    val event = entry.value
    store.journal(entry.id, event.toString()) { result -> mainHandler.post {
      result.onSuccess {
        pending.journaled(entry.id); journalFailure = null
        onStroke(mapOf("id" to event.getString("id"), "projectId" to event.getString("projectId"),
          "revision" to event.getInt("revision"), "inputEpoch" to event.getInt("inputEpoch"),
          "areaId" to event.getString("areaId"), "tool" to "pen",
          "points" to (0 until event.getJSONArray("points").length()).map { i ->
            val p = event.getJSONArray("points").getJSONObject(i)
            mapOf("x" to p.getDouble("x"), "y" to p.getDouble("y"), "pressure" to p.getDouble("pressure"), "time" to p.getDouble("time"))
          }))
        commitJournal()
      }.onFailure {
        pending.journalFailed(entry.id)
        journalFailure = "This stroke could not be saved. Keep the app open and retry pen save."
        configureCapture()
        status(checkNotNull(journalFailure), true)
      }
      publishActivity()
    } }
  }
  private fun rect(a: JSONObject) = Rect((a.getDouble("x")*density).toInt(), (a.getDouble("y")*density).toInt(),
    ((a.getDouble("x")+a.getDouble("width"))*density).toInt(), ((a.getDouble("y")+a.getDouble("height"))*density).toInt())
  private fun areaAt(x: Float, y: Float): JSONObject? {
    val areas = scene.optJSONArray("areas") ?: return null
    return (0 until areas.length()).map { areas.getJSONObject(it) }.find { rect(it).contains(x.toInt(), y.toInt()) }
  }
  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    if (event.getToolType(event.actionIndex) == MotionEvent.TOOL_TYPE_FINGER) {
      val index=event.actionIndex; val pointer=event.getPointerId(index)
      val available=!drawing&&!pending.busy&&!scene.optBoolean("blocked",true)
      val area=areaAt(event.getX(index),event.getY(index))?.getString("id")
      when(event.actionMasked) {
        MotionEvent.ACTION_DOWN -> reviewTap.down(area,pointer,event.x,event.y,event.eventTime,available&&event.pointerCount==1)
        MotionEvent.ACTION_MOVE -> if(event.pointerCount==1) reviewTap.move(event.getPointerId(0),event.x,event.y) else reviewTap.cancel()
        MotionEvent.ACTION_UP -> reviewTap.up(area,pointer,event.eventTime,available)?.let { onSelect(mapOf("areaId" to it)) }
        MotionEvent.ACTION_POINTER_DOWN,MotionEvent.ACTION_POINTER_UP,MotionEvent.ACTION_CANCEL -> reviewTap.cancel()
      }
      return true
    }
    reviewTap.cancel()
    return super.dispatchTouchEvent(event)
  }
  override fun onTouchEvent(event: MotionEvent): Boolean {
    if (isBoox) return true
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        if (event.getToolType(0) != MotionEvent.TOOL_TYPE_STYLUS || !eligible()) return true
        pointerId = event.getPointerId(0); begin(event.point(0), true); requestUnbufferedDispatch(event)
      }
      MotionEvent.ACTION_MOVE -> {
        val i = event.findPointerIndex(pointerId)
        if (i >= 0) {
          for (h in 0 until event.historySize) move(PenPoint(event.getHistoricalX(i,h),event.getHistoricalY(i,h),event.getHistoricalPressure(i,h),event.getHistoricalEventTime(h)))
          move(event.point(i))
        }
      }
      MotionEvent.ACTION_UP -> { if (pointerId != MotionEvent.INVALID_POINTER_ID) end(event.point(event.actionIndex)); pointerId = MotionEvent.INVALID_POINTER_ID }
      MotionEvent.ACTION_CANCEL -> { cancelContact(); deferredScene?.let { deferredScene=null; setScene(it) } }
    }
    return true
  }
  private fun drawStoredStroke(canvas: Canvas, area: JSONObject, stroke: JSONObject, scale: Float) {
    val x=area.getDouble("x").toFloat(); val y=area.getDouble("y").toFloat()
    val ps=stroke.getJSONArray("points")
    paint.style=Paint.Style.STROKE; paint.color=Color.BLACK; paint.strokeWidth=2f; paint.pathEffect=null
    val path=Path()
    for (k in 0 until ps.length()) {
      val p=ps.getJSONObject(k); val px=x+p.getDouble("x").toFloat()*scale; val py=y+p.getDouble("y").toFloat()*scale
      if(k==0) path.moveTo(px,py) else path.lineTo(px,py)
    }
    canvas.drawPath(path,paint)
    if (ps.length()>0 && (0 until ps.length()).all { k -> ps.getJSONObject(k).getDouble("x")==ps.getJSONObject(0).getDouble("x") && ps.getJSONObject(k).getDouble("y")==ps.getJSONObject(0).getDouble("y") }) {
      val p=ps.getJSONObject(0); paint.style=Paint.Style.FILL
      canvas.drawCircle(x+p.getDouble("x").toFloat()*scale,y+p.getDouble("y").toFloat()*scale,1.3f,paint)
    }
  }
  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas); canvas.drawColor(Color.WHITE)
    canvas.save(); canvas.scale(density,density)
    val scale = scene.optDouble("scale",1.0).toFloat()
    val paper = scene.optJSONObject("paper") ?: run { canvas.restore(); cleanFrameDrawn(canvas); return }
    val guides = paper.getJSONObject("guides")
    val areas = scene.optJSONArray("areas") ?: JSONArray()
    for (i in 0 until areas.length()) {
      val a=areas.getJSONObject(i); val x=a.getDouble("x").toFloat(); val y=a.getDouble("y").toFloat()
      val w=a.getDouble("width").toFloat(); val h=a.getDouble("height").toFloat()
      paint.style=Paint.Style.STROKE; paint.color=Color.DKGRAY; paint.strokeWidth=0.7f; paint.pathEffect=null
      canvas.drawRect(x,y,x+w,y+h,paint)
      if (paper.getString("arrangement")=="row") {
        for (guide in listOf("top","middle","baseline")) {
          paint.strokeWidth=if(guide=="baseline") 1.2f else 0.7f
          paint.pathEffect=if(guide=="middle") DashPathEffect(floatArrayOf(4f,4f),0f) else null
          val gy=y+h*guides.getDouble(guide).toFloat(); canvas.drawLine(x,gy,x+w,gy,paint)
        }
      } else {
        paint.pathEffect=DashPathEffect(floatArrayOf(3f,5f),0f)
        canvas.drawLine(x+w/2,y,x+w/2,y+h,paint); canvas.drawLine(x,y+h/2,x+w,y+h/2,paint)
      }
      paint.pathEffect=null
      val highlight=a.optString("highlight")
      if (highlight in listOf("undo","invalid")) {
        paint.color=Color.BLACK; paint.strokeWidth=if(highlight=="invalid") 3f else 2f
        paint.pathEffect=null
        canvas.drawRect(x+2,y+2,x+w-2,y+h-2,paint)
      }
      paint.pathEffect=null; paint.style=Paint.Style.FILL; paint.color=Color.DKGRAY; paint.textSize=10f
      canvas.drawText(a.getString("statusLabel"),x+5,y+12,paint)
      val strokes=a.getJSONArray("strokes")
      for (j in 0 until strokes.length()) drawStoredStroke(canvas,a,strokes.getJSONObject(j),scale)
    }
    // Keep just-completed ink visible while its durable FIFO catches up. JS
    // classification removes rejected previews; saved receipts retire the FIFO.
    val visibleIds=strokeIds(scene)
    for (entry in pending.entries) {
      if (entry.processed || entry.id in visibleIds || entry.value.getString("projectId")!=scene.optString("projectId")) continue
      val area=(0 until areas.length()).map { areas.getJSONObject(it) }.find { it.getString("id")==entry.value.getString("areaId") }
      if (area!=null) drawStoredStroke(canvas,area,entry.value,scale)
    }
    val prompts=scene.optJSONArray("prompts") ?: JSONArray()
    paint.style=Paint.Style.FILL; paint.color=Color.BLACK; paint.textAlign=Paint.Align.CENTER
    for (i in 0 until prompts.length()) {
      val p=prompts.getJSONObject(i); val x=p.getDouble("x").toFloat(); val y=p.getDouble("y").toFloat()
      paint.textSize=26f*scale.coerceAtMost(1.2f); canvas.drawText(p.getString("character"),x,y,paint)
      paint.textSize=10f; canvas.drawText("${p.getInt("accepted")}/5",x,y+maxOf(10f,17f*scale),paint)
    }
    paint.textAlign=Paint.Align.LEFT
    canvas.restore()
    if ((!isBoox || renderEnabled!=true) && drawing && points.isNotEmpty()) {
      paint.style=Paint.Style.STROKE; paint.strokeWidth=2.5f*density
      val path=Path(); points.forEachIndexed { i,p -> if(i==0) path.moveTo(p.x,p.y) else path.lineTo(p.x,p.y) }; canvas.drawPath(path,paint)
    }
    cleanFrameDrawn(canvas)
  }
  override fun onAttachedToWindow() { super.onAttachedToWindow(); lastRotation=display?.rotation; displayManager?.registerDisplayListener(displayListener,Handler(Looper.getMainLooper())); scheduleCapture() }
  override fun onDetachedFromWindow() { displayManager?.unregisterDisplayListener(displayListener); stopCapture(); super.onDetachedFromWindow() }
  override fun onWindowFocusChanged(hasWindowFocus: Boolean) { super.onWindowFocusChanged(hasWindowFocus); if(hasWindowFocus) { deferredScene?.let { deferredScene=null; scene=JSONObject(it) }; scheduleCapture() } else stopCapture() }
  override fun onWindowVisibilityChanged(visibility: Int) { super.onWindowVisibilityChanged(visibility); if(visibility==View.VISIBLE) scheduleCapture() else stopCapture() }
  override fun onLayout(changed: Boolean,left: Int,top: Int,right: Int,bottom: Int) {
    super.onLayout(changed,left,top,right,bottom)
    if(changed) {
      if(drawing) pendingLayout = true else { stopCapture(); scheduleCapture() }
    }
  }

  private inner class PenCallback(private val generation: Int) : RawInputCallback() {
    private fun onView(action: () -> Unit) {
      if(Looper.myLooper()==Looper.getMainLooper()) { if(generation==session) action() }
      else post { if(generation==session) action() }
    }
    override fun onBeginRawDrawing(isEraser: Boolean,point: TouchPoint?) { val p=point?.point(); onView { begin(p,true) } }
    override fun onRawDrawingTouchPointMoveReceived(point: TouchPoint?) { val p=point?.point(); onView { move(p) } }
    override fun onRawDrawingTouchPointListReceived(list: TouchPointList?) {
      val ps=list?.points.orEmpty().map { it.point() }
      onView { if(drawing && ps.isNotEmpty()) { resolveOrigin(ps.first()); if(owner!=null) batch=ps } }
    }
    override fun onEndRawDrawing(isEraser: Boolean,point: TouchPoint?) { val p=point?.point(); onView { end(p) } }
    override fun onBeginRawErasing(isEraser: Boolean,point: TouchPoint?) { val p=point?.point(); onView { begin(p,false) } }
    override fun onRawErasingTouchPointMoveReceived(point: TouchPoint?) = Unit
    override fun onRawErasingTouchPointListReceived(list: TouchPointList?) = Unit
    override fun onEndRawErasing(isEraser: Boolean,point: TouchPoint?) { onView { end(null) } }
  }
}
private fun TouchPoint.point()=PenPoint(x,y,pressure,timestamp)
private fun MotionEvent.point(i: Int)=PenPoint(getX(i),getY(i),getPressure(i),eventTime)
