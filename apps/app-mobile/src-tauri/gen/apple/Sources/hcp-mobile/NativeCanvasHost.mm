// SPDX-FileCopyrightText: 2026 hyhpdyr <x@124.hk>
//
// SPDX-License-Identifier: MPL-2.0

#import <Foundation/Foundation.h>
#import <Metal/Metal.h>
#import <QuartzCore/QuartzCore.h>
#import <UIKit/UIKit.h>
#import <UIKit/UIGestureRecognizerSubclass.h>
#import <WebKit/WebKit.h>

#include <math.h>
#include <vector>

#import "NativeCanvasBridge.h"

static NSString *const kHcpMetalShaderSource = @R"(
#include <metal_stdlib>
using namespace metal;

struct Uniforms {
  float2 viewportSize;
  float2 docSize;
  float2 pan;
  float scale;
  float rotationRad;
};

struct VertexOut {
  float4 position [[position]];
  float2 uv;
};

vertex VertexOut hcp_canvas_vert(uint vid [[vertex_id]], constant Uniforms &u [[buffer(0)]]) {
  const float2 corners[4] = {
    float2(0.0, 0.0),
    float2(1.0, 0.0),
    float2(0.0, 1.0),
    float2(1.0, 1.0),
  };
  float2 uv = corners[vid];
  float2 docPt = uv * u.docSize;
  float c = cos(u.rotationRad);
  float s = sin(u.rotationRad);
  float2 scaled = docPt * u.scale;
  float2 rotated = float2(scaled.x * c - scaled.y * s, scaled.x * s + scaled.y * c);
  float2 screenPt = rotated + u.pan;

  float ndcX = (screenPt.x / max(u.viewportSize.x, 1.0)) * 2.0 - 1.0;
  float ndcY = 1.0 - (screenPt.y / max(u.viewportSize.y, 1.0)) * 2.0;

  VertexOut out;
  out.position = float4(ndcX, ndcY, 0.0, 1.0);
  out.uv = uv;
  return out;
}

fragment float4 hcp_canvas_frag(
    VertexOut in [[stage_in]],
    texture2d<float> tex [[texture(0)]],
    sampler samp [[sampler(0)]]
) {
  return tex.sample(samp, in.uv);
}
)";

struct HcpCanvasUniforms {
  float viewportW;
  float viewportH;
  float docW;
  float docH;
  float panX;
  float panY;
  float scale;
  float rotationRad;
};

/**
 * Native iOS Metal (`CAMetalLayer`) canvas mounted directly underneath the transparent `WKWebView`.
 *
 * - Presents straight-RGBA8 frames pulled from Rust (`hcp_native_canvas_c_copy_rgba`) via a
 *   `MTLPixelFormatRGBA8Unorm` texture and a lightweight Metal quad shader.
 * - Keeps viewport transform (scale, pan, rotation) synchronized with Rust `NativeCanvasController`.
 */
@interface HcpNativeCanvasView : UIView

@property(nonatomic, assign) BOOL canvasActive;
@property(nonatomic, assign) float viewScale;
@property(nonatomic, assign) float panX;
@property(nonatomic, assign) float panY;
@property(nonatomic, assign) float rotationRad;

- (void)fitDocumentToSurface;
- (void)redrawFromNative;

@end

@implementation HcpNativeCanvasView {
  id<MTLDevice> _device;
  id<MTLCommandQueue> _commandQueue;
  id<MTLRenderPipelineState> _pipeline;
  id<MTLSamplerState> _sampler;
  id<MTLTexture> _docTexture;
  uint32_t _texW;
  uint32_t _texH;
  std::vector<uint8_t> _rgbaBuffer;
}

+ (Class)layerClass {
  return [CAMetalLayer class];
}

- (instancetype)initWithFrame:(CGRect)frame {
  self = [super initWithFrame:frame];
  if (self) {
    _viewScale = 1.0f;
    _panX = 0.0f;
    _panY = 0.0f;
    _rotationRad = 0.0f;
    _canvasActive = NO;
    self.hidden = YES;
    self.opaque = YES;
    self.backgroundColor = [UIColor colorWithRed:0x18 / 255.0 green:0x18 / 255.0 blue:0x18 / 255.0 alpha:1.0];
    self.contentScaleFactor = UIScreen.mainScreen.nativeScale;
    [self setupMetal];
  }
  return self;
}

