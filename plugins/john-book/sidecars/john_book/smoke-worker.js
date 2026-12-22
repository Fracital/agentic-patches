/*
 * OffscreenCanvas volumetric smoke particle renderer for Hotbox.
 * Renders layered, curling, radial-gradient smoke wisps rising from the active
 * blunt/ember coordinates with 2D curl noise, smooth origin interpolation,
 * expansion, and opacity fade.
 */
(() => {
  'use strict';

  const MAX_PARTICLES = 96;
  const SPRITE_SIZE = 96;
  const SPRITE_VARIANTS = 4;

  // Deterministic 2D hash + smooth value noise for curl turbulence.
  function hash2(ix, iy) {
    let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
    n = (n ^ (n >>> 13)) >>> 0;
    n = Math.imul(n, 1274126177) >>> 0;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  }

  function smoothstep(t) {
    return t * t * (3 - 2 * t);
  }

  function valueNoise2D(x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = smoothstep(x - ix);
    const fy = smoothstep(y - iy);

    const a = hash2(ix, iy);
    const b = hash2(ix + 1, iy);
    const c = hash2(ix, iy + 1);
    const d = hash2(ix + 1, iy + 1);

    const ab = a + (b - a) * fx;
    const cd = c + (d - c) * fx;
    return ab + (cd - ab) * fy;
  }

  function fbm2D(x, y) {
    return (
      valueNoise2D(x, y) * 0.65 +
      valueNoise2D(x * 2.03 + 17.1, y * 2.03 - 9.4) * 0.35
    );
  }

  function curlNoise2D(x, y) {
    const eps = 0.04;
    const dNdy = (fbm2D(x, y + eps) - fbm2D(x, y - eps)) / (2 * eps);
    const dNdx = (fbm2D(x + eps, y) - fbm2D(x - eps, y)) / (2 * eps);
    return { x: dNdy, y: -dNdx };
  }

  function makePuffSprite(rgb, variant) {
    if (typeof OffscreenCanvas !== 'function') return null;
    const c = new OffscreenCanvas(SPRITE_SIZE, SPRITE_SIZE);
    const g = c.getContext('2d');
    if (!g) return null;

    const half = SPRITE_SIZE * 0.5;
    const lobes = 4;
    for (let i = 0; i < lobes; i += 1) {
      const ang = ((variant * 1.37 + i * 1.57) % (Math.PI * 2));
      const dist = half * (0.1 + (i % 2) * 0.12);
      const lx = half + Math.cos(ang) * dist;
      const ly = half + Math.sin(ang) * dist;
      const lr = half * (0.58 + ((variant + i) % 3) * 0.11);

      const grad = g.createRadialGradient(lx, ly, lr * 0.04, lx, ly, lr);
      grad.addColorStop(0, `rgba(${rgb}, 0.34)`);
      grad.addColorStop(0.38, `rgba(${rgb}, 0.18)`);
      grad.addColorStop(0.72, `rgba(${rgb}, 0.06)`);
      grad.addColorStop(1, `rgba(${rgb}, 0)`);

      g.fillStyle = grad;
      g.beginPath();
      g.arc(lx, ly, lr, 0, Math.PI * 2);
      g.fill();
    }
    return c;
  }

  let canvas = null;
  let ctx = null;
  let width = 420;
  let height = 278;
  let dpr = 1;
  let isDark = true;
  let densityPct = 30;
  let isActive = true;
  let paused = false;
  let running = false;
  let rafId = null;
  let timerId = null;
  let lastTime = 0;
  let elapsed = 0;
  let spawnCarry = 0;
  let burstEnergy = 0;

  let originX = 0.5;
  let originY = 0.45;
  let targetX = 0.5;
  let targetY = 0.45;

  let coolSprites = [];
  let warmSprites = [];
  const particles = [];

  function rebuildSprites() {
    const coolRgb = isDark ? '226, 232, 242' : '82, 92, 108';
    const warmRgb = isDark ? '251, 191, 36' : '217, 119, 6';
    coolSprites = [];
    warmSprites = [];
    for (let i = 0; i < SPRITE_VARIANTS; i += 1) {
      const cool = makePuffSprite(coolRgb, i);
      const warm = makePuffSprite(warmRgb, i + 2);
      if (cool) coolSprites.push(cool);
      if (warm) warmSprites.push(warm);
    }
  }

  function applyCanvasSize() {
    if (!canvas || !ctx) return;
    const safeW = Math.max(1, Math.round(width));
    const safeH = Math.max(1, Math.round(height));
    const safeDpr = Math.max(1, Math.min(2, Number(dpr) || 1));
    canvas.width = Math.round(safeW * safeDpr);
    canvas.height = Math.round(safeH * safeDpr);
    ctx.setTransform(safeDpr, 0, 0, safeDpr, 0, 0);
  }

  function spawnParticle(isEmberWisp, burstBoost = 0) {
    if (particles.length >= MAX_PARTICLES) return;
    const ox = originX * width;
    const oy = originY * height;
    const spread = isEmberWisp ? 5 + burstBoost * 5 : 9 + burstBoost * 10;
    const lifeMax = isEmberWisp ? 1.4 + Math.random() * 1.1 : 2.8 + Math.random() * 2.4;
    const isIdleWisp = burstBoost <= 0.05;
    const baseRadius = isIdleWisp
      ? 5 + Math.random() * 4
      : isEmberWisp
        ? 8 + Math.random() * 6 + burstBoost * 3
        : 11 + Math.random() * 11 + burstBoost * 5;
    const baseAlpha = isIdleWisp
      ? 0.06 + Math.random() * 0.04
      : isEmberWisp
        ? (isDark ? 0.24 : 0.18) + Math.random() * 0.08
        : (isDark ? 0.2 : 0.15) + Math.random() * 0.09;

    particles.push({
      x: ox + (Math.random() - 0.5) * spread * 2,
      y: oy + (Math.random() - 0.5) * 4,
      vx: (Math.random() - 0.5) * (10 + burstBoost * 18),
      vy: -(14 + Math.random() * 16 + burstBoost * 20 + (isActive ? 4 : 0)),
      radius: baseRadius,
      expand: isEmberWisp ? 1.6 + Math.random() * 0.8 : 2.4 + Math.random() * 1.7,
      age: 0,
      life: lifeMax,
      rot: Math.random() * Math.PI * 2,
      rotSpeed: (Math.random() - 0.5) * 0.55,
      alphaPeak: baseAlpha,
      variant: Math.floor(Math.random() * SPRITE_VARIANTS),
      warm: isEmberWisp,
      seed: Math.random() * 100,
    });
  }

  function triggerPuff(intensity = 1) {
    const safe = Math.max(0.2, Math.min(1.5, Number(intensity) || 1));
    burstEnergy = Math.min(1.5, burstEnergy + safe);
    const count = Math.round(8 + safe * 10);
    for (let i = 0; i < count; i += 1) {
      spawnParticle(i < Math.max(2, Math.round(count * 0.28)), safe);
    }
  }

  function drawFallbackPuff(p, r, alpha) {
    const rgb = p.warm
      ? (isDark ? '251, 191, 36' : '217, 119, 6')
      : (isDark ? '226, 232, 242' : '82, 92, 108');
    const grad = ctx.createRadialGradient(p.x, p.y, r * 0.06, p.x, p.y, r);
    grad.addColorStop(0, `rgba(${rgb}, ${(alpha * 0.85).toFixed(3)})`);
    grad.addColorStop(0.5, `rgba(${rgb}, ${(alpha * 0.35).toFixed(3)})`);
    grad.addColorStop(1, `rgba(${rgb}, 0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  function step(now) {
    if (!running || paused || !ctx) return;

    if (!lastTime) lastTime = now;
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    elapsed += dt;

    // Smoothly track active holder ember origin across passes.
    const follow = 1 - Math.exp(-6.5 * dt);
    originX += (targetX - originX) * follow;
    originY += (targetY - originY) * follow;

    // Hit-driven burst plume + ultra-light idle ember wisp so canvas never fogs constantly.
    burstEnergy *= Math.exp(-dt * 0.65);
    if (burstEnergy < 0.01) burstEnergy = 0;
    const idleRate = isActive ? 0.45 : 0.15;
    const burstRate = burstEnergy > 0.08 ? burstEnergy * 9.5 : 0;
    const rate = idleRate + burstRate;
    spawnCarry += rate * dt;
    while (spawnCarry >= 1) {
      spawnCarry -= 1;
      spawnParticle(Math.random() < (burstEnergy > 0.08 ? 0.28 : 0.35), burstEnergy);
    }

    ctx.clearRect(0, 0, width, height);

    const hasSprites = coolSprites.length > 0 && warmSprites.length > 0;

    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        particles.splice(i, 1);
        continue;
      }

      const t = p.age / p.life;
      const nx = p.x * 0.012 + elapsed * 0.14;
      const ny = p.y * 0.012 - elapsed * 0.22;
      const curl = curlNoise2D(nx + p.seed * 0.05, ny);

      // Turbulence intensifies as the wisp rises and cools.
      const turb = (18 + t * 30) * dt;
      p.vx += curl.x * turb;
      p.vy += curl.y * turb * 0.45 - 6.5 * dt;

      // Gentle air drag keeps motion silky rather than jittery.
      const drag = Math.exp(-1.15 * dt);
      p.vx *= drag;
      p.vy = Math.max(-52, Math.min(-6, p.vy));

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.rotSpeed * dt;

      const fadeIn = Math.min(1, t / 0.16);
      const fadeOut = Math.pow(1 - t, 1.55);
      const alpha = p.alphaPeak * smoothstep(fadeIn) * fadeOut;
      if (alpha <= 0.004) continue;

      const r = p.radius * (1 + Math.pow(t, 0.82) * p.expand);

      if (hasSprites) {
        const spriteList = p.warm && t < 0.45 ? warmSprites : coolSprites;
        const sprite = spriteList[p.variant % spriteList.length];
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.drawImage(sprite, -r, -r, r * 2, r * 2);
        ctx.restore();
      } else {
        drawFallbackPuff(p, r, alpha);
      }
    }

    scheduleNext();
  }

  function scheduleNext() {
    if (!running || paused) return;
    if (typeof self.requestAnimationFrame === 'function') {
      rafId = self.requestAnimationFrame(step);
    } else {
      timerId = setTimeout(() => step(performance.now()), 16);
    }
  }

  function cancelScheduled() {
    if (rafId !== null && typeof self.cancelAnimationFrame === 'function') {
      self.cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  }

  function setPaused(nextPaused) {
    paused = Boolean(nextPaused);
    if (paused) {
      cancelScheduled();
      lastTime = 0;
    } else if (running) {
      lastTime = 0;
      scheduleNext();
    }
  }

  self.onmessage = (event) => {
    const msg = event && event.data;
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'init') {
      canvas = msg.canvas || null;
      ctx = canvas ? canvas.getContext('2d') : null;
      width = Number(msg.width) || 420;
      height = Number(msg.height) || 278;
      dpr = Number(msg.dpr) || 1;
      isDark = msg.isDark !== false;
      if (Number.isFinite(msg.originX)) {
        originX = msg.originX;
        targetX = msg.originX;
      }
      if (Number.isFinite(msg.originY)) {
        originY = msg.originY;
        targetY = msg.originY;
      }
      if (Number.isFinite(msg.densityPct)) densityPct = msg.densityPct;
      if (typeof msg.isActive === 'boolean') isActive = msg.isActive;
      paused = Boolean(msg.paused);

      rebuildSprites();
      applyCanvasSize();
      running = Boolean(ctx);
      lastTime = 0;
      if (running && !paused) {
        scheduleNext();
      }
      return;
    }

    if (msg.type === 'resize') {
      width = Number(msg.width) || width;
      height = Number(msg.height) || height;
      dpr = Number(msg.dpr) || dpr;
      applyCanvasSize();
      return;
    }

    if (msg.type === 'origin') {
      if (Number.isFinite(msg.x)) targetX = msg.x;
      if (Number.isFinite(msg.y)) targetY = msg.y;
      if (msg.immediate) {
        originX = targetX;
        originY = targetY;
      }
      return;
    }

    if (msg.type === 'theme') {
      const nextDark = Boolean(msg.isDark);
      if (nextDark !== isDark) {
        isDark = nextDark;
        rebuildSprites();
      }
      return;
    }

    if (msg.type === 'intensity') {
      if (Number.isFinite(msg.densityPct)) densityPct = msg.densityPct;
      if (typeof msg.isActive === 'boolean') isActive = msg.isActive;
      return;
    }

    if (msg.type === 'puff') {
      if (!paused) triggerPuff(msg.intensity);
      return;
    }

    if (msg.type === 'pause') {
      setPaused(msg.paused);
      if (msg.clear && ctx) {
        particles.length = 0;
        ctx.clearRect(0, 0, width, height);
      }
      return;
    }

    if (msg.type === 'stop') {
      running = false;
      cancelScheduled();
      particles.length = 0;
      if (ctx) ctx.clearRect(0, 0, width, height);
    }
  };

  self.postMessage({ type: 'ready' });
})();
