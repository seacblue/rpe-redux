/**
 * Static shader source constants, config plans, and GLSL ES 3.00 adaptation
 * helpers consumed by `NoiseFieldPipeline`.
 */
import config from "./noiseField/config.json";
import active from "./noiseField/composeActive.glsl?raw";
import disabledCompose from "./noiseField/composeDisabled.glsl?raw";
import edge from "./noiseField/edge.glsl?raw";
import glow from "./noiseField/glow.glsl?raw";
import glowExtract from "./noiseField/glowExtract.glsl?raw";
import disabled from "./noiseField/disabled.glsl?raw";
import ready from "./noiseField/ready.glsl?raw";
import copy from "./noiseField/copy.glsl?raw";
import touchMask from "./noiseField/touchMask.glsl?raw";
import main from "./noiseField/main.glsl?raw";
import blockNoise from "./noiseField/tex/BlockNoise1.png";
import pointNoise from "./noiseField/tex/PointNoise.png";
import fieldNoise from "./noiseField/tex/FD_Noise.png";

/** GLSL sources keyed by their file name, consumed by `config.json` passes. */
export const NOISE_FIELD_SHADER_SOURCES: Record<string, string> = {
  "composeActive.glsl": active,
  "composeDisabled.glsl": disabledCompose,
  "edge.glsl": edge,
  "glow.glsl": glow,
  "glowExtract.glsl": glowExtract,
  "disabled.glsl": disabled,
  "ready.glsl": ready,
  "copy.glsl": copy,
  "touchMask.glsl": touchMask,
  "main.glsl": main,
};

/** Texture sources loaded for the NoiseField pipeline with mirror wrapping flags. */
export const NOISE_FIELD_IMAGE_SOURCES = [
  ["blockNoise", blockNoise, true],
  ["pointNoise", pointNoise, false],
  ["fieldNoise", fieldNoise, true],
] as const;

export const NOISE_FIELD_QUAD_VERTEX = `#version 300 es
in vec2 position; out highp vec2 uv;
void main(){uv=position*.5+.5;gl_Position=vec4(position,0,1);}`;

export const NOISE_FIELD_GEOMETRY_VERTEX = `#version 300 es
in vec2 position;
void main(){gl_Position=vec4(position,0,1);}`;

export const NOISE_FIELD_MASK_FRAGMENT =
  "precision highp float; uniform float bitValue; void main(){gl_FragColor=vec4(bitValue,0,0,1);}";

export const NOISE_FIELD_MASK_SOLID = "precision highp float; void main(){gl_FragColor=vec4(0.0);}";

export const NOISE_FIELD_THEME_SOLID =
  "precision highp float; uniform vec4 themeColor; void main(){gl_FragColor=themeColor;}";

// The colour follows the same source displacement as the active mask. Empty
// alpha means no owner; black RGB is a valid colour, not an empty pixel.
export const NOISE_FIELD_THEME_COMPOSE = `precision highp float; varying highp vec2 uv;
uniform sampler2D themeBaseRT; uniform sampler2D composeRT; uniform sampler2D blockNoise;
uniform float time;
void main(){
  if(texture2D(composeRT,uv).r<=0.0001){gl_FragColor=vec4(0.0);return;}
  vec2 dir=normalize(vec2(0.5)); vec2 perpendicular=vec2(-dir.y,dir.x);
  float t=(time/20.0)*2.5899999141693115; vec2 p=uv*vec2(2.13,1.02);
  float a=texture2D(blockNoise,p+dir*t).r-0.5;
  float b=texture2D(blockNoise,p+perpendicular*t).r-0.5;
  vec4 theme=texture2D(themeBaseRT,uv+(dir*a+perpendicular*b)*0.10000000149011612);
  gl_FragColor=theme.a>0.5?theme:vec4(0.0);
}`;