- (void)setupMetal {
  _device = MTLCreateSystemDefaultDevice();
  if (!_device) return;

  CAMetalLayer *metalLayer = (CAMetalLayer *)self.layer;
  metalLayer.device = _device;
  metalLayer.pixelFormat = MTLPixelFormatBGRA8Unorm;
  metalLayer.framebufferOnly = YES;
  metalLayer.contentsScale = self.contentScaleFactor;

  _commandQueue = [_device newCommandQueue];

  NSError *err = nil;
  id<MTLLibrary> lib = [_device newLibraryWithSource:kHcpMetalShaderSource options:nil error:&err];
  if (!lib) return;

  id<MTLFunction> vert = [lib newFunctionWithName:@"hcp_canvas_vert"];
  id<MTLFunction> frag = [lib newFunctionWithName:@"hcp_canvas_frag"];
  if (!vert || !frag) return;

  MTLRenderPipelineDescriptor *desc = [[MTLRenderPipelineDescriptor alloc] init];
  desc.vertexFunction = vert;
  desc.fragmentFunction = frag;
  desc.colorAttachments[0].pixelFormat = metalLayer.pixelFormat;
  _pipeline = [_device newRenderPipelineStateWithDescriptor:desc error:&err];

  MTLSamplerDescriptor *sampDesc = [[MTLSamplerDescriptor alloc] init];
  sampDesc.minFilter = MTLSamplerMinMagFilterLinear;
  sampDesc.magFilter = MTLSamplerMinMagFilterLinear;
  sampDesc.sAddressMode = MTLSamplerAddressModeClampToEdge;
  sampDesc.tAddressMode = MTLSamplerAddressModeClampToEdge;
  _sampler = [_device newSamplerStateWithDescriptor:sampDesc];
}

- (void)layoutSubviews {
  [super layoutSubviews];
  CAMetalLayer *metalLayer = (CAMetalLayer *)self.layer;
  CGFloat s = self.contentScaleFactor > 0 ? self.contentScaleFactor : UIScreen.mainScreen.nativeScale;
  metalLayer.contentsScale = s;
  metalLayer.drawableSize = CGSizeMake(
      fmax(self.bounds.size.width * s, 1.0),
      fmax(self.bounds.size.height * s, 1.0)
  );
  if (_canvasActive) {
    [self redrawFromNative];
  }
}

- (void)setCanvasActive:(BOOL)canvasActive {
  _canvasActive = canvasActive;
  dispatch_async(dispatch_get_main_queue(), ^{
    self.hidden = !canvasActive;
    if (canvasActive) {
      [self redrawFromNative];
    }
  });
}

- (void)fitDocumentToSurface {
  uint32_t docW = 0, docH = 0;
  hcp_native_canvas_c_get_doc_size(&docW, &docH);
  CGFloat s = self.contentScaleFactor > 0 ? self.contentScaleFactor : 1.0;
  float viewW = (float)(self.bounds.size.width * s);
  float viewH = (float)(self.bounds.size.height * s);
  if (docW == 0 || docH == 0 || viewW <= 0.0f || viewH <= 0.0f) return;

  const float margin = 0.92f;
  _viewScale = fminf(viewW / (float)docW, viewH / (float)docH) * margin;
  _panX = (viewW - (float)docW * _viewScale) * 0.5f;
  _panY = (viewH - (float)docH * _viewScale) * 0.5f;
  _rotationRad = 0.0f;
  hcp_native_canvas_c_set_viewport(_viewScale, _panX, _panY, _rotationRad);
}

