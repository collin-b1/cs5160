// main.js — STUDENT FILE. Loads a model and its texture, then draws it every frame.
//
// Read this file top to bottom: main() runs the startup steps in order,
// loadModel() shows how we wait for files, and render() draws one frame.

import {
  createAttributeBuffer, createIndexBuffer,
  createProgram,
  createTexture,
  getUniforms,
  getWebGL2Context,
  loadImage,
  loadText,
  OrbitCamera,
  resizeCanvasToDisplaySize,
  showError,
} from './helpers.js';
import { parseOBJ } from './obj-loader.js';
import { LightShow } from './show.js';

const { mat3, mat4, vec3 } = glMatrix;

// -----------------------------------------------------------------------------
// Settings
// -----------------------------------------------------------------------------

// The one model this page shows, and its texture.
const MODEL = { obj: 'models/tree.obj', texture: 'models/tree.png' };

// Must match the layout(location = N) numbers in shaders/basic.vert.
const ATTRIB = { position: 0, normal: 1, texCoord: 2 };

const FALLBACK_COLOR = [1.0, 0.0, 1.0]; // magenta = "no texture coordinates"
const FIELD_OF_VIEW = (45 * Math.PI) / 180;

// What the controls panel edits. The inputs in index.html name these values
// with data-bind="key".
const DEFAULT_SETTINGS = {
  timeOfDay: 0,                   // 0 = midday, 0.5 = sunset, 1 = night
  lightColor: [1.0, 1.0, 1.0],    // tints every light
  lightIntensity: 1.0,            // scales every light
};

// How the scene looks at points along the time-of-day slider. Values between
// two keyframes are blended linearly (see sceneAt()).
//   sun:     the directional light (the sun by day, the moon by night)
//   ambient: the directionless fill light
//   lamp:    brightness of the spotlight, which comes on as it gets dark
//   sky:     the background color
const TIME_OF_DAY = [
  { t: 0.0, sunColor: [1.0, 0.97, 0.9],  sunIntensity: 0.95, sunElevationDeg: 60,
            ambientColor: [0.65, 0.75, 1.0], ambientIntensity: 0.3,
            lamp: 0.0, sky: [0.53, 0.74, 0.94] },
  { t: 0.5, sunColor: [1.0, 0.55, 0.3],  sunIntensity: 0.7,  sunElevationDeg: 8,
            ambientColor: [1.0, 0.65, 0.55], ambientIntensity: 0.15,
            lamp: 0.5, sky: [0.86, 0.45, 0.32] },
  { t: 1.0, sunColor: [0.55, 0.65, 1.0], sunIntensity: 0.25, sunElevationDeg: 40,
            ambientColor: [0.35, 0.4, 0.7],  ambientIntensity: 0.08,
            lamp: 1.3, sky: [0.03, 0.04, 0.1] },
];
const SUN_AZIMUTH_DEG = -50; // the sun and moon sit to the front left of the model

// The spotlight: a warm lamp above and in front of the model, aimed at its
// center. World space: the model fits inside [-1, 1] and sits at the origin.
const LAMP = {
  position: [1.2, 3.0, 2.0],
  target: [0.0, 0.0, 0.0],
  color: [1.0, 0.82, 0.55],
  innerAngleDeg: 14,              // full brightness inside this half-angle
  outerAngleDeg: 24,              // fades to zero at this half-angle
};

// The snowy ground: a flat square under the model, with a snow texture made in
// code (see makeSnowTexture()). It is far larger than the view, and fog hides its edge.
const GROUND = {
  halfSize: 30,                   // the square spans -halfSize..halfSize in x and z
  textureRepeats: 24,             // how many times the snow texture tiles across it
};

// Distance fog: surfaces fade into the sky color between these distances from
// the camera, so the ground blends into the horizon instead of ending in an edge.
const FOG = { near: 10, far: 26 };

// Material. The diffuse color (Kd) comes from the texture.
const MATERIAL = {
  model: 'blinn',                 // specular model: 'blinn' (n·h) or 'phong' (r·v)
  specularColor: [0.3, 0.3, 0.3], // Ks
  shininess: 32,                  // alpha
};

// How long the light show takes to fade in when it starts, and out when it stops.
const SHOW_FADE_SECONDS = 1.0;

// A float has about 7 significant digits. If time grew forever, animations in
// the shader would get choppy after a few hours, so we wrap it around instead.
const TIME_WRAP_SECONDS = 1000;

