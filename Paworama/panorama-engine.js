/**
 * Paworama panorama renderer.
 * The equirectangular ray projection and Z-X-Y device quaternion conversion are
 * adapted from the supplied AR.Museum panorama.js. No museum UI is required.
 * Public angles (yaw, pitch, fov) are degrees. Images must be true 2:1 360° photos.
 */
const RAD = Math.PI / 180;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const wrap = n => ((n + 180) % 360 + 360) % 360 - 180;
const cancelled = () => new DOMException('Загрузка отменена.', 'AbortError');

function multiply(a, b) {
  return [
    a[0]*b[3]+a[3]*b[0]+a[1]*b[2]-a[2]*b[1],
    a[1]*b[3]+a[3]*b[1]+a[2]*b[0]-a[0]*b[2],
    a[2]*b[3]+a[3]*b[2]+a[0]*b[1]-a[1]*b[0],
    a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]
  ];
}
const yawQuaternion = angle => [0, -Math.sin(angle/2), 0, Math.cos(angle/2)];
const forward = q => [-2*(q[0]*q[2]+q[3]*q[1]), -2*(q[1]*q[2]-q[3]*q[0]), -1+2*(q[0]*q[0]+q[1]*q[1])];

function deviceQuaternion(alpha, beta, gamma, screenAngle) {
  // Same camera/screen correction as the original phone panorama implementation.
  const x = beta*RAD/2, y = alpha*RAD/2, z = -gamma*RAD/2;
  const sx = Math.sin(x), cx = Math.cos(x), sy = Math.sin(y), cy = Math.cos(y), sz = Math.sin(z), cz = Math.cos(z);
  const device = [sx*cy*cz+cx*sy*sz, cx*sy*cz-sx*cy*sz, cx*cy*sz-sx*sy*cz, cx*cy*cz+sx*sy*sz];
  return multiply(multiply(device, [-Math.SQRT1_2,0,0,Math.SQRT1_2]), [0,0,-Math.sin(screenAngle/2),Math.cos(screenAngle/2)]);
}

const PROFILES = {
  auto: { texture: 8192, dpr: 2, pixels: 6_000_000 },
  high: { texture: 8192, dpr: 2, pixels: 8_000_000 },
  ultra: { texture: 16384, dpr: 3, pixels: 12_000_000 }
};

export class PanoramaEngine {
  constructor(canvas, { onStatus, onView, onQuality } = {}) {
    if (!(canvas instanceof HTMLCanvasElement)) throw new TypeError('PanoramaEngine requires a canvas.');
    this.canvas = canvas;
    this.onStatus = onStatus;
    this.onView = onView;
    this.onQuality = onQuality;
    this.yaw = 0;
    this.pitch = 0;
    this.fov = 70;
    this.quality = 'auto';
    this.qualityInfo = {};
    this.gyroEnabled = false;
    this.disposed = false;
    this.loaded = false;
    this.contextLost = false;
    this._revision = 0;
    this._gyroRevision = 0;
    this._listeners = [];
    this._pointers = new Map();
    this._home = { yaw: 0, pitch: 0 };
    this.canvas.tabIndex = this.canvas.hasAttribute('tabindex') ? this.canvas.tabIndex : 0;
    this.canvas.style.touchAction = 'none';
    if (!this.canvas.getAttribute('aria-label')) this.canvas.setAttribute('aria-label', 'Панорама 360°. Потяните пальцем или используйте стрелки. Плюс и минус меняют масштаб.');
    this.gl = canvas.getContext('webgl', { alpha:false, antialias:false, depth:false, stencil:false, preserveDrawingBuffer:false, powerPreference:'high-performance' });
    if (!this.gl) throw new Error('Браузер не поддерживает WebGL. Откройте страницу в современном Chrome, Safari или Firefox.');
    this._initGL();
    this._bindControls();
    this._listen(canvas, 'webglcontextlost', event => {
      event.preventDefault();
      this.contextLost = true;
      if (this._frame) cancelAnimationFrame(this._frame);
      this._frame = 0;
      this._status('error', 'Графика временно недоступна. Восстанавливаю панораму…');
    });
    this._listen(canvas, 'webglcontextrestored', () => {
      if (this.disposed) return;
      try {
        this.contextLost = false;
        this._initGL();
        if (this._image) {
          const uploaded = this._createTexture(this._image);
          this._texture = uploaded.texture;
          this._textureWidth = uploaded.width;
          this._textureHeight = uploaded.height;
        }
        this.resize();
        this._status('ready', 'Панорама восстановлена.');
      } catch (error) {
        this.contextLost = true;
        this._status('error', error.message);
      }
    });
    this._listen(document, 'visibilitychange', () => {
      if (!document.hidden) {
        this._lastSensorAt = performance.now();
        this._requestDraw();
      }
    });
    if (typeof ResizeObserver === 'function') {
      this._resizeObserver = new ResizeObserver(() => this.resize());
      this._resizeObserver.observe(canvas);
    } else this._listen(window, 'resize', () => this.resize());
    this.resize();
  }

