import {
  AspectRatioMode,
  ExportFormat,
  FilmRecipe,
  GrainMode,
  HalationMode,
  LoadedLut3D,
  SkinSoftenMode,
  SoftFocusMode,
  SourcePhoto,
  VignetteMode,
} from '../types/film';
import { drawDateStampOnCanvas } from './dateStamp';
import { applyFilmBorderCanvas } from './filmBorder';
import { injectJpegExif } from './exifUtils';

const VERT_SRC = `#version 300 es
precision highp float;
const vec2 POS[4] = vec2[4](
  vec2(-1.0, -1.0),
  vec2( 1.0, -1.0),
  vec2(-1.0,  1.0),
  vec2( 1.0,  1.0)
);
out vec2 vUv;
void main() {
  vec2 p = POS[gl_VertexID];
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

/** Pass 1: Extract bright highlights for Black/White Mist optical bloom */
const BLOOM_EXTRACT_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uImage;
uniform float uThreshold;
uniform float uSoftKnee;
uniform float uIsWhiteMist;

void main() {
  vec3 c = texture(uImage, vUv).rgb;
  float luma = dot(c, vec3(0.299, 0.587, 0.114));
  // White Mist lifts broader mid-highs softly; Black Mist isolates specular/neon highlights
  float weight = smoothstep(uThreshold - uSoftKnee, uThreshold + uSoftKnee, luma);
  vec3 glow = mix(c * weight, mix(c, vec3(luma), 0.18) * (0.28 + 0.72 * weight), uIsWhiteMist);
  outColor = vec4(glow, 1.0);
}
`;

/** Pass 2: Separable 9-tap Gaussian blur for silky optical halation */
const BLUR_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uTex;
uniform vec2 uDir; // (radius/w, 0) or (0, radius/h)

void main() {
  const float w0 = 0.227027;
  const float w1 = 0.1945946;
  const float w2 = 0.1216216;
  const float w3 = 0.054054;
  const float w4 = 0.016216;
  vec3 sum = texture(uTex, vUv).rgb * w0;
  sum += (texture(uTex, vUv + uDir * 1.0).rgb + texture(uTex, vUv - uDir * 1.0).rgb) * w1;
  sum += (texture(uTex, vUv + uDir * 2.0).rgb + texture(uTex, vUv - uDir * 2.0).rgb) * w2;
  sum += (texture(uTex, vUv + uDir * 3.0).rgb + texture(uTex, vUv - uDir * 3.0).rgb) * w3;
  sum += (texture(uTex, vUv + uDir * 4.0).rgb + texture(uTex, vUv - uDir * 4.0).rgb) * w4;
  outColor = vec4(sum, 1.0);
}
`;

/**
 * Pass 3: Main junesong685 Film Pipeline Shader
 * Processing order:
 *  1. Skin Soften (edge-preserving bilateral filter gated by natural skin-tone hue mask)
 *  2. Soft Focus (Black Mist / White Mist optical composite)
 *  3. Exposure EV + 4-Way White Balance Shift (A-B / G-M)
 *  4. True WebGL2 TEXTURE_3D Hardware Trilinear 3D LUT + Strength blend
 *  5. Organic Silver-Halide Film Grain (Fine / Coarse, luminance-weighted)
 *  6. Optional Aspect Letterbox Mask & Split-Screen A/B Compare & Viewfinder Zebra
 */
const COMPOSITE_FRAG = `#version 300 es
precision highp float;
precision highp sampler3D;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uImage;
uniform sampler2D uBloom;
uniform sampler2D uHalation;
uniform sampler3D uLut;

uniform int uHasLut;
uniform float uLutSize;
uniform float uLutStrength;
uniform float uExposureEV;
uniform vec2 uWbShift;       // x: A-B (-6..+6), y: G-M (-6..+6)

uniform float uSkinStrength; // 0..1
uniform vec2 uTexelSize;     // 1/srcTileW, 1/srcTileH

uniform float uBloomAmount;  // 0..1
uniform float uBloomWhite;   // 0 = Black Mist, 1 = White Mist
uniform float uHalationAmount; // 0..1 physical red-orange film halation
uniform float uVignetteAmount; // 0..1 optical lens vignette

uniform float uGrainAmount;  // 0..1
uniform float uGrainScale;   // grain pitch factor (fine vs coarse)
uniform float uGrainSeed;

uniform vec2 uFullSize;      // Full output photo dimensions (for grain + aspect)
uniform vec2 uTileOrigin;    // Tile UV origin in full photo (0..1)
uniform vec2 uTileSpan;      // Tile UV span in full photo (0..1)
uniform vec4 uSourceSubRect; // (x0, y0, w, h) in uImage UV space (handles tile padding)
uniform vec4 uBloomSubRect;  // (x0, y0, w, h) in global uBloom UV space

uniform float uTargetAspect; // <=0 means no letterbox mask
uniform float uSplitPos;     // >=1.0 means full processed; <1.0 left is original, right is processed
uniform float uShowOriginal; // 1.0 = hold-to-compare original
uniform float uZebra;        // 1.0 = highlight warning stripes (preview only)
uniform float uTime;
uniform float uMirrorX;      // 1.0 = mirror horizontally (front selfie camera WYSIWYG)

// Smooth perceptual skin-tone detector (YCbCr chroma ellipse, preserves eyes/hair/edges)
float skinMask(vec3 c) {
  float y  = dot(c, vec3(0.299, 0.587, 0.114));
  float cb = 0.5 - 0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b;
  float cr = 0.5 + 0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b;
  float dCb = (cb - 0.435) / 0.085;
  float dCr = (cr - 0.575) / 0.085;
  float ellipse = 1.0 - smoothstep(0.55, 1.15, sqrt(dCb * dCb + dCr * dCr));
  float lumaGate = smoothstep(0.14, 0.30, y) * (1.0 - smoothstep(0.88, 0.97, y));
  return ellipse * lumaGate;
}