- (void)redrawFromNative {
  if (!_device || !_commandQueue || !_pipeline || !_sampler) return;
  if (self.hidden) return;

  uint32_t docW = 0, docH = 0;
  hcp_native_canvas_c_get_doc_size(&docW, &docH);
  if (docW == 0 || docH == 0) return;

  size_t needed = (size_t)docW * (size_t)docH * 4;
  if (_rgbaBuffer.size() < needed) {
    _rgbaBuffer.resize(needed);
  }
  size_t copied = hcp_native_canvas_c_copy_rgba(_rgbaBuffer.data(), _rgbaBuffer.size());
  if (copied < needed) return;

  if (!_docTexture || _texW != docW || _texH != docH) {
    MTLTextureDescriptor *texDesc = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm
                                                                                       width:docW
                                                                                      height:docH
                                                                                   mipmapped:NO];
    texDesc.usage = MTLTextureUsageShaderRead;
    _docTexture = [_device newTextureWithDescriptor:texDesc];
    _texW = docW;
    _texH = docH;
  }
  if (!_docTexture) return;

  MTLRegion region = MTLRegionMake2D(0, 0, docW, docH);
  [_docTexture replaceRegion:region mipmapLevel:0 withBytes:_rgbaBuffer.data() bytesPerRow:docW * 4];

  CAMetalLayer *metalLayer = (CAMetalLayer *)self.layer;
  id<CAMetalDrawable> drawable = [metalLayer nextDrawable];
  if (!drawable) return;

  MTLRenderPassDescriptor *pass = [MTLRenderPassDescriptor renderPassDescriptor];
  pass.colorAttachments[0].texture = drawable.texture;
  pass.colorAttachments[0].loadAction = MTLLoadActionClear;
  pass.colorAttachments[0].storeAction = MTLStoreActionStore;
  pass.colorAttachments[0].clearColor = MTLClearColorMake(0x18 / 255.0, 0x18 / 255.0, 0x18 / 255.0, 1.0);

  id<MTLCommandBuffer> cmd = [_commandQueue commandBuffer];
  id<MTLRenderCommandEncoder> enc = [cmd renderCommandEncoderWithDescriptor:pass];
  if (!enc) return;

  HcpCanvasUniforms uniforms = {
      (float)drawable.texture.width,
      (float)drawable.texture.height,
      (float)docW,
      (float)docH,
      _panX,
      _panY,
      _viewScale,
      _rotationRad,
  };

  [enc setRenderPipelineState:_pipeline];
  [enc setVertexBytes:&uniforms length:sizeof(uniforms) atIndex:0];
  [enc setFragmentTexture:_docTexture atIndex:0];
  [enc setFragmentSamplerState:_sampler atIndex:0];
  [enc drawPrimitives:MTLPrimitiveTypeTriangleStrip vertexStart:0 vertexCount:4];
  [enc endEncoding];

  [cmd presentDrawable:drawable];
  [cmd commit];
}

@end

/**
 * Intercepts Apple Pencil (`UITouchTypePencil`) with coalesced touches + force + altitude/azimuth
 * and two-finger pan/zoom/rotate gestures directly before `WKWebView`, while letting single-finger
 * UI taps pass through to the WebView overlay.
 */
@interface HcpNativeCanvasInputRecognizer : UIGestureRecognizer

@property(nonatomic, weak) HcpNativeCanvasView *canvasView;
@property(nonatomic, weak) WKWebView *webView;
@property(nonatomic, assign) BOOL pluginToolActive;
@property(nonatomic, assign) BOOL pluginSampleActive;

@end

@implementation HcpNativeCanvasInputRecognizer {
  NSMutableSet<UITouch *> *_activeTouches;
  NSTimeInterval _lastTimestamp;
  BOOL _gesturing;
  float _prevMidX;
  float _prevMidY;
  float _prevDist;
  float _prevAngle;
}

- (instancetype)initWithCanvasView:(HcpNativeCanvasView *)canvasView {
  self = [super initWithTarget:nil action:nil];
  if (self) {
    _canvasView = canvasView;
    _activeTouches = [NSMutableSet set];
    self.cancelsTouchesInView = YES;
    self.delaysTouchesBegan = NO;
    self.delaysTouchesEnded = NO;
  }
  return self;
}

- (void)reset {
  [super reset];
  [_activeTouches removeAllObjects];
  _gesturing = NO;
  _lastTimestamp = 0.0;
}

- (UITouch *)findPencilTouch {
  for (UITouch *t in _activeTouches) {
    if (t.type == UITouchTypePencil) {
      return t;
    }
  }
  return nil;
}

- (double)computeDtimeSec:(NSTimeInterval)timestamp isBegin:(BOOL)isBegin {
  if (isBegin || _lastTimestamp <= 0.0) {
    _lastTimestamp = timestamp;
    return 10.0;
  }
  double dt = timestamp - _lastTimestamp;
  _lastTimestamp = timestamp;
  return dt > 0.0001 ? dt : 0.0001;
}