  _status(type, message, extra = {}) { this.onStatus?.({ type, message, ...extra }); }

  _listen(target, event, callback, options) {
    target.addEventListener(event, callback, options);
    this._listeners.push(() => target.removeEventListener(event, callback, options));
  }

  _initGL() {
    const gl = this.gl;
    const shaders = [];
    const program = gl.createProgram();
    const precision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)?.precision ? 'highp' : 'mediump';
    const compile = (type, source) => {
      const shader = gl.createShader(type);
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error('Не удалось подготовить графику панорамы.');
      gl.attachShader(program, shader);
    };
    try {
      compile(gl.VERTEX_SHADER, 'attribute vec2 position; varying vec2 uv; void main(){uv=position;gl_Position=vec4(position,0.0,1.0);}');
      compile(gl.FRAGMENT_SHADER, `precision ${precision} float;
        varying vec2 uv;
        uniform sampler2D panorama;
        uniform vec4 rotation;
        uniform float aspect;
        uniform float field;
        vec3 rotate(vec3 v, vec4 q){return v+2.0*cross(q.xyz,cross(q.xyz,v)+q.w*v);}
        void main(){
          vec3 ray=normalize(vec3(uv.x*aspect*field,uv.y*field,-1.0));
          vec3 d=rotate(ray,rotation);
          vec2 st=vec2(fract(atan(d.x,-d.z)/6.283185307179586+0.5),0.5-asin(clamp(d.y,-1.0,1.0))/3.141592653589793);
          gl_FragColor=vec4(texture2D(panorama,st).rgb,1.0);
        }`);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Не удалось запустить графику панорамы.');
      const buffer = gl.createBuffer();
      if (!buffer) throw new Error('Не хватает графической памяти для панорамы.');
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]), gl.STATIC_DRAW);
      gl.useProgram(program);
      const location = gl.getAttribLocation(program, 'position');
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
      this._program = program;
      this._buffer = buffer;
      this._shaders = shaders;
      this._uniforms = Object.fromEntries(['panorama','rotation','aspect','field'].map(name => [name, gl.getUniformLocation(program,name)]));
      this._maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      this._anisotropic = gl.getExtension('EXT_texture_filter_anisotropic') || gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic');
      this._precision = precision;
      gl.uniform1i(this._uniforms.panorama, 0);
      gl.disable(gl.DEPTH_TEST);
      gl.clearColor(.04,.07,.08,1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    } catch (error) {
      shaders.forEach(shader => gl.deleteShader(shader));
      gl.deleteProgram(program);
      throw error;
    }
  }

  /** Load an equirectangular panorama. The previous image stays visible on error. */
  async load(url, { yaw = 0, pitch = 0 } = {}) {
    if (this.disposed) throw new Error('Просмотр панорам закрыт.');
    if (!url || typeof url !== 'string') throw new Error('Не указан файл панорамы.');
    const revision = ++this._revision;
    this._cancelImage?.();
    this._status('loading', 'Загружаю панораму в полном качестве…');
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.decoding = 'async';
    try {
      await new Promise((resolve, reject) => {
        let done = false;
        const finish = error => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          image.onload = image.onerror = null;
          if (this._cancelImage === cancel) this._cancelImage = null;
          if (error) reject(error); else resolve();
        };
        const cancel = () => { finish(cancelled()); image.removeAttribute('src'); };
        const timer = setTimeout(() => finish(new Error('Сервер панорамы не ответил вовремя. Попробуйте ещё раз.')), 45000);
        this._cancelImage = cancel;
        image.onload = () => finish();
        image.onerror = () => finish(new Error('Панорама не загрузилась. Проверьте соединение или выберите другое место.'));
        image.src = url;
      });
      if (this.disposed || revision !== this._revision) throw cancelled();
      const width = image.naturalWidth, height = image.naturalHeight;
      if (width < 1024 || height < 512) throw new Error('Для чёткой панорамы нужен снимок минимум 1024 × 512 пикселей.');
      if (Math.abs(width/height-2) > .04) throw new Error('Нужна полная сферическая панорама 360° с пропорциями 2:1.');
      if (width > 32768 || height > 16384) throw new Error('Слишком большой снимок. Выберите панораму до 32768 × 16384 пикселей.');
      if (this.contextLost) throw new Error('Графика восстанавливается. Повторите загрузку через несколько секунд.');
      const uploaded = this._createTexture(image);
      if (this.disposed || revision !== this._revision) {
        this.gl.deleteTexture(uploaded.texture);
        throw cancelled();
      }
      const previous = this._texture;
      this._texture = uploaded.texture;
      this._textureWidth = uploaded.width;
      this._textureHeight = uploaded.height;
      this._image = image;
      this._sourceUrl = url;
      this.loaded = true;
      if (previous) this.gl.deleteTexture(previous);
      this._home = { yaw: Number.isFinite(yaw) ? wrap(yaw) : 0, pitch: Number.isFinite(pitch) ? clamp(pitch,-85,85) : 0 };
      this.reset();
      this.resize();
      this._status('ready', 'Потяните панораму или включите управление телефоном.', { quality: this.qualityInfo });
      return this.qualityInfo;
    } catch (error) {
      image.onload = image.onerror = null;
      if (revision !== this._revision || this.disposed || error.name === 'AbortError') throw cancelled();
      this._status('error', error.message);
      throw error;
    }
  }

  _createTexture(image) {
    const gl = this.gl;
    const max = Math.min(PROFILES[this.quality].texture, this._maxTexture);
    let width = Math.min(image.naturalWidth, max);
    let finalError;
    // Allocation fallback happens once while uploading, never as a timed quality
    // reduction. Existing content remains intact until a new texture succeeds.
    for (let attempt = 0; attempt < 3; attempt++, width = Math.floor(width/2)) {
      const height = Math.max(1, Math.round(width*image.naturalHeight/image.naturalWidth));
      let source = image, temporary;
      if (width !== image.naturalWidth) {
        temporary = document.createElement('canvas');
        temporary.width = width;
        temporary.height = height;
        const context = temporary.getContext('2d');
        if (!context) throw new Error('Не удалось подготовить снимок к показу.');
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = 'high';
        context.drawImage(image,0,0,width,height);
        source = temporary;
      }
      const texture = gl.createTexture();
      if (!texture) throw new Error('Не хватает графической памяти для панорамы.');
      try {
        // Discard prior non-fatal driver errors before testing this allocation.
        for (let i=0;i<8 && gl.getError()!==gl.NO_ERROR;i++) {}
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D,texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,source);
        const error = gl.getError();
        if (error !== gl.NO_ERROR || gl.isContextLost()) throw new Error('Не хватает графической памяти для снимка этого размера.');
        if (this._anisotropic) {
          const extension = this._anisotropic;
          gl.texParameterf(gl.TEXTURE_2D,extension.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(8,gl.getParameter(extension.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
        }
        if (temporary) { temporary.width=0; temporary.height=0; }
        return { texture,width,height };
      } catch (error) {
        gl.deleteTexture(texture);
        finalError = error;
        if (temporary) { temporary.width=0; temporary.height=0; }
        if (gl.isContextLost()) break;
      }
    }
    if (this._texture) gl.bindTexture(gl.TEXTURE_2D,this._texture);
    throw finalError || new Error('Не удалось загрузить текстуру панорамы.');
  }

  setQuality(quality) {
    if (!Object.hasOwn(PROFILES,quality)) throw new Error('Неизвестное качество панорамы.');
    if (this.disposed) return;
    const previousQuality = this.quality;
    this.quality = quality;
    if (this._image && !this.contextLost) {
      try {
        const uploaded = this._createTexture(this._image);
        const previous = this._texture;
        this._texture = uploaded.texture;
        this._textureWidth = uploaded.width;
        this._textureHeight = uploaded.height;
        if (previous) this.gl.deleteTexture(previous);
      } catch (error) {
        this.quality = previousQuality;
        this._status('error',error.message);
        throw error;
      }
    }
    this.resize();
    return this.qualityInfo;
  }

  resize() {
    if (this.disposed || this.contextLost) return;
    const profile = PROFILES[this.quality];
    const bounds = this.canvas.getBoundingClientRect();
    const cssWidth = Math.max(1,bounds.width), cssHeight = Math.max(1,bounds.height);
    const ratio = Math.min(globalThis.devicePixelRatio || 1,profile.dpr,Math.sqrt(profile.pixels/(cssWidth*cssHeight)));
    const width = Math.max(1,Math.round(cssWidth*ratio)), height = Math.max(1,Math.round(cssHeight*ratio));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const previous = JSON.stringify(this.qualityInfo);
    this.qualityInfo = {
      requested:this.quality,
      sourceWidth:this._image?.naturalWidth || 0,
      sourceHeight:this._image?.naturalHeight || 0,
      textureWidth:this._textureWidth || 0,
      textureHeight:this._textureHeight || 0,
      canvasWidth:width,
      canvasHeight:height,
      pixelRatio:Math.round(ratio*100)/100,
      textureLimit:Math.min(profile.texture,this._maxTexture),
      precision:this._precision,
      label:this._textureWidth ? `${this._textureWidth} × ${this._textureHeight} · ${Math.round(ratio*100)/100}×` : 'Полное качество'
    };
    if (JSON.stringify(this.qualityInfo) !== previous) this.onQuality?.(this.qualityInfo);
    this._requestDraw();
  }

  _requestDraw() {
    if (this._frame || this.disposed || this.contextLost || document.hidden) return;
    this._frame = requestAnimationFrame(() => {
      this._frame = 0;
      if (this.disposed || this.contextLost || !this._texture) return;
      const gl = this.gl;
      const rotation = this._sensorQuaternion || multiply(yawQuaternion(this.yaw*RAD),[Math.sin(this.pitch*RAD/2),0,0,Math.cos(this.pitch*RAD/2)]);
      gl.useProgram(this._program);
      gl.bindBuffer(gl.ARRAY_BUFFER,this._buffer);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D,this._texture);
      gl.viewport(0,0,this.canvas.width,this.canvas.height);
      gl.uniform1f(this._uniforms.aspect,this.canvas.width/this.canvas.height);
      gl.uniform1f(this._uniforms.field,Math.tan(this.fov*RAD/2));
      gl.uniform4fv(this._uniforms.rotation,rotation);
      gl.drawArrays(gl.TRIANGLES,0,6);
      this.onView?.({ yaw:this.yaw,pitch:this.pitch,fov:this.fov,gyroEnabled:this.gyroEnabled });
    });
  }

  reset() {
    this.yaw = this._home.yaw;
    this.pitch = this._home.pitch;
    this.fov = 70;
    this._sensorOffset = null;
    this._sensorQuaternion = null;
    this._requestDraw();
  }

  zoom(delta) {
    if (!Number.isFinite(delta)) return;
    this.fov = clamp(this.fov+delta,35,100);
    this._requestDraw();
  }

  async enableGyro() {
    if (this.disposed) throw new Error('Просмотр панорам закрыт.');
    if (this.gyroEnabled) return true;
    if (!globalThis.isSecureContext) throw new Error('Для управления телефоном откройте сайт по HTTPS. Сейчас можно вращать панораму пальцем.');
    if (!globalThis.DeviceOrientationEvent) throw new Error('В этом устройстве нет доступного датчика поворота. Вращайте панораму пальцем.');
    const revision = ++this._gyroRevision;
    try {
      const request = globalThis.DeviceOrientationEvent.requestPermission;
      // Invoke immediately in the user click, before any other asynchronous work.
      if (typeof request === 'function' && !this._sensorPermissionGranted) {
        const permission = await request.call(globalThis.DeviceOrientationEvent);
        if (permission !== 'granted') throw new Error('Доступ к датчику поворота не разрешён. Разрешите его в настройках Safari или вращайте панораму пальцем.');
        this._sensorPermissionGranted = true;
      }
      if (this.disposed || revision !== this._gyroRevision) return false;
      this.gyroEnabled = true;
      this._sensorOffset = null;
      this._sensorQuaternion = null;
      this._lastSensorAt = performance.now();
      this._orientationHandler = event => this._onOrientation(event);
      this._screenHandler = () => {
        if (this._lastOrientation) this._onOrientation(this._lastOrientation);
        this.resize();
      };
      window.addEventListener('deviceorientation',this._orientationHandler);
      window.addEventListener('orientationchange',this._screenHandler);
      globalThis.screen?.orientation?.addEventListener('change',this._screenHandler);
      this._sensorTimer = setInterval(() => {
        if (!document.hidden && performance.now()-this._lastSensorAt > 5000) {
          this.disableGyro();
          this._status('error','Датчик поворота не присылает данные. Вращайте панораму пальцем.');
        }
      },1000);
      this._status('gyro','Поворачивайте телефон и смотрите вокруг.',{ enabled:true });
      this._requestDraw();
      return true;
    } catch (error) {
      if (revision === this._gyroRevision) this._status('error',error.message);
      throw error;
    }
  }

  disableGyro() {
    ++this._gyroRevision;
    if (this._sensorQuaternion) {
      const d = forward(this._sensorQuaternion);
      this.yaw = wrap(Math.atan2(d[0],-d[2])/RAD);
      this.pitch = clamp(Math.asin(clamp(d[1],-1,1))/RAD,-89,89);
    }
    window.removeEventListener('deviceorientation',this._orientationHandler);
    window.removeEventListener('orientationchange',this._screenHandler);
    globalThis.screen?.orientation?.removeEventListener('change',this._screenHandler);
    clearInterval(this._sensorTimer);
    this.gyroEnabled = false;
    this._sensorQuaternion = null;
    this._sensorOffset = null;
    this._lastOrientation = null;
    this._requestDraw();
    this._status('gyro','Управление касанием включено.',{ enabled:false });
  }

  _onOrientation(event) {
    if (!this.gyroEnabled || document.hidden || ![event.alpha,event.beta,event.gamma].every(Number.isFinite)) return;
    this._lastSensorAt = performance.now();
    this._lastOrientation = { alpha:event.alpha,beta:event.beta,gamma:event.gamma };
    const angle = (globalThis.screen?.orientation?.angle ?? window.orientation ?? 0)*RAD;
    const raw = deviceQuaternion(event.alpha,event.beta,event.gamma,angle);
    if (this._sensorOffset == null) {
      const d = forward(raw);
      this._sensorOffset = this.yaw*RAD-Math.atan2(d[0],-d[2]);
    }
    const target = multiply(yawQuaternion(this._sensorOffset),raw);
    if (this._sensorQuaternion) {
      const current = this._sensorQuaternion;
      const sign = current.reduce((sum,n,i) => sum+n*target[i],0) < 0 ? -1 : 1;
      const smooth = current.map((n,i) => n+(target[i]*sign-n)*.6);
      const length = Math.hypot(...smooth);
      this._sensorQuaternion = smooth.map(n=>n/length);
    } else this._sensorQuaternion = target;
    const d = forward(this._sensorQuaternion);
    this.yaw = wrap(Math.atan2(d[0],-d[2])/RAD);
    this.pitch = Math.asin(clamp(d[1],-1,1))/RAD;
    this._requestDraw();
  }

  _bindControls() {
    const canvas = this.canvas;
    this._listen(canvas,'pointerdown',event => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (this.gyroEnabled) this.disableGyro();
      canvas.focus({ preventScroll:true });
      this._pointers.set(event.pointerId,{ x:event.clientX,y:event.clientY });
      try { canvas.setPointerCapture(event.pointerId); } catch { /* Optional on older browsers. */ }
      this._pinch = null;
      if (this._pointers.size === 2) {
        const [a,b] = [...this._pointers.values()];
        this._pinch = { distance:Math.hypot(a.x-b.x,a.y-b.y),fov:this.fov };
      }
    });
    this._listen(canvas,'pointermove',event => {
      const previous = this._pointers.get(event.pointerId);
      if (!previous) return;
      this._pointers.set(event.pointerId,{ x:event.clientX,y:event.clientY });
      if (this._pointers.size >= 2) {
        const [a,b] = [...this._pointers.values()];
        const distance = Math.hypot(a.x-b.x,a.y-b.y);
        if (this._pinch?.distance > 0 && distance > 0) this.fov = clamp(this._pinch.fov*this._pinch.distance/distance,35,100);
      } else {
        const sensitivity = this.fov/Math.max(250,canvas.getBoundingClientRect().height);
        this.yaw = wrap(this.yaw-(event.clientX-previous.x)*sensitivity);
        this.pitch = clamp(this.pitch+(event.clientY-previous.y)*sensitivity,-89,89);
      }
      this._requestDraw();
    });
    const release = event => {
      this._pointers.delete(event.pointerId);
      this._pinch = null;
    };
    ['pointerup','pointercancel','lostpointercapture'].forEach(type => this._listen(canvas,type,release));
    this._listen(canvas,'wheel',event => {
      event.preventDefault();
      const delta = event.deltaMode === 1 ? event.deltaY*16 : event.deltaMode === 2 ? event.deltaY*500 : event.deltaY;
      this.zoom(clamp(delta*.035,-10,10));
    },{ passive:false });
    this._listen(canvas,'keydown',event => {
      if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-','_','Home'].includes(event.key)) return;
      event.preventDefault();
      if (['+','='].includes(event.key)) { this.zoom(-5); return; }
      if (['-','_'].includes(event.key)) { this.zoom(5); return; }
      if (this.gyroEnabled) this.disableGyro();
      const step = event.shiftKey ? 12 : 4;
      if (event.key === 'ArrowLeft') this.yaw = wrap(this.yaw-step);
      if (event.key === 'ArrowRight') this.yaw = wrap(this.yaw+step);
      if (event.key === 'ArrowUp') this.pitch = clamp(this.pitch+step,-89,89);
      if (event.key === 'ArrowDown') this.pitch = clamp(this.pitch-step,-89,89);
      if (event.key === 'Home') this.reset();
      this._requestDraw();
    });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    ++this._revision;
    this._cancelImage?.();
    this.disableGyro();
    this._resizeObserver?.disconnect();
    this._listeners.splice(0).forEach(remove => remove());
    if (this._frame) cancelAnimationFrame(this._frame);
    if (!this.contextLost) {
      const gl = this.gl;
      if (this._texture) gl.deleteTexture(this._texture);
      if (this._buffer) gl.deleteBuffer(this._buffer);
      if (this._program) gl.deleteProgram(this._program);
      this._shaders?.forEach(shader => gl.deleteShader(shader));
    }
    this._image = null;
    this._texture = null;
    this._pointers.clear();
  }
}