// -----------------------------------------------------------------------------
// State shared between the functions below
// -----------------------------------------------------------------------------
let gl;              // the WebGL2 context
let program;         // the compiled shader program
let uniforms;        // uniform locations, by name
let camera;          // OrbitCamera from helpers.js
let currentModel = null; // the tree: { vao, indexCount, texture, hasUVs, buffers, minY, maxY }
let ground = null;       // the snowy ground, in the same form
const settings = structuredClone(DEFAULT_SETTINGS); // current values, edited by the controls panel

const show = new LightShow('assets/music.mp3');
let showFade = 0;        // 0 = show off, 1 = fully on; eases between them
let showState = null;    // the show's latest frame, kept so it can fade out after stopping
let lastFrameMs = null;  // time of the previous frame, to measure frame length

// -----------------------------------------------------------------------------
// Startup
// -----------------------------------------------------------------------------

// main() is async, so any error inside it becomes a rejected Promise.
// .catch(showError) puts that error on the page instead of failing silently.
main().catch(showError);

async function main() {
  const canvas = document.getElementById('canvas');
  gl = getWebGL2Context(canvas);
  gl.enable(gl.DEPTH_TEST);
  // Back-face culling stays OFF, so models with open edges (or seen from
  // below the ground) don't have holes.

  // Step 1: load both shader files *at the same time*, then wait for both.
  // Promise.all resolves when every promise in the list has resolved.
  const [vertexSource, fragmentSource] = await Promise.all([
    loadText('shaders/basic.vert'),
    loadText('shaders/basic.frag'),
  ]);
  program = createProgram(gl, vertexSource, fragmentSource);
  uniforms = getUniforms(gl, program, [
    'uModel', 'uView', 'uProjection', 'uNormalMatrix',
    'uTexture', 'uHasTexture', 'uFallbackColor', 'uTime',
    'uCameraPosition', 'uAmbientColor',
    'uDirLightDirection', 'uDirLightColor',
    'uSpotLightPosition', 'uSpotLightDirection', 'uSpotLightColor',
    'uSpotCosInner', 'uSpotCosOuter',
    'uSpecularColor', 'uShininess', 'uUsePhong',
    'uFogColor', 'uFogNear', 'uFogFar',
    'uShow', 'uIsTree', 'uTreeTopY', 'uMelodyY', 'uMelodyColor', 'uMelodyPulse',
    'uTwinkle', 'uFillY', 'uStar', 'uRippleRadius', 'uRippleColor', 'uRippleStrength',
  ]);

  camera = new OrbitCamera(canvas);

  // Step 2: load the model. `await` pauses main() here until the OBJ
  // file AND its texture image have both arrived, so render() never runs
  // with a missing texture (the classic "black model" bug).
  currentModel = await loadModel(MODEL);
  // The ground sits at the bottom of the tree, a hair lower so a flat base
  // on the tree doesn't flicker against it (z-fighting).
  ground = createGround(currentModel.minY - 0.002);
  currentModel.isTree = true;

  // Step 3: hook up the page controls.
  document.getElementById('reset-view').addEventListener('click', () => camera.reset());

  const showButton = document.getElementById('show-toggle');
  showButton.addEventListener('click', () => toggleShow(showButton).catch(showError));

  bindControls();
  document.getElementById('reset-lighting').addEventListener('click', () => {
    Object.assign(settings, structuredClone(DEFAULT_SETTINGS));
    refreshControls();
  });

  // Step 4: everything is ready, so start drawing.
  requestAnimationFrame(render);
}

/** Start or stop the light show, and keep the button and time slider in step. */
async function toggleShow(button) {
  const timeSlider = document.querySelector('[data-bind="timeOfDay"]');
  if (show.playing) {
    show.stop();
    button.textContent = '▶ Play light show';
    timeSlider.disabled = false;
    return;
  }
  button.disabled = true;
  button.textContent = 'Loading music…';
  try {
    await show.start();
    button.textContent = '■ Stop light show';
    timeSlider.disabled = true; // the show sets the time of day (night) while it plays
  } catch (error) {
    button.textContent = '▶ Play light show';
    throw error;
  } finally {
    button.disabled = false;
  }
}

// -----------------------------------------------------------------------------
// Loading a model
// -----------------------------------------------------------------------------

/** Download an OBJ file and its texture, then upload both to the GPU. */
async function loadModel(files) {
  // Start both downloads at once and wait for both to finish.
  const [objText, image] = await Promise.all([
    loadText(files.obj),
    loadImage(files.texture),
  ]);
  return uploadModel(parseOBJ(objText), image);
}