- (BOOL)dispatchPencilTouch:(UITouch *)touch
                  withEvent:(UIEvent *)event
                  phaseCode:(int32_t)phaseCode {
  HcpNativeCanvasView *cv = self.canvasView;
  if (!cv) return NO;
  CGFloat s = cv.contentScaleFactor > 0 ? cv.contentScaleFactor : 1.0;

  NSArray<UITouch *> *samples = nil;
  if (phaseCode == 1 && event) {
    samples = [event coalescedTouchesForTouch:touch];
  }
  if (!samples || samples.count == 0) {
    samples = @[ touch ];
  }

  BOOL changed = NO;
  for (NSUInteger i = 0; i < samples.count; i++) {
    UITouch *sample = samples[i];
    CGPoint pt = [sample preciseLocationInView:cv];
    float screenX = (float)(pt.x * s);
    float screenY = (float)(pt.y * s);
    float pressure = sample.maximumPossibleForce > 0.0
                         ? (float)(sample.force / sample.maximumPossibleForce)
                         : 0.5f;
    pressure = fminf(fmaxf(pressure, 0.0f), 1.0f);

    float normTilt = (float)((M_PI_2 - sample.altitudeAngle) / M_PI_2);
    normTilt = fminf(fmaxf(normTilt, 0.0f), 1.0f);
    CGVector az = [sample azimuthUnitVectorInView:cv];
    float xtilt = fminf(fmaxf((float)az.dx * normTilt, -1.0f), 1.0f);
    float ytilt = fminf(fmaxf((float)az.dy * normTilt, -1.0f), 1.0f);

    int32_t samplePhase = (phaseCode == 1) ? 1 : phaseCode;
    double dt = [self computeDtimeSec:sample.timestamp isBegin:(samplePhase == 0 && i == 0)];

    if (hcp_native_canvas_c_push_pointer(samplePhase, 0, screenX, screenY, pressure, xtilt, ytilt, dt) != 0) {
      changed = YES;
    }

    if (self.pluginToolActive || self.pluginSampleActive) {
      WKWebView *wv = self.webView;
      uint32_t docW = 0, docH = 0;
      hcp_native_canvas_c_get_doc_size(&docW, &docH);
      if (wv && docW > 0 && docH > 0) {
        float sc = fmaxf(cv.viewScale, 0.001f);
        float dx = screenX - cv.panX;
        float dy = screenY - cv.panY;
        float cosR = cosf(-cv.rotationRad);
        float sinR = sinf(-cv.rotationRad);
        float normX = ((dx * cosR - dy * sinR) / sc) / (float)docW;
        float normY = ((dx * sinR + dy * cosR) / sc) / (float)docH;
        long long timeMs = (long long)(sample.timestamp * 1000.0);
        NSString *js = [NSString stringWithFormat:
            @"window.__hcpNativePluginSample && window.__hcpNativePluginSample(%d,0,%f,%f,%f,%f,%f,%lld);",
            samplePhase, normX, normY, pressure, xtilt, ytilt, timeMs];
        dispatch_async(dispatch_get_main_queue(), ^{
          [wv evaluateJavaScript:js completionHandler:nil];
        });
      }
    }
  }

  if (changed) {
    [cv redrawFromNative];
  }
  return YES;
}

- (void)handleTwoFingerGesture:(BOOL)isBegin {
  HcpNativeCanvasView *cv = self.canvasView;
  if (!cv || _activeTouches.count < 2) return;
  CGFloat s = cv.contentScaleFactor > 0 ? cv.contentScaleFactor : 1.0;

  NSArray<UITouch *> *arr = _activeTouches.allObjects;
  CGPoint p0 = [arr[0] locationInView:cv];
  CGPoint p1 = [arr[1] locationInView:cv];
  float x0 = (float)(p0.x * s);
  float y0 = (float)(p0.y * s);
  float x1 = (float)(p1.x * s);
  float y1 = (float)(p1.y * s);

  float midX = (x0 + x1) * 0.5f;
  float midY = (y0 + y1) * 0.5f;
  float dist = fmaxf(hypotf(x1 - x0, y1 - y0), 1.0f);
  float angle = atan2f(y1 - y0, x1 - x0);

  if (isBegin || !_gesturing) {
    _gesturing = YES;
    _prevMidX = midX;
    _prevMidY = midY;
    _prevDist = dist;
    _prevAngle = angle;
    return;
  }

  float scaleFactor = dist / _prevDist;
  float dAngle = atan2f(sinf(angle - _prevAngle), cosf(angle - _prevAngle));
  float oldScale = cv.viewScale;
  float nextScale = fminf(fmaxf(oldScale * scaleFactor, 0.1f), 32.0f);
  float actualScale = nextScale / oldScale;
  float dx = cv.panX - _prevMidX;
  float dy = cv.panY - _prevMidY;
  float cosA = cosf(dAngle);
  float sinA = sinf(dAngle);

  cv.viewScale = nextScale;
  cv.rotationRad += dAngle;
  cv.panX = midX + (dx * cosA - dy * sinA) * actualScale;
  cv.panY = midY + (dx * sinA + dy * cosA) * actualScale;

  _prevMidX = midX;
  _prevMidY = midY;
  _prevDist = dist;
  _prevAngle = angle;

  hcp_native_canvas_c_set_viewport(cv.viewScale, cv.panX, cv.panY, cv.rotationRad);
  [cv redrawFromNative];
}

