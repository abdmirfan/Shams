/**
 * Material for false-colour analysis results.
 *
 * Takes a per-vertex value attribute ("value") instead of baked vertex
 * colours, so the palette is looked up per pixel from a 256-step texture:
 * gradients stay smooth at any zoom, and output dithering hides 8-bit
 * banding on screen.
 */
import * as THREE from "three";
import { DEFAULT_COLORSET, paletteLut, type Legend } from "../analysis/colors";

const textures = new Map<string, THREE.DataTexture>();

function paletteTexture(palette: Legend["palette"] = DEFAULT_COLORSET): THREE.DataTexture {
  let tex = textures.get(palette);
  if (tex) return tex;
  const lut = paletteLut(palette);
  const n = lut.length / 3;
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    data[4 * i] = Math.round(lut[3 * i] * 255);
    data[4 * i + 1] = Math.round(lut[3 * i + 1] * 255);
    data[4 * i + 2] = Math.round(lut[3 * i + 2] * 255);
    data[4 * i + 3] = 255;
  }
  tex = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  textures.set(palette, tex);
  return tex;
}

export function resultMaterial(legend: Legend): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({
    side: THREE.DoubleSide,
    toneMapped: false,
    dithering: true,
    // Drawn just in front of the surfaces they sit on.
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const zero = legend.zeroColor ? new THREE.Color().setRGB(...legend.zeroColor, THREE.SRGBColorSpace) : null;
  const n = paletteLut(legend.palette).length / 3;
  const uniforms = {
    uPalette: { value: paletteTexture(legend.palette) },
    uMin: { value: legend.min },
    uMax: { value: legend.max },
    uSteps: { value: legend.steps ?? 0 },
    uZero: { value: zero ?? new THREE.Color() },
    uUseZero: { value: zero ? 1 : 0 },
    // Sample texel centres so the ends of the ramp are exact.
    uTexScale: { value: (n - 1) / n },
    uTexOffset: { value: 0.5 / n },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float value;\nvarying float vValue;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvValue = value;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
uniform sampler2D uPalette;
uniform float uMin, uMax, uSteps, uUseZero, uTexScale, uTexOffset;
uniform vec3 uZero;
varying float vValue;`)
      .replace("vec4 diffuseColor = vec4( diffuse, opacity );", `
float span = uMax - uMin;
float tt = span > 0.0 ? clamp((vValue - uMin) / span, 0.0, 1.0) : 0.0;
if (uSteps > 1.0) tt = min(uSteps - 1.0, floor(tt * uSteps)) / (uSteps - 1.0);
vec3 rgb = texture2D(uPalette, vec2(tt * uTexScale + uTexOffset, 0.5)).rgb;
if (uUseZero > 0.5 && abs(vValue) <= 1e-3) rgb = uZero;
vec4 diffuseColor = vec4(rgb, opacity);`);
  };
  mat.customProgramCacheKey = () => "shams-result";
  return mat;
}
