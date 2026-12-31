import * as THREE from './assets/vendor/three.module.min.js';
import { createView, depthAt, fitScale, projectWords } from './heart-layout.js';

const vertexShader = `
  attribute vec3 aDrift;
  attribute vec3 aInk;
  attribute vec2 aCorner;
  attribute vec2 aAppearance;
  attribute float aDelay;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vInk;
  varying float vOpacity;

  void main() {
    float arrive = smoothstep(aDelay, aDelay + 1.0, uTime);
    vec3 point = position + aDrift * (1.0 - arrive);
    vec4 center = modelViewMatrix * vec4(point, 1.0);
    center.xy += aCorner * aAppearance.x;
    vUv = uv;
    vInk = aInk;
    vOpacity = aAppearance.y * smoothstep(aDelay, aDelay + 0.58, uTime);
    gl_Position = projectionMatrix * center;
  }
`;

const fragmentShader = `
  uniform sampler2D uAtlas;
  varying vec2 vUv;
  varying vec3 vInk;
  varying float vOpacity;

  void main() {
    float alpha = texture2D(uAtlas, vUv).a * vOpacity;
    if (alpha < 0.02) discard;
    gl_FragColor = vec4(vInk, alpha);
    #include <colorspace_fragment>
  }
`;

function makeGeometry(atlas, labels) {
  const geometry = new THREE.BufferGeometry();
  const attributes = { position: [], uv: [], aCorner: [], aDrift: [], aInk: [], aDelay: [] };
  const indices = [];
  const color = new THREE.Color();
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

  labels.forEach((label, index) => {
    const { glyphIndex, x, y, z, tilt, width, size, drift, delay } = label;
    const glyph = atlas.glyphs[glyphIndex];
    const height = glyph.height * size / atlas.fontSize;
    const cos = Math.cos(tilt);
    const sin = Math.sin(tilt);
    color.set(label.color);

    for (const [u, v] of corners) {
      attributes.position.push(x, y, z);
      attributes.aCorner.push((u * width * cos - v * height * sin) / 2, (u * width * sin + v * height * cos) / 2);
      attributes.uv.push(
        (glyph.x + (u + 1) * glyph.width / 2) / atlas.canvas.width,
        1 - (glyph.y + (1 - v) * glyph.height / 2) / atlas.canvas.height,
      );
      attributes.aDrift.push(...drift);
      attributes.aInk.push(color.r, color.g, color.b);
      attributes.aDelay.push(delay);
    }
    const base = index * 4;
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });

  for (const [name, values] of Object.entries(attributes)) {
    const stride = values.length / (labels.length * corners.length);
    geometry.setAttribute(name, new THREE.Float32BufferAttribute(values, stride));
  }
  const appearance = new THREE.BufferAttribute(new Float32Array(labels.length * 8), 2);
  geometry.setAttribute('aAppearance', appearance.setUsage(THREE.DynamicDrawUsage));
  geometry.setIndex(indices);
  return geometry;
}

