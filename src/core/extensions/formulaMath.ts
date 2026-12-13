/** Numeric and deterministic random functions shared by the script compiler and expression editor. */

/** Number of arguments after the numeric receiver. */
export const formulaMathArity = {
  min: 1,
  max: 1,
  clamp: 2,
  lerp: 2,
  sin: 0,
  cos: 0,
  tan: 0,
  abs: 0,
  floor: 0,
  ceil: 0,
  round: 0,
  sqrt: 0,
  pow: 1,
  mod: 1,
} as const;

/** Name of any built-in numeric math function. */
export type FormulaMathName = keyof typeof formulaMathArity;

/** Identify one of the built-in numeric functions. */
export function isFormulaMath(name: string): name is FormulaMathName {
  return Object.hasOwn(formulaMathArity, name);
}

/**
 * Deterministic unit-interval hash in `[0, 1)` from a stable seed/key.
 *
 * Uses FNV-1a string mixing followed by SplitMix32 finalization so identical
 * inputs always produce identical values across runs, workers, and platforms.
 */
export function deterministicUnitRandom(seed: string | number): number {
  const input =
    typeof seed === "number" ? `n:${Object.is(seed, -0) ? "0" : String(seed)}` : `s:${seed}`;
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  hash = (hash + 0x9e3779b9) | 0;
  let mixed = hash;
  mixed = Math.imul(mixed ^ (mixed >>> 16), 0x85ebca6b);
  mixed = Math.imul(mixed ^ (mixed >>> 13), 0xc2b2ae35);
  mixed ^= mixed >>> 16;
  return (mixed >>> 0) / 0x1_0000_0000;
}

/**
 * Deterministic reproducible random number in `[min, max)` derived from `seed`.
 *
 * Defaults to `[0, 1)`. Throws when bounds are non-finite or `min > max`.
 */
export function deterministicRandom(seed: string | number, min = 0, max = 1): number {
  if (
    typeof min !== "number" ||
    typeof max !== "number" ||
    !Number.isFinite(min) ||
    !Number.isFinite(max)
  ) {
    throw new Error("Random bounds must be finite numbers");
  }
  if (min > max) {
    throw new Error("Random lower limit exceeds the upper limit");
  }
  if (min === max) {
    return min;
  }
  const unit = deterministicUnitRandom(seed);
  const span = max - min;
  const result = Number.isFinite(span) ? min + unit * span : min * (1 - unit) + max * unit;
  if (!Number.isFinite(result)) {
    throw new Error("Random result must be a finite number");
  }
  return result;
}

/** Evaluate one numeric method using the same argument order as its formula spelling. */
export function evaluateFormulaMath(
  method: FormulaMathName,
  value: number,
  args: readonly unknown[],
): number {
  if (!Number.isFinite(value)) {
    throw new Error(`Numeric function ${method} needs a finite numeric receiver`);
  }
  if ((method === "min" || method === "max") && args.length === 0) {
    return value;
  }
  if (
    args.length !== formulaMathArity[method] ||
    args.some((arg) => typeof arg !== "number" || !Number.isFinite(arg))
  ) {
    throw new Error(`Numeric function ${method} needs finite numeric arguments`);
  }
  const [first, second] = args as readonly number[];
  switch (method) {
    case "min":
      return Math.min(value, first);
    case "max":
      return Math.max(value, first);
    case "clamp":
      if (first > second) {
        throw new Error("Clamp lower limit exceeds the upper limit");
      }
      return Math.max(first, Math.min(second, value));
    case "lerp": {
      const result = value + (first - value) * second;
      if (!Number.isFinite(result)) {
        throw new Error("Lerp result must be a finite number");
      }
      return result;
    }
    case "sin":
      return Math.sin(value);
    case "cos":
      return Math.cos(value);
    case "tan": {
      const result = Math.tan(value);
      if (!Number.isFinite(result)) {
        throw new Error("Tangent result must be a finite number");
      }
      return result;
    }
    case "abs":
      return Math.abs(value);
    case "floor":
      return Math.floor(value);
    case "ceil":
      return Math.ceil(value);
    case "round":
      return Math.round(value);
    case "sqrt":
      if (value < 0) {
        throw new Error("Square root input must be non-negative");
      }
      return Math.sqrt(value);
    case "pow": {
      const result = Math.pow(value, first);
      if (!Number.isFinite(result)) {
        throw new Error("Power result must be a finite number");
      }
      return result;
    }
    case "mod": {
      if (first === 0) {
        throw new Error("Modulo by zero in a script expression");
      }
      const result = ((value % first) + first) % first;
      if (!Number.isFinite(result)) {
        throw new Error("Modulo result must be a finite number");
      }
      return result === 0 ? 0 : result;
    }
  }
}
