import { phrases } from './phrases.js';

const outline = [
  [-2.23, 0], [-2.04, .23], [-1.80, .52], [-1.48, .91], [-1.14, 1.32],
  [-.77, 1.74], [-.38, 2.10], [0, 2.38], [.34, 2.55], [.67, 2.62],
  [.98, 2.59], [1.24, 2.51], [1.50, 2.35], [1.73, 2.15], [1.91, 1.93],
  [2.04, 1.68], [2.11, 1.47], [2.13, 1.28],
];
const cleft = [
  [1.37, 0], [1.53, .14], [1.70, .31], [1.86, .52],
  [2.00, .76], [2.08, 1.00], [2.13, 1.28],
];
const boundary = [
  ...outline.map(([y, x]) => [x, y]),
  ...[...cleft].reverse().slice(1).map(([y, x]) => [x, y]),
  ...cleft.slice(1).map(([y, x]) => [-x, y]),
  ...[...outline].reverse().slice(1).map(([y, x]) => [-x, y]),
];

const ink = ['#962f4d', '#ac4557', '#7b2846', '#bb5466', '#a23956', '#c4556a', '#89263c'];
const featureInk = '#881b40';

export function randomSource(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function interpolateWidth(points, y) {
  for (let i = 1; i < points.length; i++) {
    const [top, outer] = points[i];
    if (y <= top) {
      const [bottom, inner] = points[i - 1];
      return inner + (outer - inner) * (y - bottom) / (top - bottom);
    }
  }
  return points.at(-1)[1];
}

function intervalsAt(y) {
  const outer = interpolateWidth(outline, y);
  if (y <= cleft[0][0]) return [[-outer, outer]];
  const inner = interpolateWidth(cleft, y);
  return [[-outer, -inner], [inner, outer]];
}

export function depthAt(x, y) {
  if (y < outline[0][0] || y > outline.at(-1)[0]) return -1;
  if (!intervalsAt(y).some(([left, right]) => x >= left && x <= right)) return -1;

  // The front and back surfaces meet at the full outline, including the inner cleft.
  let nearest = Infinity;
  for (let i = 1; i < boundary.length; i++) {
    const [ax, ay] = boundary[i - 1];
    const [bx, by] = boundary[i];
    const dx = bx - ax;
    const dy = by - ay;
    const along = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    nearest = Math.min(nearest, (x - ax - along * dx) ** 2 + (y - ay - along * dy) ** 2);
  }
  return 1.68 * Math.tanh(1.04 * nearest ** .25);
}

const atlasWidth = 2048;
const fontSize = 58;
const gap = 9;
const lineHeight = 94;

function typography(script, featured = false) {
  if (featured) return `italic 500 ${fontSize}px "Lora", Georgia, serif`;
  const family = script ? `Winter ${script}` : 'Winter Sans';
  return `500 ${fontSize}px "${family}", "Winter Sans", sans-serif`;
}

export async function makeAtlas() {
  const samples = new Map();
  for (const [, phrase, script] of phrases) {
    const font = typography(script);
    samples.set(font, (samples.get(font) ?? '') + phrase);
  }
  samples.set(typography(null, true), phrases[0][1]);
  await Promise.allSettled(Array.from(samples, ([font, sample]) => document.fonts.load(font, sample)));

  const canvas = document.createElement('canvas');
  canvas.width = atlasWidth;
  canvas.height = 2048;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  const entries = [...phrases, phrases[0]];
  const glyphs = [];
  let x = 0;
  let y = 0;
  entries.forEach(([, phrase, script, direction], index) => {
    ctx.font = typography(script, index === phrases.length);
    ctx.direction = direction ?? 'ltr';
    const metrics = ctx.measureText(phrase);
    const left = Math.max(0, Math.ceil(metrics.actualBoundingBoxLeft));
    const right = Math.max(metrics.width, Math.ceil(metrics.actualBoundingBoxRight));
    const width = Math.ceil(left + right) + gap * 2;
    if (x + width > atlasWidth) {
      x = 0;
      y += lineHeight;
    }
    ctx.fillText(phrase, x + gap + left, y + 65);
    glyphs.push({ x, y, width, height: lineHeight });
    x += width;
  });
  return { canvas, glyphs, fontSize };
}

export function makeLayout(atlas) {
  const random = randomSource(9237);
  const labels = [];
  const core = [];
  const hero = phrases.length;
  const chinese = phrases.findIndex(([lang]) => lang === 'zh');
  const ratios = atlas.glyphs.map(glyph => glyph.width / atlas.fontSize);
  // The Chinese phrase already has its own place on each face.
  const words = phrases.map((_, i) => i).filter(index => index !== chinese);

  function put(glyphIndex, x, y, layer, size, background = false) {
    const featured = glyphIndex === hero;
    const inside = Math.abs(layer) < 1;
    const depth = depthAt(x, y);
    const jitter = inside ? .23 : .10;
    const z = depth * (featured || background ? layer : layer * .87 + jitter * (2 * random() - 1));
    const group = background ? core : labels;
    group.push({
      glyphIndex, x, y, z, size, width: ratios[glyphIndex] * size,
      tilt: featured ? -.014 : (random() - .5) * (inside ? .20 : .10),
      color: featured ? featureInk : ink[Math.floor(random() * ink.length)],
      opacity: featured ? 1 : .85 + random() * .15,
      drift: [(random() - .5) * 3.6, (random() - .37) * 2.3, (random() - .5) * 2.3],
      delay: random() * .68,
      featured, background,
    });
  }

  // Pack complete phrases into each interval. Prefer short words at the tip
  // and stretch the whole row slightly to avoid leftover gaps along its edges.
  function fill(left, right, y, layer, pitch) {
    const available = right - left;
    if (available < .25) return;
    const row = [];
    let used = 0;
    while (used < available * .91) {
      const remaining = available - used;
      const size = pitch * (.74 + random() * .26);
      const next = words.findIndex(index => ratios[index] * size < remaining * 1.23);
      if (next === -1 && row.length) break;
      const index = next < 0 ? chinese : words.splice(next, 1)[0];
      if (next >= 0) words.push(index);
      const width = Math.min(ratios[index] * size, 1.36);
      row.push({ index, width });
      used += width;
    }
    const factor = available / used;
    let x = left;
    for (const { index, width } of row) {
      const span = width * factor;
      const size = Math.min(pitch * 1.05, span / ratios[index]);
      put(index, x + span / 2, y, layer, size);
      x += span;
    }
  }

  // Slice the entire solid. Stagger the inner rows in all three axes so
  // the words do not line up in columns when looking through either side.
  const firstY = -2.09;
  const surfacePitch = .188;
  const lastSurfaceRow = 22;
  for (const layer of [1, -1, .57, -.57, 0]) {
    // Break up repeated sequences when two layers come into view together.
    for (let i = words.length - 1; i > 0; i--) {
      const other = Math.floor(random() * (i + 1));
      [words[i], words[other]] = [words[other], words[i]];
    }
    const inside = Math.abs(layer) < 1;
    const pitch = inside ? .163 : surfacePitch;
    for (let row = 0; row <= (inside ? 25 : lastSurfaceRow); row++) {
      const y = firstY + row * pitch + (inside ? random() * .08 : 0);
      for (const [left, right] of intervalsAt(y)) {
        if (!inside && row === 15) {
          const size = .216;
          const half = ratios[chinese] * size / 2;
          const x = .71 * layer;
          fill(left, x - half, y, layer, pitch);
          put(chinese, x, y, layer, size);
          fill(x + half, right, y, layer, pitch);
        } else {
          fill(left, right, y, layer, pitch);
        }
      }
    }
  }
  // All layers run through the centre. Draw the inscription last so its ink
  // stays on top of the smaller phrases as the heart turns.
  put(hero, 0, .166, .26, .425);

  // Seen edge-on, the front and back rows leave a seam around z = 0.
  // Stagger short phrases through the middle, including both lobes and the tip.
  const shortWords = words.filter(index => ratios[index] < 5.4);
  for (let row = 1; row <= lastSurfaceRow; row++) {
    const y = firstY + row * surfacePitch + (random() - .5) * .04;
    const side = row % 2 ? 1 : -1;
    const [left, outer] = intervalsAt(y).at(-1);
    const inner = Math.max(0, left);
    const x = side * (inner + (outer - inner) * (.12 + random() * .36));
    const layer = (random() - .5) * .24;
    put(shortWords[row % shortWords.length], x, y, layer, .13 + random() * .023, 'centre');
  }

  // At oblique angles the outer rows separate from the middle. Place a
  // few short words farther out along the same plane to bridge those gaps.
  for (const side of [-1, 1]) {
    for (let row = 9; row <= 13; row++) {
      const x = side * (1.64 + random() * .14);
      const y = firstY + row * surfacePitch + (random() - .5) * .04;
      const layer = (random() - .5) * .08;
      const index = shortWords[core.length % shortWords.length];
      const size = Math.min(.13 + random() * .02, .48 / ratios[index]);
      put(index, x, y, layer, size, 'side');
    }
  }
  return [...core, ...labels];
}

export function fitScale(width, height) {
  return Math.min(width / 5.55, height / 4.68);
}

// Project the anchors in 3D but keep the lettering upright. Depth controls
// apparent size and contrast, including for words deep inside the heart.
export function createView(labels) {
  return labels.map((label, index) => ({ label, index, alpha: 0 }));
}

function smoothFraction(value) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function behindInscription(word, inscription) {
  if (!inscription?.visibility) return 1;
  // Gradually soften the smaller words near the baseline, with rounded
  // ends. Keep the lettering visible even directly behind the inscription.
  const dx = Math.abs(word.screenX - inscription.screenX);
  const x = (dx - .2 * word.width) / inscription.width;
  const y = (word.screenY - inscription.screenY) / inscription.height;
  const distance = (Math.max(0, x - .3) / .21) ** 2 + (y / .69) ** 2;
  return 1 - .84 * inscription.visibility * Math.exp(-distance);
}

// Sample the middle and both ends. A foreground word that covers only one
// end should not hide the rest of a distant phrase.
function visibleFraction(word, foreground) {
  let left = 1;
  let centre = 1;
  let right = 1;
  const offset = word.width * .32;
  for (const near of foreground) {
    const dy = Math.abs(near.screenY - word.screenY);
    const overlap = (near.height + word.height) * .55 - dy;
    if (overlap <= 0) continue;
    const dx = near.screenX - word.screenX;
    const radius = near.width * .5 + .035;
    const strength = near.strength * smoothFraction(overlap / (word.height * .72));
    left *= 1 - strength * smoothFraction((radius - Math.abs(dx + offset)) / .07);
    centre *= 1 - strength * smoothFraction((radius - Math.abs(dx)) / .07);
    right *= 1 - strength * smoothFraction((radius - Math.abs(dx - offset)) / .07);
  }
  return .25 * left + .5 * centre + .25 * right;
}

export function projectWords(view, rotation, blend = 1, lens) {
  const m = rotation;
  const profile = smoothFraction((Math.abs(m[2]) - .25) / .65);
  const coreVisibility = profile * (1 - smoothFraction((lens?.progress ?? 0) / .65));
  const sideVisibility = coreVisibility * smoothFraction((Math.abs(m[10]) - .12) / .32);
  let inscription;
  for (const word of view) {
    const { x, y, z, size, width, featured } = word.label;
    word.screenX = m[0] * x + m[4] * y + m[8] * z;
    word.screenY = m[1] * x + m[5] * y + m[9] * z;
    word.depth = m[2] * x + m[6] * y + m[10] * z;
    word.scale = .84 + Math.max(-1.4, Math.min(1.4, word.depth)) * .09;
    word.priority = word.depth + size * 1.8 + .13 * word.alpha;
    word.visibility = .81 + .18 * Math.tanh(word.depth * 1.3);
    if (word.label.background) {
      word.priority = -4;
      word.visibility = word.label.background === 'side' ? sideVisibility * .48 : coreVisibility * .68;
      word.scale = .85;
    }
    if (featured) {
      inscription = word;
      // The Ukrainian phrase sits inside the volume and stays legible
      // even in the narrower profile of the heart.
      word.scale = .69 + .31 * m[10] ** 2;
      word.priority = 4;
      word.visibility = 1;
    }
    let magnification = 1;
    if (lens) {
      // Match the perspective camera so the overlap test follows the words
      // through each layer, discarding those that have passed the viewer.
      const distance = lens.distance - word.depth;
      if (distance <= .26) {
        word.visibility = 0;
        continue;
      }
      magnification = lens.focal / distance;
      word.screenX *= magnification;
      word.screenY *= magnification;
      if (featured) {
        word.scale /= 1 + .68 * (magnification - 1);
        word.visibility *= Math.min(1, Math.max(0, (distance - .45) / .8));
      } else {
        const interior = Math.min(1, .13 + .25 * magnification);
        if (!word.label.background) word.visibility += (interior - word.visibility) * lens.progress;
        word.scale += (.86 - word.scale) * lens.progress;
        // Limit the closest letters to a readable size on narrow screens.
        const excess = Math.max(0, magnification - 2);
        word.scale /= 1 + .15 * excess;
      }
      word.visibility *= smoothFraction((distance - .26) / .46);
    }
    word.width = width * word.scale * magnification;
    word.height = size * word.scale * magnification;
  }
  // A fading phrase gradually gives up its space to those behind it.
  // Only ordinary words participate in overlap tests.
  view.sort((a, b) => b.priority - a.priority);
  const foreground = [];
  for (const word of view) {
    if (word.visibility === 0) {
      word.alpha = 0;
      continue;
    }
    const { label, screenX, screenY, width, height } = word;
    let visibility = word.visibility;
    if (label.background) {
      const open = visibleFraction(word, foreground);
      const exposure = label.background === 'side' ? open ** 1.5 : .10 + .90 * open ** 1.35;
      const opacity = visibility * exposure * behindInscription(word, inscription);
      word.alpha += (opacity - word.alpha) * blend;
      continue;
    }
    for (const near of foreground) {
      const dy = Math.abs(near.screenY - screenY);
      const overlapY = (height + near.height) * .56 - dy;
      if (overlapY <= 0) continue;
      const overlapX = (width + near.width) * .505 - Math.abs(near.screenX - screenX);
      if (overlapX <= 0) continue;
      const coverage = smoothFraction(Math.min(overlapY / (height * .46), overlapX / (width * .25)));
      visibility *= 1 - coverage * near.strength;
      if (visibility < .02) break;
    }
    if (!label.featured) {
      word.strength = .97 * smoothFraction((visibility - .09) / .36);
      if (word.strength > 0) foreground.push(word);
      visibility *= behindInscription(word, inscription);
    }
    const opacity = visibility * label.opacity;
    word.alpha = Math.min(word.visibility, word.alpha + (opacity - word.alpha) * blend);
  }
}
