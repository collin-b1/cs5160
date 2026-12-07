#version 300 es
// basic.frag — STUDENT FILE. Decides the color of each pixel.
// Blinn-Phong or Phong shading (MATERIAL.model in main.js): ambient + diffuse +
// specular from one directional light (sun/moon) and one spotlight (lamp). All vectors are in world space.
precision highp float;

in vec2 vTexCoord;
in vec3 vWorldNormal;   // interpolated normals are no longer unit length: normalize() before use
in vec3 vWorldPosition;

uniform sampler2D uTexture;
uniform bool uHasTexture;     // false if the model has no texture coordinates
uniform vec3 uFallbackColor;  // used when uHasTexture is false
uniform float uTime;          // seconds, wraps around every 1000 s (see main.js)

uniform vec3 uCameraPosition;

// Ambient light: a constant, directionless fill so unlit sides aren't pure black.
uniform vec3 uAmbientColor;

// Directional light: infinitely far away, so every point sees the same direction.
uniform vec3 uDirLightDirection; // the direction the light travels (from the light into the scene)
uniform vec3 uDirLightColor;     // color * intensity

// Spotlight: a point light that only shines inside a cone.
uniform vec3 uSpotLightPosition;
uniform vec3 uSpotLightDirection; // the axis of the cone (from the light into the scene)
uniform vec3 uSpotLightColor;     // color * intensity
uniform float uSpotCosInner;      // cos of the inner cone angle: full brightness inside it
uniform float uSpotCosOuter;      // cos of the outer cone angle: no light outside it

// Material. Diffuse and ambient reflectance come from the texture (baseColor).
uniform vec3 uSpecularColor;    // Ks: color of highlights (usually white-ish for non-metals)
uniform float uShininess;       // specular exponent alpha: higher = smaller, sharper highlight
uniform bool uUsePhong;         // true: Phong (r . v), false: Blinn-Phong (n . h)

// Distance fog: fades surfaces into the sky color far from the camera.
uniform vec3 uFogColor;
uniform float uFogNear;         // no fog closer than this
uniform float uFogFar;          // all fog farther than this

// Light show (show.js). These add glowing light on top of the shading; with
// uShow = 0 they add nothing.
uniform float uShow;            // 0 = no show, 1 = full show (fades in and out)
uniform bool uIsTree;           // true while drawing the tree, false for the ground
uniform float uTreeTopY;        // world height of the top of the tree (for the star)
uniform float uMelodyY;         // world height of the band of bulbs the melody lights
uniform vec3 uMelodyColor;
uniform float uMelodyPulse;     // 1 as a melody note starts, fading to 0
uniform float uTwinkle;         // brightness of the randomly twinkling background bulbs
uniform float uFillY;           // bulbs below this world height are lit (the finale fill)
uniform float uStar;            // glow at the top of the tree
uniform float uRippleRadius;    // ring of light spreading across the snow from the tree
uniform vec3 uRippleColor;
uniform float uRippleStrength;

out vec4 fragColor;

// Diffuse + specular from one light arriving along unit vector L (surface -> light).
vec3 blinnPhong(vec3 N, vec3 V, vec3 L, vec3 lightColor, vec3 baseColor) {
  float NdotL = max(dot(N, L), 0.0);
  if (NdotL <= 0.0) return vec3(0.0); // light is behind the surface: no diffuse, no highlight

  float cosPhi;
  if (uUsePhong) {
    vec3 R = reflect(-L, N);           // perfect mirror direction: r = 2(n.L)n - L
    cosPhi = dot(R, V);
  } else {
    vec3 H = normalize(L + V);         // halfway vector between light and viewer
    cosPhi = dot(N, H);
  }
  float specular = pow(max(cosPhi, 0.0), uShininess);

  return lightColor * (baseColor * NdotL + uSpecularColor * specular);
}

// --- Light show helpers ---

// Three pseudo-random numbers in [0, 1) from a position: the same input always
// gives the same output, so each bulb keeps its place, color and timing.
vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

