package top.potatoblock.hcp.mobile

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Base64
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.io.File

/**
 * Android native host for HCP Mobile (Tauri v2).
 * Adds edge-to-edge safe-area CSS insets, back-button routing, pause-time
 * autosave flush, unbuffered stylus input dispatch, and SAF / share export.
 */
class MainActivity : TauriActivity() {
  private var webViewRef: WebView? = null
  private var pendingSaveBytes: ByteArray? = null

  private val saveDocumentLauncher = registerForActivityResult(
    ActivityResultContracts.CreateDocument("*/*")
  ) { uri: Uri? ->
    val bytes = pendingSaveBytes
    pendingSaveBytes = null
    if (uri != null && bytes != null) {
      runCatching {
        contentResolver.openOutputStream(uri)?.use { stream ->
          stream.write(bytes)
          stream.flush()
        }
      }
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)

    // Hide top status bar (time / battery) like Procreate; swipe from top edge reveals transiently.
    applyImmersiveStatusBar()

    ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.navigationBars() or WindowInsetsCompat.Type.displayCutout()
      )
      val density = view.resources.displayMetrics.density.coerceAtLeast(1f)
      val top = bars.top / density
      val bottom = bars.bottom / density
      val left = bars.left / density
      val right = bars.right / density
      attachWebViewIfReady()?.post {
        attachWebViewIfReady()?.evaluateJavascript(
          "(function(){var r=document.documentElement.style;" +
            "r.setProperty('--hcp-safe-top','${top}px');" +
            "r.setProperty('--hcp-safe-bottom','${bottom}px');" +
            "r.setProperty('--hcp-safe-left','${left}px');" +
            "r.setProperty('--hcp-safe-right','${right}px');})();",
          null
        )
      }
      insets
    }

    window.decorView.post { attachWebViewIfReady() }

    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        val wv = attachWebViewIfReady()
        if (wv == null) {
          isEnabled = false
          onBackPressedDispatcher.onBackPressed()
          isEnabled = true
          return
        }
        wv.evaluateJavascript("Boolean(window.__hcpAndroidBack && window.__hcpAndroidBack())") { result ->
          if (result != "true") {
            moveTaskToBack(true)
          }
        }
      }
    })
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) {
      applyImmersiveStatusBar()
    }
  }

  /** Hides the system status bar while keeping swipe-to-peek transient behavior. */
  private fun applyImmersiveStatusBar() {
    WindowInsetsControllerCompat(window, window.decorView).apply {
      isAppearanceLightStatusBars = false
      isAppearanceLightNavigationBars = false
      systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      hide(WindowInsetsCompat.Type.statusBars())
    }
  }

  override fun onPause() {
    attachWebViewIfReady()?.evaluateJavascript(
      "if(window.__hcpAndroidPause){window.__hcpAndroidPause();}",
      null
    )
    super.onPause()
  }

  override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
    if (ev.actionMasked == MotionEvent.ACTION_DOWN) {
      val toolType = ev.getToolType(0)
      if (toolType == MotionEvent.TOOL_TYPE_STYLUS || toolType == MotionEvent.TOOL_TYPE_ERASER) {
        window.decorView.requestUnbufferedDispatch(ev)
      }
    }
    return super.dispatchTouchEvent(ev)
  }

  /** Finds the Tauri-managed `WebView` once mounted and attaches the `HcpNative` JS bridge. */
  private fun attachWebViewIfReady(): WebView? {
    val existing = webViewRef
    if (existing != null) return existing
    val found = findWebView(window.decorView) ?: return null
    found.addJavascriptInterface(HcpNativeBridge(), "HcpNative")
    webViewRef = found
    return found
  }

  private fun findWebView(view: View): WebView? {
    if (view is WebView) return view
    if (view is ViewGroup) {
      for (i in 0 until view.childCount) {
        val found = findWebView(view.getChildAt(i))
        if (found != null) return found
      }
    }
    return null
  }

  /** Native file save (SAF) and system share (`FileProvider`) exposed to `window.HcpNative`. */
  inner class HcpNativeBridge {
    @JavascriptInterface
    fun saveFile(fileName: String, mimeType: String, base64Data: String) {
      val bytes = runCatching { Base64.decode(base64Data, Base64.DEFAULT) }.getOrNull() ?: return
      val safeName = fileName.ifBlank { "hcp-export" }
      runOnUiThread {
        pendingSaveBytes = bytes
        saveDocumentLauncher.launch(safeName)
      }
    }

    @JavascriptInterface
    fun shareFile(fileName: String, mimeType: String, base64Data: String) {
      val bytes = runCatching { Base64.decode(base64Data, Base64.DEFAULT) }.getOrNull() ?: return
      val safeName = fileName.replace('/', '_').replace('\\', '_').ifBlank { "hcp-export" }
      val exportDir = File(cacheDir, "exports").apply { mkdirs() }
      val outFile = File(exportDir, safeName)
      runCatching { outFile.writeBytes(bytes) }.onFailure { return }
      val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", outFile)
      runOnUiThread {
        val shareIntent = Intent(Intent.ACTION_SEND).apply {
          type = mimeType.ifBlank { "application/octet-stream" }
          putExtra(Intent.EXTRA_STREAM, uri)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        startActivity(Intent.createChooser(shareIntent, safeName))
      }
    }
  }
}