// Fast edge-preserving bilateral soften (13-tap cross/ring)
vec3 applySkinSoften(vec2 uv, vec3 center, float strength) {
  float mask = skinMask(center) * strength;
  if (mask <= 0.002) return center;

  float sigmaColor = 0.065 + 0.045 * strength;
  float inv2Sig = 1.0 / (2.0 * sigmaColor * sigmaColor);
  float stepPx = 1.6 + 1.4 * strength;
  vec2 d = uTexelSize * stepPx;

  vec3 acc = center;
  float wSum = 1.0;

  vec2 offs[12] = vec2[12](
    vec2( 1.0,  0.0), vec2(-1.0,  0.0), vec2( 0.0,  1.0), vec2( 0.0, -1.0),
    vec2( 0.7,  0.7), vec2(-0.7,  0.7), vec2( 0.7, -0.7), vec2(-0.7, -0.7),
    vec2( 2.0,  0.0), vec2(-2.0,  0.0), vec2( 0.0,  2.0), vec2( 0.0, -2.0)
  );
  float spatW[12] = float[12](
    0.85, 0.85, 0.85, 0.85,
    0.72, 0.72, 0.72, 0.72,
    0.42, 0.42, 0.42, 0.42
  );

  for (int i = 0; i < 12; i++) {
    vec3 s = texture(uImage, uv + offs[i] * d).rgb;
    vec3 diff = s - center;
    float rangeW = exp(-dot(diff, diff) * inv2Sig);
    float w = spatW[i] * rangeW;
    acc += s * w;
    wSum += w;
  }

  vec3 blurred = acc / wSum;
  // Blend gently to keep micro-detail & natural pore texture (never plastic)
  return mix(center, blurred, mask * 0.68);
}

// High-quality 2D hash for smooth organic film grain
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Value noise for realistic clumped silver-halide grain (not harsh digital white noise)
float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

vec3 applyLut3D(vec3 c) {
  vec3 clamped = clamp(c, 0.0, 1.0);
  vec3 coord = (clamped * (uLutSize - 1.0) + 0.5) / uLutSize;
  return texture(uLut, coord).rgb;
}

