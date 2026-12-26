/* BioSure 3D before/after room. Self-contained WebGL2, no libraries. */
(function () {
'use strict';

/* ───────── matrices (column-major) ───────── */
function mul(a, b) {
  var o = new Float32Array(16);
  for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) {
    var s = 0;
    for (var k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}
function persp(fov, asp, n, f) {
  var t = 1 / Math.tan(fov / 2);
  return new Float32Array([t / asp,0,0,0, 0,t,0,0, 0,0,(f+n)/(n-f),-1, 0,0,2*f*n/(n-f),0]);
}
function ortho(w, h, n, f) {
  return new Float32Array([1/w,0,0,0, 0,1/h,0,0, 0,0,-2/(f-n),0, 0,0,-(f+n)/(f-n),1]);
}
function norm(v) { var l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0]/l, v[1]/l, v[2]/l]; }
function cross(a, b) { return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]; }
function dot(a, b) { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]; }
function lookAt(e, t, up) {
  var z = norm([e[0]-t[0], e[1]-t[1], e[2]-t[2]]), x = norm(cross(up, z)), y = cross(z, x);
  return new Float32Array([x[0],y[0],z[0],0, x[1],y[1],z[1],0, x[2],y[2],z[2],0, -dot(x,e),-dot(y,e),-dot(z,e),1]);
}
function trs(p, r, s) {
  p = p || [0,0,0]; r = r || [0,0,0]; s = s || [1,1,1];
  var cx = Math.cos(r[0]), sx = Math.sin(r[0]), cy = Math.cos(r[1]), sy = Math.sin(r[1]), cz = Math.cos(r[2]), sz = Math.sin(r[2]);
  var m = [
    cy*cz + sy*sx*sz, cx*sz, -sy*cz + cy*sx*sz, 0,
    -cy*sz + sy*sx*cz, cx*cz, sy*sz + cy*sx*cz, 0,
    sy*cx, -sx, cy*cx, 0,
    p[0], p[1], p[2], 1];
  for (var i = 0; i < 3; i++) { m[i] *= s[0]; m[4+i] *= s[1]; m[8+i] *= s[2]; }
  return new Float32Array(m);
}

/* ───────── geometry ───────── */
var PI = Math.PI;
function rng(seed) { return function () { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }; }

function rbox(w, h, d, r, k) {
  var H = [w/2, h/2, d/2];
  r = Math.min(r === undefined ? 0.012 : r, H[0], H[1], H[2]);
  k = k || (r > 0.03 ? 4 : 1);
  var pos = [], nor = [], idx = [];
  function ticks(half) {
    var a = [], i;
    for (i = 0; i <= k; i++) a.push(-half + r * (1 - Math.cos(i / k * PI / 2)) );
    for (i = k; i >= 0; i--) a.push(half - r * (1 - Math.cos(i / k * PI / 2)) );
    return a;
  }
  for (var ax = 0; ax < 3; ax++) for (var sg = -1; sg <= 1; sg += 2) {
    var u = (ax + 1) % 3, v = (ax + 2) % 3, tu = ticks(H[u]), tv = ticks(H[v]), base = pos.length / 3, n = tu.length;
    for (var i = 0; i < n; i++) for (var j = 0; j < n; j++) {
      var p = [0,0,0]; p[ax] = sg * H[ax]; p[u] = tu[i]; p[v] = tv[j];
      var q = p.map(function (c, t) { return Math.max(-(H[t]-r), Math.min(H[t]-r, c)); });
      var dn = norm([p[0]-q[0], p[1]-q[1], p[2]-q[2]]);
      pos.push(q[0]+dn[0]*r, q[1]+dn[1]*r, q[2]+dn[2]*r); nor.push(dn[0], dn[1], dn[2]);
      if (i < n-1 && j < n-1) { var a = base+i*n+j; idx.push(a, a+n, a+1, a+1, a+n, a+n+1); }
    }
  }
  return { pos: pos, nor: nor, idx: idx };
}
function smooth(g) {
  var n = new Float32Array(g.pos.length), P = g.pos;
  for (var i = 0; i < g.idx.length; i += 3) {
    var a = g.idx[i]*3, b = g.idx[i+1]*3, c = g.idx[i+2]*3;
    var f = cross([P[b]-P[a],P[b+1]-P[a+1],P[b+2]-P[a+2]], [P[c]-P[a],P[c+1]-P[a+1],P[c+2]-P[a+2]]);
    [a,b,c].forEach(function (o) { n[o]+=f[0]; n[o+1]+=f[1]; n[o+2]+=f[2]; });
  }
  g.nor = [];
  for (i = 0; i < n.length; i += 3) { var v = norm([n[i],n[i+1],n[i+2]]); g.nor.push(v[0],v[1],v[2]); }
  return g;
}
function sphere(nu, nv, fn) {
  var pos = [], idx = [], i, j;
  function put(d) { var p = fn ? fn(d) : d; pos.push(p[0], p[1], p[2]); }
  put([0,1,0]);
  for (j = 1; j < nv; j++) for (i = 0; i < nu; i++) {
    var th = j/nv*PI, ph = i/nu*2*PI;
    put([Math.sin(th)*Math.cos(ph), Math.cos(th), Math.sin(th)*Math.sin(ph)]);
  }
  put([0,-1,0]);
  var last = pos.length/3 - 1;
  for (i = 0; i < nu; i++) {
    var i2 = (i+1)%nu;
    idx.push(0, 1+i2, 1+i);
    for (j = 0; j < nv-2; j++) { var a = 1+j*nu+i, b = 1+j*nu+i2; idx.push(a, b, a+nu, b, b+nu, a+nu); }
    idx.push(last, 1+(nv-2)*nu+i, 1+(nv-2)*nu+i2);
  }
  return smooth({ pos: pos, idx: idx });
}
/* profile: [[radius, y], ...]; segments are kept hard-edged */
function lathe(prof, nu, soft) {
  nu = nu || 24;
  var pos = [], idx = [], i, j;
  function ring(p) { for (var i = 0; i < nu; i++) { var a = i/nu*2*PI; pos.push(p[0]*Math.cos(a), p[1], p[0]*Math.sin(a)); } }
  function join(a, b) { for (var i = 0; i < nu; i++) { var i2 = (i+1)%nu; idx.push(a+i, b+i, a+i2, a+i2, b+i, b+i2); } }
  if (soft) {
    prof.forEach(ring);
    for (j = 0; j < prof.length-1; j++) join(j*nu, (j+1)*nu);
  } else for (j = 0; j < prof.length-1; j++) { var b = pos.length/3; ring(prof[j]); ring(prof[j+1]); join(b, b+nu); }
  return smooth({ pos: pos, idx: idx });
}
function cyl(r, h, nu) { return lathe([[0,0],[r,0],[r,h],[0,h]], nu); }
function curtain(w, h, waves, amp, gather) {
  var nx = waves*8, ny = 10, pos = [], idx = [];
  for (var j = 0; j <= ny; j++) for (var i = 0; i <= nx; i++) {
    var v = j/ny, u = i/nx, g = 1 - (gather || 0) * Math.sin(v*PI*0.9);
    pos.push((u-0.5)*w*g, h*(1-v), Math.sin(u*waves*2*PI)*amp*(0.7+0.5*v));
    if (i < nx && j < ny) { var a = j*(nx+1)+i; idx.push(a, a+nx+1, a+1, a+1, a+nx+1, a+nx+2); }
  }
  return smooth({ pos: pos, idx: idx });
}
function lump(seed, sx, sy, sz, amp, freq, flat) {
  var R = rng(seed), ph = [R()*9, R()*9, R()*9, R()*9];
  return sphere(26, 18, function (d) {
    var n = Math.sin(d[0]*freq+ph[0]) * Math.sin(d[1]*freq*1.2+ph[1]) * Math.sin(d[2]*freq+ph[2]);
    n += 0.55 * Math.sin((d[0]+d[1])*freq*2.1+ph[3]) * Math.sin((d[2]-d[1])*freq*1.9+ph[1]);
    var k = 1 + n*amp, y = d[1]*k;
    if (flat) y = Math.max(y, -flat);
    return [d[0]*k*sx, y*sy, d[2]*k*sz];
  });
}

