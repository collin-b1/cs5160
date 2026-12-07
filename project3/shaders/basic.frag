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

  // --- Fog ---
  float fog = smoothstep(uFogNear, uFogFar, distance(uCameraPosition, vWorldPosition));
  color = mix(color, uFogColor, fog);

  fragColor = vec4(color, 1.0);
}