/**
 * Copy mesh data and the texture image into GPU memory.
 * `image` can be anything texImage2D accepts: an <img>, a <canvas>, ...
 */
function uploadModel(mesh, image) {
  // A vertex array object (VAO) records which buffers feed which attributes,
  // so drawing later only needs gl.bindVertexArray(vao).
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buffers = [
    createAttributeBuffer(gl, ATTRIB.position, mesh.positions, 3),
    createAttributeBuffer(gl, ATTRIB.normal, mesh.normals, 3),
    createAttributeBuffer(gl, ATTRIB.texCoord, mesh.uvs, 2),
    createIndexBuffer(gl, mesh.indices),
  ];
  gl.bindVertexArray(null);

  return {
    vao,
    buffers,
    indexCount: mesh.indices.length,
    texture: createTexture(gl, image),
    hasUVs: mesh.hasUVs,
    ...heightRange(mesh.positions),
  };
}

/** The lowest and highest y in a flat [x, y, z, x, y, z, ...] position array. */
function heightRange(positions) {
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 1; i < positions.length; i += 3) {
    minY = Math.min(minY, positions[i]);
    maxY = Math.max(maxY, positions[i]);
  }
  return { minY, maxY };
}

/** A large flat square at height y, facing up, with a tiling snow texture. */
function createGround(y) {
  const s = GROUND.halfSize;
  const r = GROUND.textureRepeats;
  const mesh = {
    positions: new Float32Array([-s, y, -s,   s, y, -s,   s, y, s,   -s, y, s]),
    normals: new Float32Array([0, 1, 0,   0, 1, 0,   0, 1, 0,   0, 1, 0]),
    uvs: new Float32Array([0, 0,   r, 0,   r, r,   0, r]),
    indices: new Uint32Array([0, 2, 1,   0, 3, 2]),
    hasUVs: true,
  };
  return uploadModel(mesh, makeSnowTexture());
}

/**
 * Paint a snow texture on a canvas: bluish white with soft drifts, fine grain
 * and a few sparkles. Every pattern wraps around, so the texture tiles without seams.
 */
