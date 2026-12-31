import { randomSource } from './heart-layout.js';

// Draw the fine branches and soft halo once, then reuse them at different depths.
function makeCrystal() {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 80;
  const ctx = sprite.getContext('2d');
  ctx.translate(40, 40);
  ctx.strokeStyle = '#fff';
  ctx.shadowColor = '#fffdf0';
  ctx.shadowBlur = 6;
  ctx.lineCap = 'round';
  ctx.lineWidth = 4;
  ctx.beginPath();
  for (let arm = 0; arm < 6; arm++) {
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -32);
    ctx.moveTo(-9, -25);
    ctx.lineTo(0, -16);
    ctx.lineTo(9, -25);
    ctx.rotate(Math.PI / 3);
  }
  ctx.stroke();
  return sprite;
}

export function startSnow(canvas, motion) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const random = randomSource(977);
  const crystal = makeCrystal();
  let width = 1;
  let height = 1;
  let flakes = [];
  let frame = 0;
  let last = 0;
  let time = 0;

  function newFlake(initial) {
    const depth = random();
    const branched = depth > .38 && random() < .43;
    return {
      x: random() * width, y: initial ? random() * height : -16,
      size: branched ? 4 + 10 * depth ** 2 : 1 + depth ** 2 * 2.7,
      speed: 12 + depth * 28 + random() * 10,
      alpha: .44 + depth * .54,
      sway: 8 + random() * 22,
      phase: random() * Math.PI * 2,
      spin: (random() - .5) * .95,
      branched,
    };
  }

  function paint(now) {
    frame = 0;
    const delta = last ? Math.min((now - last) / 1000, .05) : 0;
    last = now;
    time += delta;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#fff';
    for (const flake of flakes) {
      if (!motion.matches) {
        flake.y += flake.speed * delta;
        if (flake.y > height + 15) Object.assign(flake, newFlake(false));
      }
      const x = flake.x + Math.sin(time * .58 + flake.phase) * flake.sway;
      ctx.globalAlpha = flake.alpha;
      if (flake.branched) {
        const size = flake.size;
        ctx.save();
        ctx.translate(x, flake.y);
        ctx.rotate(flake.phase + time * flake.spin);
        ctx.drawImage(crystal, -size, -size, 2 * size, 2 * size);
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(x, flake.y, flake.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (!motion.matches && !document.hidden) frame = requestAnimationFrame(paint);
  }

  function refresh() {
    cancelAnimationFrame(frame);
    frame = 0;
    last = 0;
    if (!document.hidden) frame = requestAnimationFrame(paint);
  }

  function resize() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    const count = Math.min(180, Math.max(48, Math.round(width * height / 6700)));
    flakes = Array.from({ length: count }, () => newFlake(true));
    refresh();
  }

  window.addEventListener('resize', resize, { passive: true });
  document.addEventListener('visibilitychange', refresh);
  motion.addEventListener('change', refresh);
  resize();
}