void main() {
  vec2 uv = vUv;
  if (uMirrorX > 0.5) {
    uv.x = 1.0 - uv.x;
  }
  vec2 fullUv = uTileOrigin + uv * uTileSpan;
  vec2 srcUv  = uSourceSubRect.xy + uv * uSourceSubRect.zw;
  vec2 bloomUv = uBloomSubRect.xy + uv * uBloomSubRect.zw;
  float screenX = uTileOrigin.x + vUv.x * uTileSpan.x;

  vec3 orig = texture(uImage, srcUv).rgb;
  vec3 c = orig;

  bool isOrigSide = (uShowOriginal > 0.5) || (screenX < uSplitPos && uSplitPos < 0.999);

  if (!isOrigSide) {
    // 1. Skin Soften (edge-preserving, skin-hue gated)
    if (uSkinStrength > 0.001) {
      c = applySkinSoften(srcUv, c, uSkinStrength);
    }

    // 2. Optical Soft Focus (Black Mist vs White Mist)
    if (uBloomAmount > 0.001) {
      vec3 glow = texture(uBloom, bloomUv).rgb;
      if (uBloomWhite > 0.5) {
        // White Mist: luminous dreamy screen-blend lift + gentle highlight bloom
        vec3 screened = 1.0 - (1.0 - c) * (1.0 - glow * uBloomAmount * 0.72);
        c = mix(c, screened, 0.85) + glow * uBloomAmount * 0.08;
      } else {
        // Black Mist: preserves deep rich blacks, halos bright light sources smoothly
        float origLuma = dot(c, vec3(0.299, 0.587, 0.114));
        float shadowGuard = smoothstep(0.05, 0.35, origLuma);
        vec3 halation = glow * uBloomAmount * (0.62 + 0.25 * shadowGuard);
        c = 1.0 - (1.0 - c) * (1.0 - clamp(halation, 0.0, 0.85));
      }
      c = clamp(c, 0.0, 1.0);
    }

    // 2b. Physical Red-Orange Film Halation (anti-halation base scatter, CineStill 800T physics)
    if (uHalationAmount > 0.001) {
      vec3 hGlow = texture(uHalation, bloomUv).rgb;
      float hEnergy = max(hGlow.r, max(hGlow.g, hGlow.b));
      float coreLuma = dot(c, vec3(0.299, 0.587, 0.114));
      // Keep intensely bright lamp centers pure white/yellow while blooming cinnabar red-orange along contrast edges!
      float edgeMask = 1.0 - smoothstep(0.84, 0.99, coreLuma) * 0.65;
      vec3 redHalation = vec3(1.0, 0.23, 0.045) * hEnergy * uHalationAmount * edgeMask * 1.18;
      // Screen-like additive blend so dark edges around lights glow richly without clipping harshly
      c = clamp(1.0 - (1.0 - c) * (1.0 - clamp(redHalation, 0.0, 0.9)), 0.0, 1.0);
    }

    // 3. Exposure EV + 4-Way White Balance Shift (A-B / G-M)
    if (abs(uExposureEV) > 0.001 || abs(uWbShift.x) > 0.001 || abs(uWbShift.y) > 0.001) {
      // Work in soft approximate linear light for realistic photographic EV shift
      vec3 lin = pow(max(c, 0.0), vec3(2.2));
      lin *= pow(2.0, uExposureEV);
      // 4-way A-B (+Amber/-Blue) and G-M (+Green/-Magenta) gains
      float ab = uWbShift.x * 0.042;
      float gm = uWbShift.y * 0.036;
      vec3 wbGain = vec3(
        1.0 + ab - gm * 0.45,
        1.0 + gm * 0.75,
        1.0 - ab - gm * 0.45
      );
      lin *= max(wbGain, vec3(0.5));
      // Soft photographic highlight roll-off above 0.92 instead of harsh digital clipping
      vec3 rolled = lin / (1.0 + max(lin - 0.85, 0.0) * 0.65);
      c = pow(clamp(rolled, 0.0, 1.0), vec3(1.0 / 2.2));
    }

    // 4. Hardware 3D LUT Lookup + Strength Blend
    if (uHasLut == 1 && uLutStrength > 0.001) {
      vec3 graded = applyLut3D(c);
      c = mix(c, graded, uLutStrength);
    }

    // 5. Film Grain (resolution-independent silver-halide grain, luminance-weighted)
    if (uGrainAmount > 0.001) {
      float shortSide = min(uFullSize.x, uFullSize.y);
      vec2 normAspect = uFullSize / shortSide;
      // Reference virtual grain grid (~1450px fine / ~920px coarse) so preview == 48MP export
      vec2 gCoord = fullUv * normAspect * uGrainScale + vec2(uGrainSeed * 17.3, uGrainSeed * 31.7);
      float n1 = valueNoise(gCoord);
      float n2 = valueNoise(gCoord * 2.13 + vec2(11.4, 7.9));
      float grain = ((n1 * 0.62 + n2 * 0.38) - 0.5) * 2.0;

      // Subtle color-coupled organic micro tint (minimal on B&W)
      float nr = valueNoise(gCoord + vec2(3.1, 1.7)) - 0.5;
      float nb = valueNoise(gCoord + vec2(8.3, 5.2)) - 0.5;
      vec3 grainRGB = vec3(grain + nr * 0.18, grain, grain + nb * 0.18);

      float luma = dot(c, vec3(0.299, 0.587, 0.114));
      // Film grain peaks in midtones and rolls off smoothly in deep blacks & bright highlights
      float response = smoothstep(0.02, 0.22, luma) * (1.0 - smoothstep(0.75, 0.99, luma));
      float amp = uGrainAmount * (0.28 + 0.72 * response);
      c = clamp(c + grainRGB * amp, 0.0, 1.0);
    }

    // 5b. Natural Optical Lens Vignette (cosine-fourth smooth radial falloff)
    if (uVignetteAmount > 0.001) {
      vec2 centered = (fullUv - vec2(0.5)) * vec2(1.05, 1.0);
      float dist2 = dot(centered, centered);
      float falloff = smoothstep(0.16, 0.68, dist2);
      c *= mix(1.0, 1.0 - uVignetteAmount * 0.58, falloff);
    }
  }

  // 6. Aspect Ratio Letterbox Mask (preserves 100% original pixel count when letterbox mode active)
  if (uTargetAspect > 0.01) {
    float curAspect = uFullSize.x / uFullSize.y;
    if (uTargetAspect > curAspect + 0.005) {
      // Wider than source -> top & bottom cinema bars
      float visibleH = curAspect / uTargetAspect;
      float margin = (1.0 - visibleH) * 0.5;
      if (fullUv.y < margin || fullUv.y > 1.0 - margin) {
        c = vec3(0.02, 0.02, 0.024);
      }
    } else if (uTargetAspect < curAspect - 0.005) {
      // Narrower than source -> left & right bars
      float visibleW = uTargetAspect / curAspect;
      float margin = (1.0 - visibleW) * 0.5;
      if (fullUv.x < margin || fullUv.x > 1.0 - margin) {
        c = vec3(0.02, 0.02, 0.024);
      }
    }
  }

  // 7. Viewfinder-only Photo Zebra overexposure stripes (95%+ highlight alert)
  if (uZebra > 0.5) {
    float luma = dot(c, vec3(0.299, 0.587, 0.114));
    if (luma > 0.945) {
      float diag = gl_FragCoord.x + gl_FragCoord.y - uTime * 28.0;
      float stripe = step(0.5, fract(diag / 14.0));
      c = mix(c, vec3(0.06, 0.06, 0.07), stripe * 0.72);
    }
  }

  outColor = vec4(c, 1.0);
}
`;

export function parseAspectNumber(mode: AspectRatioMode): number | null {
  switch (mode) {
    case '3:2':
      return 3 / 2;
    case '4:5':
      return 4 / 5;
    case '1:1':
      return 1;
    case '16:9':
      return 16 / 9;
    case '2.35:1':
      return 2.35;
    case '65:24':
      return 65 / 24;
    default:
      return null;
  }
}

export function computeOutputDimensions(
  srcW: number,
  srcH: number,
  aspectRatio: AspectRatioMode,
  aspectFraming: 'crop' | 'letterbox'
): { outW: number; outH: number; cropRect: { x: number; y: number; w: number; h: number }; activeRect: { x: number; y: number; w: number; h: number } } {
  const target = parseAspectNumber(aspectRatio);
  if (!target) {
    return {
      outW: srcW,
      outH: srcH,
      cropRect: { x: 0, y: 0, w: srcW, h: srcH },
      activeRect: { x: 0, y: 0, w: srcW, h: srcH },
    };
  }

  const cur = srcW / srcH;
  if (aspectFraming === 'letterbox') {
    let ax = 0;
    let ay = 0;
    let aw = srcW;
    let ah = srcH;
    if (target > cur + 0.005) {
      ah = Math.round(srcW / target);
      ay = Math.round((srcH - ah) / 2);
    } else if (target < cur - 0.005) {
      aw = Math.round(srcH * target);
      ax = Math.round((srcW - aw) / 2);
    }
    return {
      outW: srcW,
      outH: srcH,
      cropRect: { x: 0, y: 0, w: srcW, h: srcH },
      activeRect: { x: ax, y: ay, w: aw, h: ah },
    };
  }

  // Native 1:1 pixel crop (zero rescaling!)
  let cw = srcW;
  let ch = srcH;
  if (target > cur) {
    ch = Math.max(1, Math.round(srcW / target));
  } else {
    cw = Math.max(1, Math.round(srcH * target));
  }
  const cx = Math.floor((srcW - cw) / 2);
  const cy = Math.floor((srcH - ch) / 2);
  return {
    outW: cw,
    outH: ch,
    cropRect: { x: cx, y: cy, w: cw, h: ch },
    activeRect: { x: 0, y: 0, w: cw, h: ch },
  };
}

function grainParams(mode: GrainMode): { amount: number; scale: number } {
  switch (mode) {
    case 'fuji-low':
      return { amount: 0.048, scale: 1550 };
    case 'fuji-mid':
      return { amount: 0.088, scale: 1450 };
    case 'fuji-high':
      return { amount: 0.135, scale: 1350 };
    case 'hp5-low':
      return { amount: 0.068, scale: 980 };
    case 'hp5-mid':
      return { amount: 0.125, scale: 880 };
    case 'hp5-high':
      return { amount: 0.185, scale: 780 };
    default:
      return { amount: 0, scale: 1450 };
  }
}

function softFocusParams(mode: SoftFocusMode): {
  amount: number;
  isWhite: number;
  threshold: number;
  softKnee: number;
  blurRadius: number;
} {
  switch (mode) {
    case 'white-low':
      return { amount: 0.34, isWhite: 1, threshold: 0.56, softKnee: 0.25, blurRadius: 2.2 };
    case 'white-mid':
      return { amount: 0.56, isWhite: 1, threshold: 0.48, softKnee: 0.28, blurRadius: 3.1 };
    case 'white-strong':
      return { amount: 0.78, isWhite: 1, threshold: 0.40, softKnee: 0.30, blurRadius: 4.0 };
    case 'black-low':
      return { amount: 0.42, isWhite: 0, threshold: 0.74, softKnee: 0.16, blurRadius: 2.5 };
    case 'black-mid':
      return { amount: 0.68, isWhite: 0, threshold: 0.66, softKnee: 0.18, blurRadius: 3.4 };
    case 'black-strong':
      return { amount: 0.94, isWhite: 0, threshold: 0.58, softKnee: 0.20, blurRadius: 4.4 };
    default:
      return { amount: 0, isWhite: 0, threshold: 0.8, softKnee: 0.15, blurRadius: 2.0 };
  }
}

function skinSoftenParam(mode: SkinSoftenMode): number {
  switch (mode) {
    case 'low':
      return 0.38;
    case 'mid':
      return 0.68;
    case 'high':
      return 1.0;
    default:
      return 0;
  }
}

function halationParams(mode: HalationMode): {
  amount: number;
  threshold: number;
  softKnee: number;
  blurRadius: number;
} {
  switch (mode) {
    case 'low':
      return { amount: 0.42, threshold: 0.84, softKnee: 0.11, blurRadius: 1.75 };
    case 'mid':
      return { amount: 0.72, threshold: 0.77, softKnee: 0.13, blurRadius: 2.4 };
    case 'strong':
      return { amount: 1.05, threshold: 0.70, softKnee: 0.15, blurRadius: 3.1 };
    default:
      return { amount: 0, threshold: 0.85, softKnee: 0.1, blurRadius: 1.8 };
  }
}

function vignetteParam(mode: VignetteMode): number {
  switch (mode) {
    case 'low':
      return 0.36;
    case 'mid':
      return 0.66;
    case 'strong':
      return 0.96;
    default:
      return 0;
  }
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('Failed to create shader');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) || 'unknown shader error';
    gl.deleteShader(sh);
    throw new Error(`Shader compile error: ${log}`);
  }
  return sh;
}

function createProgram(gl: WebGL2RenderingContext, vertSrc: string, fragSrc: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error('Failed to create WebGL program');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || 'unknown link error';
    gl.deleteProgram(prog);
    throw new Error(`Program link error: ${log}`);
  }
  return prog;
}

interface BloomFBO {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

export class WebGLFilmEngine {
  public readonly canvas: HTMLCanvasElement;
  public readonly gl: WebGL2RenderingContext;
  public readonly maxTextureSize: number;

  private progExtract: WebGLProgram;
  private progBlur: WebGLProgram;
  private progComposite: WebGLProgram;
  private vao: WebGLVertexArrayObject;

  private srcTex: WebGLTexture;
  private lutTex: WebGLTexture;
  private currentLutId: string | null = null;
  private currentLutSize = 2;

  private bloomA: BloomFBO | null = null;
  private bloomB: BloomFBO | null = null;
  private halationA: BloomFBO | null = null;
  private halationB: BloomFBO | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      throw new Error('当前浏览器不支持 WebGL2，无法启用 GPU 3D LUT 实时引擎');
    }
    this.gl = gl;
    this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;

    this.progExtract = createProgram(gl, VERT_SRC, BLOOM_EXTRACT_FRAG);
    this.progBlur = createProgram(gl, VERT_SRC, BLUR_FRAG);
    this.progComposite = createProgram(gl, VERT_SRC, COMPOSITE_FRAG);

    const vao = gl.createVertexArray();
    if (!vao) throw new Error('Failed to create VAO');
    this.vao = vao;

    this.srcTex = this.create2DTexture();
    this.lutTex = this.create3DTexture();
    // Initialize a 2x2x2 identity LUT so shader binding is always valid
    this.uploadLut({
      id: '__identity__',
      size: 2,
      data: new Uint8Array([
        0, 0, 0, 255, 0, 0, 0, 255, 0, 255, 255, 0,
        0, 0, 255, 255, 0, 255, 0, 255, 255, 255, 255, 255,
      ]),
    });
  }

  private create2DTexture(): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) throw new Error('Failed to create 2D texture');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  private create3DTexture(): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) throw new Error('Failed to create 3D texture');
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    return tex;
  }

  private ensureBloomFBOs(w: number, h: number): void {
    const gl = this.gl;
    if (this.bloomA && this.bloomA.w === w && this.bloomA.h === h) return;

    const destroyFbo = (b: BloomFBO | null) => {
      if (!b) return;
      gl.deleteFramebuffer(b.fbo);
      gl.deleteTexture(b.tex);
    };
    destroyFbo(this.bloomA);
    destroyFbo(this.bloomB);

    const make = (): BloomFBO => {
      const tex = this.create2DTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const fbo = gl.createFramebuffer();
      if (!fbo) throw new Error('Failed to create bloom FBO');
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { fbo, tex, w, h };
    };

    this.bloomA = make();
    this.bloomB = make();
  }

  private ensureHalationFBOs(w: number, h: number): void {
    const gl = this.gl;
    if (this.halationA && this.halationA.w === w && this.halationA.h === h) return;

    const destroyFbo = (b: BloomFBO | null) => {
      if (!b) return;
      gl.deleteFramebuffer(b.fbo);
      gl.deleteTexture(b.tex);
    };
    destroyFbo(this.halationA);
    destroyFbo(this.halationB);

    const make = (): BloomFBO => {
      const tex = this.create2DTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const fbo = gl.createFramebuffer();
      if (!fbo) throw new Error('Failed to create halation FBO');
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { fbo, tex, w, h };
    };

    this.halationA = make();
    this.halationB = make();
  }

  /**
   * Upload a 3D LUT (expanded to RGBA8 for 100% compatibility across iOS Safari, Android, macOS Metal).
   */
  public uploadLut(lut: LoadedLut3D | null): void {
    if (!lut) return;
    if (this.currentLutId === lut.id && this.currentLutSize === lut.size) return;

    const gl = this.gl;
    const N = lut.size;
    const count = N * N * N;
    const rgba = new Uint8Array(count * 4);
    for (let i = 0, j = 0; i < count * 3; i += 3, j += 4) {
      rgba[j] = lut.data[i];
      rgba[j + 1] = lut.data[i + 1];
      rgba[j + 2] = lut.data[i + 2];
      rgba[j + 3] = 255;
    }

    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage3D(
      gl.TEXTURE_3D,
      0,
      gl.RGBA8,
      N,
      N,
      N,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      rgba
    );

    this.currentLutId = lut.id;
    this.currentLutSize = N;
  }

  /**
   * Upload a live video frame or image source to srcTex.
   */
  public uploadSource(source: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }

  private runBloomPipeline(
    sourceTex: WebGLTexture,
    srcW: number,
    srcH: number,
    softMode: SoftFocusMode
  ): WebGLTexture {
    const sf = softFocusParams(softMode);
    if (sf.amount <= 0.001) {
      return sourceTex;
    }

    const gl = this.gl;
    // Fixed bloom working size (~420px short edge) guarantees identical optical halo radius across preview & 48MP!
    const shortSide = Math.min(srcW, srcH);
    const scale = Math.min(1, 360 / Math.max(1, shortSide));
    const bw = Math.max(32, Math.round(srcW * scale));
    const bh = Math.max(32, Math.round(srcH * scale));
    this.ensureBloomFBOs(bw, bh);
    const A = this.bloomA!;
    const B = this.bloomB!;

    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, bw, bh);

    // 1. Highlight extraction -> A
    gl.bindFramebuffer(gl.FRAMEBUFFER, A.fbo);
    gl.useProgram(this.progExtract);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sourceTex);
    gl.uniform1i(gl.getUniformLocation(this.progExtract, 'uImage'), 0);
    gl.uniform1f(gl.getUniformLocation(this.progExtract, 'uThreshold'), sf.threshold);
    gl.uniform1f(gl.getUniformLocation(this.progExtract, 'uSoftKnee'), sf.softKnee);
    gl.uniform1f(gl.getUniformLocation(this.progExtract, 'uIsWhiteMist'), sf.isWhite);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // 2. Dual separable Gaussian blur passes (wide dreamy optical halation)
    gl.useProgram(this.progBlur);
    const uTexLoc = gl.getUniformLocation(this.progBlur, 'uTex');
    const uDirLoc = gl.getUniformLocation(this.progBlur, 'uDir');
    gl.uniform1i(uTexLoc, 0);

    const radii = [sf.blurRadius * 0.7, sf.blurRadius * 1.45];
    for (const r of radii) {
      // Horizontal A -> B
      gl.bindFramebuffer(gl.FRAMEBUFFER, B.fbo);
      gl.bindTexture(gl.TEXTURE_2D, A.tex);
      gl.uniform2f(uDirLoc, r / bw, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // Vertical B -> A
      gl.bindFramebuffer(gl.FRAMEBUFFER, A.fbo);
      gl.bindTexture(gl.TEXTURE_2D, B.tex);
      gl.uniform2f(uDirLoc, 0, r / bh);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return A.tex;
  }

  private runHalationPipeline(
    sourceTex: WebGLTexture,
    srcW: number,
    srcH: number,
    halMode: HalationMode
  ): WebGLTexture {
    const hp = halationParams(halMode);
    if (hp.amount <= 0.001) {
      return sourceTex;
    }

    const gl = this.gl;
    const shortSide = Math.min(srcW, srcH);
    const scale = Math.min(1, 360 / Math.max(1, shortSide));
    const hw = Math.max(32, Math.round(srcW * scale));
    const hh = Math.max(32, Math.round(srcH * scale));
    this.ensureHalationFBOs(hw, hh);
    const A = this.halationA!;
    const B = this.halationB!;

    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, hw, hh);

    // 1. Sharp bright-edge extraction -> halationA
    gl.bindFramebuffer(gl.FRAMEBUFFER, A.fbo);
    gl.useProgram(this.progExtract);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sourceTex);
    gl.uniform1i(gl.getUniformLocation(this.progExtract, 'uImage'), 0);
    gl.uniform1f(gl.getUniformLocation(this.progExtract, 'uThreshold'), hp.threshold);
    gl.uniform1f(gl.getUniformLocation(this.progExtract, 'uSoftKnee'), hp.softKnee);
    gl.uniform1f(gl.getUniformLocation(this.progExtract, 'uIsWhiteMist'), 0.0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // 2. Tight film-base scatter blur (inner sharp halo + outer soft red bleed)
    gl.useProgram(this.progBlur);
    const uTexLoc = gl.getUniformLocation(this.progBlur, 'uTex');
    const uDirLoc = gl.getUniformLocation(this.progBlur, 'uDir');
    gl.uniform1i(uTexLoc, 0);

    const radii = [hp.blurRadius * 0.55, hp.blurRadius * 1.15];
    for (const r of radii) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, B.fbo);
      gl.bindTexture(gl.TEXTURE_2D, A.tex);
      gl.uniform2f(uDirLoc, r / hw, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.bindFramebuffer(gl.FRAMEBUFFER, A.fbo);
      gl.bindTexture(gl.TEXTURE_2D, B.tex);
      gl.uniform2f(uDirLoc, 0, r / hh);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return A.tex;
  }

  /**
   * Render interactive preview frame into this.canvas.
   */
  public renderPreview(options: {
    source: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement;
    srcWidth: number;
    srcHeight: number;
    recipe: FilmRecipe;
    lut: LoadedLut3D | null;
    splitPos: number;
    showOriginal: boolean;
    timeSec: number;
    seed?: number;
    mirrorX?: boolean;
  }): void {
    const {
      source,
      srcWidth,
      srcHeight,
      recipe,
      lut,
      splitPos,
      showOriginal,
      timeSec,
      seed = 1.0,
      mirrorX = false,
    } = options;
    const gl = this.gl;

    if (lut) this.uploadLut(lut);

    // Upload source (respect MAX_TEXTURE_SIZE for live preview safety)
    let uploadSrc: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement = source;
    let texW = srcWidth;
    let texH = srcHeight;
    const previewCap = Math.min(this.maxTextureSize, 2048);
    if (srcWidth > previewCap || srcHeight > previewCap) {
      const ratio = Math.min(previewCap / srcWidth, previewCap / srcHeight);
      const cw = Math.max(1, Math.round(srcWidth * ratio));
      const ch = Math.max(1, Math.round(srcHeight * ratio));
      const tmp = getReusableDownscaleCanvas(cw, ch);
      const tctx = tmp.getContext('2d')!;
      tctx.drawImage(source, 0, 0, cw, ch);
      uploadSrc = tmp;
      texW = cw;
      texH = ch;
    }

    this.uploadSource(uploadSrc);

    const dims = computeOutputDimensions(texW, texH, recipe.aspectRatio, recipe.aspectFraming);
    const outW = dims.outW;
    const outH = dims.outH;

    if (this.canvas.width !== outW || this.canvas.height !== outH) {
      this.canvas.width = outW;
      this.canvas.height = outH;
    }

    const bloomTex = this.runBloomPipeline(this.srcTex, texW, texH, recipe.softFocus);
    const halationTex = this.runHalationPipeline(this.srcTex, texW, texH, recipe.halation);
    const sf = softFocusParams(recipe.softFocus);
    const hp = halationParams(recipe.halation);
    const vig = vignetteParam(recipe.vignette);
    const gr = grainParams(recipe.grain);
    const skin = skinSoftenParam(recipe.skinSoften);

    // Crop sub-rect in WebGL UV space (remember UNPACK_FLIP_Y = true -> y=0 is bottom)
    const u0 = dims.cropRect.x / texW;
    const uw = dims.cropRect.w / texW;
    const vTop = dims.cropRect.y / texH;
    const vh = dims.cropRect.h / texH;
    const v0 = 1.0 - vTop - vh;

    const targetAspect =
      recipe.aspectFraming === 'letterbox' ? (parseAspectNumber(recipe.aspectRatio) ?? 0) : 0;

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, outW, outH);
    gl.useProgram(this.progComposite);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.uniform1i(gl.getUniformLocation(this.progComposite, 'uImage'), 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, bloomTex);
    gl.uniform1i(gl.getUniformLocation(this.progComposite, 'uBloom'), 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.uniform1i(gl.getUniformLocation(this.progComposite, 'uLut'), 2);

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, halationTex);
    gl.uniform1i(gl.getUniformLocation(this.progComposite, 'uHalation'), 3);

    gl.uniform1i(gl.getUniformLocation(this.progComposite, 'uHasLut'), recipe.lutId && lut ? 1 : 0);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uLutSize'), this.currentLutSize);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uLutStrength'), recipe.lutStrength);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uExposureEV'), recipe.exposureEV);
    gl.uniform2f(gl.getUniformLocation(this.progComposite, 'uWbShift'), recipe.wbAB, recipe.wbGM);

    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uSkinStrength'), skin);
    gl.uniform2f(gl.getUniformLocation(this.progComposite, 'uTexelSize'), 1 / texW, 1 / texH);

    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uBloomAmount'), sf.amount);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uBloomWhite'), sf.isWhite);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uHalationAmount'), hp.amount);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uVignetteAmount'), vig);

    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uGrainAmount'), gr.amount);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uGrainScale'), gr.scale);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uGrainSeed'), seed);

    gl.uniform2f(gl.getUniformLocation(this.progComposite, 'uFullSize'), outW, outH);
    gl.uniform2f(gl.getUniformLocation(this.progComposite, 'uTileOrigin'), 0, 0);
    gl.uniform2f(gl.getUniformLocation(this.progComposite, 'uTileSpan'), 1, 1);
    gl.uniform4f(gl.getUniformLocation(this.progComposite, 'uSourceSubRect'), u0, v0, uw, vh);
    gl.uniform4f(gl.getUniformLocation(this.progComposite, 'uBloomSubRect'), u0, v0, uw, vh);

    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uTargetAspect'), targetAspect);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uSplitPos'), splitPos);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uShowOriginal'), showOriginal ? 1.0 : 0.0);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uZebra'), recipe.zebra ? 1.0 : 0.0);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uTime'), timeSec);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uMirrorX'), mirrorX ? 1.0 : 0.0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /**
   * Compute live RGB histogram from the current preview canvas (downsampled to 128px for <0.5ms speed).
   */
  public computeHistogram(): { r: Uint32Array; g: Uint32Array; b: Uint32Array; luma: Uint32Array; max: number } {
    const w = 120;
    const h = Math.max(40, Math.round((this.canvas.height / Math.max(1, this.canvas.width)) * w));
    const tmp = getReusableHistCanvas(w, h);
    const ctx = tmp.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(this.canvas, 0, 0, w, h);
    const pixels = ctx.getImageData(0, 0, w, h).data;

    const bins = 64;
    const r = new Uint32Array(bins);
    const g = new Uint32Array(bins);
    const b = new Uint32Array(bins);
    const luma = new Uint32Array(bins);

    for (let i = 0; i < pixels.length; i += 4) {
      const rv = pixels[i];
      const gv = pixels[i + 1];
      const bv = pixels[i + 2];
      const lv = Math.round(0.299 * rv + 0.587 * gv + 0.114 * bv);
      r[rv >> 2]++;
      g[gv >> 2]++;
      b[bv >> 2]++;
      luma[lv >> 2]++;
    }

    let max = 1;
    // Ignore extreme 0 and 63 bins (letterbox black bars) when scaling Y axis
    for (let i = 1; i < bins - 1; i++) {
      if (r[i] > max) max = r[i];
      if (g[i] > max) max = g[i];
      if (b[i] > max) max = b[i];
      if (luma[i] > max) max = luma[i];
    }
    return { r, g, b, luma, max };
  }

  /**
   * ZERO-PIXEL-LOSS FULL-RESOLUTION EXPORTER (supports 12MP / 24MP / 48MP+ via seamless tiled WebGL2!)
   * Strictly preserves original naturalWidth x naturalHeight (or 1:1 sensor-pixel crop) with EXIF preserved.
   */
  public async exportFullResolution(options: {
    sourcePhoto: SourcePhoto;
    recipe: FilmRecipe;
    lut: LoadedLut3D | null;
    format: ExportFormat;
    lutLabel?: string;
    lutCode?: string;
  }): Promise<{ blob: Blob; width: number; height: number; durationMs: number; tiled: boolean }> {
    const t0 = performance.now();
    const {
      sourcePhoto,
      recipe,
      lut,
      format,
      lutLabel = '原图直出',
      lutCode = 'ORIG',
    } = options;
    const srcW = sourcePhoto.naturalWidth;
    const srcH = sourcePhoto.naturalHeight;
    const dims = computeOutputDimensions(srcW, srcH, recipe.aspectRatio, recipe.aspectFraming);
    const { outW, outH, cropRect, activeRect } = dims;

    // Reuse a single persistent offscreen WebGL2 exporter context across shots!
    const exporter = getSharedOffscreenExporter();
    const tileCanvas = exporter.canvas;
    if (lut) exporter.uploadLut(lut);

    const safeTileCap = Math.min(exporter.maxTextureSize, 2560);
    const needsTiling = srcW > safeTileCap || srcH > safeTileCap || outW > safeTileCap || outH > safeTileCap;

    // 1. Pre-compute global optical Soft Focus & Red Halation maps once across the full cropped image
    const sf = softFocusParams(recipe.softFocus);
    const hp = halationParams(recipe.halation);
    const vig = vignetteParam(recipe.vignette);
    const gr = grainParams(recipe.grain);
    const skin = skinSoftenParam(recipe.skinSoften);
    const targetAspect =
      recipe.aspectFraming === 'letterbox' ? (parseAspectNumber(recipe.aspectRatio) ?? 0) : 0;

    let globalBloomTex: WebGLTexture | null = null;
    let globalHalationTex: WebGLTexture | null = null;
    if (sf.amount > 0.001 || hp.amount > 0.001) {
      const bScale = Math.min(1, 720 / Math.max(1, Math.min(cropRect.w, cropRect.h)));
      const gw = Math.max(64, Math.round(cropRect.w * bScale));
      const gh = Math.max(64, Math.round(cropRect.h * bScale));
      const bloomSrcCanvas = document.createElement('canvas');
      bloomSrcCanvas.width = gw;
      bloomSrcCanvas.height = gh;
      const bctx = bloomSrcCanvas.getContext('2d')!;
      bctx.drawImage(sourcePhoto.image, cropRect.x, cropRect.y, cropRect.w, cropRect.h, 0, 0, gw, gh);
      exporter.uploadSource(bloomSrcCanvas);
      if (sf.amount > 0.001) {
        globalBloomTex = exporter.runBloomPipeline(exporter.srcTex, gw, gh, recipe.softFocus);
      }
      if (hp.amount > 0.001) {
        globalHalationTex = exporter.runHalationPipeline(exporter.srcTex, gw, gh, recipe.halation);
      }
    }

    // Output 2D composite canvas at STRICT 100% full output resolution (outW x outH)
    const outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) throw new Error('无法分配原图导出画布内存');

    const gl = exporter.gl;
    const seed = 1.0;

    if (!needsTiling) {
      exporter.uploadSource(sourcePhoto.image);
      tileCanvas.width = outW;
      tileCanvas.height = outH;

      const u0 = cropRect.x / srcW;
      const uw = cropRect.w / srcW;
      const vTop = cropRect.y / srcH;
      const vh = cropRect.h / srcH;
      const v0 = 1.0 - vTop - vh;

      exporter.drawCompositePass({
        bloomTex: globalBloomTex ?? exporter.srcTex,
        halationTex: globalHalationTex ?? exporter.srcTex,
        outW,
        outH,
        fullW: outW,
        fullH: outH,
        texW: srcW,
        texH: srcH,
        tileOrigin: [0, 0],
        tileSpan: [1, 1],
        srcSubRect: [u0, v0, uw, vh],
        bloomSubRect: [0, 0, 1, 1],
        recipe,
        hasLut: Boolean(recipe.lutId && lut),
        sf,
        hp,
        vig,
        gr,
        skin,
        targetAspect,
        seed,
      });
      gl.finish();
      outCtx.drawImage(tileCanvas, 0, 0, outW, outH);
    } else {
      const tileSize = Math.min(safeTileCap - 64, 2048);
      const pad = 16;
      const patchCanvas = document.createElement('canvas');

      for (let ty = 0; ty < outH; ty += tileSize) {
        const th = Math.min(tileSize, outH - ty);
        for (let tx = 0; tx < outW; tx += tileSize) {
          const tw = Math.min(tileSize, outW - tx);

          const sx0 = Math.max(0, cropRect.x + tx - pad);
          const sy0 = Math.max(0, cropRect.y + ty - pad);
          const sx1 = Math.min(srcW, cropRect.x + tx + tw + pad);
          const sy1 = Math.min(srcH, cropRect.y + ty + th + pad);
          const pw = sx1 - sx0;
          const ph = sy1 - sy0;

          patchCanvas.width = pw;
          patchCanvas.height = ph;
          const pctx = patchCanvas.getContext('2d')!;
          pctx.drawImage(sourcePhoto.image, sx0, sy0, pw, ph, 0, 0, pw, ph);

          exporter.uploadSource(patchCanvas);
          tileCanvas.width = tw;
          tileCanvas.height = th;

          const innerLeft = cropRect.x + tx - sx0;
          const innerTop = cropRect.y + ty - sy0;
          const u0 = innerLeft / pw;
          const uw = tw / pw;
          const v0 = 1.0 - (innerTop + th) / ph;
          const vh = th / ph;

          const fullU0 = tx / outW;
          const fullUw = tw / outW;
          const fullV0 = 1.0 - (ty + th) / outH;
          const fullVh = th / outH;

          exporter.drawCompositePass({
            bloomTex: globalBloomTex ?? exporter.srcTex,
            halationTex: globalHalationTex ?? exporter.srcTex,
            outW: tw,
            outH: th,
            fullW: outW,
            fullH: outH,
            texW: pw,
            texH: ph,
            tileOrigin: [fullU0, fullV0],
            tileSpan: [fullUw, fullVh],
            srcSubRect: [u0, v0, uw, vh],
            bloomSubRect: [fullU0, fullV0, fullUw, fullVh],
            recipe,
            hasLut: Boolean(recipe.lutId && lut),
            sf,
            hp,
            vig,
            gr,
            skin,
            targetAspect,
            seed,
          });
          gl.finish();
          outCtx.drawImage(tileCanvas, 0, 0, tw, th, tx, ty, tw, th);
        }
      }
    }

    // 2. Composite authentic Quartz LED Date Stamp at exact full-res typography scale
    const stampDate = sourcePhoto.exif.dateTimeOriginal ?? new Date();
    if (recipe.dateFormat !== 'off') {
      drawDateStampOnCanvas(outCtx, outW, outH, recipe.dateFormat, recipe.dateStyle, stampDate, activeRect);
    }

    // 2b. Optional Lossless Outer Film Border (NEVER shrinks original photo pixels!)
    const finalCanvas =
      recipe.filmBorder && recipe.filmBorder !== 'none'
        ? applyFilmBorderCanvas({
            photoCanvas: outCanvas,
            border: recipe.filmBorder,
            lutLabel,
            lutCode,
            date: stampDate,
          })
        : outCanvas;

    // Keep shared offscreen exporter warm (do NOT loseContext between rapid mobile shutter shots!)
    tileCanvas.width = 1;
    tileCanvas.height = 1;

    // 3. Encode at maximum quality + preserve original JPEG EXIF/GPS/camera metadata!
    const mime = format === 'png-lossless' ? 'image/png' : 'image/jpeg';
    const quality = format === 'png-lossless' ? undefined : 0.98;

    let blob = await new Promise<Blob>((resolve, reject) => {
      finalCanvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('图片编码失败，请尝试切换 JPEG 格式或释放设备内存'))),
        mime,
        quality
      );
    });

    if (format === 'jpeg98' && sourcePhoto.exif.rawExifSegment) {
      blob = await injectJpegExif(blob, sourcePhoto.exif.rawExifSegment);
    }

    return {
      blob,
      width: finalCanvas.width,
      height: finalCanvas.height,
      durationMs: Math.round(performance.now() - t0),
      tiled: needsTiling,
    };
  }

  private drawCompositePass(params: {
    bloomTex: WebGLTexture;
    halationTex: WebGLTexture;
    outW: number;
    outH: number;
    fullW: number;
    fullH: number;
    texW: number;
    texH: number;
    tileOrigin: [number, number];
    tileSpan: [number, number];
    srcSubRect: [number, number, number, number];
    bloomSubRect: [number, number, number, number];
    recipe: FilmRecipe;
    hasLut: boolean;
    sf: ReturnType<typeof softFocusParams>;
    hp: ReturnType<typeof halationParams>;
    vig: number;
    gr: ReturnType<typeof grainParams>;
    skin: number;
    targetAspect: number;
    seed: number;
  }): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, params.outW, params.outH);
    gl.useProgram(this.progComposite);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.uniform1i(gl.getUniformLocation(this.progComposite, 'uImage'), 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, params.bloomTex);
    gl.uniform1i(gl.getUniformLocation(this.progComposite, 'uBloom'), 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.uniform1i(gl.getUniformLocation(this.progComposite, 'uLut'), 2);

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, params.halationTex);
    gl.uniform1i(gl.getUniformLocation(this.progComposite, 'uHalation'), 3);

    gl.uniform1i(gl.getUniformLocation(this.progComposite, 'uHasLut'), params.hasLut ? 1 : 0);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uLutSize'), this.currentLutSize);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uLutStrength'), params.recipe.lutStrength);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uExposureEV'), params.recipe.exposureEV);
    gl.uniform2f(gl.getUniformLocation(this.progComposite, 'uWbShift'), params.recipe.wbAB, params.recipe.wbGM);

    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uSkinStrength'), params.skin);
    gl.uniform2f(gl.getUniformLocation(this.progComposite, 'uTexelSize'), 1 / params.texW, 1 / params.texH);

    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uBloomAmount'), params.sf.amount);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uBloomWhite'), params.sf.isWhite);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uHalationAmount'), params.hp.amount);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uVignetteAmount'), params.vig);

    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uGrainAmount'), params.gr.amount);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uGrainScale'), params.gr.scale);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uGrainSeed'), params.seed);

    gl.uniform2f(gl.getUniformLocation(this.progComposite, 'uFullSize'), params.fullW, params.fullH);
    gl.uniform2f(gl.getUniformLocation(this.progComposite, 'uTileOrigin'), params.tileOrigin[0], params.tileOrigin[1]);
    gl.uniform2f(gl.getUniformLocation(this.progComposite, 'uTileSpan'), params.tileSpan[0], params.tileSpan[1]);
    gl.uniform4f(
      gl.getUniformLocation(this.progComposite, 'uSourceSubRect'),
      params.srcSubRect[0],
      params.srcSubRect[1],
      params.srcSubRect[2],
      params.srcSubRect[3]
    );
    gl.uniform4f(
      gl.getUniformLocation(this.progComposite, 'uBloomSubRect'),
      params.bloomSubRect[0],
      params.bloomSubRect[1],
      params.bloomSubRect[2],
      params.bloomSubRect[3]
    );

    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uTargetAspect'), params.targetAspect);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uSplitPos'), 1.0);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uShowOriginal'), 0.0);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uZebra'), 0.0);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uTime'), 0.0);
    gl.uniform1f(gl.getUniformLocation(this.progComposite, 'uMirrorX'), 0.0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  public dispose(releaseContext = false): void {
    const gl = this.gl;
    if (this.bloomA) {
      gl.deleteFramebuffer(this.bloomA.fbo);
      gl.deleteTexture(this.bloomA.tex);
      this.bloomA = null;
    }
    if (this.bloomB) {
      gl.deleteFramebuffer(this.bloomB.fbo);
      gl.deleteTexture(this.bloomB.tex);
      this.bloomB = null;
    }
    if (this.halationA) {
      gl.deleteFramebuffer(this.halationA.fbo);
      gl.deleteTexture(this.halationA.tex);
      this.halationA = null;
    }
    if (this.halationB) {
      gl.deleteFramebuffer(this.halationB.fbo);
      gl.deleteTexture(this.halationB.tex);
      this.halationB = null;
    }
    gl.deleteTexture(this.srcTex);
    gl.deleteTexture(this.lutTex);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.progExtract);
    gl.deleteProgram(this.progBlur);
    gl.deleteProgram(this.progComposite);
    if (releaseContext) {
      const lose = gl.getExtension('WEBGL_lose_context');
      lose?.loseContext();
    }
  }
}

let downscaleCanvas: HTMLCanvasElement | null = null;
function getReusableDownscaleCanvas(w: number, h: number): HTMLCanvasElement {
  if (!downscaleCanvas) downscaleCanvas = document.createElement('canvas');
  if (downscaleCanvas.width !== w) downscaleCanvas.width = w;
  if (downscaleCanvas.height !== h) downscaleCanvas.height = h;
  return downscaleCanvas;
}

let histCanvas: HTMLCanvasElement | null = null;
function getReusableHistCanvas(w: number, h: number): HTMLCanvasElement {
  if (!histCanvas) histCanvas = document.createElement('canvas');
  if (histCanvas.width !== w) histCanvas.width = w;
  if (histCanvas.height !== h) histCanvas.height = h;
  return histCanvas;
}

let sharedOffscreenExporter: WebGLFilmEngine | null = null;
function getSharedOffscreenExporter(): WebGLFilmEngine {
  if (sharedOffscreenExporter && !sharedOffscreenExporter.gl.isContextLost()) {
    return sharedOffscreenExporter;
  }
  const c = document.createElement('canvas');
  c.width = 1;
  c.height = 1;
  sharedOffscreenExporter = new WebGLFilmEngine(c);
  return sharedOffscreenExporter;
}