function makeSnowTexture(size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  const image = context.createImageData(size, size);

  // Drifts: random heights on a coarse grid, blended smoothly between grid
  // points (value noise). Indices wrap with % so the pattern tiles.
  const cells = 8;
  const grid = Array.from({ length: cells * cells }, () => Math.random());
  const smooth = (k) => k * k * (3 - 2 * k);
  const drift = (x, y) => {
    const gx = (x / size) * cells, gy = (y / size) * cells;
    const x0 = Math.floor(gx), y0 = Math.floor(gy);
    const kx = smooth(gx - x0), ky = smooth(gy - y0);
    const at = (i, j) => grid[((j % cells) * cells) + (i % cells)];
    const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * kx;
    const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * kx;
    return top + (bottom - top) * ky;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let brightness = 0.84 + 0.06 * (drift(x, y) - 0.5) + 0.04 * (Math.random() - 0.5);
      if (Math.random() < 0.004) brightness = 1.0; // a sparkle
      const i = (y * size + x) * 4;
      image.data[i + 0] = 255 * Math.min(1, brightness * 0.94);
      image.data[i + 1] = 255 * Math.min(1, brightness * 0.97);
      image.data[i + 2] = 255 * Math.min(1, brightness);
      image.data[i + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

// -----------------------------------------------------------------------------
// Drawing
// -----------------------------------------------------------------------------

// The browser calls render() once per screen refresh (usually 60 times a
// second) and passes the time in milliseconds since the page loaded.
function render(timeMs) {
  resizeCanvasToDisplaySize(gl.canvas);
  gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);

  // --- Light show ---
  // Ease showFade toward 1 while the show plays and toward 0 after it stops.
  const seconds = lastFrameMs === null ? 0 : Math.min((timeMs - lastFrameMs) / 1000, 0.1);
  lastFrameMs = timeMs;
  const step = seconds / SHOW_FADE_SECONDS;
  showFade = show.playing ? Math.min(1, showFade + step) : Math.max(0, showFade - step);
  showState = show.frame() ?? showState; // after stopping, fade out on the last frame
  const fade = showState ? smoothstep01(showFade) : 0;

  // The show takes place at night: blend the time of day toward night, then
  // let the show brighten the moon and tint the sky with the music.
  const scene = sceneAt(lerp(settings.timeOfDay, 1, fade));
  let lamp = { ...LAMP, intensity: scene.lamp };
  if (fade > 0) {
    scene.sunIntensity += showState.moonBoost * fade;
    scene.sky = scene.sky.map((c, i) => c + showState.skyTint[i] * fade);
    lamp = blend(lamp, showState.lamp, fade);
  }

  gl.clearColor(...scene.sky, 1.0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  // --- Matrices ---
  // The loader already centered the model and scaled it to fit in [-1, 1],
  // so the model matrix starts as the identity.
  const model = mat4.create();
  const view = camera.getViewMatrix();
  const aspect = gl.canvas.width / gl.canvas.height;
  const projection = mat4.perspective(mat4.create(), FIELD_OF_VIEW, aspect, 0.05, 100);
  // Normals need the inverse transpose of the model matrix so they stay
  // perpendicular to the surface under non-uniform scaling.
  const normalMatrix = mat3.normalFromMat4(mat3.create(), model);

  gl.useProgram(program);
  gl.uniformMatrix4fv(uniforms.uModel, false, model);
  gl.uniformMatrix4fv(uniforms.uView, false, view);
  gl.uniformMatrix4fv(uniforms.uProjection, false, projection);
  gl.uniformMatrix3fv(uniforms.uNormalMatrix, false, normalMatrix);
  gl.uniform1f(uniforms.uTime, (timeMs / 1000) % TIME_WRAP_SECONDS);

  // --- Lights, material and fog ---
  setLightingUniforms(scene, lamp);
  gl.uniform3fv(uniforms.uFogColor, scene.sky);
  gl.uniform1f(uniforms.uFogNear, FOG.near);
  gl.uniform1f(uniforms.uFogFar, FOG.far);
  setShowUniforms(showState, fade);

  // --- Draw ---
  drawObject(ground);
  drawObject(currentModel);

  requestAnimationFrame(render);
}

/** Bind an object's texture and draw it. Both objects share the shaders and lights. */
function drawObject(object) {
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, object.texture);
  gl.uniform1i(uniforms.uTexture, 0); // the sampler reads from texture unit 0
  gl.uniform1i(uniforms.uHasTexture, object.hasUVs ? 1 : 0);
  gl.uniform3fv(uniforms.uFallbackColor, FALLBACK_COLOR);
  gl.uniform1i(uniforms.uIsTree, object.isTree ? 1 : 0);

  gl.bindVertexArray(object.vao);
  gl.drawElements(gl.TRIANGLES, object.indexCount, gl.UNSIGNED_INT, 0);
  gl.bindVertexArray(null);
}

const toRadians = (degrees) => (degrees * Math.PI) / 180;

const lerp = (a, b, k) => a + (b - a) * k;
const smoothstep01 = (k) => k * k * (3 - 2 * k); // eases 0..1 in and out

/** Blend two objects of numbers and number arrays, key by key: k = 0 gives a, 1 gives b. */
function blend(a, b, k) {
  const out = {};
  for (const key of Object.keys(a)) {
    out[key] = Array.isArray(a[key])
      ? a[key].map((value, j) => lerp(value, b[key][j], k))
      : lerp(a[key], b[key], k);
  }
  return out;
}

/**
 * The scene's lighting at time t (0 = midday, 1 = night): find the two
 * TIME_OF_DAY keyframes around t and blend every value between them.
 */
function sceneAt(t) {
  let i = 0;
  while (i < TIME_OF_DAY.length - 2 && t > TIME_OF_DAY[i + 1].t) i++;
  const a = TIME_OF_DAY[i];
  const b = TIME_OF_DAY[i + 1];
  const k = Math.min(Math.max((t - a.t) / (b.t - a.t), 0), 1);
  return blend(a, b, k);
}

/**
 * Send the light show's glow settings to the shader. Heights in the show state
 * run 0..1 from the bottom of the tree to the top; here they become world heights.
 */
function setShowUniforms(state, fade) {
  gl.uniform1f(uniforms.uShow, fade);
  if (!state) return;
  const { minY, maxY } = currentModel;
  const treeHeight = (h) => minY + h * (maxY - minY);
  gl.uniform1f(uniforms.uTreeTopY, maxY);
  gl.uniform1f(uniforms.uMelodyY, treeHeight(state.melodyHeight));
  gl.uniform3fv(uniforms.uMelodyColor, state.melodyColor);
  gl.uniform1f(uniforms.uMelodyPulse, state.melodyPulse);
  gl.uniform1f(uniforms.uTwinkle, state.twinkle);
  // fill 0 must light nothing, so it maps to just below the tree.
  gl.uniform1f(uniforms.uFillY, state.fill > 0 ? treeHeight(state.fill) : minY - 1);
  gl.uniform1f(uniforms.uStar, state.star);
  gl.uniform1f(uniforms.uRippleRadius, state.ripple.radius);
  gl.uniform3fv(uniforms.uRippleColor, state.ripple.color);
  gl.uniform1f(uniforms.uRippleStrength, state.ripple.strength);
}

/** Send the camera position, the lights, and the material to the shaders. */
function setLightingUniforms(scene, lamp) {
  // The Light color and Intensity controls tint and scale every light.
  const master = vec3.scale(vec3.create(), settings.lightColor, settings.lightIntensity);
  const light = (color, intensity) => {
    const out = vec3.multiply(vec3.create(), color, master);
    return vec3.scale(out, out, intensity);
  };

  gl.uniform3fv(uniforms.uCameraPosition, camera.getPosition());
  gl.uniform3fv(uniforms.uAmbientColor, light(scene.ambientColor, scene.ambientIntensity));

  // The sun (or moon) is a directional light. Azimuth and elevation give the
  // direction it comes from; the shader wants the direction it travels.
  const az = toRadians(SUN_AZIMUTH_DEG);
  const el = toRadians(scene.sunElevationDeg);
  const toSun = [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
  gl.uniform3fv(uniforms.uDirLightDirection, vec3.negate(vec3.create(), toSun));
  gl.uniform3fv(uniforms.uDirLightColor, light(scene.sunColor, scene.sunIntensity));

  // The lamp is the spotlight.
  gl.uniform3fv(uniforms.uSpotLightPosition, lamp.position);
  gl.uniform3fv(uniforms.uSpotLightDirection, vec3.subtract(vec3.create(), lamp.target, lamp.position));
  gl.uniform3fv(uniforms.uSpotLightColor, light(lamp.color, lamp.intensity));
  // The shader compares cosines, which saves an acos() per pixel.
  gl.uniform1f(uniforms.uSpotCosInner, Math.cos(toRadians(lamp.innerAngleDeg)));
  gl.uniform1f(uniforms.uSpotCosOuter, Math.cos(toRadians(lamp.outerAngleDeg)));

  gl.uniform3fv(uniforms.uSpecularColor, MATERIAL.specularColor);
  gl.uniform1f(uniforms.uShininess, MATERIAL.shininess);
  gl.uniform1i(uniforms.uUsePhong, MATERIAL.model === 'phong' ? 1 : 0);
}

// -----------------------------------------------------------------------------
// Controls panel
// -----------------------------------------------------------------------------
// Every input in #controls has data-bind="a.b.c", the path of the value it edits
// in `settings` (array indices work too: "spot.position.0"). Editing an input
// writes straight into `settings`, and render() reads it on the next frame.

function bindControls() {
  for (const input of document.querySelectorAll('[data-bind]')) {
    input.addEventListener('input', () => {
      setPath(settings, input.dataset.bind, readInput(input));
      showValue(input);
    });
  }
  refreshControls();
}

/** Make every input show the value currently in `settings`. */
function refreshControls() {
  for (const input of document.querySelectorAll('[data-bind]')) {
    writeInput(input, getPath(settings, input.dataset.bind));
    showValue(input);
  }
}

function readInput(input) {
  if (input.type === 'checkbox') return input.checked;
  if (input.type === 'color') return hexToRgb(input.value);
  if (input.type === 'range' || input.type === 'number') return parseFloat(input.value);
  return input.value; // <select>
}

function writeInput(input, value) {
  if (input.type === 'checkbox') input.checked = value;
  else if (input.type === 'color') input.value = rgbToHex(value);
  else input.value = value;
}

/** Show a slider's value in the <output> right after it, with as many decimals as its step. */
function showValue(input) {
  const output = input.nextElementSibling;
  if (output?.tagName !== 'OUTPUT') return;
  const decimals = (input.step.split('.')[1] ?? '').length;
  output.textContent = Number(input.value).toFixed(decimals);
}

function getPath(object, path) {
  return path.split('.').reduce((value, key) => value[key], object);
}

function setPath(object, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  const parent = keys.reduce((value, key) => value[key], object);
  parent[last] = value;
}

/** "#ff8000" -> [1, 0.5, 0] */
function hexToRgb(hex) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
}

/** [1, 0.5, 0] -> "#ff8000" */
function rgbToHex(rgb) {
  return '#' + rgb.map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('');
}