- (void)touchesBegan:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event {
  HcpNativeCanvasView *cv = self.canvasView;
  if (!cv || !cv.canvasActive) {
    self.state = UIGestureRecognizerStateFailed;
    return;
  }
  [_activeTouches unionSet:touches];

  UITouch *pencil = [self findPencilTouch];
  if (pencil) {
    if ([touches containsObject:pencil]) {
      [self dispatchPencilTouch:pencil withEvent:event phaseCode:0];
    }
    self.state = (self.state == UIGestureRecognizerStatePossible)
                     ? UIGestureRecognizerStateBegan
                     : UIGestureRecognizerStateChanged;
    return;
  }

  if (_activeTouches.count >= 2) {
    [self handleTwoFingerGesture:YES];
    self.state = (self.state == UIGestureRecognizerStatePossible)
                     ? UIGestureRecognizerStateBegan
                     : UIGestureRecognizerStateChanged;
  }
}

- (void)touchesMoved:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event {
  HcpNativeCanvasView *cv = self.canvasView;
  if (!cv || !cv.canvasActive) {
    self.state = UIGestureRecognizerStateFailed;
    return;
  }

  UITouch *pencil = [self findPencilTouch];
  if (pencil) {
    if ([touches containsObject:pencil]) {
      [self dispatchPencilTouch:pencil withEvent:event phaseCode:1];
    }
    self.state = UIGestureRecognizerStateChanged;
    return;
  }

  if (_activeTouches.count >= 2) {
    [self handleTwoFingerGesture:NO];
    self.state = UIGestureRecognizerStateChanged;
  }
}

- (void)touchesEnded:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event {
  UITouch *pencil = [self findPencilTouch];
  if (pencil && [touches containsObject:pencil]) {
    [self dispatchPencilTouch:pencil withEvent:event phaseCode:2];
  }
  [_activeTouches minusSet:touches];
  if (_activeTouches.count < 2) {
    _gesturing = NO;
  }
  if (_activeTouches.count == 0) {
    self.state = (self.state == UIGestureRecognizerStatePossible)
                     ? UIGestureRecognizerStateFailed
                     : UIGestureRecognizerStateEnded;
  }
}

- (void)touchesCancelled:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event {
  UITouch *pencil = [self findPencilTouch];
  if (pencil && [touches containsObject:pencil]) {
    [self dispatchPencilTouch:pencil withEvent:event phaseCode:3];
  }
  [_activeTouches minusSet:touches];
  _gesturing = NO;
  self.state = UIGestureRecognizerStateCancelled;
}

@end

static NSString *const kHcpNativeJsShim = @R"(
(function() {
  if (window.HcpNative && typeof window.HcpNative.hasNativeCanvas === 'function') return;
  var post = function(payload) {
    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.hcpNative) {
      window.webkit.messageHandlers.hcpNative.postMessage(payload);
    }
  };
  window.HcpNative = {
    hasNativeCanvas: function() { return true; },
    setNativeCanvasActive: function(active) { post({ op: 'setNativeCanvasActive', active: !!active }); },
    requestNativeCanvasRedraw: function() { post({ op: 'requestNativeCanvasRedraw' }); },
    fitNativeCanvas: function() { post({ op: 'fitNativeCanvas' }); },
    setPluginPointerMode: function(toolActive, sampleActive) {
      post({ op: 'setPluginPointerMode', toolActive: !!toolActive, sampleActive: !!sampleActive });
    }
  };
})();
)";