// Propagate the nearest occupied colour. Equal-distance ties use the same
// lexicographic RGB8 order as the theme dilation shader.
export const NOISE_FIELD_THEME_DILATE = `precision highp float; varying highp vec2 uv;
uniform sampler2D themeRT; uniform vec2 texelSize;
bool greaterColor(vec3 a,vec3 b){float e=0.5/255.0;
 if(a.r>b.r+e)return true;if(b.r>a.r+e)return false;
 if(a.g>b.g+e)return true;if(b.g>a.g+e)return false;return a.b>b.b+e;}
void consider(inout vec4 best,vec4 next){if(next.a>0.5&&(best.a<=0.5||greaterColor(next.rgb,best.rgb)))best=next;}
void main(){vec4 best=texture2D(themeRT,uv);if(best.a>0.5){gl_FragColor=best;return;}
 for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++)if(x!=0||y!=0)consider(best,texture2D(themeRT,uv+vec2(float(x),float(y))*texelSize));
 gl_FragColor=best;}`;

export const NOISE_FIELD_BLIT_FRAGMENT =
  "precision highp float; varying highp vec2 uv; uniform sampler2D screenTexture; void main(){gl_FragColor=texture2D(screenTexture,uv);}";

/** Adds the GLSL ES 3.00 header and renames the fixed-function texture output. */
export const rewriteNoiseFragmentSource = (source: string): string =>
  "#version 300 es\n" +
  source
    .replace(/^\s*#version[^\n]*\n/gm, "")
    .replace(/\bvarying\b/g, "in")
    .replace(/\btexture2D\b/g, "texture")
    .replace(/\bgl_FragColor\b/g, "noiseOutput")
    .replace(/(precision\s+\w+\s+float\s*;)/, "$1\nout vec4 noiseOutput;");

export interface NoiseTargetSpec {
  scaleX?: number;
  scaleY?: number;
  format?: string;
  filter?: string;
}

export interface NoisePassSpec {
  shader: string;
  output: string;
  inputs?: Record<string, string>;
  constants?: Record<string, number | number[]>;
}

export interface NoiseConfig {
  targets: Record<string, NoiseTargetSpec>;
  passes: NoisePassSpec[];
}

export type NoiseColorMask = [boolean, boolean, boolean, boolean];

export interface NoisePassPlan {
  shader: string;
  outputName: string;
  component: string | undefined;
  inputs: readonly [string, string][];
  constants: readonly [string, number | number[]][];
  colorMask: NoiseColorMask | null;
}

/** Static `config.json` target definitions shared by `NoiseFieldPipeline`. */
export const NOISE_FIELD_TARGETS: Record<string, NoiseTargetSpec> = (config as NoiseConfig).targets;

/** Compiled NoiseField pass plans consumed per frame by `NoiseFieldPipeline`. */
export const NOISE_FIELD_PASS_PLANS: readonly NoisePassPlan[] = (config as NoiseConfig).passes.map(
  (pass) => {
    const [outputName, component] = pass.output.split(".", 2);
    const colorMask = component
      ? (["r", "g", "b", "a"].map((channel) => channel === component) as NoiseColorMask)
      : null;
    return {
      shader: pass.shader,
      outputName,
      component,
      inputs: Object.entries(pass.inputs ?? {}) as [string, string][],
      constants: Object.entries(pass.constants ?? {}) as [string, number | number[]][],
      colorMask,
    };
  },
);

/** Parse default scalar and vector uniforms annotated in `main.glsl`. */
export function parseNoiseFieldParameters(): Array<readonly [string, number | readonly number[]]> {
  const result: Array<readonly [string, number | readonly number[]]> = [];
  for (const match of main.matchAll(
    /uniform\s+(float|vec2|vec4)\s+(\w+)\s*;[^\r\n]*?\/\/\s*%([^%\r\n]+)%/g,
  )) {
    const values = match[3].split(",").map(Number);
    result.push([match[2], values.length === 1 ? values[0] : values]);
  }
  return result;
}
