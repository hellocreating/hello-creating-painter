// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

package top.potatoblock.hcp.mobile

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.SurfaceTexture
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.util.Log
import android.view.MotionEvent
import android.view.TextureView
import org.json.JSONArray
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin

/**
 * Direct JNI bridge into `libhcp_mobile_lib.so` (`native_canvas.rs`).
 *
 * Bypasses WebView and Tauri IPC completely for high-frequency stylus samples
 * and native RGBA8 frame presentation.
 */
object NativeCanvasBridge {
  init {
    System.loadLibrary("hcp_mobile_lib")
  }

  external fun nativePushPointer(
    phaseCode: Int,
    kindCode: Int,
    screenX: Float,
    screenY: Float,
    pressure: Float,
    xtilt: Float,
    ytilt: Float,
    dtimeSec: Double,
  ): Boolean

  external fun nativeSetViewport(
    scale: Float,
    panX: Float,
    panY: Float,
    rotationRad: Float,
  )

  external fun nativeGetDocSize(): IntArray

  external fun nativeSnapshotRgba(): ByteArray

  external fun nativeDrainDirtyPatch(): ByteArray

    external fun nativeTakePickedColor(): Int

  external fun nativeSetPluginToolActive(active: Boolean)
}

/**
 * Android native SurfaceView canvas mounted directly underneath the transparent WebView UI overlay.
 *
 * - Stylus / eraser events go straight to Rust `hcp-brush::Session` via JNI with unbuffered dispatch
 *   and full `MotionEvent` history samples.
 * - Multi-touch finger gestures drive viewport pan / zoom / rotation without leaving stray brush marks.
 */
class NativeCanvasView(context: Context) : TextureView(context), TextureView.SurfaceTextureListener {
  private val bgColor = Color.rgb(0x18, 0x18, 0x18)
  private val drawPaint = Paint(Paint.FILTER_BITMAP_FLAG)
  private val drawMatrix = Matrix()

  @Volatile
  private var surfaceReady = false

  /** Invoked when a new native stroke starts (`Phase::Begin`) so transient WebView overlays (e.g. shape edit handles) can close. */
  var onStrokeBegan: (() -> Unit)? = null

  /** Invoked when a stroke or quick-tap dot is committed (`Phase::End`) and mutated the canvas. */
  var onStrokeCommitted: (() -> Unit)? = null

  /** Invoked whenever the native viewport transform changes (fit / pinch / rotate). */
  var onViewportChanged: ((scale: Float, panX: Float, panY: Float, rotationRad: Float) -> Unit)? = null

  /** Invoked when the eyedropper samples a color (`#rrggbb`, `commit = true` on pointer up). */
  var onColorPicked: ((hex: String, commit: Boolean) -> Unit)? = null

  /**
   * Invoked when a discrete multi-finger gesture is recognized on the canvas:
   * `"tap-2"`, `"tap-3"`, `"tap-4"`, or `"two-swipe-<dir>"` / `"three-swipe-<dir>"`.
   */
  var onMultiFingerGesture: ((gesture: String) -> Unit)? = null

  /**
   * Invoked when `pluginToolActive` or `pluginSampleActive` is true so active Lua plugin tools
   * and `input.stroke` subscribers receive normalized `[0..1]` document coordinates.
   */
  var onPluginPointerSample: ((phaseCode: Int, kindCode: Int, normX: Float, normY: Float, pressure: Float, xtilt: Float, ytilt: Float, timeMs: Long) -> Unit)? = null

  @Volatile
  var pluginToolActive: Boolean = false
    set(value) {
      field = value
      runCatching { NativeCanvasBridge.nativeSetPluginToolActive(value) }
    }

  @Volatile
  var pluginSampleActive: Boolean = false

  /** Cardinal 0°/90°/180°/270° magnetic rotation snap switch (synced from SettingsDialog). */
  @Volatile
  var rotationSnapEnabled: Boolean = true

  private var snapLastMs = 0L
  private var snapHeldDeg: Float? = null
  private var snapEscapeDeg = 0f
  private var snapReleasedDeg: Float? = null
  private var lastViewportReportMs = 0L

  @Volatile
  var canvasActive: Boolean = false
    set(value) {
      field = value
      val apply = {
        resetCanvasInteractionState()
        visibility = if (value) VISIBLE else INVISIBLE
        if (value) {
          fitDocumentToSurface()
          redrawFromNative()
        }
      }
      if (Looper.myLooper() == Looper.getMainLooper()) {
        apply()
      } else {
        post(apply)
      }
    }

  @Volatile
  private var surfaceW = 0

  @Volatile
  private var surfaceH = 0

  @Volatile
  private var scale = 1f

  @Volatile
  private var panX = 0f

  @Volatile
  private var panY = 0f

  @Volatile
  private var rotationRad = 0f
  private var lastEventTimeMs = 0L

  // Two-finger viewport gesture state
  private var gesturing = false
  private var prevMidX = 0f
  private var prevMidY = 0f
  private var prevDist = 1f
  private var prevAngle = 0f

  private var frameBitmap: Bitmap? = null
  private val glRenderer = GlCanvasRenderer()
  private val glThread = HandlerThread("HcpGlRenderThread").apply { start() }
  private val glHandler = Handler(glThread.looper)
  private val renderQueued = AtomicBoolean(false)
  private val needsDirtyUpload = AtomicBoolean(true)
  private val forceTextureReload = AtomicBoolean(false)
  private val windowLoc = IntArray(2)

  init {
    surfaceTextureListener = this
    isOpaque = true
    visibility = INVISIBLE
  }

  override fun onSurfaceTextureAvailable(surface: SurfaceTexture, width: Int, height: Int) {
    surfaceW = width
    surfaceH = height
    surfaceReady = true
    glHandler.post {
      val glOk = glRenderer.init(surface)
      Log.i("HcpNativeCanvas", "onSurfaceTextureAvailable active=$canvasActive size=${width}x${height} gl=$glOk")
      if (canvasActive) {
        post {
          fitDocumentToSurface()
          redrawFromNative()
        }
      }
    }
  }