export function makeHeart(container, atlas, labels, reduced, onLost) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2', {
    alpha: true, antialias: true, depth: false, powerPreference: 'low-power',
  }) ?? canvas.getContext('webgl', { alpha: true, antialias: true, depth: false });
  if (!context) return null;

  const renderer = new THREE.WebGLRenderer({ canvas, context });
  renderer.setClearColor(0x000000, 0);
  const coarse = matchMedia('(pointer: coarse)').matches;
  canvas.setAttribute('aria-hidden', 'true');
  container.prepend(canvas);

  const camera = new THREE.PerspectiveCamera(45, 1, .1, 110);
  const lens = { distance: 100, focal: 100, progress: 0 };
  const stage = container.parentElement;
  const card = stage.closest('.card');
  const scene = new THREE.Scene();
  const atlasTexture = new THREE.CanvasTexture(atlas.canvas);
  const geometry = makeGeometry(atlas, labels);
  const view = createView(labels);
  const appearance = geometry.getAttribute('aAppearance');
  const material = new THREE.ShaderMaterial({
    vertexShader, fragmentShader, transparent: true, depthTest: false, depthWrite: false,
    uniforms: { uAtlas: { value: atlasTexture }, uTime: { value: reduced ? 2 : 0 } },
  });
  const heart = new THREE.Mesh(geometry, material);
  heart.frustumCulled = false;
  scene.add(heart);

  const initial = new THREE.Quaternion().setFromEuler(new THREE.Euler(-.012, -.048, .005));
  const target = initial.clone();
  heart.quaternion.copy(initial);
  const rotation = new THREE.Quaternion();
  const axis = new THREE.Vector3();
  const vertical = new THREE.Vector3(0, 1, 0);
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const inverse = new THREE.Matrix4();
  const point = new THREE.Vector3();
  const orientation = new THREE.Matrix4();
  const bounds = new THREE.Box3(new THREE.Vector3(-2.68, -2.27, -1.75), new THREE.Vector3(2.68, 2.18, 1.75));
  let width = 1;
  let height = 1;
  let stageWidth = 1;
  let stageHeight = 1;
  let stageScale = 1;
  let offsetY = 0;
  let zoomTarget = 0;
  let dragging = false;
  let auto = 0;
  let age = reduced ? 2 : 0;
  let frame = 0;
  let last = 0;
  let disposed = false;

  function requestFrame() {
    if (!frame && !disposed && !document.hidden) frame = requestAnimationFrame(render);
  }

  function resize() {
    const box = stage.getBoundingClientRect();
    width = container.clientWidth;
    height = container.clientHeight;
    stageWidth = box.width;
    stageHeight = box.height;
    stageScale = fitScale(stageWidth, stageHeight);
    offsetY = container.getBoundingClientRect().top + height / 2 - box.top - box.height / 2;
    const ratio = Math.min(window.devicePixelRatio || 1, coarse ? 2 : 2.25, Math.sqrt(2400000 / (width * height)));
    renderer.setDrawingBufferSize(width, height, ratio);
    requestFrame();
  }

  function updateCamera(delta) {
    const blend = reduced ? 1 : 1 - Math.exp(-8 * delta);
    lens.progress += (zoomTarget - lens.progress) * blend;
    if (Math.abs(zoomTarget - lens.progress) < .001) lens.progress = zoomTarget;
    const active = lens.progress > 0;
    if (active !== container.hasAttribute('data-exploring')) {
      container.toggleAttribute('data-exploring', active);
      resize();
    }
    const reveal = THREE.MathUtils.smoothstep(lens.progress, 0, .46);
    if (lens.reveal !== reveal) {
      lens.reveal = reveal;
      card.style.setProperty('--explore', reveal);
    }
    // A long lens preserves the original silhouette. As the camera travels
    // into the cloud, widen the field of view to reveal the surrounding text.
    lens.focal = 1 / (.01 + .51 * lens.progress ** 1.55);
    lens.distance = lens.focal * (1 - .90 * lens.progress);
    camera.position.z = lens.distance;
    return reveal;
  }

  function updateWords(pulse, delta) {
    const reveal = updateCamera(delta);
    orientation.makeRotationFromQuaternion(heart.quaternion);
    const blend = reduced || !delta ? 1 : 1 - Math.exp(-10 * delta);
    projectWords(view, orientation.elements, blend, lens);
    let furthestX = 0;
    let furthestY = 0;
    for (const word of view) {
      const { label, index, scale, screenX, screenY, width, height } = word;
      if (lens.progress < .15) {
        furthestX = Math.max(furthestX, Math.abs(screenX) + width / 2);
        furthestY = Math.max(furthestY, Math.abs(screenY) + height * .7 + Math.abs(label.tilt) * width / 2);
      }
      const visibleScale = word.alpha < .02 ? 0 : scale;
      for (let i = 0; i < 4; i++) appearance.setXY(index * 4 + i, visibleScale, word.alpha);
    }
    appearance.needsUpdate = true;
    let scale = stageScale;
    if (lens.progress < .15) {
      const fit = Math.min(pulse, (stageWidth / 2 - 2) / (stageScale * furthestX),
        (stageHeight / 2 - 2) / (stageScale * furthestY));
      scale *= THREE.MathUtils.lerp(fit, 1, lens.progress / .15);
    }
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(height / (2 * scale * lens.focal)));
    camera.setViewOffset(width, height, 0, offsetY * (1 - reveal), width, height);
  }

  function render(now) {
    frame = 0;
    const elapsed = last ? (now - last) / 1000 : 0;
    const delta = Math.min(elapsed, .12);
    last = now;
    let pulse = 1;
    if (!reduced) {
      age += elapsed;
      auto += ((dragging ? 0 : 1) - auto) * (1 - Math.exp(-2.2 * delta));
      const intro = THREE.MathUtils.smoothstep(age, .85, 2.25);
      const speed = THREE.MathUtils.lerp(.075 + .18 * (1 - orientation.elements[10] ** 2), .025, lens.progress);
      target.premultiply(rotation.setFromAxisAngle(vertical, speed * intro * auto * delta));
      heart.quaternion.slerp(target, 1 - Math.exp(-19 * delta));
      const phase = (age + .33) % 2.45;
      const beat = Math.exp(-((phase - .24) ** 2) / .011)
        + .42 * Math.exp(-((phase - .48) ** 2) / .026);
      pulse += .024 * beat * intro;
    } else {
      heart.quaternion.copy(target);
    }
    updateWords(pulse, delta);
    material.uniforms.uTime.value = age;
    renderer.render(scene, camera);
    if (!reduced) requestFrame();
  }

  function visibility() {
    last = 0;
    if (document.hidden) {
      cancelAnimationFrame(frame);
      frame = 0;
    } else {
      requestFrame();
    }
  }

  function contextLost(event) {
    event.preventDefault();
    onLost();
  }

  canvas.addEventListener('webglcontextlost', contextLost);
  document.addEventListener('visibilitychange', visibility);

  return {
    resize,
    get zoom() {
      return zoomTarget;
    },
    setZoom(value) {
      zoomTarget = THREE.MathUtils.clamp(value, 0, 1);
      requestFrame();
    },
    setMotion(value) {
      reduced = value;
      if (value) age = Math.max(age, 2);
      requestFrame();
    },
    begin() {
      dragging = true;
      auto = 0;
    },
    drag(dx, dy) {
      const distance = Math.hypot(dx, dy);
      if (!distance) return;
      axis.set(dy, dx, 0).normalize();
      const sensitivity = THREE.MathUtils.lerp(.012, .004, lens.progress);
      target.premultiply(rotation.setFromAxisAngle(axis, distance * sensitivity)).normalize();
      requestFrame();
    },
    end() {
      dragging = false;
      if (zoomTarget < .04) zoomTarget = 0;
      requestFrame();
    },
    reset() {
      target.copy(initial);
      zoomTarget = 0;
      auto = 0;
      requestFrame();
    },
    hit(x, y) {
      if (lens.progress > .45) return true;
      ndc.set(x / width * 2 - 1, 1 - y / height * 2);
      raycaster.setFromCamera(ndc, camera);
      heart.updateMatrixWorld();
      inverse.copy(heart.matrixWorld).invert();
      const ray = raycaster.ray.applyMatrix4(inverse);
      if (!ray.intersectBox(bounds, point)) return false;
      const entry = point.distanceTo(ray.origin);
      for (let step = 0; step <= 70; step++) {
        ray.at(entry + step * .09, point);
        if (Math.abs(point.z) <= depthAt(point.x, point.y) + .04) return true;
      }
      return false;
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', visibility);
      canvas.removeEventListener('webglcontextlost', contextLost);
      geometry.dispose();
      material.dispose();
      atlasTexture.dispose();
      renderer.dispose();
      container.removeAttribute('data-exploring');
      card.style.removeProperty('--explore');
      canvas.remove();
    },
  };
}