/**
 * Automatically mounts `HcpNativeCanvasView` underneath the Tauri-managed `WKWebView`,
 * makes the `WKWebView` transparent, attaches `HcpNativeCanvasInputRecognizer`, and
 * bridges `window.HcpNative` messages.
 */
@interface HcpNativeCanvasHost : NSObject <WKScriptMessageHandler>
@end

@implementation HcpNativeCanvasHost {
  __weak WKWebView *_webView;
  HcpNativeCanvasView *_canvasView;
  HcpNativeCanvasInputRecognizer *_recognizer;
}

+ (instancetype)shared {
  static HcpNativeCanvasHost *instance = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    instance = [[HcpNativeCanvasHost alloc] init];
  });
  return instance;
}

+ (void)load {
  NSNotificationCenter *nc = [NSNotificationCenter defaultCenter];
  [nc addObserverForName:UIApplicationDidBecomeActiveNotification
                  object:nil
                   queue:[NSOperationQueue mainQueue]
              usingBlock:^(__unused NSNotification *note) {
                [[HcpNativeCanvasHost shared] attachIfReady];
              }];
  [nc addObserverForName:UIWindowDidBecomeVisibleNotification
                  object:nil
                   queue:[NSOperationQueue mainQueue]
              usingBlock:^(__unused NSNotification *note) {
                [[HcpNativeCanvasHost shared] attachIfReady];
              }];
}

- (WKWebView *)findWebViewInView:(UIView *)view {
  if ([view isKindOfClass:[WKWebView class]]) {
    return (WKWebView *)view;
  }
  for (UIView *sub in view.subviews) {
    WKWebView *found = [self findWebViewInView:sub];
    if (found) return found;
  }
  return nil;
}

- (void)attachIfReady {
  if (_webView) return;

  WKWebView *found = nil;
  for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
    if (![scene isKindOfClass:[UIWindowScene class]]) continue;
    UIWindowScene *ws = (UIWindowScene *)scene;
    for (UIWindow *win in ws.windows) {
      found = [self findWebViewInView:win];
      if (found) break;
    }
    if (found) break;
  }
  if (!found || !found.superview) return;

  _webView = found;
  found.opaque = NO;
  found.backgroundColor = UIColor.clearColor;
  found.scrollView.backgroundColor = UIColor.clearColor;

  UIView *parent = found.superview;
  HcpNativeCanvasView *canvasView = [[HcpNativeCanvasView alloc] initWithFrame:parent.bounds];
  canvasView.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
  [parent insertSubview:canvasView atIndex:0];
  _canvasView = canvasView;

  HcpNativeCanvasInputRecognizer *rec = [[HcpNativeCanvasInputRecognizer alloc] initWithCanvasView:canvasView];
  rec.webView = found;
  [parent addGestureRecognizer:rec];
  _recognizer = rec;

  WKUserContentController *ucc = found.configuration.userContentController;
  [ucc addScriptMessageHandler:self name:@"hcpNative"];
  WKUserScript *script = [[WKUserScript alloc] initWithSource:kHcpNativeJsShim
                                                injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                             forMainFrameOnly:YES];
  [ucc addUserScript:script];
  [found evaluateJavaScript:kHcpNativeJsShim completionHandler:nil];
}

- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
  if (![message.body isKindOfClass:[NSDictionary class]]) return;
  NSDictionary *dict = (NSDictionary *)message.body;
  NSString *op = dict[@"op"];
  if (![op isKindOfClass:[NSString class]]) return;

  if ([op isEqualToString:@"setNativeCanvasActive"]) {
    BOOL active = [dict[@"active"] boolValue];
    _canvasView.canvasActive = active;
  } else if ([op isEqualToString:@"requestNativeCanvasRedraw"]) {
    [_canvasView redrawFromNative];
  } else if ([op isEqualToString:@"fitNativeCanvas"]) {
    [_canvasView fitDocumentToSurface];
    [_canvasView redrawFromNative];
  } else if ([op isEqualToString:@"setPluginPointerMode"]) {
    BOOL toolActive = [dict[@"toolActive"] boolValue];
    BOOL sampleActive = [dict[@"sampleActive"] boolValue];
    _recognizer.pluginToolActive = toolActive;
    _recognizer.pluginSampleActive = sampleActive;
    hcp_native_canvas_c_set_plugin_tool_active(toolActive ? 1 : 0);
  }
}

@end
