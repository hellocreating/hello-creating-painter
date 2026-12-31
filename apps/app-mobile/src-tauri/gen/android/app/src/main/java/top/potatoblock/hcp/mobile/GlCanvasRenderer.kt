// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

package top.potatoblock.hcp.mobile

import android.graphics.SurfaceTexture
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLSurface
import android.opengl.GLES20
import android.util.Log
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import kotlin.math.cos
import kotlin.math.sin

/**
 * Hardware-accelerated OpenGL ES 2.0 / EGL14 canvas renderer.
 *
 * - Uploads full document RGBA8 via `glTexImage2D` only on open/resize.
 * - Uploads brush stroke updates via `glTexSubImage2D` for the tight dirty rect only (zero full-frame copy).
 * - Performs pan / zoom / rotation on the GPU in the vertex shader (zero CPU pixel work during gestures).
 */
internal class GlCanvasRenderer {
  private var eglDisplay: EGLDisplay = EGL14.EGL_NO_DISPLAY
  private var eglContext: EGLContext = EGL14.EGL_NO_CONTEXT
  private var eglSurface: EGLSurface = EGL14.EGL_NO_SURFACE
  private var programId = 0
  private var textureId = 0

  @Volatile
  private var texWidth = 0

  @Volatile
  private var texHeight = 0

  private var aPosLoc = -1
  private var aUvLoc = -1
  private var uTexLoc = -1
  private var uMvpLoc = -1

  private val quadBuf: FloatBuffer = ByteBuffer.allocateDirect(4 * 4 * 4)
    .order(ByteOrder.nativeOrder())
    .asFloatBuffer()
    .apply {
      // Interleaved (x, y, u, v) for unit quad [0,1]x[0,1]
      put(
        floatArrayOf(
          0f, 0f, 0f, 0f,
          1f, 0f, 1f, 0f,
          0f, 1f, 0f, 1f,
          1f, 1f, 1f, 1f,
        ),
      )
      position(0)
    }

  private val mvpMatrix = FloatArray(16)
  private var uploadBuf: ByteBuffer? = null

  val isReady: Boolean
    get() = eglSurface != EGL14.EGL_NO_SURFACE && programId != 0 && textureId != 0

  fun init(surfaceTexture: SurfaceTexture): Boolean {
    release()
    eglDisplay = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
    if (eglDisplay == EGL14.EGL_NO_DISPLAY) return false
    val version = IntArray(2)
    if (!EGL14.eglInitialize(eglDisplay, version, 0, version, 1)) return false

    val configAttribs = intArrayOf(
      EGL14.EGL_RED_SIZE, 8,
      EGL14.EGL_GREEN_SIZE, 8,
      EGL14.EGL_BLUE_SIZE, 8,
      EGL14.EGL_ALPHA_SIZE, 8,
      EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT,
      EGL14.EGL_NONE,
    )
    val configs = arrayOfNulls<EGLConfig>(1)
    val numConfigs = IntArray(1)
    if (!EGL14.eglChooseConfig(eglDisplay, configAttribs, 0, configs, 0, 1, numConfigs, 0) || numConfigs[0] <= 0) {
      release()
      return false
    }
    val config = configs[0] ?: run {
      release()
      return false
    }

    val ctxAttribs = intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE)
    eglContext = EGL14.eglCreateContext(eglDisplay, config, EGL14.EGL_NO_CONTEXT, ctxAttribs, 0)
    if (eglContext == EGL14.EGL_NO_CONTEXT) {
      release()
      return false
    }

    val surfAttribs = intArrayOf(EGL14.EGL_NONE)
    eglSurface = EGL14.eglCreateWindowSurface(eglDisplay, config, surfaceTexture, surfAttribs, 0)
    if (eglSurface == EGL14.EGL_NO_SURFACE) {
      release()
      return false
    }

    if (!EGL14.eglMakeCurrent(eglDisplay, eglSurface, eglSurface, eglContext)) {
      release()
      return false
    }

    programId = buildProgram(VERTEX_SHADER, FRAGMENT_SHADER)
    if (programId == 0) {
      release()
      return false
    }
    aPosLoc = GLES20.glGetAttribLocation(programId, "aPos")
    aUvLoc = GLES20.glGetAttribLocation(programId, "aUv")
    uTexLoc = GLES20.glGetUniformLocation(programId, "uTex")
    uMvpLoc = GLES20.glGetUniformLocation(programId, "uMvp")