/* ───────── scene builder ───────── */
var BOTH = 0, OLD = 1, NEW = 2;
var P = { plain:0, carpet:1, wall:2, rug:3, wood:4, glow:5, card:6, paper:7, cloth:8, bag:9, gloss:10, pane:11, slab:12 };

function buildScene() {
  var pos = [], nor = [], ca = [], cb = [], par = [], idx = [], stack = [], cur = null;
  function hex(h) { return [parseInt(h.substr(1,2),16), parseInt(h.substr(3,2),16), parseInt(h.substr(5,2),16)]; }
  function group(p, ry, fn) { stack.push(cur); var m = trs(p, [0,ry,0]); cur = cur ? mul(cur, m) : m; fn(); cur = stack.pop(); }
  function add(g, o) {
    var m = trs(o.p, o.r, o.s); if (cur) m = mul(cur, m);
    var A = hex(o.a || o.c), B = hex(o.c || o.a), base = pos.length/3, i, s = o.s || [1,1,1];
    for (i = 0; i < g.pos.length; i += 3) {
      var x = g.pos[i], y = g.pos[i+1], z = g.pos[i+2];
      pos.push(m[0]*x+m[4]*y+m[8]*z+m[12], m[1]*x+m[5]*y+m[9]*z+m[13], m[2]*x+m[6]*y+m[10]*z+m[14]);
      var a = g.nor[i]/(s[0]*s[0]), b = g.nor[i+1]/(s[1]*s[1]), c = g.nor[i+2]/(s[2]*s[2]);
      var n = norm([m[0]*a+m[4]*b+m[8]*c, m[1]*a+m[5]*b+m[9]*c, m[2]*a+m[6]*b+m[10]*c]);
      nor.push(n[0]*127, n[1]*127, n[2]*127, 0);
      ca.push(A[0],A[1],A[2],255); cb.push(B[0],B[1],B[2],255);
      par.push(o.m || BOTH, o.t || P.plain, 0, 0);
    }
    for (i = 0; i < g.idx.length; i++) idx.push(g.idx[i] + base);
  }
  var R = rng(4242), H = 2.55;

  /* shell */
  add(rbox(5.5, 0.16, 5.5, 0.03), { p:[0,-0.13,0], c:'#EEF1F5', t:P.slab });
  add(rbox(5.54, 0.035, 5.54, 0.01), { p:[0,-0.205,0], c:'#C41E1E', t:P.slab });
  add(rbox(5.12, 0.06, 5.12, 0.005), { p:[0,-0.03,0], a:'#A79C8B', c:'#CFC8BC', t:P.carpet });
  add(rbox(5.24, H, 0.12, 0.006), { p:[-0.06,H/2,-2.56], a:'#B9B196', c:'#E3E4DF', t:P.wall });
  /* window wall, built around the opening: z from -0.95 to 0.65, y 0.95 to 2.1 */
  var wz0 = -0.95, wz1 = 0.65, wy0 = 0.95, wy1 = 2.1, wa = '#B9B196', wc = '#E3E4DF';
  add(rbox(0.12, H, wz0+2.5, 0.004), { p:[-2.56,H/2,(wz0-2.5)/2], a:wa, c:wc, t:P.wall });
  add(rbox(0.12, H, 2.56-wz1, 0.004), { p:[-2.56,H/2,(wz1+2.56)/2], a:wa, c:wc, t:P.wall });
  add(rbox(0.12, wy0, wz1-wz0, 0.004), { p:[-2.56,wy0/2,(wz0+wz1)/2], a:wa, c:wc, t:P.wall });
  add(rbox(0.12, H-wy1, wz1-wz0, 0.004), { p:[-2.56,(H+wy1)/2,(wz0+wz1)/2], a:wa, c:wc, t:P.wall });
  add(rbox(5.0, 0.13, 0.035, 0.01), { p:[0,0.065,-2.485], a:'#A8A18E', c:'#FBFCFD' });
  add(rbox(0.035, 0.13, 5.0, 0.01), { p:[-2.485,0.065,0], a:'#A8A18E', c:'#FBFCFD' });

  /* window */
  var wm = (wz0+wz1)/2, ww = wz1-wz0, wh = wy1-wy0, wcY = (wy0+wy1)/2, fr = { a:'#ABA592', c:'#FFFFFF' };
  add(rbox(0.02, wh, ww, 0.002), { p:[-2.58,wcY,wm], a:'#8E9484', c:'#CFE9FA', t:P.pane });
  [[wy0+0.03,ww],[wy1-0.03,ww]].forEach(function (f) { add(rbox(0.09,0.06,f[1],0.01), { p:[-2.53,f[0],wm], a:fr.a, c:fr.c }); });
  [wz0+0.03, wm, wz1-0.03].forEach(function (z) { add(rbox(0.09,wh,0.06,0.01), { p:[-2.53,wcY,z], a:fr.a, c:fr.c }); });
  add(rbox(0.05,0.035,ww,0.008), { p:[-2.53,wy0+wh*0.66,wm], a:fr.a, c:fr.c });
  add(rbox(0.24,0.045,ww+0.2,0.012), { p:[-2.42,wy0-0.02,wm], a:fr.a, c:fr.c });
  add(cyl(0.018, ww+1.0, 12), { p:[-2.38,2.26,wm-(ww+1.0)/2], r:[PI/2,0,0], a:'#5C5648', c:'#2C3E55' });
  /* curtains */
  add(curtain(0.42, 2.16, 4, 0.04), { p:[-2.37,0.09,wz0-0.2], r:[0,PI/2,0], c:'#8FA6B8', t:P.cloth, m:NEW });
  add(curtain(0.42, 2.16, 4, 0.04), { p:[-2.37,0.09,wz1+0.2], r:[0,PI/2,0], c:'#8FA6B8', t:P.cloth, m:NEW });
  add(curtain(0.95, 2.13, 6, 0.05, 0.25), { p:[-2.36,0.11,wz0+0.16], r:[0,PI/2,0.03], a:'#7C7862', t:P.cloth, m:OLD });
  add(curtain(0.55, 1.9, 4, 0.05, 0.2), { p:[-2.36,0.3,wz1+0.08], r:[0,PI/2,-0.09], a:'#7C7862', t:P.cloth, m:OLD });

  /* rug */
  add(rbox(2.9,0.03,1.9,0.012), { p:[0.05,0.014,0.1], a:'#6F6A5E', c:'#23405F', t:P.rug });

  /* sofa */
  var so = { a:'#7D7763', c:'#6F8BA3', t:P.cloth };
  function S(g, p, r) { add(g, { p:p, r:r, a:so.a, c:so.c, t:so.t }); }
  group([-0.1,0,-1.86], 0, function () {
    S(rbox(2.2,0.24,0.92,0.05), [0,0.24,0]);
    S(rbox(2.2,0.62,0.24,0.09), [0,0.56,-0.4], [-0.1,0,0]);
    S(rbox(0.22,0.5,0.94,0.09), [-1.1,0.4,0]); S(rbox(0.22,0.5,0.94,0.09), [1.1,0.4,0]);
    S(rbox(0.97,0.2,0.74,0.07), [-0.49,0.45,0.07]); S(rbox(0.97,0.2,0.74,0.07), [0.49,0.45,0.07]);
    S(rbox(0.95,0.44,0.2,0.09), [-0.49,0.72,-0.23], [-0.18,0,0]); S(rbox(0.95,0.44,0.2,0.09), [0.49,0.72,-0.23], [-0.18,0,0]);
    [[-1,-0.35],[1,-0.35],[-1,0.36],[1,0.36]].forEach(function (f) { add(cyl(0.03,0.13,10), { p:[f[0],0,f[1]], a:'#4A3B28', c:'#8A6239', t:P.wood }); });
    add(rbox(0.42,0.42,0.14,0.07), { p:[-0.8,0.74,0.0], r:[-0.3,0.25,0.12], c:'#C41E1E', t:P.cloth, m:NEW });
    add(rbox(0.38,0.38,0.13,0.065), { p:[0.82,0.73,0.0], r:[-0.3,-0.3,-0.1], c:'#F3EEE4', t:P.cloth, m:NEW });
    /* clothes and papers left on it */
    add(lump(11,0.4,0.17,0.28,0.2,5,0.5), { p:[-0.55,0.63,0.1], a:'#5E4B52', t:P.cloth, m:OLD });
    add(lump(12,0.3,0.13,0.24,0.25,5,0.5), { p:[-0.28,0.68,0.2], r:[0,1,0], a:'#8A8D83', t:P.cloth, m:OLD });
    add(lump(13,0.26,0.12,0.22,0.25,5,0.5), { p:[-0.78,0.74,0.0], r:[0,2,0], a:'#3F5566', t:P.cloth, m:OLD });
    papers(0.55, 0.555, 0.12, 9, 0.3);
    add(rbox(0.34,0.24,0.3,0.008), { p:[0.72,1.06,-0.4], r:[0,0.3,0.05], a:'#A5804F', t:P.card, m:OLD });
  });

  function papers(x, y, z, n, w) {
    for (var i = 0; i < n; i++) {
      add(rbox(w*(0.95+R()*0.12), 0.022, w*0.76, 0.003), { p:[x+(R()-0.5)*0.04, y+0.011+i*0.0225, z+(R()-0.5)*0.04], r:[0,(R()-0.5)*0.35,0], a:['#C9C2AE','#B5AD97','#D6D0BF','#A9A596'][i%4], t:P.paper, m:OLD });
    }
  }

  /* picture */
  function picture(m, r, y) {
    group([-0.1,0,-2.47], 0, function () {
      function L(w,h,d,c,t) { add(rbox(w,h,0.02,0.004), { p:[c[0]*Math.cos(r)-c[1]*Math.sin(r), y+c[0]*Math.sin(r)+c[1]*Math.cos(r), d], r:[0,0,r], a:t, m:m }); }
      L(1.15,0.72,0.0,[0,0], m===OLD?'#5F5340':'#20344E');
      L(1.05,0.62,0.012,[0,0], m===OLD?'#B3AC95':'#FFFFFF');
      L(0.85,0.42,0.018,[0,0], m===OLD?'#98A096':'#BFDDEB');
      L(0.85,0.14,0.022,[0,-0.14], m===OLD?'#6E7264':'#3F6F8E');
      L(0.85,0.05,0.025,[0,-0.185], m===OLD?'#5C5B4C':'#1E3F5E');
    });
  }
  picture(NEW, 0, 1.72); picture(OLD, -0.13, 1.66);

  /* floor lamp */
  group([-1.86,0,-2.02], 0, function () {
    add(cyl(0.17,0.03,28), { a:'#4B463B', c:'#22334A', t:P.gloss });
    add(cyl(0.016,1.5,10), { a:'#4B463B', c:'#22334A', t:P.gloss });
    add(lathe([[0.24,1.38],[0.17,1.74]],32), { c:'#FFE9C4', t:P.glow, m:NEW });
    add(lathe([[0.24,1.38],[0.17,1.74]],32), { p:[0.16,0.02,0], r:[0,0,-0.12], a:'#8C8266', t:P.cloth, m:OLD });
  });

  /* bookcase */
  group([1.86,0,-2.28], 0, function () {
    var w = { a:'#6E5A40', c:'#B98B58', t:P.wood };
    function W(g,p) { add(g,{ p:p, a:w.a, c:w.c, t:w.t }); }
    W(rbox(0.04,1.9,0.36), [-0.48,0.95,0]); W(rbox(0.04,1.9,0.36), [0.48,0.95,0]);
    W(rbox(0.94,1.88,0.02), [0,0.95,-0.17]);
    [0.06,0.5,0.95,1.4,1.88].forEach(function (y) { W(rbox(0.94,0.035,0.35), [0,y,0]); });
    var good = ['#23405F','#C41E1E','#E9E4D8','#7C98AE','#3F6F8E','#D9B26A','#F4F4F2','#8A2F2F'];
    [0.52,0.97,1.42].forEach(function (y, s) {
      var x = -0.43, end = [0.1,0.42,-0.05][s], i = s*3;
      while (x < end) { var bw = 0.035+R()*0.03, bh = 0.25+R()*0.09; add(rbox(bw,bh,0.22,0.005), { p:[x+bw/2,y+bh/2,0.02], c:good[i++%good.length], m:NEW }); x += bw+0.004; }
    });
    add(lathe([[0,0],[0.07,0],[0.1,0.1],[0.06,0.2],[0.045,0.26],[0.055,0.28]],24,true), { p:[0.3,0.52,0.03], c:'#F2F5F7', t:P.gloss, m:NEW });
    add(rbox(0.26,0.2,0.02,0.005), { p:[0.22,1.53,0.02], r:[-0.12,-0.1,0], c:'#20344E', m:NEW });
    add(rbox(0.21,0.15,0.02,0.003), { p:[0.219,1.531,0.028], r:[-0.12,-0.1,0], c:'#CFE3EE', m:NEW });
    add(rbox(0.4,0.26,0.28,0.03), { p:[-0.22,0.21,0.02], c:'#D8CDB8', t:P.cloth, m:NEW }); add(rbox(0.4,0.26,0.28,0.03), { p:[0.22,0.21,0.02], c:'#D8CDB8', t:P.cloth, m:NEW });
    /* crammed version */
    var bad = ['#6A6455','#8B7D5F','#4C5660','#7A4A41','#A59C84','#5B5F50'];
    [0.08,0.52,0.97,1.42].forEach(function (y, s) {
      var x = -0.42;
      while (x < 0.36) {
        if (R() < 0.45) { var bw = 0.2+R()*0.08, n = 3+(R()*4|0), yy = y; for (var i=0;i<n;i++){ var t=0.03+R()*0.03; add(rbox(bw,t,0.24,0.004), { p:[x+bw/2,yy+t/2,0.03+R()*0.04], r:[0,(R()-0.5)*0.3,0], a:bad[(R()*6)|0], m:OLD }); yy+=t; } x += bw+0.02; }
        else { var b2 = 0.04+R()*0.04, h2 = 0.22+R()*0.12; add(rbox(b2,h2,0.22,0.004), { p:[x+b2/2+0.02,y+h2/2,0.03], r:[0,0,(R()-0.5)*0.24], a:bad[(R()*6)|0], m:OLD }); x += b2+0.02; }
      }
    });
    add(rbox(0.5,0.3,0.32,0.008), { p:[-0.15,2.05,0], r:[0,0.15,0], a:'#A5804F', t:P.card, m:OLD });
    add(rbox(0.32,0.2,0.28,0.008), { p:[0.25,2.0,0.02], r:[0,-0.25,0], a:'#8F6F45', t:P.card, m:OLD });
    papers(-0.12, 2.2, 0, 5, 0.3);
  });

  /* coffee table */
  group([0.05,0,0.02], 0, function () {
    var w = { a:'#6E5A40', c:'#B98B58', t:P.wood };
    add(rbox(1.15,0.05,0.6,0.02), { p:[0,0.4,0], a:w.a, c:w.c, t:w.t });
    [[-0.5,-0.23],[0.5,-0.23],[-0.5,0.23],[0.5,0.23]].forEach(function (f) { add(cyl(0.022,0.39,10), { p:[f[0],0,f[1]], a:'#3C362B', c:'#22334A' }); });
    add(lathe([[0,0],[0.06,0],[0.085,0.08],[0.07,0.17],[0.04,0.21],[0.05,0.235]],24,true), { p:[-0.22,0.425,-0.02], c:'#FFFFFF', t:P.gloss, m:NEW });
    for (var i=0;i<9;i++){ var a=i*2.4, t=0.25+0.3*((i*37%10)/10); add(sphere(8,6), { p:[-0.22+Math.cos(a)*0.09*t*2,0.78+0.05*Math.sin(i*2),-0.02+Math.sin(a)*0.09*t*2], r:[Math.sin(a)*t,0,-Math.cos(a)*t], s:[0.03,0.14,0.012], c:i%2?'#5E8C61':'#79A87A', m:NEW }); }
    add(rbox(0.34,0.03,0.24,0.004), { p:[0.24,0.44,0.02], r:[0,0.12,0], c:'#23405F', m:NEW });
    add(rbox(0.3,0.025,0.21,0.004), { p:[0.24,0.468,0.02], r:[0,-0.05,0], c:'#F1EDE4', m:NEW });
    /* cups, cartons, bottles */
    papers(-0.32, 0.425, 0.02, 6, 0.3);
    [[0.1,-0.15,'#C9C4B4'],[0.22,0.12,'#A7463C'],[-0.02,0.17,'#C9C4B4']].forEach(function (q) { add(lathe([[0,0],[0.032,0],[0.042,0.1],[0.036,0.1],[0.028,0.01]],16), { p:[q[0],0.425,q[1]], a:q[2], m:OLD }); });
    add(lathe([[0,0],[0.075,0],[0.12,0.025],[0.115,0.03],[0.07,0.008]],22), { p:[0.4,0.425,-0.04], a:'#BDB8A6', t:P.gloss, m:OLD });
    add(rbox(0.2,0.07,0.15,0.008), { p:[0.37,0.49,0.0], r:[0.1,0.5,0.08], a:'#B8AE94', t:P.card, m:OLD });
    bottle(0.02,0.425,-0.02,'#5B4A22'); bottle(0.5,0.425,0.19,'#3E5A3E');
  });
  function bottle(x,y,z,c,lying) {
    var g = lathe([[0,0],[0.036,0],[0.038,0.02],[0.038,0.15],[0.014,0.2],[0.014,0.26],[0,0.26]],16,true);
    add(g, lying === undefined ? { p:[x,y,z], a:c, t:P.gloss, m:OLD } : { p:[x,y+0.038,z], r:[PI/2,lying,0], a:c, t:P.gloss, m:OLD });
  }

  /* armchair */
  group([1.72,0,0.02], -1.95, function () {
    var a='#6B4A3F', c='#B4302C';
    function C(g,p,r){ add(g,{ p:p,r:r,a:a,c:c,t:P.cloth }); }
    C(rbox(0.74,0.2,0.7,0.06),[0,0.28,0]); C(rbox(0.6,0.16,0.6,0.07),[0,0.43,0.04]);
    C(rbox(0.74,0.62,0.17,0.08),[0,0.64,-0.29],[-0.16,0,0]);
    C(rbox(0.13,0.34,0.66,0.06),[-0.36,0.46,0.02]); C(rbox(0.13,0.34,0.66,0.06),[0.36,0.46,0.02]);
    [[-0.3,-0.27],[0.3,-0.27],[-0.3,0.28],[0.3,0.28]].forEach(function (f) { add(cyl(0.022,0.19,10),{ p:[f[0],0,f[1]], a:'#4A3B28', c:'#8A6239' }); });
    add(lump(21,0.33,0.2,0.3,0.22,5,0.5), { p:[0,0.62,0.05], a:'#59606A', t:P.cloth, m:OLD });
    add(lump(22,0.24,0.14,0.22,0.25,5,0.5), { p:[0.1,0.77,-0.02], r:[0,1.2,0], a:'#8F7A5C', t:P.cloth, m:OLD });
  });

  /* sideboard under the wall */
  group([-2.22,0,1.62], PI/2, function () {
    var w = { a:'#6E5A40', c:'#B98B58' };
    add(rbox(1.3,0.56,0.42,0.015), { p:[0,0.43,0], a:w.a, c:w.c, t:P.wood });
    [-0.32,0.32].forEach(function (x) { add(rbox(0.61,0.47,0.02,0.006), { p:[x,0.43,0.21], a:'#8D8570', c:'#F7F8F9' }); add(rbox(0.1,0.015,0.02,0.005), { p:[x,0.6,0.225], a:'#4A4536', c:'#22334A' }); });
    [[-0.56,-0.14],[0.56,-0.14],[-0.56,0.14],[0.56,0.14]].forEach(function (f) { add(cyl(0.022,0.16,10),{ p:[f[0],0,f[1]], a:'#4A3B28', c:'#8A6239' }); });
    add(lathe([[0,0],[0.09,0],[0.12,0.18],[0.105,0.18],[0.1,0.15],[0,0.15]],24), { p:[0.38,0.71,0], c:'#FFFFFF', t:P.gloss, m:NEW });
    for (var i=0;i<16;i++){ var an=i*2.4, t=0.35+0.75*(i/16); add(sphere(8,6), { p:[0.38+Math.cos(an)*0.16*t,1.02+0.13*(1-t)+0.02*(i%3),Math.sin(an)*0.16*t], r:[Math.sin(an)*t,0,-Math.cos(an)*t], s:[0.045,0.17,0.014], c:['#4F7F55','#6B9C6C','#3E6B48'][i%3], m:NEW }); }
    add(rbox(0.26,0.34,0.02,0.006), { p:[-0.25,0.88,-0.08], r:[-0.14,0.1,0], c:'#20344E', m:NEW });
    add(rbox(0.2,0.28,0.02,0.003), { p:[-0.249,0.881,-0.071], r:[-0.14,0.1,0], c:'#EAD9C4', m:NEW });
    add(rbox(0.5,0.36,0.36,0.008), { p:[-0.3,0.89,0], r:[0,0.1,0], a:'#A5804F', t:P.card, m:OLD });
    add(rbox(0.38,0.28,0.32,0.008), { p:[-0.26,1.21,0], r:[0,-0.2,0], a:'#8F6F45', t:P.card, m:OLD });
    papers(0.22, 0.71, 0, 14, 0.32); bottle(0.52,0.71,0.05,'#3E5A3E'); bottle(0.5,0.71,-0.1,'#5B4A22');
  });

  /* floor plant */
  group([2.02,0,-1.32], 0, function () {
    add(lathe([[0,0],[0.13,0],[0.17,0.32],[0.15,0.32],[0.14,0.27],[0,0.27]],28), { c:'#22334A', m:NEW });
    for (var i=0;i<15;i++){ var an=i*2.4, t=0.15+0.75*(i/15), hh=0.86-0.3*t; add(cyl(0.007,0.45,6), { p:[0,0.25,0], r:[Math.sin(an)*t*0.7,0,-Math.cos(an)*t*0.7], c:'#4F7F55', m:NEW }); add(sphere(10,8), { p:[Math.cos(an)*0.36*t,hh,Math.sin(an)*0.36*t], r:[Math.sin(an)*(t+0.15),0,-Math.cos(an)*(t+0.15)], s:[0.09,0.24,0.016], c:['#4F7F55','#6B9C6C','#3E6B48'][i%3], m:NEW }); }
  });

  /* ── floor clutter, "before" only ── */
  function box(x,z,y,w,h,d,ry,c) {
    add(rbox(w,h,d,0.01), { p:[x,y+h/2,z], r:[0,ry,0], a:c||'#A5804F', t:P.card, m:OLD });
    add(rbox(0.06,0.004,d+0.004,0.001), { p:[x,y+h+0.001,z], r:[0,ry,0], a:'#C9B78E', m:OLD });
    return y+h;
  }
  var y1 = box(1.75,1.72,0,0.72,0.46,0.6,0.12); y1 = box(1.72,1.75,y1,0.58,0.36,0.5,-0.22,'#96744A'); box(1.75,1.7,y1,0.36,0.24,0.32,0.4,'#B08B59');
  box(1.12,2.08,0,0.44,0.3,0.4,-0.3,'#96744A');
  box(-1.5,-1.35,0,0.5,0.36,0.42,0.3); 
  function bag(x,z,s,seed) {
    add(lump(seed,0.31*s,0.33*s,0.3*s,0.13,5.5,0.72), { p:[x,0.235*s,z], r:[0,seed,0], a:'#23262B', t:P.bag, m:OLD });
    add(lathe([[0.075*s,0],[0.026*s,0.06*s],[0.022*s,0.085*s],[0.075*s,0.15*s]],14,true), { p:[x,0.52*s,z], r:[0.15,0,0.12], a:'#23262B', t:P.bag, m:OLD });
  }
  bag(0.35,1.72,1.12,31); bag(-0.28,1.98,1,32); bag(-0.22,1.42,0.92,33); bag(0.72,2.18,0.85,34); bag(-1.72,0.4,0.95,35); bag(1.2,1.35,0.8,36);
  papers(-1.45,0,-0.55,17,0.34); papers(-1.9,0,-0.85,10,0.34); papers(-1.05,0,1.2,12,0.33); papers(2.1,0,-0.85,20,0.34); papers(1.2,0,-1.15,8,0.32);
  bottle(0.75,0,0.95,'#3E5A3E',0.6); bottle(-0.9,0,0.7,'#5B4A22',2.1); bottle(-0.62,0,0.86,'#3E5A3E',1.2); bottle(-1.35,0,1.75,'#5B4A22',0.2); bottle(1.05,0,0.62,'#4B6A74',2.7); bottle(-1.2,0,0.1,'#3E5A3E'); bottle(-1.3,0,0.22,'#5B4A22');
  for (var i = 0; i < 26; i++) {
    var px = (R()-0.5)*4.4, pz = -0.9+R()*3.2, s = 0.045+R()*0.035;
    add(lump(60+i,s,s*0.85,s,0.35,6), { p:[px,s*0.7,pz], a:['#CFC9B8','#B9B29E','#A7463C','#D8D2C2'][i%4], m:OLD });
  }
  for (i = 0; i < 16; i++) add(rbox(0.21,0.004,0.29,0.001), { p:[(R()-0.5)*4.4,0.006+i*0.0006,-0.8+R()*3.0], r:[0,R()*3,0], a:['#D8D2C2','#C4BDA9'][i%2], t:P.paper, m:OLD });
  add(lump(41,0.42,0.12,0.34,0.25,5,0.5), { p:[-1.75,0.05,1.0], a:'#4F5A52', t:P.cloth, m:OLD });
  add(lump(42,0.3,0.1,0.26,0.25,5,0.5), { p:[0.95,0.05,-0.62], a:'#6B4A55', t:P.cloth, m:OLD });

  return { pos:new Float32Array(pos), nor:new Int8Array(nor), ca:new Uint8Array(ca), cb:new Uint8Array(cb), par:new Uint8Array(par), idx:new Uint32Array(idx) };
}

