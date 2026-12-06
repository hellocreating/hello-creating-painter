(function (global) {
  'use strict';

  /**
   * 图层合成与整板重绘：安装到 DrawingBoard.prototype。
   * 已完成笔画烘焙进每层位图缓存；未完成笔画按层叠入后再合成。
   * 支持 lock_transparent / clip_below / 图层蒙版通道。
   */
  const DrawingLayerCompositor = {
    /** 安装合成/重绘方法。 */
    install(DrawingBoardClass, helpers) {
      const proto = DrawingBoardClass.prototype;
      helpers = helpers || {};
      const cloneStrokes = helpers.cloneStrokes;
      const isHexColor = helpers.isHexColor;
      const clamp = helpers.clamp;

      /** 初始化图层与蒙版缓存表。 */
      proto._ensureLayerCacheState = function() {
        if (!this._layerCaches) this._layerCaches = new Map();
        if (!this._maskCaches) this._maskCaches = new Map();
      };

      /** 取或创建指定图层的离屏缓存（不含图层 opacity）。 */
      proto._getLayerCache = function(layerId) {
        this._ensureLayerCacheState();
        this.ensureBufferSize();
        const id = String(layerId || 'l_default');
        let entry = this._layerCaches.get(id);
        if (
          !entry
          || entry.canvas.width !== this.logicalWidth
          || entry.canvas.height !== this.logicalHeight
        ) {
          const canvas = document.createElement('canvas');
          canvas.width = this.logicalWidth;
          canvas.height = this.logicalHeight;
          entry = { canvas, ctx: canvas.getContext('2d') };
          this._layerCaches.set(id, entry);
        }
        return entry;
      };

      /** 取或创建蒙版缓存；新建时填白（全显）。 */
      proto._getMaskCache = function(layerId, options) {
        this._ensureLayerCacheState();
        this.ensureBufferSize();
        const opts = options || {};
        const id = String(layerId || 'l_default');
        let entry = this._maskCaches.get(id);
        const needNew = !entry
          || entry.canvas.width !== this.logicalWidth
          || entry.canvas.height !== this.logicalHeight;
        if (needNew) {
          const canvas = document.createElement('canvas');
          canvas.width = this.logicalWidth;
          canvas.height = this.logicalHeight;
          const ctx = canvas.getContext('2d');
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, this.logicalWidth, this.logicalHeight);
          entry = { canvas, ctx, initialized: true };
          this._maskCaches.set(id, entry);
        } else if (opts.fillWhite) {
          entry.ctx.setTransform(1, 0, 0, 1, 0, 0);
          entry.ctx.fillStyle = '#ffffff';
          entry.ctx.fillRect(0, 0, this.logicalWidth, this.logicalHeight);
        }
        return entry;
      };

      /** 清空单层颜色缓存像素。 */
      proto._clearLayerCache = function(layerId) {
        const entry = this._getLayerCache(layerId);
        entry.ctx.setTransform(1, 0, 0, 1, 0, 0);
        entry.ctx.clearRect(0, 0, this.logicalWidth, this.logicalHeight);
        return entry;
      };

      /** 丢掉全部图层与蒙版缓存（分辨率变更 / 强制重建）。 */
      proto.invalidateLayerCaches = function() {
        this._ensureLayerCacheState();
        this._layerCaches.clear();
        this._maskCaches.clear();
      };

      /** 复用合成临时画布。 */
      proto._ensureComposeTemp = function(slot) {
        const key = slot === 1 ? '_composeTemp1' : '_composeTemp0';
        const ctxKey = key + 'Ctx';
        if (!this[key]) {
          this[key] = document.createElement('canvas');
          this[ctxKey] = this[key].getContext('2d');
        }
        if (this[key].width !== this.logicalWidth || this[key].height !== this.logicalHeight) {
          this[key].width = this.logicalWidth;
          this[key].height = this.logicalHeight;
        }
        return this[ctxKey];
      };

      /** 笔画是否应留在活动层（未收尾）。 */
      proto._isLiveStroke = function(stroke) {
        if (!stroke || stroke.active === false) return false;
        const StrokePath = global.StrokePath;
        if (!StrokePath) return false;
        const style = StrokePath.styleSegment(stroke);
        if (!style || !StrokePath.isPathTool(style.tool)) return false;
        return !StrokePath.isStrokeFinished(stroke);
      };

      /** 读取图层元数据。 */
      proto._findLayerMeta = function(layerId) {
        const id = String(layerId || 'l_default');
        return (this.layersMeta || []).find(layer => String(layer.layer_id || '') === id) || null;
      };

      /** 是否锁定透明像素。 */
      proto._layerLockTransparent = function(layerId) {
        const layer = this._findLayerMeta(layerId);
        return Boolean(layer && layer.lock_transparent);
      };

      /**
       * 把已完成笔画画进对应图层颜色或蒙版缓存。
       */
      proto.bakeStroke = function(stroke) {
        if (!stroke || stroke.active === false) return false;
        const StrokePath = global.StrokePath;
        const style = StrokePath ? StrokePath.styleSegment(stroke) : (stroke.segments || [])[0];
        if (!style) return false;
        if ((style.tool || 'brush') === 'background') return false;
        const layerId = String(stroke.layer_id || 'l_default');
        const isMask = stroke.channel === 'mask';
        const entry = isMask ? this._getMaskCache(layerId) : this._getLayerCache(layerId);
        const drawOpts = {
          lockTransparent: !isMask && this._layerLockTransparent(layerId),
          maskChannel: isMask
        };
        if (StrokePath && StrokePath.isPathTool(style.tool) && typeof this.drawStroke === 'function') {
          this.drawStroke(stroke, entry.ctx, drawOpts);
        } else {
          const prev = this.context;
          this.context = entry.ctx;
          (stroke.segments || []).forEach(segment => {
            if ((segment.tool || 'brush') === 'background') return;
            this.drawSegment(segment, drawOpts);
          });
          this.context = prev;
        }
        return true;
      };

      /**
       * 从矢量重筑全部图层缓存（撤销/清空/进房/改层结构）。
       * 跳过未完成笔画，由 present 叠绘。
       */
      proto.rebuildLayerCaches = function(strokes, layersMeta) {
        if (layersMeta) this.layersMeta = (layersMeta || []).slice();
        if (strokes) this.strokes = cloneStrokes(strokes);
        this.invalidateLayerCaches();
        this.ensureBufferSize();
        (this.layersMeta || []).forEach(layer => {
          if (layer && layer.mask_enabled && layer.kind !== 'group') {
            this._getMaskCache(layer.layer_id, { fillWhite: true });
          }
        });
        const list = this.strokes || [];
        list.forEach(stroke => {
          if (stroke.active === false) return;
          if (this._isLiveStroke(stroke)) return;
          this.bakeStroke(stroke);
        });
      };

      /**
       * 将单层颜色（含 live）应用蒙版与剪贴后画到目标 buf。
       * paintSource / maskSource 可覆盖缓存（供 live 预览）。
       */
      proto._compositePaintLayer = function(buf, layer, paintSource, clipSourceCanvas, maskSource) {
        const opacity = clamp(Number(layer.opacity != null ? layer.opacity : 255), 0, 255) / 255;
        if (opacity <= 0) return;
        const layerId = String(layer.layer_id || 'l_default');
        const colorCanvas = paintSource || this._getLayerCache(layerId).canvas;
        const temp = this._ensureComposeTemp(0);
        temp.setTransform(1, 0, 0, 1, 0, 0);
        temp.clearRect(0, 0, this.logicalWidth, this.logicalHeight);
        temp.globalAlpha = 1;
        temp.globalCompositeOperation = 'source-over';
        temp.drawImage(colorCanvas, 0, 0);

        if (layer.mask_enabled) {
          const maskCanvas = maskSource
            || (this._getMaskCache(layerId) && this._getMaskCache(layerId).canvas);
          if (maskCanvas) {
            if (layer.mask_inverted) {
              const inv = this._ensureComposeTemp(1);
              inv.setTransform(1, 0, 0, 1, 0, 0);
              inv.globalCompositeOperation = 'copy';
              inv.fillStyle = '#ffffff';
              inv.fillRect(0, 0, this.logicalWidth, this.logicalHeight);
              inv.globalCompositeOperation = 'destination-out';
              inv.drawImage(maskCanvas, 0, 0);
              temp.globalCompositeOperation = 'destination-in';
              temp.drawImage(this._composeTemp1, 0, 0);
            } else {
              temp.globalCompositeOperation = 'destination-in';
              temp.drawImage(maskCanvas, 0, 0);
            }
          }
        }

        if (layer.clip_below && clipSourceCanvas) {
          temp.globalCompositeOperation = 'destination-in';
          temp.drawImage(clipSourceCanvas, 0, 0);
        }

        buf.save();
        buf.globalAlpha = opacity;
        buf.globalCompositeOperation = 'source-over';
        buf.drawImage(this._composeTemp0, 0, 0);
        buf.restore();
      };

      /**
       * 构建本层作为「下方剪贴源」的 alpha 图（颜色 × 蒙版，不含 opacity/clip）。
       */
      proto._buildClipSourceCanvas = function(layer, paintSource) {
        if (!this._clipBaseCanvas) {
          this._clipBaseCanvas = document.createElement('canvas');
          this._clipBaseCtx = this._clipBaseCanvas.getContext('2d');
        }
        if (
          this._clipBaseCanvas.width !== this.logicalWidth
          || this._clipBaseCanvas.height !== this.logicalHeight
        ) {
          this._clipBaseCanvas.width = this.logicalWidth;
          this._clipBaseCanvas.height = this.logicalHeight;
        }
        const ctx = this._clipBaseCtx;
        const layerId = String(layer.layer_id || 'l_default');
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, this.logicalWidth, this.logicalHeight);
        ctx.globalCompositeOperation = 'source-over';
        ctx.drawImage(paintSource, 0, 0);
        if (layer.mask_enabled) {
          const maskEntry = this._getMaskCache(layerId);
          if (layer.mask_inverted) {
            // 与 _compositePaintLayer 一致：白底减去蒙版 alpha 得到反相遮罩。
            const inv = this._ensureComposeTemp(1);
            inv.setTransform(1, 0, 0, 1, 0, 0);
            inv.globalCompositeOperation = 'copy';
            inv.fillStyle = '#ffffff';
            inv.fillRect(0, 0, this.logicalWidth, this.logicalHeight);
            inv.globalCompositeOperation = 'destination-out';
            inv.drawImage(maskEntry.canvas, 0, 0);
            ctx.globalCompositeOperation = 'destination-in';
            ctx.drawImage(this._composeTemp1, 0, 0);
          } else {
            ctx.globalCompositeOperation = 'destination-in';
            ctx.drawImage(maskEntry.canvas, 0, 0);
          }
        }
        ctx.globalCompositeOperation = 'source-over';
        return this._clipBaseCanvas;
      };

      /**
       * 合成到主画布：背景 + 各层（mask→clip→opacity）+ 按层叠入未完成笔画。
       */
      proto.present = function(options) {
        const settings = options || {};
        const extraActive = settings.extraActiveStroke || null;
        const skipIds = settings.skipLiveStrokeIds || null;
        this.ensureBufferSize();
        this.applySmoothing();
        this._ensureLayerCacheState();

        const main = this.context;
        const buf = this._bufferCtx;
        buf.setTransform(1, 0, 0, 1, 0, 0);
        const useLayers = this.layersMeta && this.layersMeta.length;
        if (useLayers) {
          buf.fillStyle = this.defaultBackground;
          buf.fillRect(0, 0, this.logicalWidth, this.logicalHeight);
          this.backgroundColor = this.defaultBackground;
          this.canvas.style.backgroundColor = this.defaultBackground;
        } else {
          this._clearDrawBufferInto(buf, false);
        }

        const sorted = useLayers
          ? this.layersMeta.slice().sort((a, b) => (a.order || 0) - (b.order || 0))
          : [{ layer_id: 'l_default', kind: 'paint', visible: true, opacity: 255, order: 0 }];
        const layerById = new Map(sorted.map(layer => [String(layer.layer_id || 'l_default'), layer]));
        const isVisible = layer => {
          if (!layer || layer.visible === false) return false;
          let parentId = layer.parent_id || '';
          while (parentId) {
            const parent = layerById.get(String(parentId));
            if (!parent || parent.visible === false) return false;
            parentId = parent.parent_id || '';
          }
          return true;
        };

        const live = (this.strokes || []).filter(stroke => {
          if (!this._isLiveStroke(stroke)) return false;
          if (skipIds && skipIds.has(String(stroke.stroke_id))) return false;
          if (extraActive && stroke.stroke_id === extraActive.stroke_id
            && stroke.owner_id === extraActive.owner_id) return false;
          return true;
        });
        if (extraActive && extraActive.active !== false) {
          live.push(extraActive);
        }

        const liveByLayer = new Map();
        live.forEach(stroke => {
          const lid = String(stroke.layer_id || 'l_default');
          if (!liveByLayer.has(lid)) liveByLayer.set(lid, []);
          liveByLayer.get(lid).push(stroke);
        });

        let lastClipBase = null;
        const paintOrder = sorted.filter(layer => layer.kind !== 'group' && isVisible(layer));

        paintOrder.forEach(layer => {
          const layerId = String(layer.layer_id || 'l_default');
          const entry = this._getLayerCache(layerId);
          const layerLive = liveByLayer.get(layerId) || [];
          const colorLive = layerLive.filter(stroke => stroke.channel !== 'mask');
          const maskLive = layerLive.filter(stroke => stroke.channel === 'mask');
          let paintSource = entry.canvas;
          let maskOverride = null;

          if (colorLive.length) {
            if (!this._liveColorCanvas) {
              this._liveColorCanvas = document.createElement('canvas');
              this._liveColorCtx = this._liveColorCanvas.getContext('2d');
            }
            if (
              this._liveColorCanvas.width !== this.logicalWidth
              || this._liveColorCanvas.height !== this.logicalHeight
            ) {
              this._liveColorCanvas.width = this.logicalWidth;
              this._liveColorCanvas.height = this.logicalHeight;
            }
            const temp = this._liveColorCtx;
            temp.setTransform(1, 0, 0, 1, 0, 0);
            temp.clearRect(0, 0, this.logicalWidth, this.logicalHeight);
            temp.globalCompositeOperation = 'source-over';
            temp.drawImage(entry.canvas, 0, 0);
            colorLive.forEach(stroke => {
              const drawOpts = {
                lockTransparent: this._layerLockTransparent(layerId),
                maskChannel: false
              };
              if (typeof this.drawStroke === 'function') this.drawStroke(stroke, temp, drawOpts);
              else {
                const prev = this.context;
                this.context = temp;
                (stroke.segments || []).forEach(segment => this.drawSegment(segment, drawOpts));
                this.context = prev;
              }
            });
            paintSource = this._liveColorCanvas;
          }

          if (maskLive.length && layer.mask_enabled) {
            if (!this._liveMaskCanvas) {
              this._liveMaskCanvas = document.createElement('canvas');
              this._liveMaskCtx = this._liveMaskCanvas.getContext('2d');
            }
            if (
              this._liveMaskCanvas.width !== this.logicalWidth
              || this._liveMaskCanvas.height !== this.logicalHeight
            ) {
              this._liveMaskCanvas.width = this.logicalWidth;
              this._liveMaskCanvas.height = this.logicalHeight;
            }
            const maskEntry = this._getMaskCache(layerId);
            const maskTemp = this._liveMaskCtx;
            maskTemp.setTransform(1, 0, 0, 1, 0, 0);
            maskTemp.clearRect(0, 0, this.logicalWidth, this.logicalHeight);
            maskTemp.globalCompositeOperation = 'source-over';
            maskTemp.drawImage(maskEntry.canvas, 0, 0);
            maskLive.forEach(stroke => {
              if (typeof this.drawStroke === 'function') {
                this.drawStroke(stroke, maskTemp, { maskChannel: true });
              }
            });
            maskOverride = this._liveMaskCanvas;
          }

          const clipSrc = layer.clip_below ? lastClipBase : null;
          this._compositePaintLayer(buf, layer, paintSource, clipSrc, maskOverride);
          // 剪贴链共用下方基座：仅非剪贴层更新 clip 源。
          if (!layer.clip_below) {
            lastClipBase = this._buildClipSourceCanvas(layer, paintSource);
          }
        });

        main.setTransform(1, 0, 0, 1, 0, 0);
        main.save();
        main.globalCompositeOperation = 'copy';
        main.drawImage(this._buffer, 0, 0);
        main.restore();
      };

      /** 把清屏逻辑画进指定 ctx（扁平模式仍扫描 background 段）。 */
      proto._clearDrawBufferInto = function(ctx, useLayerMode) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        if (useLayerMode) {
          ctx.fillStyle = this.defaultBackground;
          ctx.fillRect(0, 0, this.logicalWidth, this.logicalHeight);
          this.backgroundColor = this.defaultBackground;
          this.canvas.style.backgroundColor = this.defaultBackground;
          return;
        }
        let fillColor = this.defaultBackground;
        this.strokes.forEach(stroke => {
          if (stroke.active === false) return;
          (stroke.segments || []).forEach(segment => {
            if ((segment.tool || 'brush') === 'background' && isHexColor(segment.color)) {
              fillColor = segment.color.toLowerCase();
            }
          });
        });
        ctx.fillStyle = fillColor;
        ctx.fillRect(0, 0, this.logicalWidth, this.logicalHeight);
        this.backgroundColor = fillColor;
        this.canvas.style.backgroundColor = fillColor;
      };

      proto.ensureBufferSize = function() {
        if (this._buffer.width !== this.logicalWidth || this._buffer.height !== this.logicalHeight) {
          this._buffer.width = this.logicalWidth;
          this._buffer.height = this.logicalHeight;
          this.invalidateLayerCaches();
        }
      };

      /**
       * 全量重绘：重建图层缓存并 present。
       * 笔画很多时仍 O(全部已完成笔画)，但抬笔增量走 bakeStroke + present。
       */
      proto.redraw = function(strokes, layersMeta) {
        if (layersMeta) this.layersMeta = (layersMeta || []).slice();
        if (strokes) this.strokes = cloneStrokes(strokes);
        this.rebuildLayerCaches(this.strokes, this.layersMeta);
        this.present();
      };

      proto._clearDrawBuffer = function(useLayerMode) {
        this._clearDrawBufferInto(this.context, useLayerMode);
      };

      /** 兼容旧调用：按层矢量重放（无缓存时的退化路径）。 */
      proto.redrawLayers = function(layersMeta, strokes) {
        this.redraw(strokes, layersMeta);
      };

      proto._redrawFlat = function(strokes) {
        if (strokes) this.strokes = cloneStrokes(strokes);
        this.rebuildLayerCaches(this.strokes, this.layersMeta);
        this.present();
      };

      /** 返回图层缓存 canvas，供缩略图复用。 */
      proto.getLayerCacheCanvas = function(layerId) {
        this._ensureLayerCacheState();
        const entry = this._layerCaches.get(String(layerId || 'l_default'));
        return entry ? entry.canvas : null;
      };

      /** 返回蒙版缓存 canvas（若有）。 */
      proto.getMaskCacheCanvas = function(layerId) {
        this._ensureLayerCacheState();
        const entry = this._maskCaches.get(String(layerId || 'l_default'));
        return entry ? entry.canvas : null;
      };

      /** 启用蒙版时确保存在全白蒙版缓存。 */
      proto.ensureMaskInitialized = function(layerId) {
        this._getMaskCache(layerId);
      };
    }
  };

  global.DrawingLayerCompositor = DrawingLayerCompositor;
})(typeof window !== 'undefined' ? window : globalThis);
