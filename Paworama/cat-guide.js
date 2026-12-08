/* An original, dependency-free 3D travelling companion. All meshes stay local. */
const TAU = Math.PI * 2;
const C = {
  fur: [0.98, 0.77, 0.49], cream: [1, 0.91, 0.73], pale: [1, 0.96, 0.86],
  stripe: [0.84, 0.43, 0.20], pink: [0.94, 0.57, 0.53], blush: [1, 0.69, 0.61],
  ink: [0.16, 0.13, 0.14], nose: [0.57, 0.29, 0.29], teal: [0.07, 0.53, 0.51],
  tealLight: [0.16, 0.69, 0.64], gold: [1, 0.80, 0.36], white: [1, 1, 1]
};

function identity() { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
function multiply(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    out[c * 4 + r] = a[r] * b[c * 4] + a[r + 4] * b[c * 4 + 1] + a[r + 8] * b[c * 4 + 2] + a[r + 12] * b[c * 4 + 3];
  }
  return out;
}
function transform(position = [0, 0, 0], scale = [1, 1, 1], angle = 0) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return [c * scale[0], s * scale[0], 0, 0, -s * scale[1], c * scale[1], 0, 0, 0, 0, scale[2], 0, ...position, 1];
}
function normalMatrix(m) {
  const a = [m[0], m[1], m[2]], b = [m[4], m[5], m[6]], c = [m[8], m[9], m[10]];
  const cross = (x, y) => [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
  const x = cross(b, c), y = cross(c, a), z = cross(a, b);
  const determinant = a[0] * x[0] + a[1] * x[1] + a[2] * x[2];
  return new Float32Array([...x, ...y, ...z].map(n => n / (determinant || 1)));
}
function sphereGeometry() {
  const vertices = [], indices = [], rings = 24, sides = 32;
  for (let y = 0; y <= rings; y++) {
    const p = Math.PI * y / rings;
    for (let x = 0; x <= sides; x++) {
      const a = TAU * x / sides, n = [Math.sin(p) * Math.cos(a), Math.cos(p), Math.sin(p) * Math.sin(a)];
      vertices.push(...n, ...n);
    }
  }
  for (let y = 0; y < rings; y++) for (let x = 0; x < sides; x++) {
    const a = y * (sides + 1) + x, b = a + sides + 1;
    indices.push(a, b, a + 1, b, b + 1, a + 1);
  }
  return { vertices, indices };
}
function prismGeometry() {
  // Rounded-looking triangular ears get their volume from a shallow prism.
  const vertices = [], indices = [];
  const points = [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0, 0.5, 0.15], [-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0, 0.5, -0.15]];
  const faces = [[0, 1, 2], [5, 4, 3], [3, 4, 1], [3, 1, 0], [1, 4, 5], [1, 5, 2], [3, 0, 2], [3, 2, 5]];
  for (const face of faces) {
    const p = face.map(i => points[i]);
    const a = p[1].map((v, i) => v - p[0][i]), b = p[2].map((v, i) => v - p[0][i]);
    const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const length = Math.hypot(...n);
    for (const point of p) { indices.push(indices.length); vertices.push(...point, ...n.map(v => v / length)); }
  }
  return { vertices, indices };
}

function createFallback(canvas) {
  // A visible companion remains available on devices without a working GPU.
  const context = canvas.getContext('2d');
  if (context) {
    canvas.width = 360; canvas.height = 400;
    context.clearRect(0, 0, 360, 400);
    const ellipse = (x, y, rx, ry, color) => { context.fillStyle = color; context.beginPath(); context.ellipse(x, y, rx, ry, 0, 0, TAU); context.fill(); };
    const ear = (x, direction) => { context.fillStyle = '#f4bd77'; context.beginPath(); context.moveTo(x - 35, 130); context.lineTo(x + direction * 15, 45); context.lineTo(x + 40, 130); context.fill(); context.fillStyle = '#ee9a91'; context.beginPath(); context.moveTo(x - 18, 120); context.lineTo(x + direction * 13, 68); context.lineTo(x + 22, 120); context.fill(); };
    ellipse(180, 285, 78, 86, '#f4bd77'); ear(115, -1); ear(245, 1); ellipse(180, 170, 112, 94, '#facb8c');
    ellipse(145, 178, 12, 17, '#32292c'); ellipse(215, 178, 12, 17, '#32292c');
    ellipse(142, 171, 4, 5, '#fff'); ellipse(212, 171, 4, 5, '#fff');
    ellipse(162, 210, 27, 20, '#fff0d3'); ellipse(198, 210, 27, 20, '#fff0d3'); ellipse(180, 202, 9, 6, '#975b58');
    ellipse(140, 352, 31, 18, '#fff0d3'); ellipse(220, 352, 31, 18, '#fff0d3');
    context.strokeStyle = '#208f88'; context.lineWidth = 20; context.beginPath(); context.moveTo(125, 264); context.quadraticCurveTo(180, 282, 235, 264); context.stroke();
  }
  return { greet() {}, setTalking() {}, dispose() {} };
}