  override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, width: Int, height: Int) {
    surfaceW = width
    surfaceH = height
    surfaceReady = true
    if (canvasActive) {
      if (panX == 0f && panY == 0f) {
        fitDocumentToSurface()
      }
      redrawFromNative()
    }
  }

  override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean {
    surfaceReady = false
    glHandler.post { glRenderer.release() }
    return true
  }

  override fun onSurfaceTextureUpdated(surface: SurfaceTexture) = Unit

  override fun onDetachedFromWindow() {
    surfaceReady = false
    glHandler.post {
      glRenderer.release()
      glThread.quitSafely()
    }
    frameBitmap?.recycle()
    frameBitmap = null
    super.onDetachedFromWindow()
  }

  /** Centers and fits the current Rust document inside the surface bounds. */
  fun fitDocumentToSurface() {
    if (width > 0 && height > 0) {
      surfaceW = width
      surfaceH = height
    }
    val dims = runCatching { NativeCanvasBridge.nativeGetDocSize() }.getOrNull() ?: return
    if (dims.size < 2 || dims[0] <= 0 || dims[1] <= 0 || width <= 0 || height <= 0) return
    val docW = dims[0].toFloat()
    val docH = dims[1].toFloat()
    val margin = 0.92f
    scale = minOf(width / docW, height / docH) * margin
    panX = (width - docW * scale) * 0.5f
    panY = (height - docH * scale) * 0.5f
    rotationRad = 0f
    resetRotationSnap()
    NativeCanvasBridge.nativeSetViewport(scale, panX, panY, rotationRad)
    notifyViewportChanged(force = true)
  }

  private fun notifyViewportChanged(force: Boolean = false) {
    val cb = onViewportChanged ?: return
    val now = android.os.SystemClock.uptimeMillis()
    if (!force && now - lastViewportReportMs < 32L) return
    lastViewportReportMs = now
    cb.invoke(scale, panX, panY, rotationRad)
  }

  private fun checkPickedColor(commit: Boolean) {
    val packed = NativeCanvasBridge.nativeTakePickedColor()
    if (packed >= 0) {
      val rgb = packed and 0xFFFFFF
      val hex = String.format("#%06x", rgb)
      onColorPicked?.invoke(hex, commit)
    }
  }

  /** Consumes stylus/eraser hover events over the canvas area so hover never leaks into WebView or disrupts pinch-zoom. */
  fun handleNativeGenericMotionEvent(event: MotionEvent): Boolean {
    if (!canvasActive) return false
    val action = event.actionMasked
    if (action != MotionEvent.ACTION_HOVER_ENTER &&
      action != MotionEvent.ACTION_HOVER_MOVE &&
      action != MotionEvent.ACTION_HOVER_EXIT
    ) {
      return false
    }
    val toolType = event.getToolType(0)
    if (toolType != MotionEvent.TOOL_TYPE_STYLUS && toolType != MotionEvent.TOOL_TYPE_ERASER) {
      return false
    }
    getLocationInWindow(windowLoc)
    val localX = event.x - windowLoc[0].toFloat()
    val localY = event.y - windowLoc[1].toFloat()
    return !isPointInUiOverlay(localX, localY)
  }

  private fun resetRotationSnap() {
    snapLastMs = 0L
    snapHeldDeg = null
    snapEscapeDeg = 0f
    snapReleasedDeg = null
  }

  private fun wrapDegrees(deg: Float): Float {
    val m = deg % 360f
    return if (m < 0f) m + 360f else m
  }

  private fun shortestDeltaDeg(fromDeg: Float, toDeg: Float): Float {
    val diff = wrapDegrees(toDeg - fromDeg)
    return if (diff > 180f) diff - 360f else diff
  }

  private fun nearestCardinalDeg(deg: Float): Float {
    val w = wrapDegrees(deg)
    val idx = (Math.round(w / 90f) % 4 + 4) % 4
    return idx * 90f
  }

  private fun applyRotationSnap(currentRad: Float, deltaRad: Float, nowMs: Long): Float {
    if (!deltaRad.isFinite() || deltaRad == 0f) return 0f
    val degPerRad = (180.0 / Math.PI).toFloat()
    val radPerDeg = (Math.PI / 180.0).toFloat()
    val deltaDeg = deltaRad * degPerRad
    val speed = when {
      snapLastMs <= 0L -> abs(deltaDeg) / 0.05f
      nowMs <= snapLastMs -> if (abs(deltaDeg) > 0f) 90f else 0f
      else -> abs(deltaDeg) / ((nowMs - snapLastMs) / 1000f)
    }
    snapLastMs = nowMs
    if (!rotationSnapEnabled || speed < 1f) {
      snapHeldDeg = null
      snapEscapeDeg = 0f
      snapReleasedDeg = null
      return deltaRad
    }
    val held = snapHeldDeg
    if (held != null) {
      snapEscapeDeg += deltaDeg
      if (abs(snapEscapeDeg) <= 8f) return 0f
      snapReleasedDeg = held
      snapHeldDeg = null
      snapEscapeDeg = 0f
      return deltaRad
    }
    val currentDeg = currentRad * degPerRad
    val proposed = currentDeg + deltaDeg
    val nearest = nearestCardinalDeg(proposed)
    val released = snapReleasedDeg
    if (released != null && abs(shortestDeltaDeg(proposed, released)) <= 3f) {
      return deltaRad
    }
    snapReleasedDeg = null
    if (abs(shortestDeltaDeg(proposed, nearest)) > 3f) return deltaRad
    snapHeldDeg = nearest
    snapEscapeDeg = 0f
    return shortestDeltaDeg(currentDeg, nearest) * radPerDeg
  }

  /**
   * Schedules a coalesced GPU frame render on the dedicated `HcpGlRenderThread` so EGL14 / GLES20
   * (`eglMakeCurrent`, `glTexSubImage2D`, `eglSwapBuffers`) NEVER touches or blocks the Android UI thread.
   */
  fun redrawFromNative(viewportOnly: Boolean = false) {
    if (!surfaceReady) return
    if (width > 0 && height > 0) {
      surfaceW = width
      surfaceH = height
    }
    if (!viewportOnly) {
      needsDirtyUpload.set(true)
    }
    if (!renderQueued.compareAndSet(false, true)) return

    glHandler.post {
      renderQueued.set(false)
      val surfW = surfaceW
      val surfH = surfaceH
      val curScale = scale
      val curPanX = panX
      val curPanY = panY
      val curRot = rotationRad
      if (!surfaceReady || surfW <= 0 || surfH <= 0) return@post
      val dims = runCatching { NativeCanvasBridge.nativeGetDocSize() }.getOrNull() ?: return@post
      if (dims.size < 2 || dims[0] <= 0 || dims[1] <= 0) return@post
      val docW = dims[0]
      val docH = dims[1]
      val doUpload = needsDirtyUpload.getAndSet(false)
      val forceFull = forceTextureReload.getAndSet(false)

      if (glRenderer.isReady) {
        if (forceFull || !glRenderer.hasTextureFor(docW, docH)) {
          val rgba = runCatching { NativeCanvasBridge.nativeSnapshotRgba() }.getOrNull() ?: return@post
          if (rgba.size < docW * docH * 4) return@post
          glRenderer.uploadFullTexture(docW, docH, rgba)
          runCatching { NativeCanvasBridge.nativeDrainDirtyPatch() }
        } else if (doUpload) {
          val packed = runCatching { NativeCanvasBridge.nativeDrainDirtyPatch() }.getOrNull()
          if (packed != null && packed.size > 16) {
            val x = readU32Le(packed, 0)
            val y = readU32Le(packed, 4)
            val w = readU32Le(packed, 8)
            val h = readU32Le(packed, 12)
            glRenderer.uploadDirtySubRect(x, y, w, h, packed, 16)
          }
        }
        glRenderer.render(surfW, surfH, docW, docH, curScale, curPanX, curPanY, curRot)
        return@post
      }

      // Fallback CPU TextureView path if EGL is unavailable on an emulator/device.
      val rgba = runCatching { NativeCanvasBridge.nativeSnapshotRgba() }.getOrNull() ?: return@post
      if (rgba.size < docW * docH * 4) return@post
      post {
        if (!surfaceReady) return@post
        var bmp = frameBitmap
        if (bmp == null || bmp.width != docW || bmp.height != docH) {
          bmp?.recycle()
          bmp = Bitmap.createBitmap(docW, docH, Bitmap.Config.ARGB_8888)
          frameBitmap = bmp
        }
        bmp.copyPixelsFromBuffer(ByteBuffer.wrap(rgba))
        val canvas: Canvas = lockCanvas() ?: return@post
        try {
          canvas.drawColor(bgColor)
          drawMatrix.reset()
          drawMatrix.postScale(scale, scale)
          drawMatrix.postRotate(Math.toDegrees(rotationRad.toDouble()).toFloat())
          drawMatrix.postTranslate(panX, panY)
          canvas.drawBitmap(bmp, drawMatrix, drawPaint)
        } finally {
          unlockCanvasAndPost(canvas)
        }
      }
    }
  }

  private fun readU32Le(buf: ByteArray, off: Int): Int {
    return (buf[off].toInt() and 0xFF) or
      ((buf[off + 1].toInt() and 0xFF) shl 8) or
      ((buf[off + 2].toInt() and 0xFF) shl 16) or
      ((buf[off + 3].toInt() and 0xFF) shl 24)
  }

  private enum class TouchMode {
    IDLE,
    PASSTHROUGH_WEBVIEW,
    PENDING_FINGER,
    DRAWING_STYLUS,
    DRAWING_FINGER,
    GESTURING,
  }

  private var touchMode = TouchMode.IDLE
  private var activeDrawPointerId = MotionEvent.INVALID_POINTER_ID
  private var pendingDownX = 0f
  private var pendingDownY = 0f
  private var pendingDownPressure = 0.7f
  private var pendingDownTimeMs = 0L
  private var rotationUnlocked = false
  private var accumulatedAngleRad = 0f
  private var strokeMutated = false
  private val palmPointerIds = mutableSetOf<Int>()

  // Multi-finger discrete gesture tracking (2-finger undo, 3-finger redo, 4-finger toggle UI, 2/3-finger swipes)
  private var multiGestureStartTimeMs = 0L
  private var multiGestureMaxFingers = 0
  private var multiGestureMovedBeyondTap = false
  private var multiGestureViewportUnlocked = false
  private var multiGestureSwipeStartMidX = 0f
  private var multiGestureSwipeStartMidY = 0f
  private var multiGestureSwipeStartDist = 0f
  private var multiGestureSwipeInitialized = false
  private val fingerStartCoords = HashMap<Int, Pair<Float, Float>>()
  private val fingerLastCoords = HashMap<Int, Pair<Float, Float>>()

  private fun resetMultiFingerTracking() {
    multiGestureStartTimeMs = 0L
    multiGestureMaxFingers = 0
    multiGestureMovedBeyondTap = false
    multiGestureViewportUnlocked = false
    multiGestureSwipeStartMidX = 0f
    multiGestureSwipeStartMidY = 0f
    multiGestureSwipeStartDist = 0f
    multiGestureSwipeInitialized = false
    fingerStartCoords.clear()
    fingerLastCoords.clear()
  }

  private fun resetCanvasInteractionState() {
    touchMode = TouchMode.IDLE
    activeDrawPointerId = MotionEvent.INVALID_POINTER_ID
    gesturing = false
    rotationUnlocked = false
    accumulatedAngleRad = 0f
    strokeMutated = false
    palmPointerIds.clear()
    resetMultiFingerTracking()
    scale = 1f
    panX = 0f
    panY = 0f
    rotationRad = 0f
    lastEventTimeMs = 0L
    forceTextureReload.set(true)
    glHandler.post { glRenderer.invalidateTexture() }
  }

  @Volatile
  private var uiOverlayBlocking = false

  @Volatile
  private var uiHitRects: List<RectF> = emptyList()

  /** Updates the exact physical-pixel UI overlay rects reported by the WebView shell. */
  fun updateUiOverlayState(blocking: Boolean, rectsJson: String) {
    uiOverlayBlocking = blocking
    if (blocking) {
      uiHitRects = emptyList()
      return
    }
    val parsed = runCatching {
      val arr = JSONArray(rectsJson)
      val list = ArrayList<RectF>(arr.length())
      for (i in 0 until arr.length()) {
        val item = arr.optJSONArray(i) ?: continue
        if (item.length() >= 4) {
          list.add(
            RectF(
              item.optDouble(0).toFloat(),
              item.optDouble(1).toFloat(),
              item.optDouble(2).toFloat(),
              item.optDouble(3).toFloat(),
            ),
          )
        }
      }
      list
    }.getOrDefault(emptyList())
    uiHitRects = parsed
  }

  /** Returns true when the window-space point `(x, y)` hits any visible WebView UI control, sheet, or submenu. */
  private fun isPointInUiOverlay(x: Float, y: Float): Boolean {
    if (uiOverlayBlocking) return true
    val rects = uiHitRects
    if (rects.isNotEmpty()) {
      for (r in rects) {
        if (r.contains(x, y)) return true
      }
      return false
    }
    // Fallback heuristic before the first JS rect sync arrives
    val density = resources.displayMetrics.density.coerceAtLeast(1f)
    val topChromePx = 96f * density
    val leftRailPx = 52f * density
    val rightPuckPx = width - 64f * density
    val bottomBadgePx = height - 48f * density
    return y <= topChromePx || y >= bottomBadgePx || x <= leftRailPx || (y < 140f * density && x > rightPuckPx)
  }

  private fun isFingerOrUnknown(toolType: Int): Boolean =
    toolType == MotionEvent.TOOL_TYPE_FINGER || toolType == MotionEvent.TOOL_TYPE_UNKNOWN

  /**
   * Classifies a finger/unknown contact as a resting palm using dual thresholds:
   * - multi-touch (`pointerCount >= 2`): stricter contact ellipse or normalized size check
   * - single-pointer (`pointerCount == 1`): major/minor ellipse thresholds only (never uncalibrated `getSize()`,
   *   so normal finger/thumb taps on UI controls are never falsely rejected).
   */
  private fun isPalmMetrics(event: MotionEvent, index: Int): Boolean {
    if (!isFingerOrUnknown(event.getToolType(index))) return false
    val density = resources.displayMetrics.density.coerceAtLeast(1f)
    val major = event.getTouchMajor(index)
    val minor = event.getTouchMinor(index)
    // Use physical contact ellipse thresholds only (avoid uncalibrated getSize() which frequently
    // reports >=0.20 on normal thumbs/fingers and blocks two-finger pinch/rotate).
    return major > 90f * density || minor > 75f * density
  }

  private fun cleanupLiftingPointers(event: MotionEvent) {
    when (event.actionMasked) {
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> palmPointerIds.clear()
      MotionEvent.ACTION_POINTER_UP -> palmPointerIds.remove(event.getPointerId(event.actionIndex))
    }
  }

  private fun cancelActiveStrokeIfNeeded(event: MotionEvent, offsetX: Float, offsetY: Float) {
    if (touchMode != TouchMode.DRAWING_FINGER && touchMode != TouchMode.DRAWING_STYLUS) return
    val idx = event.findPointerIndex(activeDrawPointerId).let { if (it >= 0) it else 0 }
    val kindCode = if (touchMode == TouchMode.DRAWING_STYLUS) 0 else 2
    val changed = NativeCanvasBridge.nativePushPointer(
      3, // Cancel
      kindCode,
      event.getX(idx) - offsetX,
      event.getY(idx) - offsetY,
      0f,
      0f,
      0f,
      0.008,
    )
    emitPluginSampleIfNeeded(
      3,
      kindCode,
      event.getX(idx) - offsetX,
      event.getY(idx) - offsetY,
      0f,
      0f,
      0f,
      event.eventTime,
    )
    if (changed) {
      redrawFromNative()
    }
    activeDrawPointerId = MotionEvent.INVALID_POINTER_ID
    strokeMutated = false
  }

  /** Handles stylus/finger painting, palm rejection, UI overlay pass-through, and two-finger viewport gestures. */
  fun handleNativeMotionEvent(event: MotionEvent): Boolean {
    if (!canvasActive) return false

    val actionMasked = event.actionMasked
    val actionIndex = event.actionIndex

    // Clear palm pointer IDs at the very start of ACTION_DOWN so recycled pointer IDs never leak across gestures.
    if (actionMasked == MotionEvent.ACTION_DOWN) {
      palmPointerIds.clear()
      resetMultiFingerTracking()
      touchMode = TouchMode.IDLE
      activeDrawPointerId = MotionEvent.INVALID_POINTER_ID
      gesturing = false
      rotationUnlocked = false
      accumulatedAngleRad = 0f
      strokeMutated = false
    }

    try {
      // 1. If the gesture started on a WebView UI control / submenu / sheet, let WebView own it until all fingers lift.
      if (touchMode == TouchMode.PASSTHROUGH_WEBVIEW) {
        if (actionMasked == MotionEvent.ACTION_UP || actionMasked == MotionEvent.ACTION_CANCEL) {
          touchMode = TouchMode.IDLE
        }
        return false
      }

      getLocationInWindow(windowLoc)
      val offsetX = windowLoc[0].toFloat()
      val offsetY = windowLoc[1].toFloat()

      // 2. On initial ACTION_DOWN, check palm status BEFORE UI overlay hit-testing so a palm landing near
      //    a toolbar/edge does not enter PASSTHROUGH_WEBVIEW.
      if (actionMasked == MotionEvent.ACTION_DOWN) {
        val ptrId0 = event.getPointerId(0)
        if (isPalmMetrics(event, 0)) {
          palmPointerIds.add(ptrId0)
        } else if (isPointInUiOverlay(event.x - offsetX, event.y - offsetY)) {
          touchMode = TouchMode.PASSTHROUGH_WEBVIEW
          return false
        }
      }

      val isCanceledEvent = (event.flags and MotionEvent.FLAG_CANCELED) != 0

      // 3. Classify active pointers: stylus/eraser vs non-palm fingers vs resting palms.
      var stylusIndex = -1
      val normalFingerIndices = IntArray(event.pointerCount)
      var normalFingerCount = 0
      for (i in 0 until event.pointerCount) {
        val ptrId = event.getPointerId(i)
        val tt = event.getToolType(i)
        val isLiftingPointer = actionMasked == MotionEvent.ACTION_UP ||
          actionMasked == MotionEvent.ACTION_CANCEL ||
          (actionMasked == MotionEvent.ACTION_POINTER_UP && i == actionIndex)

        if (isLiftingPointer) {
          if (isCanceledEvent && isFingerOrUnknown(tt) &&
            (actionMasked == MotionEvent.ACTION_CANCEL || (actionMasked == MotionEvent.ACTION_POINTER_UP && i == actionIndex))
          ) {
            palmPointerIds.add(ptrId)
          }
          // Skip lifting / cancelled pointers so ACTION_UP / ACTION_POINTER_UP cleanly finishes or cancels.
          continue
        }

        if (tt == MotionEvent.TOOL_TYPE_STYLUS || tt == MotionEvent.TOOL_TYPE_ERASER) {
          if (stylusIndex < 0) stylusIndex = i
          continue
        }

        if (ptrId in palmPointerIds || isPalmMetrics(event, i)) {
          palmPointerIds.add(ptrId)
          fingerStartCoords.remove(ptrId)
          fingerLastCoords.remove(ptrId)
        } else {
          normalFingerIndices[normalFingerCount++] = i
          val fx = event.getX(i) - offsetX
          val fy = event.getY(i) - offsetY
          if (!fingerStartCoords.containsKey(ptrId)) {
            fingerStartCoords[ptrId] = Pair(fx, fy)
          }
          fingerLastCoords[ptrId] = Pair(fx, fy)
        }
      }

      if (actionMasked == MotionEvent.ACTION_POINTER_UP || actionMasked == MotionEvent.ACTION_UP) {
        val liftedId = event.getPointerId(actionIndex)
        if (liftedId !in palmPointerIds && isFingerOrUnknown(event.getToolType(actionIndex))) {
          val lx = event.getX(actionIndex) - offsetX
          val ly = event.getY(actionIndex) - offsetY
          fingerLastCoords[liftedId] = Pair(lx, ly)
          val start = fingerStartCoords[liftedId]
          if (start != null) {
            val density = resources.displayMetrics.density.coerceAtLeast(1f)
            if (hypot(lx - start.first, ly - start.second) > 12f * density) {
              multiGestureMovedBeyondTap = true
            }
          }
        }
      }

      // 4. Stylus / eraser wins with zero latency unless a two-finger pinch/zoom/rotate gesture is
      //    actively in progress (so a hovering or grazing stylus near the screen never interrupts zoom).
      val stylusCanStart = stylusIndex >= 0 &&
        touchMode != TouchMode.GESTURING &&
        (actionMasked == MotionEvent.ACTION_DOWN ||
          actionMasked == MotionEvent.ACTION_POINTER_DOWN ||
          event.getPressure(stylusIndex) > 0.02f)
      if (stylusCanStart || touchMode == TouchMode.DRAWING_STYLUS) {
        val ptrIndex = if (stylusIndex >= 0) {
          stylusIndex
        } else {
          event.findPointerIndex(activeDrawPointerId).let { if (it >= 0) it else 0 }
        }
        val ptrId = event.getPointerId(ptrIndex)
        if (touchMode != TouchMode.DRAWING_STYLUS) {
          if (touchMode == TouchMode.DRAWING_FINGER) {
            cancelActiveStrokeIfNeeded(event, offsetX, offsetY)
          }
          touchMode = TouchMode.DRAWING_STYLUS
          activeDrawPointerId = ptrId
          strokeMutated = false
          resetMultiFingerTracking()
          NativeCanvasBridge.nativeSetViewport(scale, panX, panY, rotationRad)
          onStrokeBegan?.invoke()
        }
        val toolType = event.getToolType(ptrIndex)
        val kindCode = if (toolType == MotionEvent.TOOL_TYPE_ERASER) 1 else 0
        val phaseCode = when {
          actionMasked == MotionEvent.ACTION_DOWN ||
            (actionMasked == MotionEvent.ACTION_POINTER_DOWN && actionIndex == ptrIndex) -> 0
          actionMasked == MotionEvent.ACTION_CANCEL ||
            (actionMasked == MotionEvent.ACTION_POINTER_UP && actionIndex == ptrIndex && isCanceledEvent) -> 3
          actionMasked == MotionEvent.ACTION_UP ||
            (actionMasked == MotionEvent.ACTION_POINTER_UP && actionIndex == ptrIndex) -> 2
          else -> 1
        }
        val changed = dispatchPointerToRust(event, ptrIndex, kindCode, phaseCode, offsetX, offsetY)
        if ((phaseCode == 0 || phaseCode == 1) && changed) {
          strokeMutated = true
        }
        if (phaseCode == 2 || phaseCode == 3) {
          val committed = phaseCode == 2 && (strokeMutated || changed)
          touchMode = TouchMode.IDLE
          activeDrawPointerId = MotionEvent.INVALID_POINTER_ID
          strokeMutated = false
          if (committed) {
            onStrokeCommitted?.invoke()
          }
        }
        return true
      }

      // 5. Retroactive palm cancellation: if activeDrawPointerId enters palmPointerIds, immediately cancel/discard
      //    and reset to IDLE. Do NOT return early on ACTION_POINTER_DOWN so a newly landed normal finger falls
      //    through to IDLE -> PENDING_FINGER in this same invocation without dropping its initial down sample.
      if ((touchMode == TouchMode.PENDING_FINGER || touchMode == TouchMode.DRAWING_FINGER) &&
        activeDrawPointerId != MotionEvent.INVALID_POINTER_ID &&
        activeDrawPointerId in palmPointerIds
      ) {
        if (touchMode == TouchMode.DRAWING_FINGER) {
          cancelActiveStrokeIfNeeded(event, offsetX, offsetY)
        }
        touchMode = TouchMode.IDLE
        activeDrawPointerId = MotionEvent.INVALID_POINTER_ID
        strokeMutated = false
      }

      // 6. Two or more non-palm fingers -> multi-finger tap/swipe detection + viewport pan / zoom / rotate.
      if (normalFingerCount >= 2) {
        if (touchMode == TouchMode.DRAWING_FINGER) {
          cancelActiveStrokeIfNeeded(event, offsetX, offsetY)
        }
        if (multiGestureStartTimeMs == 0L) {
          multiGestureStartTimeMs = if (pendingDownTimeMs > 0L) pendingDownTimeMs else event.eventTime
        }
        if (normalFingerCount > multiGestureMaxFingers) {
          multiGestureMaxFingers = normalFingerCount
          multiGestureSwipeInitialized = false
        }
        val density = resources.displayMetrics.density.coerceAtLeast(1f)
        val tapSlopPx = 12f * density
        var sumX = 0f
        var sumY = 0f
        for (k in 0 until normalFingerCount) {
          val idx = normalFingerIndices[k]
          val pid = event.getPointerId(idx)
          val fx = event.getX(idx) - offsetX
          val fy = event.getY(idx) - offsetY
          sumX += fx
          sumY += fy
          val start = fingerStartCoords[pid]
          if (start != null && hypot(fx - start.first, fy - start.second) > tapSlopPx) {
            multiGestureMovedBeyondTap = true
          }
        }
        val avgX = sumX / normalFingerCount
        val avgY = sumY / normalFingerCount
        if (!multiGestureSwipeInitialized && (normalFingerCount == 2 || normalFingerCount == 3)) {
          multiGestureSwipeInitialized = true
          multiGestureSwipeStartMidX = avgX
          multiGestureSwipeStartMidY = avgY
          multiGestureSwipeStartDist = if (normalFingerCount == 2) {
            val i0 = normalFingerIndices[0]
            val i1 = normalFingerIndices[1]
            hypot(event.getX(i1) - event.getX(i0), event.getY(i1) - event.getY(i0))
          } else {
            0f
          }
        }
        touchMode = TouchMode.GESTURING
        activeDrawPointerId = MotionEvent.INVALID_POINTER_ID
        strokeMutated = false
        // Three or more fingers freeze the viewport (for 3-finger redo tap/swipe & 4-finger toggle UI).
        if (normalFingerCount >= 3 || multiGestureMaxFingers >= 3) {
          gesturing = false
          return true
        }
        // For 2 fingers, hold viewport steady while fingers remain within tap slop (< 12dp) so a 2-finger
        // undo tap never jitters the canvas; unlock seamlessly once either finger exceeds tap slop.
        if (!multiGestureMovedBeyondTap) {
          gesturing = false
          return true
        }
        multiGestureViewportUnlocked = true
        return handleViewportGesture(event, normalFingerIndices[0], normalFingerIndices[1], offsetX, offsetY)
      }

      // 7. Once gesturing, stay locked until all normal fingers lift (even on ACTION_POINTER_UP with palm(s) down).
      if (touchMode == TouchMode.GESTURING) {
        gesturing = false
        if (multiGestureViewportUnlocked) {
          notifyViewportChanged(force = true)
        }
        if (normalFingerCount == 0 || actionMasked == MotionEvent.ACTION_UP || actionMasked == MotionEvent.ACTION_CANCEL) {
          if (actionMasked != MotionEvent.ACTION_CANCEL && !isCanceledEvent) {
            maybeEmitMultiFingerGesture(event.eventTime)
          }
          resetMultiFingerTracking()
          touchMode = TouchMode.IDLE
          activeDrawPointerId = MotionEvent.INVALID_POINTER_ID
          strokeMutated = false
        }
        return true
      }

      // 8. Only palm(s) on screen, or the last normal finger just lifted.
      if (normalFingerCount == 0) {
        if (actionMasked == MotionEvent.ACTION_UP ||
          actionMasked == MotionEvent.ACTION_CANCEL ||
          actionMasked == MotionEvent.ACTION_POINTER_UP
        ) {
          if (touchMode == TouchMode.PENDING_FINGER) {
            if (actionMasked != MotionEvent.ACTION_CANCEL && !isCanceledEvent) {
              // Quick single-finger tap -> paint a dot (Begin + End)
              onStrokeBegan?.invoke()
              NativeCanvasBridge.nativeSetViewport(scale, panX, panY, rotationRad)
              val c1 = NativeCanvasBridge.nativePushPointer(0, 2, pendingDownX, pendingDownY, pendingDownPressure, 0f, 0f, 10.0)
              emitPluginSampleIfNeeded(0, 2, pendingDownX, pendingDownY, pendingDownPressure, 0f, 0f, pendingDownTimeMs)
              val c2 = NativeCanvasBridge.nativePushPointer(2, 2, pendingDownX, pendingDownY, 0f, 0f, 0f, 0.016)
              emitPluginSampleIfNeeded(2, 2, pendingDownX, pendingDownY, 0f, 0f, 0f, event.eventTime)
              checkPickedColor(commit = true)
              if (c1 || c2) {
                redrawFromNative()
                onStrokeCommitted?.invoke()
              }
            }
          } else if (touchMode == TouchMode.DRAWING_FINGER) {
            val liftIdx = event.findPointerIndex(activeDrawPointerId).let { if (it >= 0) it else actionIndex }
            val phase = if (actionMasked == MotionEvent.ACTION_CANCEL || isCanceledEvent) 3 else 2
            val changed = dispatchPointerToRust(event, liftIdx, 2, phase, offsetX, offsetY)
            if (phase == 2 && (strokeMutated || changed)) {
              onStrokeCommitted?.invoke()
            }
          }
          touchMode = TouchMode.IDLE
          activeDrawPointerId = MotionEvent.INVALID_POINTER_ID
          strokeMutated = false
        }
        return true
      }

      // 9. Single non-palm finger (even if resting palm(s) are also on screen):
      val ptrIndex = normalFingerIndices[0]
      val ptrId = event.getPointerId(ptrIndex)

      // Pointer identity guard: never feed a different pointer into PENDING_FINGER or DRAWING_FINGER.
      if ((touchMode == TouchMode.PENDING_FINGER || touchMode == TouchMode.DRAWING_FINGER) &&
        ptrId != activeDrawPointerId
      ) {
        if (touchMode == TouchMode.DRAWING_FINGER) {
          cancelActiveStrokeIfNeeded(event, offsetX, offsetY)
        }
        touchMode = TouchMode.IDLE
        activeDrawPointerId = MotionEvent.INVALID_POINTER_ID
        strokeMutated = false
      }

      val sx = event.getX(ptrIndex) - offsetX
      val sy = event.getY(ptrIndex) - offsetY
      val effP = 0.5f

      when (touchMode) {
        TouchMode.IDLE -> {
          // Start single-finger disambiguation buffer (45ms or 8dp movement) so two-finger pinch never leaves stray dots.
          touchMode = TouchMode.PENDING_FINGER
          activeDrawPointerId = ptrId
          strokeMutated = false
          pendingDownX = sx
          pendingDownY = sy
          pendingDownPressure = effP
          pendingDownTimeMs = event.eventTime
          return true
        }
        TouchMode.PENDING_FINGER -> {
          val density = resources.displayMetrics.density.coerceAtLeast(1f)
          val movedPx = hypot(sx - pendingDownX, sy - pendingDownY)
          val elapsedMs = event.eventTime - pendingDownTimeMs
          if (movedPx >= 8f * density || elapsedMs >= 45L) {
            touchMode = TouchMode.DRAWING_FINGER
            onStrokeBegan?.invoke()
            NativeCanvasBridge.nativeSetViewport(scale, panX, panY, rotationRad)
            lastEventTimeMs = pendingDownTimeMs
            val c1 = NativeCanvasBridge.nativePushPointer(
              0,
              2,
              pendingDownX,
              pendingDownY,
              pendingDownPressure,
              0f,
              0f,
              10.0,
            )
            emitPluginSampleIfNeeded(0, 2, pendingDownX, pendingDownY, pendingDownPressure, 0f, 0f, pendingDownTimeMs)
            val c2 = dispatchPointerToRust(event, ptrIndex, 2, 1, offsetX, offsetY, redraw = false)
            if (c1 || c2) {
              strokeMutated = true
              redrawFromNative()
            }
          }
          return true
        }
        TouchMode.DRAWING_FINGER -> {
          val phaseCode = if (actionMasked == MotionEvent.ACTION_CANCEL) 3 else 1
          val changed = dispatchPointerToRust(event, ptrIndex, 2, phaseCode, offsetX, offsetY)
          if (phaseCode == 1 && changed) {
            strokeMutated = true
          }
          if (phaseCode == 3) {
            touchMode = TouchMode.IDLE
            activeDrawPointerId = MotionEvent.INVALID_POINTER_ID
            strokeMutated = false
          }
          return true
        }
        else -> return true
      }
    } finally {
      cleanupLiftingPointers(event)
    }
  }

  private fun dispatchPointerToRust(
    event: MotionEvent,
    ptrIndex: Int,
    kindCode: Int,
    phaseCode: Int,
    offsetX: Float,
    offsetY: Float,
    redraw: Boolean = true,
  ): Boolean {
    var changed = false
    if (phaseCode == 1 && event.historySize > 0) {
      for (h in 0 until event.historySize) {
        val t = event.getHistoricalEventTime(h)
        val dt = computeDtimeSec(t, false)
        val (xtilt, ytilt) = extractTilt(
          event.getHistoricalAxisValue(MotionEvent.AXIS_TILT, ptrIndex, h),
          event.getHistoricalAxisValue(MotionEvent.AXIS_ORIENTATION, ptrIndex, h),
        )
        val hp = if (kindCode == 0 || kindCode == 1) {
          event.getHistoricalPressure(ptrIndex, h).let { if (it > 0.01f) it else 0.5f }
        } else {
          0.5f
        }
        if (NativeCanvasBridge.nativePushPointer(
            1,
            kindCode,
            event.getHistoricalX(ptrIndex, h) - offsetX,
            event.getHistoricalY(ptrIndex, h) - offsetY,
            hp,
            xtilt,
            ytilt,
            dt,
          )
        ) {
          changed = true
        }
        emitPluginSampleIfNeeded(
          1,
          kindCode,
          event.getHistoricalX(ptrIndex, h) - offsetX,
          event.getHistoricalY(ptrIndex, h) - offsetY,
          hp,
          xtilt,
          ytilt,
          t,
        )
      }
    }

    val dt = computeDtimeSec(event.eventTime, phaseCode == 0)
    val (xtilt, ytilt) = extractTilt(
      event.getAxisValue(MotionEvent.AXIS_TILT, ptrIndex),
      event.getAxisValue(MotionEvent.AXIS_ORIENTATION, ptrIndex),
    )
    val rawP = event.getPressure(ptrIndex)
    // Match Web PointerEvent semantics: finger/touch strokes use steady 0.5 pressure so brush
    // width and taper match the web canvas; stylus/eraser use real hardware pressure.
    val effP = when {
      phaseCode == 2 || phaseCode == 3 -> 0f
      kindCode == 0 || kindCode == 1 -> if (rawP > 0.01f) rawP else 0.5f
      else -> 0.5f
    }
    val sx = event.getX(ptrIndex) - offsetX
    val sy = event.getY(ptrIndex) - offsetY
    if (NativeCanvasBridge.nativePushPointer(
        phaseCode,
        kindCode,
        sx,
        sy,
        effP,
        xtilt,
        ytilt,
        dt,
      )
    ) {
      changed = true
    }
    emitPluginSampleIfNeeded(phaseCode, kindCode, sx, sy, effP, xtilt, ytilt, event.eventTime)

    checkPickedColor(commit = phaseCode == 2)

    if (redraw && changed) {
      redrawFromNative()
    }
    return changed
  }

  private fun handleViewportGesture(
    event: MotionEvent,
    idx0: Int,
    idx1: Int,
    offsetX: Float,
    offsetY: Float,
  ): Boolean {
    val x0 = event.getX(idx0) - offsetX
    val y0 = event.getY(idx0) - offsetY
    val x1 = event.getX(idx1) - offsetX
    val y1 = event.getY(idx1) - offsetY
    val midX = (x0 + x1) * 0.5f
    val midY = (y0 + y1) * 0.5f
    val dist = hypot(x1 - x0, y1 - y0).coerceAtLeast(1f)
    val angle = atan2(y1 - y0, x1 - x0)

    if (!gesturing || event.actionMasked == MotionEvent.ACTION_POINTER_DOWN) {
      gesturing = true
      rotationUnlocked = false
      accumulatedAngleRad = 0f
      resetRotationSnap()
      prevMidX = midX
      prevMidY = midY
      prevDist = dist
      prevAngle = angle
      return true
    }

    if (event.actionMasked == MotionEvent.ACTION_MOVE) {
      val scaleFactor = (dist / prevDist).coerceIn(0.5f, 2.0f)
      val dAngle = atan2(sin(angle - prevAngle), cos(angle - prevAngle))
      accumulatedAngleRad += dAngle
      val rawAngle = if (rotationUnlocked || abs(accumulatedAngleRad) > Math.toRadians(2.0)) {
        rotationUnlocked = true
        dAngle
      } else {
        0f
      }
      val appliedAngle = if (rawAngle != 0f) {
        applyRotationSnap(rotationRad, rawAngle, event.eventTime)
      } else {
        0f
      }
      val oldScale = scale
      val nextScale = (oldScale * scaleFactor).coerceIn(0.1f, 32f)
      val actualScale = nextScale / oldScale
      val dx = panX - prevMidX
      val dy = panY - prevMidY
      val cosA = cos(appliedAngle.toDouble()).toFloat()
      val sinA = sin(appliedAngle.toDouble()).toFloat()
      scale = nextScale
      rotationRad += appliedAngle
      panX = midX + (dx * cosA - dy * sinA) * actualScale
      panY = midY + (dx * sinA + dy * cosA) * actualScale
      prevMidX = midX
      prevMidY = midY
      prevDist = dist
      prevAngle = angle
      NativeCanvasBridge.nativeSetViewport(scale, panX, panY, rotationRad)
      notifyViewportChanged(force = false)
      redrawFromNative(viewportOnly = true)
    } else if (event.actionMasked == MotionEvent.ACTION_POINTER_UP ||
      event.actionMasked == MotionEvent.ACTION_UP ||
      event.actionMasked == MotionEvent.ACTION_CANCEL
    ) {
      notifyViewportChanged(force = true)
    }
    return true
  }

  private fun maybeEmitMultiFingerGesture(endTimeMs: Long) {
    val cb = onMultiFingerGesture ?: return
    val fingers = multiGestureMaxFingers
    if (fingers !in 2..4 || multiGestureStartTimeMs <= 0L) return
    val elapsedMs = (endTimeMs - multiGestureStartTimeMs).coerceAtLeast(0L)
    if (!multiGestureMovedBeyondTap && elapsedMs <= 300L) {
      cb.invoke("tap-$fingers")
      return
    }
    if (multiGestureMovedBeyondTap && (fingers == 2 || fingers == 3) && elapsedMs <= 320L && fingerLastCoords.isNotEmpty()) {
      val density = resources.displayMetrics.density.coerceAtLeast(1f)
      if (fingers == 2 && rotationUnlocked) return
      if (fingers == 2 && multiGestureSwipeStartDist > 0f && abs(prevDist - multiGestureSwipeStartDist) > 22f * density) {
        return
      }
      var endSumX = 0f
      var endSumY = 0f
      for (pt in fingerLastCoords.values) {
        endSumX += pt.first
        endSumY += pt.second
      }
      val count = fingerLastCoords.size.coerceAtLeast(1)
      val dx = (endSumX / count) - multiGestureSwipeStartMidX
      val dy = (endSumY / count) - multiGestureSwipeStartMidY
      val ax = abs(dx)
      val ay = abs(dy)
      if (maxOf(ax, ay) < 60f * density) return
      val dir = when {
        ax >= ay * 1.6f -> if (dx > 0f) "right" else "left"
        ay >= ax * 1.6f -> if (dy > 0f) "down" else "up"
        else -> null
      } ?: return
      val prefix = if (fingers == 2) "two" else "three"
      cb.invoke("$prefix-swipe-$dir")
    }
  }

  private fun computeDtimeSec(eventTimeMs: Long, isBegin: Boolean): Double {
    if (isBegin || lastEventTimeMs == 0L) {
      lastEventTimeMs = eventTimeMs
      return 10.0
    }
    val dt = ((eventTimeMs - lastEventTimeMs).coerceAtLeast(1L)) / 1000.0
    lastEventTimeMs = eventTimeMs
    return dt
  }

  private fun extractTilt(tiltRad: Float, orientationRad: Float): Pair<Float, Float> {
    val norm = (tiltRad / (Math.PI.toFloat() * 0.5f)).coerceIn(0f, 1f)
    val xtilt = (sin(orientationRad) * norm).coerceIn(-1f, 1f)
    val ytilt = (-cos(orientationRad) * norm).coerceIn(-1f, 1f)
    return Pair(xtilt, ytilt)
  }

  private fun emitPluginSampleIfNeeded(
    phaseCode: Int,
    kindCode: Int,
    screenX: Float,
    screenY: Float,
    pressure: Float,
    xtilt: Float,
    ytilt: Float,
    timeMs: Long,
  ) {
    if (!pluginToolActive && !pluginSampleActive) return
    val cb = onPluginPointerSample ?: return
    val dims = runCatching { NativeCanvasBridge.nativeGetDocSize() }.getOrNull() ?: return
    if (dims.size < 2 || dims[0] <= 0 || dims[1] <= 0) return
    val s = scale.coerceAtLeast(0.001f)
    val dx = screenX - panX
    val dy = screenY - panY
    val cosR = cos((-rotationRad).toDouble()).toFloat()
    val sinR = sin((-rotationRad).toDouble()).toFloat()
    val docX = (dx * cosR - dy * sinR) / s
    val docY = (dx * sinR + dy * cosR) / s
    val normX = docX / dims[0].toFloat()
    val normY = docY / dims[1].toFloat()
    cb.invoke(phaseCode, kindCode, normX, normY, pressure, xtilt, ytilt, timeMs)
  }
}