// Classic string-light colors: red, green, gold, blue, magenta.
vec3 bulbColor(float k) {
  if (k < 0.2) return vec3(1.0, 0.15, 0.1);
  if (k < 0.4) return vec3(0.1, 1.0, 0.25);
  if (k < 0.6) return vec3(1.0, 0.75, 0.15);
  if (k < 0.8) return vec3(0.15, 0.35, 1.0);
  return vec3(1.0, 0.2, 0.85);
}

// The tree's string lights, painted procedurally onto its surface. Space is cut
// into small cubes; most cubes hold one bulb at a random point, and the surface
// glows where it passes close to that point. Returns the bulbs' glow here.
// `surface` is the texture color here: bulbs only go on the green branches,
// not on the pot, trunk, garlands or ornaments.
const float BULB_CELL = 0.12;     // cube size
const float BULB_RADIUS = 0.028;  // bulb size
vec3 treeLights(vec3 pos, vec3 surface) {
  float foliage = smoothstep(0.04, 0.12, surface.g - max(surface.r, surface.b));
  if (foliage <= 0.0) return vec3(0.0);

  vec3 cell = floor(pos / BULB_CELL);
  vec3 r1 = hash33(cell);
  vec3 r2 = hash33(cell + 17.0);
  if (r2.x < 0.35) return vec3(0.0);            // about a third of the cubes are empty

  vec3 center = (cell + 0.25 + 0.5 * r1) * BULB_CELL; // kept away from the cube's walls
  float bulb = smoothstep(BULB_RADIUS, BULB_RADIUS * 0.35, distance(pos, center));
  if (bulb <= 0.0) return vec3(0.0);

  vec3 own = bulbColor(r2.y);
  // Each bulb twinkles at its own speed and phase.
  float twinkle = uTwinkle * (0.55 + 0.45 * sin(uTime * (3.0 + 4.0 * r2.z) + 6.2832 * r1.x));
  float fill = step(center.y, uFillY);
  // The melody band: bulbs near uMelodyY light up in the note's color.
  float band = uMelodyPulse * exp(-pow((center.y - uMelodyY) / 0.14, 2.0));
  return foliage * bulb * (own * (twinkle + fill) + uMelodyColor * band * 1.6);
}

// All the show's glow for this pixel: bulbs and star on the tree, ripples on the snow.
vec3 showGlow(vec3 pos, vec3 surface) {
  if (uIsTree) {
    float star = uStar * smoothstep(uTreeTopY - 0.25, uTreeTopY, pos.y);
    return treeLights(pos, surface) + vec3(1.0, 0.85, 0.45) * star * 1.5;
  }
  float ring = exp(-pow((length(pos.xz) - uRippleRadius) / 0.18, 2.0));
  return uRippleColor * ring * uRippleStrength;
}

void main() {
  //base color for the pixel comes from the texture, if a texture is present
  //  else a fallback color
  vec3 baseColor = uHasTexture ? texture(uTexture, vTexCoord).rgb : uFallbackColor;

  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(uCameraPosition - vWorldPosition); // surface -> camera

  if (dot(N, V) < 0.0) N = -N;

  // --- Ambient ---
  vec3 color = uAmbientColor * baseColor;

  // --- Directional light ---
  vec3 Ldir = normalize(-uDirLightDirection);
  color += blinnPhong(N, V, Ldir, uDirLightColor, baseColor);

  // --- Spotlight ---
  vec3 Lspot = normalize(uSpotLightPosition - vWorldPosition);
  // Angle between the cone axis and the ray from the light to this point.
  float cosAngle = dot(-Lspot, normalize(uSpotLightDirection));
  // 1 inside the inner cone, 0 outside the outer cone, a smooth fade in between.
  float cone = smoothstep(uSpotCosOuter, uSpotCosInner, cosAngle);
  color += cone * blinnPhong(N, V, Lspot, uSpotLightColor, baseColor);

  // --- Light show glow (not affected by the lights: the bulbs make their own) ---
  if (uShow > 0.0) color += uShow * showGlow(vWorldPosition, baseColor);

  // --- Fog ---
  float fog = smoothstep(uFogNear, uFogFar, distance(uCameraPosition, vWorldPosition));
  color = mix(color, uFogColor, fog);

  fragColor = vec4(color, 1.0);
}