/* ───────── shaders ───────── */
var WIPE = 'const vec3 WD=vec3(.7,.10,-.7);';
var VS = '#version 300 es\n' +
'layout(location=0) in vec3 p;layout(location=1) in vec4 n;layout(location=2) in vec4 ca;layout(location=3) in vec4 cb;layout(location=4) in vec4 pr;' +
'uniform mat4 uVP;out vec3 vP;out vec3 vN;out vec3 vA;out vec3 vB;flat out ivec2 vK;' +
'void main(){vP=p;vN=n.xyz;vA=ca.rgb;vB=cb.rgb;vK=ivec2(int(pr.x*255.+.5),int(pr.y*255.+.5));gl_Position=uVP*vec4(p,1.);}';
var DS = '#version 300 es\nprecision highp float;' + WIPE +
'in vec3 vP;in vec3 vN;in vec3 vA;in vec3 vB;flat in ivec2 vK;uniform float uT;' +
'void main(){float s=dot(vP,WD);if(vK.x==1&&s<uT)discard;if(vK.x==2&&s>=uT)discard;}';
var FS = '#version 300 es\nprecision highp float;precision highp sampler2DShadow;' + WIPE +
'in vec3 vP;in vec3 vN;in vec3 vA;in vec3 vB;flat in ivec2 vK;out vec4 o;' +
'uniform float uT,uEdge;uniform vec3 uEye,uL;uniform mat4 uLM,uTM;uniform sampler2DShadow uLS,uTS;uniform int uN;' +
'float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}' +
'float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}' +
'float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p=p*2.03+17.1;a*=.5;}return s;}' +
'float pcf(sampler2DShadow t,vec3 c,float r,int n,float ph){float s=0.;for(int i=0;i<n;i++){float a=float(i)*2.39996+ph,q=sqrt((float(i)+.5)/float(n))*r;s+=texture(t,vec3(c.xy+q*vec2(cos(a),sin(a)),c.z));}return s/float(n);}' +
'float stain(vec2 p,vec2 c,float r){float d=length(p-c)+.28*r*(fbm(p*5.+c*7.)-.5)*2.2;return smoothstep(r,r*.55,d)*.75+smoothstep(.09*r+.02,0.,abs(d-r*.86))*.35;}' +
'void main(){' +
' float s=dot(vP,WD);if(vK.x==1&&s<uT)discard;if(vK.x==2&&s>=uT)discard;' +
' bool old=s>=uT;int t=vK.y;vec3 V=normalize(uEye-vP),N=normalize(vN);if(dot(N,V)<0.)N=-N;' +
' vec3 c=pow(old?vA:vB,vec3(2.2));float gl=0.,sp=.12,sh=18.;' +
' if(t==1){float f=vn(vP.xz*95.)*.5+vn(vP.xz*42.)*.5;c*=.82+.36*f;if(old){float m=stain(vP.xz,vec2(1.05,.95),.55)+stain(vP.xz,vec2(-1.15,.55),.5)+stain(vP.xz,vec2(-.55,1.25),.36)+stain(vP.xz,vec2(1.85,.95),.4)+stain(vP.xz,vec2(.2,2.2),.42)+stain(vP.xz,vec2(-1.7,-.5),.4);m=clamp(m,0.,1.);c=mix(c,c*vec3(.34,.27,.2),m*.85);c*=.72+.5*fbm(vP.xz*2.2);}sp=0.;}' +
' else if(t==2){if(old){vec2 q=abs(N.x)>.5?vP.zy:vP.xy;float d=smoothstep(.52,.75,fbm(q*1.5+3.)+.32*smoothstep(1.5,2.55,vP.y)+.2*smoothstep(.7,0.,vP.y));c=mix(c,c*vec3(.55,.5,.38),d*.8);c*=.86+.28*fbm(q*4.);}sp=.02;}' +
' else if(t==3){vec2 q=abs(vP.xz-vec2(.05,.1))/vec2(1.45,.95);vec2 e=(1.-q)*vec2(1.45,.95);float d=min(e.x,e.y);float b=smoothstep(.07,.08,d)*smoothstep(.13,.12,d);vec2 g=abs(fract(vec2(vP.x-.05+vP.z-.1,vP.x-.05-vP.z+.1)*2.2)-.5);float l=smoothstep(.035,.02,min(g.x,g.y))*step(.17,d);c=mix(c,old?c*1.5:vec3(.82,.79,.72),clamp(b+l*.75,0.,1.));c*=.85+.3*vn(vP.xz*110.);if(old){c*=.65+.6*fbm(vP.xz*3.);c=mix(c,c*vec3(.4,.32,.24),stain(vP.xz,vec2(.55,.65),.36));}sp=0.;}' +
' else if(t==4){vec3 q=vP*vec3(3.,3.,3.);float g=vn(vec2(q.x*1.2+q.y*.6,(q.z+q.y)*14.))*.6+vn(vec2(q.x*4.,q.z*40.+q.y*38.))*.4;c*=.78+.4*g;sp=old?.05:.22;sh=30.;}' +
' else if(t==5){gl=1.;}' +
' else if(t==6){c*=.86+.2*vn(vP.xz*30.+vP.y*50.);sp=.02;}' +
' else if(t==7){float l=abs(N.y)>.6?step(.45,fract(vP.z*34.))*step(.25,vn(vP.xz*vec2(60.,34.))):0.;c*=1.-.32*l;c*=.88+.18*vn(vP.xy*9.);sp=.02;}' +
' else if(t==8){c*=.88+.24*vn(vP.xy*80.+vP.z*70.);if(old)c*=.72+.55*fbm(vP.xz*3.5+vP.y*2.);sp=.0;}' +
' else if(t==9){float w=fbm(vP.xz*9.+vP.y*7.);N=normalize(N+.55*(vec3(w,fbm(vP.zy*10.),fbm(vP.yx*11.))-.47));sp=.85;sh=26.;}' +
' else if(t==10){sp=.7;sh=60.;}' +
' else if(t==11){gl=old?.42:1.15;c*=old?.6+.7*fbm(vP.zy*3.5):1.+.25*smoothstep(1.,2.1,vP.y);}' +
' float ph=6.2832*fract(52.9829*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));' +
' vec3 q=vP+N*.02;vec4 a=uLM*vec4(q,1.);float sd=pcf(uLS,a.xyz*.5+.5-vec3(0,0,.0012),.0062,uN,ph);' +
' vec4 b=uTM*vec4(q+N*.03,1.);float oc=pcf(uTS,b.xyz*.5+.5-vec3(0,0,.004),.055,uN,ph);' +
' float ao=mix(.42,1.,oc);' +
' if(t!=12){ao*=1.-.38*exp(-max(vP.y,0.)*5.)*(1.-abs(N.y));float dx=vP.x+2.5,dz=vP.z+2.5;ao*=1.-.3*exp(-max(dz,0.)*4.)*(1.-abs(N.z));ao*=1.-.3*exp(-max(dx,0.)*4.)*(1.-abs(N.x));}' +
' float nl=max(dot(N,uL),0.);vec3 H=normalize(uL+V);float spec=pow(max(dot(N,H),0.),sh)*sp;' +
' bool sl=t==12;' +
' vec3 key=old&&!sl?vec3(.80,.80,.70)*1.15:vec3(1.,.95,.86)*1.75;' +
' vec3 sky=old&&!sl?vec3(.30,.32,.30):vec3(.58,.62,.68);vec3 gr=old&&!sl?vec3(.15,.14,.11):vec3(.44,.40,.36);' +
' vec3 L=mix(gr,sky,N.y*.5+.5)*ao+key*nl*sd;' +
/* daylight through the clean window, projected on to the floor */
' if(!old&&t!=11&&t!=12){vec3 W=normalize(vec3(-1.,1.45,-.5));float k=(-2.5-vP.x)/W.x;vec3 h=vP+W*k;float m=smoothstep(-.93,-.87,h.z)*smoothstep(.63,.57,h.z)*smoothstep(.98,1.04,h.y)*smoothstep(2.08,2.02,h.y);m*=smoothstep(.02,.05,abs(h.z+.15))*smoothstep(.012,.035,abs(h.y-1.71));L+=vec3(1.,.84,.58)*2.3*m*max(dot(N,W),0.)*step(k,8.);' +
/* lamp */
'  vec3 lp=vec3(-1.86,1.5,-2.02)-vP;float ld=dot(lp,lp);L+=vec3(1.,.68,.36)*1.7*max(dot(N,normalize(lp)),0.)/(.5+ld*2.2);}' +
' vec3 col=c*L*.55+spec*key*sd*.22+(t==9?.05*pow(1.-max(dot(N,V),0.),3.)*sky:vec3(0));' +
' if(gl>0.)col=c*(t==5?1.35:gl);' +
' if(old&&!sl){float y=dot(col,vec3(.3,.59,.11));col=mix(vec3(y),col,.80)*vec3(1.,1.,.93);}' +
' float e=abs(s-uT);col+=uEdge*(vec3(1.,.25,.2)*exp(-e*e*260.)*.9+vec3(1.)*exp(-e*e*4200.));' +
' col=(col*(2.51*col+.03))/(col*(2.43*col+.59)+.14);o=vec4(pow(clamp(col,0.,1.),vec3(1./2.2)),1.);}';

