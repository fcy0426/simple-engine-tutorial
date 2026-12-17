(function () {
  'use strict';

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function smoothstep(e0, e1, x) {
    var t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  }
  function cssVar(name, fallback) {
    try {
      var v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      return v || fallback;
    } catch (e) { return fallback; }
  }

  // ═══════════════════════════════════════════════════════════════════════
  // GGX lobe explorer
  // ═══════════════════════════════════════════════════════════════════════
  (function initGgxLab() {
    var root = document.querySelector('[data-lab="ggx"]');
    if (!root) return;
    var canvas = root.querySelector('[data-ggx-canvas]');
    var input = root.querySelector('[data-ggx-input]');
    var outRough = root.querySelector('[data-ggx-out]');
    var outAlpha = root.querySelector('[data-ggx-alpha]');
    var readout = root.querySelector('[data-ggx-readout]');
    if (!canvas || !input) return;

    function NDF(cosTheta, alpha) {
      var c2 = cosTheta * cosTheta;
      var denom = c2 * (alpha * alpha - 1) + 1;
      return (alpha * alpha) / (Math.PI * denom * denom);
    }

    function fitCanvas() {
      var rect = canvas.getBoundingClientRect();
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var w = Math.max(240, rect.width || 540);
      var h = Math.max(200, rect.height || 250);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      return { w: w, h: h, dpr: dpr };
    }

    function draw() {
      var roughness = clamp(parseFloat(input.value) || 0.35, 0.04, 1);
      var alpha = roughness * roughness;
      var size = fitCanvas();
      var ctx = canvas.getContext('2d');
      var w = size.w, h = size.h, dpr = size.dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      var bg = cssVar('--surface', '#0f1420');
      var border = cssVar('--border-strong', 'rgba(155,174,204,0.24)');
      var text = cssVar('--muted', '#8794aa');
      var accent = cssVar('--accent', '#ff5a47');
      var accent2 = cssVar('--accent-2', '#55c9ff');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      var pad = { l: 46, r: 16, t: 18, b: 30 };
      var pw = w - pad.l - pad.r;
      var ph = h - pad.t - pad.b;
      var peak = NDF(1, alpha);

      function px(deg) { return pad.l + ((deg + 90) / 180) * pw; }
      function py(val) { return pad.t + (1 - val) * ph; }

      // Grid.
      ctx.strokeStyle = border;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1;
      for (var i = 0; i <= 4; i++) {
        var gy = pad.t + (ph * i) / 4;
        ctx.beginPath(); ctx.moveTo(pad.l, gy); ctx.lineTo(pad.l + pw, gy); ctx.stroke();
      }
      for (var j = 0; j <= 4; j++) {
        var gx = pad.l + (pw * j) / 4;
        ctx.beginPath(); ctx.moveTo(gx, pad.t); ctx.lineTo(gx, pad.t + ph); ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = text;
      ctx.font = '11px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ['1.0', '0.75', '0.5', '0.25', '0'].forEach(function (label, idx) {
        ctx.fillText(label, pad.l - 8, pad.t + (ph * idx) / 4);
      });
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      [-90, -45, 0, 45, 90].forEach(function (label) {
        ctx.fillText(label + '°', px(label), pad.t + ph + 8);
      });
      ctx.save();
      ctx.translate(15, pad.t + ph / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('D / D(0)', 0, 0);
      ctx.restore();

      // Curve.
      var points = [];
      for (var d = -89.5; d <= 89.5; d += 0.5) {
        var c = Math.cos((d * Math.PI) / 180);
        var val = NDF(c, alpha) / peak;
        points.push([px(d), py(val)]);
      }
      var grad = ctx.createLinearGradient(0, pad.t, 0, pad.t + ph);
      grad.addColorStop(0, accent2);
      grad.addColorStop(1, accent);
      ctx.beginPath();
      ctx.moveTo(points[0][0], py(0));
      points.forEach(function (p) { ctx.lineTo(p[0], p[1]); });
      ctx.lineTo(points[points.length - 1][0], py(0));
      ctx.closePath();
      ctx.globalAlpha = 0.14;
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.beginPath();
      points.forEach(function (p, idx) { if (idx === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]); });
      ctx.strokeStyle = grad;
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // Peak marker.
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(px(0), py(1), 3, 0, Math.PI * 2);
      ctx.fill();

      // Half-maximum width.
      var half = 0;
      for (var a = 0; a <= 89.9; a += 0.1) {
        if (NDF(Math.cos((a * Math.PI) / 180), alpha) / peak <= 0.5) { half = a; break; }
      }
      var fwhm = half * 2;
      ctx.strokeStyle = accent2;
      ctx.globalAlpha = 0.8;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(pad.l, py(0.5)); ctx.lineTo(pad.l + pw, py(0.5));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;

      if (outRough) outRough.textContent = roughness.toFixed(2);
      if (outAlpha) outAlpha.textContent = alpha.toFixed(4);
      if (readout) {
        readout.innerHTML =
          '峰值 <b>D(0) ≈ ' + peak.toFixed(2) + '</b> · α = rough² = ' + alpha.toFixed(4) +
          '<br>半高全宽 <b>' + (fwhm < 0.2 ? '<0.2' : fwhm.toFixed(1)) + '°</b> · ' +
          '粗糙度越高，峰值越低、波瓣越宽；引擎用 roughness 选 IBL 预过滤 mip。';
      }
    }

    input.addEventListener('input', draw);
    if (window.ResizeObserver) new ResizeObserver(draw).observe(canvas);
    window.addEventListener('resize', draw);
    draw();
  })();

  // ═══════════════════════════════════════════════════════════════════════
  // SSAO lab — a miniature screen-space AO renderer that mirrors the engine
  // (depth -> view position/normal, 4x4 rotation, 20-sample hemisphere,
  //  bias/range check, 5x5 Gaussian blur, AO multiplies shaded colour).
  // ═══════════════════════════════════════════════════════════════════════
  (function initSsaoLab() {
    var root = document.querySelector('[data-lab="ssao"]');
    if (!root) return;
    var canvas = root.querySelector('[data-ssao-canvas]');
    var inRadius = root.querySelector('[data-ssao-radius]');
    var inBias = root.querySelector('[data-ssao-bias]');
    var inStrength = root.querySelector('[data-ssao-strength]');
    var outRadius = root.querySelector('[data-ssao-radius-out]');
    var outBias = root.querySelector('[data-ssao-bias-out]');
    var outStrength = root.querySelector('[data-ssao-strength-out]');
    var readout = root.querySelector('[data-ssao-readout]');
    if (!canvas || !inRadius || !inBias || !inStrength) return;

    var W = 192, H = 120;
    var camera = { pos: [0.15, 1.32, 2.75], target: [0, 0.62, -0.55], fov: 50 * Math.PI / 180 };
    var forward = normalize3(sub3(camera.target, camera.pos));
    var right = normalize3(cross3(forward, [0, 1, 0]));
    var up = cross3(right, forward);
    var focal = (H / 2) / Math.tan(camera.fov / 2);

    var depth = new Float32Array(W * H);
    var vx = new Float32Array(W * H);
    var vy = new Float32Array(W * H);
    var vz = new Float32Array(W * H);
    var nx = new Float32Array(W * H);
    var ny = new Float32Array(W * H);
    var nz = new Float32Array(W * H);
    var valid = new Uint8Array(W * H);
    var shadeR = new Float32Array(W * H);
    var shadeG = new Float32Array(W * H);
    var shadeB = new Float32Array(W * H);
    var aoRaw = new Float32Array(W * H);
    var aoBlur = new Float32Array(W * H);
    var imageData = null;

    var spheres = [
      { c: [-1.28, 0.55, 0.15], r: 0.58, col: [0.82, 0.38, 0.22] },
      { c: [-0.10, 0.42, 0.62], r: 0.42, col: [0.22, 0.58, 0.78] },
      { c: [1.06, 0.64, -0.18], r: 0.66, col: [0.32, 0.62, 0.38] },
      { c: [0.30, 0.34, -1.02], r: 0.34, col: [0.72, 0.48, 0.22] }
    ];
    var box = { min: [-0.55, 0.0, -0.95], max: [0.15, 0.62, -0.35], col: [0.55, 0.46, 0.36] };
    var lightDir = normalize3([-0.45, 0.85, 0.55]);

    function sub3(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
    function dot3(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
    function cross3(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
    function normalize3(a) {
      var l = Math.sqrt(dot3(a, a)) || 1;
      return [a[0] / l, a[1] / l, a[2] / l];
    }

    function intersectScene(ro, rd) {
      var tBest = Infinity, col = null;
      // ground
      if (rd[1] < -1e-5) {
        var tg = -ro[1] / rd[1];
        if (tg > 0.001 && tg < tBest) { tBest = tg; col = [0.30, 0.35, 0.42]; }
      }
      // back wall z = -3.7
      if (rd[2] < -1e-5) {
        var tb = (-3.7 - ro[2]) / rd[2];
        if (tb > 0.001 && tb < tBest) { tBest = tb; col = [0.24, 0.27, 0.34]; }
      }
      // left wall x = -2.6
      if (rd[0] > 1e-5) {
        var tl = (-2.6 - ro[0]) / rd[0];
        if (tl > 0.001 && tl < tBest) {
          var ly = ro[1] + tl * rd[1];
          if (ly >= 0) { tBest = tl; col = [0.21, 0.25, 0.31]; }
        }
      }
      // spheres
      for (var si = 0; si < spheres.length; si++) {
        var s = spheres[si];
        var oc = sub3(ro, s.c);
        var b = 2 * dot3(oc, rd);
        var cc = dot3(oc, oc) - s.r * s.r;
        var disc = b * b - 4 * cc;
        if (disc > 0) {
          var th = (-b - Math.sqrt(disc)) / 2;
          if (th > 0.001 && th < tBest) { tBest = th; col = s.col; }
        }
      }
      // box slab
      var t0 = 0.001, t1 = Infinity, hitBox = true;
      var bmin = box.min, bmax = box.max;
      for (var ax = 0; ax < 3; ax++) {
        if (Math.abs(rd[ax]) < 1e-6) {
          if (ro[ax] < bmin[ax] || ro[ax] > bmax[ax]) { hitBox = false; break; }
        } else {
          var inv = 1 / rd[ax];
          var ta = (bmin[ax] - ro[ax]) * inv;
          var tb2 = (bmax[ax] - ro[ax]) * inv;
          if (ta > tb2) { var tmp = ta; ta = tb2; tb2 = tmp; }
          t0 = Math.max(t0, ta);
          t1 = Math.min(t1, tb2);
          if (t0 > t1) { hitBox = false; break; }
        }
      }
      if (hitBox && t0 > 0.001 && t0 < tBest) { tBest = t0; col = box.col; }
      if (tBest === Infinity) return null;
      return { t: tBest, col: col };
    }

    function buildScene() {
      valid.fill(0);
      for (var y = 0; y < H; y++) {
        for (var x = 0; x < W; x++) {
          var sx = (x + 0.5 - W / 2) / focal;
          var sy = (H / 2 - (y + 0.5)) / focal;
          var rd = normalize3([forward[0] + right[0] * sx + up[0] * sy,
                               forward[1] + right[1] * sx + up[1] * sy,
                               forward[2] + right[2] * sx + up[2] * sy]);
          var hit = intersectScene(camera.pos, rd);
          var idx = y * W + x;
          if (!hit) { depth[idx] = Infinity; continue; }
          var hx = camera.pos[0] + rd[0] * hit.t;
          var hy = camera.pos[1] + rd[1] * hit.t;
          var hz = camera.pos[2] + rd[2] * hit.t;
          var dv = dot3(sub3([hx, hy, hz], camera.pos), forward);
          depth[idx] = dv;
          // view-space position from camera basis
          vx[idx] = dot3(sub3([hx, hy, hz], camera.pos), right);
          vy[idx] = dot3(sub3([hx, hy, hz], camera.pos), up);
          vz[idx] = -dv;
          // temporary shade colour (will be lit after normals are known)
          shadeR[idx] = hit.col[0]; shadeG[idx] = hit.col[1]; shadeB[idx] = hit.col[2];
        }
      }

      // Reconstruct normals from depth derivatives (finite difference analogue of ddx/ddy).
      for (var yy = 0; yy < H; yy++) {
        for (var xx = 0; xx < W; xx++) {
          var id = yy * W + xx;
          if (!isFinite(depth[id])) continue;
          var xm = xx > 0 ? id - 1 : id;
          var xp = xx < W - 1 ? id + 1 : id;
          var ym = yy > 0 ? id - W : id;
          var yp = yy < H - 1 ? id + W : id;
          if (!isFinite(depth[xm]) || !isFinite(depth[xp]) || !isFinite(depth[ym]) || !isFinite(depth[yp])) continue;
          var dx = [vx[xp] - vx[xm], vy[xp] - vy[xm], vz[xp] - vz[xm]];
          var dy = [vx[yp] - vx[ym], vy[yp] - vy[ym], vz[yp] - vz[ym]];
          var n = normalize3(cross3(dx, dy));
          var P = [vx[id], vy[id], vz[id]];
          if (dot3(n, P) > 0) n = [-n[0], -n[1], -n[2]];
          var facing = dot3(n, [-P[0], -P[1], -P[2]]);
          if (!(facing > 0.05)) continue;
          nx[id] = n[0]; ny[id] = n[1]; nz[id] = n[2];
          valid[id] = 1;
          // Simple analytic shading before SSAO (engine applies AO after lighting).
          var diffuse = Math.max(0, dot3(n, lightDir));
          var lum = 0.28 + 0.72 * diffuse;
          // warm/cool fill + a touch of rim for readability
          shadeR[id] = shadeR[id] * (lum * 1.02 + 0.06);
          shadeG[id] = shadeG[id] * (lum * 1.00 + 0.05);
          shadeB[id] = shadeB[id] * (lum * 0.96 + 0.08);
        }
      }
    }

    function computeAO(radius, bias, intensity) {
      var golden = 2.39996323;
      for (var y = 0; y < H; y++) {
        for (var x = 0; x < W; x++) {
          var id = y * W + x;
          if (!valid[id]) { aoRaw[id] = 1; continue; }
          var P = [vx[id], vy[id], vz[id]];
          var N = [nx[id], ny[id], nz[id]];
          var ang = ((y % 4) * 4 + (x % 4)) * (Math.PI / 8);
          var rvec = [Math.cos(ang), Math.sin(ang), 0];
          var T = normalize3([rvec[0] - N[0] * dot3(rvec, N), rvec[1] - N[1] * dot3(rvec, N), rvec[2] - N[2] * dot3(rvec, N)]);
          var B = cross3(N, T);
          var occ = 0;
          for (var s = 0; s < 20; s++) {
            var t = (s + 0.5) / 20;
            var r = Math.sqrt(t);
            var theta = s * golden + ang;
            var dir = [r * Math.cos(theta), r * Math.sin(theta), Math.sqrt(Math.max(0, 1 - r * r))];
            var scale = radius * (0.35 + 0.65 * t);
            var S = [0, 0, 0];
            for (var a = 0; a < 3; a++) S[a] = P[a] + (T[a] * dir[0] + B[a] * dir[1] + N[a] * dir[2]) * scale;
            if (S[2] >= -0.05) continue;
            var sx = W / 2 + (S[0] * focal) / (-S[2]);
            var sy = H / 2 - (S[1] * focal) / (-S[2]);
            if (sx < 0 || sx >= W - 1 || sy < 0 || sy >= H - 1) continue;
            var ix = Math.floor(sx), iy = Math.floor(sy);
            var dSample = depth[iy * W + ix];
            if (!isFinite(dSample)) continue;
            var rangeCheck = smoothstep(0, 1, radius / Math.max(Math.abs(dSample + P[2]), 1e-4));
            if (dSample <= -S[2] - bias) occ += rangeCheck;
          }
          var ratio = occ / 20;
          var ao = clamp(1 - ratio * intensity, 0, 1);
          aoRaw[id] = Math.pow(ao, 1.35);
        }
      }
      // 5x5 Gaussian, weights 1-4-6-4-1.
      var w = [1, 4, 6, 4, 1];
      for (var yy = 0; yy < H; yy++) {
        for (var xx = 0; xx < W; xx++) {
          var sum = 0;
          for (var oy = -2; oy <= 2; oy++) {
            var sy2 = clamp(yy + oy, 0, H - 1);
            for (var ox = -2; ox <= 2; ox++) {
              var sx2 = clamp(xx + ox, 0, W - 1);
              sum += aoRaw[sy2 * W + sx2] * w[ox + 2] * w[oy + 2];
            }
          }
          aoBlur[yy * W + xx] = sum / 256;
        }
      }
    }

    var srcCanvas = document.createElement('canvas');
    srcCanvas.width = W; srcCanvas.height = H;
    var srcCtx = srcCanvas.getContext('2d');
    imageData = srcCtx.createImageData(W, H);

    function render(radius, bias, intensity) {
      computeAO(radius, bias, intensity);
      var sum = 0, cnt = 0, minAo = 1;
      var data = imageData.data;
      for (var y = 0; y < H; y++) {
        for (var x = 0; x < W; x++) {
          var id = y * W + x;
          var out = id * 4;
          if (!isFinite(depth[id])) {
            // sky gradient
            var sy = (H / 2 - (y + 0.5)) / focal;
            var skyT = clamp(0.5 + sy * 0.55, 0, 1);
            data[out] = Math.round(255 * (0.035 + 0.07 * skyT));
            data[out + 1] = Math.round(255 * (0.045 + 0.09 * skyT));
            data[out + 2] = Math.round(255 * (0.07 + 0.12 * skyT));
            data[out + 3] = 255;
            continue;
          }
          var ao = aoBlur[id];
          var cr = Math.pow(clamp(shadeR[id] * ao, 0, 1), 1 / 2.2);
          var cg = Math.pow(clamp(shadeG[id] * ao, 0, 1), 1 / 2.2);
          var cb = Math.pow(clamp(shadeB[id] * ao, 0, 1), 1 / 2.2);
          data[out] = Math.round(255 * cr);
          data[out + 1] = Math.round(255 * cg);
          data[out + 2] = Math.round(255 * cb);
          data[out + 3] = 255;
          if (valid[id]) { sum += aoRaw[id]; cnt++; if (aoRaw[id] < minAo) minAo = aoRaw[id]; }
        }
      }
      srcCtx.putImageData(imageData, 0, 0);

      var rect = canvas.getBoundingClientRect();
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var cw = Math.max(240, rect.width || 540), ch = Math.max(200, rect.height || 320);
      if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
        canvas.width = Math.round(cw * dpr);
        canvas.height = Math.round(ch * dpr);
      }
      var ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#070a11';
      ctx.fillRect(0, 0, cw, ch);
      var scale = Math.min(cw / W, ch / H);
      var dw = W * scale, dh = H * scale;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(srcCanvas, (cw - dw) / 2, (ch - dh) / 2, dw, dh);

      if (readout) {
        readout.innerHTML =
          'AO 均值 <b>' + (sum / Math.max(cnt, 1)).toFixed(2) + '</b> · 最暗 <b>' + minAo.toFixed(2) +
          '</b> · 有效像素 ' + cnt + '<br>θ 旋转表 4×4 · 20 半球样本 · range check · 5×5 高斯';
      }
    }

    function schedule() {
      if (render.pending) return;
      render.pending = true;
      requestAnimationFrame(function () {
        render.pending = false;
        var radius = parseFloat(inRadius.value), bias = parseFloat(inBias.value), intensity = parseFloat(inStrength.value);
        if (outRadius) outRadius.textContent = radius.toFixed(2);
        if (outBias) outBias.textContent = bias.toFixed(3);
        if (outStrength) outStrength.textContent = intensity.toFixed(2);
        render(radius, bias, intensity);
      });
    }

    buildScene();
    [inRadius, inBias, inStrength].forEach(function (el) { el.addEventListener('input', schedule); });
    window.addEventListener('resize', schedule);
    schedule();
  })();

  // ═══════════════════════════════════════════════════════════════════════
  // Input routing lab
  // ═══════════════════════════════════════════════════════════════════════
  (function initRouteLab() {
    var root = document.querySelector('[data-lab="route"]');
    if (!root) return;
    var gatesEl = root.querySelector('[data-route-gates]');
    var verdictEl = root.querySelector('[data-route-verdict]');
    var modeButtons = Array.prototype.slice.call(root.querySelectorAll('[data-route-mode]'));
    var mode = 'drag';

    var gateLabels = [
      ['modal', '未保存询问（模态）是否独占输入？'],
      ['capture', '指针是否被角色视角捕获？'],
      ['imgui', 'ImGui 是否捕获这次事件？'],
      ['gizmo', 'Gizmo 是否占用了鼠标？']
    ];

    function state(name) {
      var el = root.querySelector('[data-route="' + name + '"]');
      return !!(el && el.checked);
    }

    function addGate(name, status, text) {
      return { name: name, status: status, text: text };
    }

    function evaluate() {
      var modal = state('modal'), captured = state('captured'), dragging = state('dragging');
      var text = state('text'), viewport = state('viewport'), gizmo = state('gizmo');
      if (dragging || modal) { /* as in the engine: modal/drag owns the mouse */ }
      if (text) viewport = false; // IsViewportHovered returns false with focused text
      if (dragging) viewport = false; // MovingWindow/drag-drop disqualifies the viewport
      var gates = [];
      var consumer = '';
      var detail = '';
      var uiCaptures = false;

      if (modal) {
        gates.push(addGate('modal', 'blocked', '是：事件先转发给 ImGui（对话框按钮可用），Engine 输入路径随即返回'));
        gates.push(addGate('capture', 'skipped', '不参与：模态优先级最高'));
        gates.push(addGate('imgui', 'skipped', '不参与'));
        gates.push(addGate('gizmo', 'skipped', '不参与'));
        consumer = 'ImGui 模态对话框（相机 / 角色 / 拾取 / 脚本都收不到这次事件）';
      } else {
        gates.push(addGate('modal', 'open', '否：继续向下走'));
        if (captured) {
          gates.push(addGate('capture', 'blocked', '是：ImGui 在源头丢弃鼠标事件，文本输入会被释放'));
          gates.push(addGate('imgui', 'skipped', '不参与：指针被捕获时 ImGui 看不到鼠标/文本'));
          gates.push(addGate('gizmo', 'skipped', '不参与：没有可用的编辑器光标'));
          if (mode === 'key') {
            consumer = '角色 / 相机键位输入（Tab 释放指针是唯一例外）';
            detail = '键盘先交给 ImGui 再判断文本焦点；但指针捕获时会释放文本焦点，WASD/方向键归游戏。';
          } else if (mode === 'wheel') {
            consumer = '角色视角缩放（由 view rig 决定摇臂推拉或 FOV）';
            detail = '滚轮先转发给 ImGui，但指针捕获时视口不是 UI 命中目标，最终到角色 rig。';
          } else {
            consumer = '角色 / 相机视角（左键拖拽用于观察，不是编辑器框选）';
            detail = '普通左键拖拽不属于 Ctrl+选择手势；指针捕获时视口不会触发 UI。';
          }
        } else {
          // Determine ImGui capture.
          if (mode === 'key') {
            uiCaptures = text;
          } else if (mode === 'drag') {
            uiCaptures = dragging || !viewport;
          } else if (mode === 'wheel') {
            uiCaptures = dragging || !viewport;
          }
          gates.push(addGate('capture', 'open', '否：鼠标/键盘事件按常规路由'));
          if (uiCaptures) {
            var why = text && mode === 'key' ? '输入框已获得键盘焦点' : (dragging ? '正在拖动/停靠面板，MovingWindow 占着鼠标' : (!viewport ? '指针不在 3D 视口，ImGui 窗口捕获了鼠标' : 'ImGui 捕获'));
            gates.push(addGate('imgui', 'blocked', '是：' + why));
            gates.push(addGate('gizmo', 'skipped', '不参与：事件已被 UI 拿走'));
            if (mode === 'key') {
              consumer = 'ImGui 文本输入框（按键不会移动相机/角色）';
              detail = '编辑器先获得键盘事件；只有 WantTextInput 才拦截相机，WantCaptureKeyboard 不会。';
            } else if (mode === 'wheel') {
              consumer = 'ImGui 面板 / 列表滚动（相机不会缩放）';
              detail = '滚轮在进入相机逻辑前被 ImGui 捕获条件截断。';
            } else {
              consumer = 'ImGui 面板 / 弹窗 / Gizmo 之外的 UI 交互（不是 3D 拾取或相机拖拽）';
              detail = 'dragging 时 WantCaptureMouse 可能为 false，所以需要单独的 IsDraggingWindowOrTab 判据。';
            }
          } else {
            // No UI capture.
            if (mode === 'drag' && gizmo && viewport) {
              gates.push(addGate('imgui', 'open', '否：鼠标位于 3D 视口，WantCapture 的视口例外生效'));
              gates.push(addGate('gizmo', 'blocked', '是：ImGuizmo::IsUsing/IsOver 占用了鼠标'));
              consumer = 'ImGuizmo 手柄（相机拖动被抑制，也不触发 Ctrl+选择）';
              detail = '指针在 Gizmo 上时，左键拖拽属于手柄；普通空白视口拖拽才归相机。';
            } else {
              gates.push(addGate('imgui', 'open', '否：视口例外 / 无 UI 捕获'));
              gates.push(addGate('gizmo', mode === 'drag' && gizmo ? 'open' : 'skipped', mode === 'drag' ? '否：没有可用的 Gizmo 命中' : '不参与：键盘/滚轮不经过 Gizmo'));
              if (mode === 'key') {
                consumer = '引擎键位（W/S/A/D/Q/E、F12、Ctrl 等）→ 视相机模式交给自由相机或 CharacterSystem';
                detail = '自由相机与角色共享同一套按键事件；指针未捕获时角色侧会被门控。';
              } else if (mode === 'wheel') {
                consumer = '相机缩放（视口上滚轮；轨道/自由相机与角色 rig 各自解释）';
                detail = '滚轮先转发给 ImGui；视口例外让它最终进入相机/角色缩放逻辑。';
              } else {
                consumer = '自由相机 / 轨道相机拖拽（或框选起始于空处，取决于按键）';
                detail = 'Ctrl+左键才会进入 GPU/CPU 拾取；普通左键点击不选中物体。';
              }
            }
          }
        }
      }

      // Gates not visited above should still be rendered.
      var seen = {};
      gates.forEach(function (g) { seen[g.name] = true; });
      gateLabels.forEach(function (pair) {
        if (!seen[pair[0]]) gates.push(addGate(pair[0], 'skipped', '不参与：后续门控不会再检查'));
      });

      if (gatesEl) {
        gatesEl.innerHTML = gates.map(function (g) {
          var icon = g.status === 'blocked' ? '×' : (g.status === 'open' ? '✓' : '–');
          var cls = g.status === 'blocked' ? 'blocked' : (g.status === 'open' ? 'open' : '');
          return '<div class="route-gate ' + cls + '"><span class="gate-icon">' + icon + '</span><div><b>' +
            gateLabels.filter(function (p) { return p[0] === g.name; })[0][1] +
            '</b><br><span style="margin-left:0;font-family:inherit;font-size:0.72rem;line-height:1.5">' + g.text + '</span></div><span>' +
            (g.status === 'blocked' ? 'BLOCK' : (g.status === 'open' ? 'OPEN' : 'SKIP')) + '</span></div>';
        }).join('');
        gatesEl.style.display = 'grid';
        gatesEl.style.gap = '8px';
        gatesEl.style.padding = '0 16px 12px';
      }
      if (verdictEl) {
        verdictEl.innerHTML = '<b>最终消费者：</b>' + consumer + '<br><span>' + detail + '</span>';
      }
    }

    modeButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        mode = btn.getAttribute('data-route-mode');
        modeButtons.forEach(function (b) { b.classList.toggle('on', b === btn); });
        evaluate();
      });
    });
    Array.prototype.slice.call(root.querySelectorAll('[data-route]')).forEach(function (el) {
      el.addEventListener('change', evaluate);
    });
    evaluate();
  })();
})();
