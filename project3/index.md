# Project 3: Graphics-BLINK

**[Live Site](https://collinb.me/cs5160/project3)**

**[Demo Video](https://youtu.be/-XzN9TvQ1QA)**

## Instructions

### Controls

- Left Mouse: Drag to orbit
- Right Mouse: Drag to pan
- Mouse Wheel: Zoom
- R: Reset Camera

Use the control panel at the top right to change view settings or start the light show

## Design

For this project, I wanted to create a Christmas light show that syncs with Christmas music. My plan was to light up the Christmas tree lights and have some other lighting effects happening around such as a spot light.

## Implementation

### Lighting

The project has three types of lighting: ambient, directional (the sun and moon), and a spotlight (the light pointing at the tree). 

The surface starts with its `baseColor` and then the three lighting types get applied.

For the ambient light, every point gets the same amount of light:

```glsl
vec3 color = uAmbientColor * baseColor;
```

The directional light from the sun and the moon come from two angles, the compass direction and the elevation:

```js
const toSun = [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
```

When the user changes the time-of-day slider, the elevation and color change. 

The spotlight shines from a specific point toward the tree, so each point on the tree has a different angle to the spotlight.

The directional light and spotlight use Blinn-Phong to calculate each point's diffuse and specular light. The diffuse is calculated using `max(dot(N, L), 0)` which makes it brighter when the surface is facing the light. The specular is calculated using the halfway vector calculated as `H = normalize(L + V)`, with `pow(dot(N, H), shininess)` for the highlight.

The ripple effect from the light show is drawn in the fragment shader, added to the snow's color. It is calculated from the distance to the tree combined with the time since the last bass note.

The Christmas tree lights in the light show are also part of the fragment shader, as a glow added to the tree's normal shading. The shader checks each pixel of the tree and determines if it is near a bulb, and if it should currently be lit up based on the music notes.

### Ground and Fog

The ground is a flat square that has an up facing normal. It is positioned at the surface of the tree, and the snow texture is generated in code. The fog is created in the fragment shader by blending each pixel with the sky color using its distance from the camera:

```glsl
color = mix(color, uFogColor, smoothstep(uFogNear, uFogFar, distance));
```

### Models and Music

I started by replacing the starter cow/teapot model with a Christmas tree created in Blender by Claude. Then I created the music using FL Studio and exported the MP3 file and the notes as a MIDI file. The notes from the song determine when the lights change using the songs beats-per-minute.