/* ───────── room ───────── */
var RANGE = 4.1, FOV = 26 * PI / 180, TARGET = [0, 0.66, 0];

function Room(canvas, opts) {
  opts = opts || {};
  var gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: 'low-power', failIfMajorPerformanceCaveat: !opts.allowSlow, preserveDrawingBuffer: !!opts.keep });
  if (!gl) throw new Error('no webgl2');
  function prog(v, f) {
    var p = gl.createProgram();
    [[gl.VERTEX_SHADER, v],[gl.FRAGMENT_SHADER, f]].forEach(function (d) {
      var s = gl.createShader(d[0]); gl.shaderSource(s, d[1]); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    });
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    var u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (var i = 0; i < n; i++) { var nm = gl.getActiveUniform(p, i).name; u[nm] = gl.getUniformLocation(p, nm); }
    return { p: p, u: u };
  }
  var main = prog(VS, FS), depth = prog(VS, DS), sc = buildScene();
  gl.bindVertexArray(gl.createVertexArray());
  [[sc.pos,3,gl.FLOAT,false],[sc.nor,4,gl.BYTE,true],[sc.ca,4,gl.UNSIGNED_BYTE,true],[sc.cb,4,gl.UNSIGNED_BYTE,true],[sc.par,4,gl.UNSIGNED_BYTE,true]].forEach(function (b, i) {
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, b[0], gl.STATIC_DRAW);
    gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, b[1], b[2], b[3], 0, 0);
  });
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, sc.idx, gl.STATIC_DRAW);
  var count = sc.idx.length; this.triangles = count / 3; sc = null;

  function target(size) {
    var t = gl.createTexture(), f = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, size, size);
    [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE],[gl.TEXTURE_COMPARE_MODE,gl.COMPARE_REF_TO_TEXTURE],[gl.TEXTURE_COMPARE_FUNC,gl.LEQUAL]].forEach(function (q) { gl.texParameteri(gl.TEXTURE_2D, q[0], q[1]); });
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t, 0);
    gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
    return { t: t, f: f, s: size };
  }
  var small = opts.small, shSun = target(small ? 1024 : 2048), shTop = target(512);
  var L = norm([0.62, 1.25, 0.95]);
  var sunM = mul(ortho(4.3, 4.3, 1, 20), lookAt([L[0]*10, L[1]*10+0.8, L[2]*10], [0,0.8,0], [0,1,0]));
  var topM = mul(ortho(3.2, 3.2, 0.5, 8), lookAt([0,6,0], [0,0,0], [0,0,-1]));
  gl.enable(gl.DEPTH_TEST);

  this.yaw = 0; this.pitch = 0.46; this.wipe = -RANGE; this.edge = 0;
  var vp = null, eye = null, lastWipe = null, self = this;

  this.resize = function (w, h, dpr) {
    var W = Math.round(w*dpr), H = Math.round(h*dpr);
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; return true; }
    return false;
  };
  this.camera = function () {
    var asp = canvas.width / canvas.height, a = PI/4 + this.yaw, d = 15.2 * Math.max(1, 1.12 / asp);
    eye = [TARGET[0] + Math.sin(a)*Math.cos(this.pitch)*d, TARGET[1] + Math.sin(this.pitch)*d, TARGET[2] + Math.cos(a)*Math.cos(this.pitch)*d];
    vp = mul(persp(FOV, asp, 4, 40), lookAt(eye, TARGET, [0,1,0]));
  };
  this.project = function (p) {
    var x = vp[0]*p[0]+vp[4]*p[1]+vp[8]*p[2]+vp[12], y = vp[1]*p[0]+vp[5]*p[1]+vp[9]*p[2]+vp[13], w = vp[3]*p[0]+vp[7]*p[1]+vp[11]*p[2]+vp[15];
    return [(x/w*0.5+0.5)*100, (0.5-y/w*0.5)*100];
  };
  this.draw = function () {
    this.camera();
    if (lastWipe !== this.wipe) {
      lastWipe = this.wipe;
      gl.useProgram(depth.p); gl.uniform1f(depth.u.uT, this.wipe);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 2);
      [[shSun, sunM],[shTop, topM]].forEach(function (q) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, q[0].f); gl.viewport(0, 0, q[0].s, q[0].s); gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.uniformMatrix4fv(depth.u.uVP, false, q[1]); gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0);
      });
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(main.p); var u = main.u;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, shSun.t); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, shTop.t);
    gl.uniform1i(u.uLS, 0); gl.uniform1i(u.uTS, 1); gl.uniform1i(u.uN, this.fast ? 6 : small ? 10 : 16);
    gl.uniformMatrix4fv(u.uVP, false, vp); gl.uniformMatrix4fv(u.uLM, false, sunM); gl.uniformMatrix4fv(u.uTM, false, topM);
    gl.uniform3fv(u.uEye, eye); gl.uniform3fv(u.uL, L); gl.uniform1f(u.uT, this.wipe); gl.uniform1f(u.uEdge, this.edge);
    gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0);
  };
}
Room.RANGE = RANGE;
window.BioSureRoom = Room;

