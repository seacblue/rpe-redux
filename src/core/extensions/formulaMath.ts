/** Numeric functions shared by the script compiler and expression editor. */

/** Number of arguments after the numeric receiver. */
export const formulaMathArity = { min: 1, max: 1, clamp: 2, lerp: 2 } as const;

/** Identify one of the built-in numeric functions. */
export function isFormulaMath(name: string): name is keyof typeof formulaMathArity {
  return Object.hasOwn(formulaMathArity, name);
}

/** Evaluate one numeric method using the same argument order as its formula spelling. */
export function evaluateFormulaMath(
  method: keyof typeof formulaMathArity,
  value: number,
  args: readonly unknown[],
): number {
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
    case "lerp":
      return value + (first - value) * second;
  }
}