    val tex = IntArray(1)
    GLES20.glGenTextures(1, tex, 0)
    textureId = tex[0]
    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, textureId)
    GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
    GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_NEAREST)
    GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
    GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
    GLES20.glPixelStorei(GLES20.GL_UNPACK_ALIGNMENT, 1)
    Log.i("HcpNativeCanvas", "GLES20 renderer initialized (tex=$textureId)")
    return true
  }

  fun hasTextureFor(docW: Int, docH: Int): Boolean = texWidth == docW && texHeight == docH && texWidth > 0

  /** Invalidates the cached GPU texture dimensions so the next draw performs a full re-upload. */
  fun invalidateTexture() {
    texWidth = 0
    texHeight = 0
  }

  fun uploadFullTexture(docW: Int, docH: Int, rgba: ByteArray) {
    if (!isReady || docW <= 0 || docH <= 0 || rgba.size < docW * docH * 4) return
    makeCurrent()
    val buf = ensureDirectBuffer(docW * docH * 4)
    buf.clear()
    buf.put(rgba, 0, docW * docH * 4)
    buf.position(0)
    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, textureId)
    GLES20.glTexImage2D(
      GLES20.GL_TEXTURE_2D,
      0,
      GLES20.GL_RGBA,
      docW,
      docH,
      0,
      GLES20.GL_RGBA,
      GLES20.GL_UNSIGNED_BYTE,
      buf,
    )
    texWidth = docW
    texHeight = docH
  }

  /** Uploads only the dirty sub-rectangle `[x, y, w, h]` into the existing GPU texture. */
  fun uploadDirtySubRect(x: Int, y: Int, w: Int, h: Int, packedBytes: ByteArray, offset: Int) {
    if (!isReady || w <= 0 || h <= 0 || texWidth <= 0 || texHeight <= 0) return
    val byteCount = w * h * 4
    if (offset + byteCount > packedBytes.size) return
    makeCurrent()
    val buf = ensureDirectBuffer(byteCount)
    buf.clear()
    buf.put(packedBytes, offset, byteCount)
    buf.position(0)
    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, textureId)
    GLES20.glTexSubImage2D(
      GLES20.GL_TEXTURE_2D,
      0,
      x,
      y,
      w,
      h,
      GLES20.GL_RGBA,
      GLES20.GL_UNSIGNED_BYTE,
      buf,
    )
  }

  fun render(
    surfaceW: Int,
    surfaceH: Int,
    docW: Int,
    docH: Int,
    scale: Float,
    panX: Float,
    panY: Float,
    rotationRad: Float,
  ) {
    if (!isReady || surfaceW <= 0 || surfaceH <= 0 || docW <= 0 || docH <= 0) return
    makeCurrent()
    GLES20.glViewport(0, 0, surfaceW, surfaceH)
    // #181818 workspace background
    GLES20.glClearColor(0x18 / 255f, 0x18 / 255f, 0x18 / 255f, 1f)
    GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)

    // Map unit quad [0,1]x[0,1] -> doc [0,docW]x[0,docH] -> scale -> rotate -> translate(pan) -> NDC [-1,1]
    val c = cos(rotationRad.toDouble()).toFloat()
    val s = sin(rotationRad.toDouble()).toFloat()
    val sx = docW * scale
    val sy = docH * scale
    val invW = 2f / surfaceW.toFloat()
    val invH = -2f / surfaceH.toFloat()

    // Column-major 4x4 matrix
    mvpMatrix[0] = (sx * c) * invW
    mvpMatrix[1] = (sx * s) * invH
    mvpMatrix[2] = 0f
    mvpMatrix[3] = 0f

    mvpMatrix[4] = (-sy * s) * invW
    mvpMatrix[5] = (sy * c) * invH
    mvpMatrix[6] = 0f
    mvpMatrix[7] = 0f

    mvpMatrix[8] = 0f
    mvpMatrix[9] = 0f
    mvpMatrix[10] = 1f
    mvpMatrix[11] = 0f

    mvpMatrix[12] = panX * invW - 1f
    mvpMatrix[13] = panY * invH + 1f
    mvpMatrix[14] = 0f
    mvpMatrix[15] = 1f

    GLES20.glUseProgram(programId)
    GLES20.glUniformMatrix4fv(uMvpLoc, 1, false, mvpMatrix, 0)
    GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, textureId)
    GLES20.glUniform1i(uTexLoc, 0)

    quadBuf.position(0)
    GLES20.glEnableVertexAttribArray(aPosLoc)
    GLES20.glVertexAttribPointer(aPosLoc, 2, GLES20.GL_FLOAT, false, 16, quadBuf)

    quadBuf.position(2)
    GLES20.glEnableVertexAttribArray(aUvLoc)
    GLES20.glVertexAttribPointer(aUvLoc, 2, GLES20.GL_FLOAT, false, 16, quadBuf)

    GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)

    GLES20.glDisableVertexAttribArray(aPosLoc)
    GLES20.glDisableVertexAttribArray(aUvLoc)
    EGL14.eglSwapBuffers(eglDisplay, eglSurface)
  }

  fun release() {
    if (eglDisplay != EGL14.EGL_NO_DISPLAY) {
      EGL14.eglMakeCurrent(eglDisplay, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
      if (eglSurface != EGL14.EGL_NO_SURFACE) {
        EGL14.eglDestroySurface(eglDisplay, eglSurface)
      }
      if (eglContext != EGL14.EGL_NO_CONTEXT) {
        EGL14.eglDestroyContext(eglDisplay, eglContext)
      }
      EGL14.eglTerminate(eglDisplay)
    }
    eglDisplay = EGL14.EGL_NO_DISPLAY
    eglContext = EGL14.EGL_NO_CONTEXT
    eglSurface = EGL14.EGL_NO_SURFACE
    programId = 0
    textureId = 0
    texWidth = 0
    texHeight = 0
  }

  private fun makeCurrent() {
    if (EGL14.eglGetCurrentContext() != eglContext || EGL14.eglGetCurrentSurface(EGL14.EGL_DRAW) != eglSurface) {
      EGL14.eglMakeCurrent(eglDisplay, eglSurface, eglSurface, eglContext)
    }
  }

  private fun ensureDirectBuffer(minBytes: Int): ByteBuffer {
    val cur = uploadBuf
    if (cur != null && cur.capacity() >= minBytes) return cur
    val next = ByteBuffer.allocateDirect(minBytes).order(ByteOrder.nativeOrder())
    uploadBuf = next
    return next
  }

  private fun buildProgram(vsSrc: String, fsSrc: String): Int {
    val vs = compileShader(GLES20.GL_VERTEX_SHADER, vsSrc)
    val fs = compileShader(GLES20.GL_FRAGMENT_SHADER, fsSrc)
    if (vs == 0 || fs == 0) return 0
    val prog = GLES20.glCreateProgram()
    GLES20.glAttachShader(prog, vs)
    GLES20.glAttachShader(prog, fs)
    GLES20.glLinkProgram(prog)
    GLES20.glDeleteShader(vs)
    GLES20.glDeleteShader(fs)
    val status = IntArray(1)
    GLES20.glGetProgramiv(prog, GLES20.GL_LINK_STATUS, status, 0)
    if (status[0] == 0) {
      Log.e("HcpNativeCanvas", "GL link failed: ${GLES20.glGetProgramInfoLog(prog)}")
      GLES20.glDeleteProgram(prog)
      return 0
    }
    return prog
  }

  private fun compileShader(type: Int, src: String): Int {
    val id = GLES20.glCreateShader(type)
    GLES20.glShaderSource(id, src)
    GLES20.glCompileShader(id)
    val status = IntArray(1)
    GLES20.glGetShaderiv(id, GLES20.GL_COMPILE_STATUS, status, 0)
    if (status[0] == 0) {
      Log.e("HcpNativeCanvas", "GL shader failed: ${GLES20.glGetShaderInfoLog(id)}")
      GLES20.glDeleteShader(id)
      return 0
    }
    return id
  }

  companion object {
    private const val VERTEX_SHADER = """
      attribute vec2 aPos;
      attribute vec2 aUv;
      uniform mat4 uMvp;
      varying vec2 vUv;
      void main() {
        vUv = aUv;
        gl_Position = uMvp * vec4(aPos, 0.0, 1.0);
      }
    """

    private const val FRAGMENT_SHADER = """
      precision mediump float;
      uniform sampler2D uTex;
      varying vec2 vUv;
      void main() {
        gl_FragColor = texture2D(uTex, vUv);
      }
    """
  }
}
