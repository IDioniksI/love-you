import { createView, depthAt, fitScale, makeAtlas, makeLayout, projectWords } from './heart-layout.js';
import { startSnow } from './snow.js';

const card = document.querySelector('.card');
const button = document.querySelector('.heart');
const fallback = document.querySelector('.heart__fallback');
const particles = document.querySelector('.heart__particles');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const sparkColors = ['#b65470', '#d77b94', '#ed9bab', '#fff8e7', '#ca637e'];
const movement = {
  ArrowLeft: [-24, 0],
  ArrowRight: [24, 0],
  ArrowUp: [0, -24],
  ArrowDown: [0, 24],
};

let heart;
let atlas;
let labels;
let tinted;
const pointers = new Map();
let previousTap;
let pinchDistance = 0;
let ignoreClick = false;

function burst(x, y) {
  const reduce = motion.matches;
  const count = reduce ? 5 : 13;
  for (let i = 0; i < count; i++) {
    while (particles.childElementCount >= 42) particles.firstElementChild.remove();
    const spark = document.createElement('span');
    const angle = i / count * Math.PI * 2 + Math.random() * .45;
    const distance = (reduce ? 19 : 35) + Math.random() * (reduce ? 14 : 82);
    const dx = Math.cos(angle) * distance;
    const dy = Math.sin(angle) * distance - 19;
    const tilt = Math.cos(angle) * 38;
    const size = .56 + Math.random() * .85;
    spark.className = 'heart__particle';
    spark.textContent = i % 4 === 0 ? '✧' : '♥';
    spark.style.left = `${x}px`;
    spark.style.top = `${y}px`;
    spark.style.setProperty('--spark-color', sparkColors[i % sparkColors.length]);
    particles.append(spark);

    const end = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) rotate(${tilt}deg) scale(${size})`;
    const frames = reduce
      ? [{ opacity: 1, transform: end }, { opacity: 0, transform: end }]
      : [
          { opacity: 0, transform: 'translate(-50%, -50%) scale(.36)' },
          { opacity: 1, offset: .21 },
          { opacity: 0, transform: end },
        ];
    const animation = spark.animate(frames, { duration: reduce ? 460 : 760 + Math.random() * 480, easing: 'ease-out' });
    animation.finished.then(() => spark.remove(), () => spark.remove());
  }
}

function drawFlat(width, height) {
  const ctx = fallback.getContext('2d');
  if (!ctx || !tinted) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  fallback.width = Math.round(width * ratio);
  fallback.height = Math.round(height * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, width * ratio / 2, height * ratio / 2);
  const scale = fitScale(width, height);
  const front = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
  const view = createView(labels);
  projectWords(view, front);
  for (const word of view.reverse()) {
    const { label } = word;
    if (word.alpha < .05) continue;
    const glyph = atlas.glyphs[label.glyphIndex];
    const w = word.width * scale;
    const h = glyph.height * word.height * scale / atlas.fontSize;
    ctx.save();
    ctx.translate(label.x * scale, -label.y * scale);
    ctx.rotate(-label.tilt);
    ctx.globalAlpha = word.alpha;
    ctx.drawImage(tinted, glyph.x, glyph.y, glyph.width, glyph.height, -w / 2, -h / 2, w, h);
    ctx.restore();
  }
}

function resize() {
  const { clientWidth: width, clientHeight: height } = button;
  if (!width || !height) return;
  if (heart) heart.resize();
  else drawFlat(width, height);
}

function showFlat() {
  heart?.dispose();
  heart = null;
  for (const id of pointers.keys()) finishGesture(id);
  ignoreClick = false;
  previousTap = null;
  if (!tinted) {
    tinted = document.createElement('canvas');
    tinted.width = atlas.canvas.width;
    tinted.height = atlas.canvas.height;
    const ctx = tinted.getContext('2d');
    ctx.drawImage(atlas.canvas, 0, 0);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = '#9d4960';
    ctx.fillRect(0, 0, tinted.width, tinted.height);
  }
  button.dataset.mode = 'flat';
  button.removeAttribute('aria-keyshortcuts');
  resize();
}

function finishGesture(id) {
  if (!pointers.delete(id)) return;
  if (button.hasPointerCapture(id)) button.releasePointerCapture(id);
  if (pointers.size) return;
  heart?.end();
  delete button.dataset.dragging;
}

function fingerDistance() {
  const [a, b] = pointers.values();
  return Math.max(8, Math.hypot(a.x - b.x, a.y - b.y));
}

button.addEventListener('pointerdown', event => {
  if (!heart || event.button !== 0 || pointers.size >= 2) return;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  button.setPointerCapture(event.pointerId);
  if (pointers.size === 1) {
    ignoreClick = false;
    heart.begin();
  } else {
    previousTap = null;
    ignoreClick = true;
    pinchDistance = fingerDistance();
  }
});

button.addEventListener('pointermove', event => {
  const pointer = pointers.get(event.pointerId);
  if (!pointer) return;
  const dx = event.clientX - pointer.x;
  const dy = event.clientY - pointer.y;
  if (!ignoreClick && Math.hypot(dx, dy) < 5) return;
  pointer.x = event.clientX;
  pointer.y = event.clientY;
  ignoreClick = true;
  previousTap = null;
  if (pointers.size === 2) {
    const distance = fingerDistance();
    heart.setZoom(heart.zoom + Math.log(distance / pinchDistance) * .8);
    pinchDistance = distance;
  } else {
    button.dataset.dragging = '';
    heart.drag(dx, dy);
  }
});

for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  button.addEventListener(type, event => finishGesture(event.pointerId));
}

button.addEventListener('wheel', event => {
  if (!heart || !event.deltaY) return;
  event.preventDefault();
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? button.clientHeight : 1;
  const sensitivity = event.ctrlKey ? .008 : .0015;
  heart.setZoom(heart.zoom - event.deltaY * unit * sensitivity);
}, { passive: false });

button.addEventListener('click', event => {
  if (event.detail === 0) {
    burst(button.clientWidth / 2, button.clientHeight * .48);
    return;
  }
  if (ignoreClick) return;
  const box = button.getBoundingClientRect();
  const x = event.clientX - box.left;
  const y = event.clientY - box.top;
  const scale = fitScale(box.width, box.height);
  const hit = heart ? heart.hit(x, y) : depthAt((x - box.width / 2) / scale, (box.height / 2 - y) / scale) >= 0;
  if (!hit && !heart?.zoom) return;
  // Use the input timestamp even when rendering delays delivery of the click.
  if (heart && previousTap && (event.detail === 2 || event.timeStamp - previousTap.time < 360)
      && Math.hypot(event.clientX - previousTap.x, event.clientY - previousTap.y) < 36) {
    heart.setZoom(heart.zoom > 0 ? 0 : 1);
    particles.replaceChildren();
    previousTap = null;
    return;
  }
  previousTap = { time: event.timeStamp, x: event.clientX, y: event.clientY };
  if (hit) burst(x, y);
});

window.addEventListener('keydown', event => {
  if (event.key === 'Escape') heart?.setZoom(0);
});

button.addEventListener('keydown', event => {
  if (!heart) return;
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === '0') {
    heart.setZoom(0);
  } else if (['+', '=', '-'].includes(event.key)) {
    event.preventDefault();
    heart.setZoom(heart.zoom + (event.key === '-' ? -.15 : .15));
  } else if (event.key === 'Home') {
    event.preventDefault();
    heart.reset();
  } else if (Object.hasOwn(movement, event.key)) {
    event.preventDefault();
    heart.drag(...movement[event.key]);
  }
});

motion.addEventListener('change', event => heart?.setMotion(event.matches));
card.dataset.intro = '';
startSnow(document.querySelector('.snow'), motion);

async function initialize() {
  const graphics = import('./heart-3d.js').catch(() => null);
  atlas = await makeAtlas();
  if (!atlas) return;
  labels = makeLayout(atlas);
  const module = await graphics;
  try {
    heart = module?.makeHeart(button, atlas, labels, motion.matches, showFlat);
  } catch {
    heart = null;
  }
  if (heart) {
    button.dataset.mode = '3d';
    button.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight ArrowUp ArrowDown Home Enter Escape Plus Minus');
  } else {
    showFlat();
  }
  button.disabled = false;
  const observer = new ResizeObserver(resize);
  observer.observe(button);
  observer.observe(button.parentElement);
  resize();
}

initialize();