/* ───────── page behaviour ───────── */
function start(root) {
  var stage = root.querySelector('.r3-stage'), canvas = root.querySelector('canvas'), hint = root.querySelector('.r3-hint'),
      btns = [].slice.call(root.querySelectorAll('.r3-switch button')), pins = [].slice.call(root.querySelectorAll('.r3-pin')),
      still = matchMedia('(prefers-reduced-motion: reduce)').matches,
      room = null, state = 'before', chosen = false, touched = false, visible = false, raf = 0,
      yawT = 0, pitchT = 0.46, idle = 0, wipeFrom = 0, wipeTo = 0, wipeAt = 0, wiping = false, last = 0;
  var quality = 1, slow = 0, seen = 0, refit = null;
  var YAW = 0.72, PMIN = 0.2, PMAX = 0.95;

  function setState(v, instant) {
    state = v; root.dataset.state = v;
    btns.forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.v === v)); });
    closePins();
    if (!room) return;
    var to = v === 'after' ? RANGE : -RANGE;
    if (instant || still) { room.wipe = to; room.edge = 0; wiping = false; }
    else { wipeFrom = room.wipe; wipeTo = to; wipeAt = 0; wiping = true; }
    kick();
  }
  function closePins(except) { pins.forEach(function (p) { if (p !== except) p.setAttribute('aria-expanded', 'false'); }); }
  btns.forEach(function (b) { b.addEventListener('click', function () { chosen = true; setState(b.dataset.v); }); });
  pins.forEach(function (p) {
    p.addEventListener('click', function (e) { e.stopPropagation(); touch(); var open = p.getAttribute('aria-expanded') === 'true'; closePins(p); p.setAttribute('aria-expanded', String(!open)); });
  });
  root.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePins(); });

  function touch() { touched = true; if (hint) hint.classList.add('gone'); }
  function kick() { if (!raf && room && visible && !document.hidden) { last = 0; raf = requestAnimationFrame(frame); } }

  function placePins() {
    pins.forEach(function (p) {
      var q = room.project(p.dataset.at.split(',').map(Number));
      p.style.left = q[0].toFixed(2) + '%'; p.style.top = q[1].toFixed(2) + '%';
      p.classList.toggle('flip', q[0] > 62); p.classList.toggle('mid', q[0] > 38 && q[0] <= 62);
    });
  }
  /* drop resolution, then the idle motion, on devices that cannot keep up */
  function judge(ms) {
    if (ms > 400) return;
    slow += ms; if (++seen < 24) return;
    var avg = slow / seen; slow = seen = 0;
    if (avg < 30) return;
    if (quality > 0.5) { quality -= 0.25; room.fast = true; refit(); } else idle = 99;
  }
  function frame(now) {
    raf = 0;
    if (last && !document.hidden) judge(now - last);
    var dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016; last = now;
    var more = false;
    if (wiping) {
      wipeAt = Math.min(1, wipeAt + dt / 1.9);
      var k = wipeAt < 0.5 ? 2*wipeAt*wipeAt : 1 - Math.pow(-2*wipeAt+2, 2)/2;
      room.wipe = wipeFrom + (wipeTo - wipeFrom) * k; room.edge = Math.sin(PI * wipeAt);
      if (wipeAt >= 1) { wiping = false; room.edge = 0; }
      more = true;
    }
    if (!touched && !still && idle < 24) { idle += dt; yawT = Math.sin(idle * 2 * PI / 12) * 0.34; more = true; }
    var ease = 1 - Math.exp(-dt * 9);
    room.yaw += (yawT - room.yaw) * ease; room.pitch += (pitchT - room.pitch) * ease;
    if (Math.abs(yawT - room.yaw) + Math.abs(pitchT - room.pitch) > 0.0005) more = true;
    room.draw(); placePins();
    if (more && visible && !document.hidden) raf = requestAnimationFrame(frame);
  }

  function boot() {
    var small = Math.min(innerWidth, innerHeight) < 700;
    try { room = new Room(canvas, { small: small, allowSlow: /[?&]slow3d/.test(location.search) }); } catch (e) { root.classList.add('flat'); return; }
    function fit() { room.resize(stage.clientWidth, stage.clientHeight, Math.min(window.devicePixelRatio || 1, small ? 1.75 : 2) * quality); room.draw(); placePins(); }
    refit = fit; room.wipe = state === 'after' ? RANGE : -RANGE;
    fit(); root.classList.add('live');
    new ResizeObserver(function () { fit(); kick(); }).observe(stage);
    canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); room = null; root.classList.remove('live'); root.classList.add('flat'); });

    var drag = null;
    canvas.addEventListener('pointerdown', function (e) { if (e.button) return; drag = { id: e.pointerId, x: e.clientX, y: e.clientY, mouse: e.pointerType === 'mouse' }; try { canvas.setPointerCapture(e.pointerId); } catch (x) {} closePins(); root.classList.add('grab'); });
    canvas.addEventListener('pointermove', function (e) {
      if (!drag || drag.id !== e.pointerId) return;
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
      if (Math.abs(dx) + Math.abs(dy) > 0) touch();
      yawT = Math.max(-YAW, Math.min(YAW, yawT - dx * 0.0065));
      if (drag.mouse) pitchT = Math.max(PMIN, Math.min(PMAX, pitchT + dy * 0.005));
      kick();
    });
    ['pointerup','pointercancel','lostpointercapture'].forEach(function (n) { canvas.addEventListener(n, function () { drag = null; root.classList.remove('grab'); }); });
    canvas.addEventListener('keydown', function (e) {
      var k = { ArrowLeft:[0.14,0], ArrowRight:[-0.14,0], ArrowUp:[0,0.08], ArrowDown:[0,-0.08] }[e.key];
      if (!k) return; e.preventDefault(); touch();
      yawT = Math.max(-YAW, Math.min(YAW, yawT + k[0])); pitchT = Math.max(PMIN, Math.min(PMAX, pitchT + k[1])); kick();
    });
    kick();
  }

  document.addEventListener('visibilitychange', kick);
  if (still) setState('after', true);
  var autoTimer = 0;
  new IntersectionObserver(function (es) {
    var e = es[es.length-1]; visible = e.isIntersecting;
    if (visible && !root.dataset.boot) { root.dataset.boot = '1'; boot(); }
    if (e.intersectionRatio > 0.45 && !chosen && !still && !autoTimer) autoTimer = setTimeout(function () { if (!chosen) setState('after'); }, 2600);
    kick();
  }, { threshold: [0, 0.45, 0.5] }).observe(stage);
  root._r3 = { get room() { return room; }, setState: setState };
}
function init() { var r = document.getElementById('room3d'); if (r) start(r); }
function later() { (window.requestIdleCallback || function (f) { setTimeout(f, 60); })(init, { timeout: 1500 }); }
if (document.readyState === 'complete') later(); else window.addEventListener('load', later);
})();