export function createCatGuide(canvas) {
  if (!(canvas instanceof HTMLCanvasElement)) throw new TypeError('Котику нужен canvas.');
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: false, depth: true });
  if (!gl) return createFallback(canvas);
  let disposed = false, frame = 0, talking = false, greetingAt = -10000, visible = !document.hidden, replacement = null;
  const reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const resources = [], shaders = [];
  function shader(type, source) {
    const result = gl.createShader(type); gl.shaderSource(result, source); gl.compileShader(result);
    if (!gl.getShaderParameter(result, gl.COMPILE_STATUS)) { const log = gl.getShaderInfoLog(result); gl.deleteShader(result); throw new Error(log || 'Cat shader compilation failed'); }
    shaders.push(result); return result;
  }
  const program = gl.createProgram();
  try {
    gl.attachShader(program, shader(gl.VERTEX_SHADER, `
      attribute vec3 aPosition; attribute vec3 aNormal;
      uniform mat4 uModel; uniform mat4 uProjection; uniform mat3 uNormal;
      varying vec3 normal; varying vec3 world;
      void main(){vec4 p=uModel*vec4(aPosition,1.);world=p.xyz;normal=normalize(uNormal*aNormal);gl_Position=uProjection*p;}
    `));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, `
      precision mediump float;
      uniform vec3 uColor; uniform float uAlpha; uniform float uGloss;
      varying vec3 normal; varying vec3 world;
      void main(){
        vec3 n=normalize(normal); vec3 light=normalize(vec3(-.55,.9,1.5));
        float diffuse=max(dot(n,light),0.);
        float fill=max(dot(n,normalize(vec3(.8,.05,.6))),0.);
        float rim=pow(1.-max(n.z,0.),3.);
        float spec=pow(max(dot(n,normalize(light+vec3(0.,0.,1.))),0.),52.)*uGloss;
        vec3 color=uColor*(.60+.34*diffuse+.08*fill)+vec3(1.,.94,.82)*spec+uColor*rim*.06;
        gl_FragColor=vec4(color,uAlpha);
      }
    `));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  } catch (error) {
    shaders.forEach(s => gl.deleteShader(s)); gl.deleteProgram(program);
    console.warn('3D cat unavailable:', error.message);
    // A canvas cannot change context type after acquiring WebGL; replace its
    // surface while preserving the same dimensions and accessibility attributes.
    const fallback = canvas.cloneNode(); canvas.replaceWith(fallback);
    return createFallback(fallback);
  }
  gl.useProgram(program);
  const uniforms = Object.fromEntries(['Model', 'Projection', 'Normal', 'Color', 'Alpha', 'Gloss'].map(name => [name, gl.getUniformLocation(program, `u${name}`)]));
  const positions = gl.getAttribLocation(program, 'aPosition'), normals = gl.getAttribLocation(program, 'aNormal');
  function geometry(data) {
    const vertex = gl.createBuffer(), index = gl.createBuffer(); resources.push(vertex, index);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertex); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data.vertices), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(data.indices), gl.STATIC_DRAW);
    return { vertex, index, count: data.indices.length };
  }
  const sphere = geometry(sphereGeometry()), prism = geometry(prismGeometry());
  gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
  gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);
  let root = identity(), head = identity();
  function draw(mesh, color, position, scale, angle = 0, parent = root, alpha = 1, gloss = 0.12) {
    const model = multiply(parent, transform(position, scale, angle));
    gl.uniformMatrix4fv(uniforms.Model, false, model); gl.uniformMatrix3fv(uniforms.Normal, false, normalMatrix(model));
    gl.uniform3fv(uniforms.Color, color); gl.uniform1f(uniforms.Alpha, alpha); gl.uniform1f(uniforms.Gloss, gloss);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vertex); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.index);
    gl.enableVertexAttribArray(positions); gl.vertexAttribPointer(positions, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(normals); gl.vertexAttribPointer(normals, 3, gl.FLOAT, false, 24, 12);
    gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
  }
  const ball = (color, pos, scale, angle = 0, parent = root, alpha = 1, gloss = .12) => draw(sphere, color, pos, scale, angle, parent, alpha, gloss);
  function line(color, a, b, width, parent = root) {
    const mid = a.map((v, i) => (v + b[i]) / 2), delta = b.map((v, i) => v - a[i]);
    // Whiskers, mouth curves and scarf stitching lie in the front-facing plane.
    ball(color, mid, [Math.hypot(...delta) / 2 + width / 2, width, width], Math.atan2(delta[1], delta[0]), parent);
  }
  function render(milliseconds = 0) {
    frame = 0;
    if (disposed || !visible || document.hidden || gl.isContextLost()) return;
    const bounds = canvas.getBoundingClientRect();
    if (bounds.width && bounds.height) {
      const ratio = Math.min(globalThis.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.round(bounds.width * ratio)), height = Math.max(1, Math.round(bounds.height * ratio));
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      gl.viewport(0, 0, width, height); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const aspect = width / height, vertical = 1.58;
      gl.uniformMatrix4fv(uniforms.Projection, false, new Float32Array([1 / (vertical * aspect), 0, 0, 0, 0, 1 / vertical, 0, 0, 0, 0, -.16, 0, 0, -.055, 0, 1]));
      const t = milliseconds / 1000, motion = reducedMotion?.matches ? 0 : 1;
      const breath = Math.sin(t * 2.1) * .012 * motion;
      const greeting = Math.max(0, 1 - (milliseconds - greetingAt) / 1800) * motion;
      const yaw = -.12 + Math.sin(t * .6) * .055 * motion;
      root = [Math.cos(yaw), 0, -Math.sin(yaw), 0, 0, 1, 0, 0, Math.sin(yaw), 0, Math.cos(yaw), 0, 0, breath, 0, 1];
      // Ground contact shadow; the entire illustration still has a transparent background.
      gl.depthMask(false); ball([.08, .25, .25], [0, -1.16, -.15], [.69, .065, .24], 0, identity(), .13, 0); gl.depthMask(true);
      // A curled, jointed tail behind the body.
      for (let i = 0; i < 17; i++) {
        const a = -1.2 + i / 16 * 4.5;
        const x = .56 + Math.cos(a) * .34, y = -.73 + Math.sin(a) * .34;
        const wag = Math.sin(t * 1.5 + i * .13) * .027 * motion;
        ball(i > 12 ? C.cream : C.fur, [x + wag, y, -.30], [.13, .13, .13]);
      }
      ball(C.fur, [0, -.54, 0], [.53, .65 + breath, .42]);
      ball(C.cream, [0, -.58, .35], [.34, .43, .13]);
      ball(C.fur, [-.40, -.63, .18], [.18, .40, .21], -.13);
      ball(C.cream, [-.36, -1.05, .32], [.25, .14, .28]);
      ball(C.cream, [.34, -1.05, .32], [.25, .14, .28]);
      // Raised right paw says hello when the user taps the companion.
      const arm = multiply(root, transform([.40, -.31, .14], [1, 1, 1], greeting * (2.0 + Math.sin(t * 18) * .22)));
      ball(C.fur, [0, -.31, .08], [.17, .34, .20], .12, arm);
      ball(C.cream, [.025, -.56, .17], [.19, .18, .21], 0, arm);
      if (greeting > .2) {
        ball(C.pink, [.025, -.56, .35], [.075, .075, .024], 0, arm);
        for (const [x, y] of [[-.06, -.47], [.025, -.44], [.11, -.47]]) ball(C.pink, [x, y, .31], [.036, .042, .025], 0, arm);
      }
      for (const x of [-.44, -.32, .26, .38]) line([.82, .65, .46], [x, -1.09, .57], [x + .005, -1.0, .57], .009);
      // Neckerchief: a soft ring, folded end, and a tiny brass traveller's charm.
      for (let i = 0; i < 28; i++) {
        const a = i / 28 * TAU;
        ball(C.teal, [Math.cos(a) * .44, -.025 + Math.cos(a) * .018, Math.sin(a) * .33], [.088, .075, .085]);
      }
      draw(prism, C.tealLight, [-.17, -.27, .445], [.28, .40, .06], Math.PI + .18);
      ball(C.teal, [-.22, -.085, .41], [.12, .10, .08], -.2);
      ball(C.gold, [-.15, -.28, .492], [.035, .038, .013], 0, root, 1, .6);
      // The head tilts independently of the body. Its features share that transform.
      head = multiply(root, transform([0, .53 + breath, .025], [1, 1, 1], Math.sin(t * .75) * .025 * motion + greeting * .07));
      draw(prism, C.fur, [-.47, .56, -.02], [.48, .63, .39], .18, head);
      draw(prism, C.fur, [.47, .56, -.02], [.48, .63, .39], -.18, head);
      draw(prism, C.pink, [-.47, .58, .153], [.28, .40, .035], .18, head);
      draw(prism, C.pink, [.47, .58, .153], [.28, .40, .035], -.18, head);
      ball(C.fur, [0, 0, 0], [.72, .64, .57], 0, head);
      ball(C.cream, [-.49, -.13, .13], [.27, .27, .28], -.2, head);
      ball(C.cream, [.49, -.13, .13], [.27, .27, .28], .2, head);
      // Ginger forehead stripes follow the curved face instead of a flat decal.
      ball(C.stripe, [0, .39, .422], [.052, .15, .026], 0, head);
      ball(C.stripe, [-.17, .37, .426], [.043, .12, .025], -.28, head);
      ball(C.stripe, [.17, .37, .426], [.043, .12, .025], .28, head);
      ball(C.blush, [-.43, -.11, .484], [.12, .064, .034], -.15, head);
      ball(C.blush, [.43, -.11, .484], [.12, .064, .034], .15, head);
      const blinkPhase = (t + .7) % 5.4;
      const blink = motion && blinkPhase < .16 ? Math.max(.08, Math.abs(blinkPhase - .08) / .08) : 1;
      const look = Math.sin(t * .39) * .018 * motion;
      for (const x of [-.255, .255]) {
        ball(C.ink, [x + look, .035, .529], [.105, .135 * blink, .061], x < 0 ? -.05 : .05, head, 1, .85);
        if (blink > .5) {
          ball(C.white, [x - .028 + look, .079, .583], [.030, .036 * blink, .014], 0, head, 1, .2);
          ball(C.white, [x + .030 + look, .006, .588], [.012, .014, .008], 0, head);
        }
      }
      ball(C.pale, [-.125, -.185, .532], [.185, .13, .105], -.1, head);
      ball(C.pale, [.125, -.185, .532], [.185, .13, .105], .1, head);
      draw(prism, C.nose, [0, -.132, .651], [.124, .083, .039], Math.PI, head);
      line(C.nose, [0, -.16, .647], [0, -.205, .647], .013, head);
      const open = talking ? .02 + Math.abs(Math.sin(t * 12)) * .033 : 0;
      if (open) ball(C.ink, [0, -.25, .606], [.055, open, .026], 0, head);
      line(C.nose, [0, -.205, .647], [-.045, -.235, .634], .012, head);
      line(C.nose, [-.045, -.235, .634], [-.078, -.215, .621], .010, head);
      line(C.nose, [0, -.205, .647], [.045, -.235, .634], .012, head);
      line(C.nose, [.045, -.235, .634], [.078, -.215, .621], .010, head);
      // Tapered whiskers and subtle freckles make the face readable at phone size.
      for (const side of [-1, 1]) {
        for (let i = 0; i < 3; i++) {
          const y = -.17 - i * .045;
          line([.47, .34, .29], [side * .28, y, .586], [side * .68, y + (.045 - i * .045), .47], .0065, head);
        }
        for (const [x, y] of [[.18, -.17], [.23, -.20], [.18, -.23]]) ball(C.nose, [side * x, y, .636], [.010, .010, .006], 0, head);
      }
    }
    if (!reducedMotion?.matches || talking || milliseconds - greetingAt < 1800) frame = requestAnimationFrame(render);
  }
  function start() { if (!disposed && visible && !document.hidden && !frame) frame = requestAnimationFrame(render); }
  const onVisibility = () => { if (document.hidden) { cancelAnimationFrame(frame); frame = 0; } else start(); };
  const onLost = event => { event.preventDefault(); cancelAnimationFrame(frame); frame = 0; };
  // A restored context needs fresh GPU objects. Keep the public controller valid
  // while transparently recreating the small renderer and its local meshes.
  const onRestored = () => {
    if (disposed) return;
    disposeLocal(false);
    replacement = createCatGuide(canvas);
    replacement.setTalking(talking);
  };
  const observer = new ResizeObserver(start); observer.observe(canvas);
  const intersection = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    visible = entries[0]?.isIntersecting ?? true;
    if (visible) start(); else { cancelAnimationFrame(frame); frame = 0; }
  }) : null;
  intersection?.observe(canvas);
  document.addEventListener('visibilitychange', onVisibility);
  canvas.addEventListener('webglcontextlost', onLost); canvas.addEventListener('webglcontextrestored', onRestored);
  reducedMotion?.addEventListener?.('change', start);
  start();
  function disposeLocal(clear = true) {
    if (disposed) return; disposed = true; cancelAnimationFrame(frame);
    observer.disconnect(); intersection?.disconnect(); document.removeEventListener('visibilitychange', onVisibility);
    canvas.removeEventListener('webglcontextlost', onLost); canvas.removeEventListener('webglcontextrestored', onRestored);
    reducedMotion?.removeEventListener?.('change', start);
    resources.forEach(buffer => gl.deleteBuffer(buffer)); shaders.forEach(compiled => gl.deleteShader(compiled)); gl.deleteProgram(program);
    if (clear) gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  }
  return {
    greet() { if (replacement) return replacement.greet(); greetingAt = performance.now(); start(); },
    setTalking(value) { if (replacement) return replacement.setTalking(value); talking = Boolean(value); start(); },
    dispose() {
      if (replacement) return replacement.dispose();
      disposeLocal();
    }
  };
}
