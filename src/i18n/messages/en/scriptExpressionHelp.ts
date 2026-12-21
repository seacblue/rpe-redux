/** Scripts expression palette tooltips and method/reference help (en). */
export default {
  "workspace.scripts.studio.expression.help.sin": "Sine. sin(x), with x in radians",
  "workspace.scripts.studio.expression.help.cos": "Cosine. cos(x), with x in radians",
  "workspace.scripts.studio.expression.help.tan": "Tangent. tan(x), with x in radians",
  "workspace.scripts.studio.expression.help.floor": "Round down. floor(x)",
  "workspace.scripts.studio.expression.help.ceil": "Round up. ceil(x)",
  "workspace.scripts.studio.expression.help.round": "Round to the nearest integer. round(x)",
  "workspace.scripts.studio.expression.help.min": "Smaller value. min(a, b), 1 or 2 arguments",
  "workspace.scripts.studio.expression.help.max": "Larger value. max(a, b), 1 or 2 arguments",
  "workspace.scripts.studio.expression.help.clamp": "Clamp to a range. clamp(x, min, max)",
  "workspace.scripts.studio.expression.help.lerp": "Linear interpolation. lerp(a, b, t)",
  "workspace.scripts.studio.expression.help.abs": "Absolute value. abs(x)",
  "workspace.scripts.studio.expression.help.sqrt": "Square root. sqrt(x), x >= 0",
  "workspace.scripts.studio.expression.help.pow": "Power. pow(x, exponent)",
  "workspace.scripts.studio.expression.help.mod":
    "Remainder. mod(x, divisor), divisor must not be 0",
  "workspace.scripts.studio.expression.help.random":
    "Reproducible random. random(seed, max) or random(seed, min, max); same seed, same result",
  "workspace.scripts.studio.expression.help.addBeat":
    "Add a beat offset. addBeat(base, numerator, denominator) or addBeat(base, [whole, numerator, denominator])",
  "workspace.scripts.studio.expression.help.beat":
    "Construct a beat value. beat(whole, numerator, denominator), all integers",
  "workspace.scripts.studio.expression.help.chart":
    "Current chart context: judge lines, notes, events",
  "workspace.scripts.studio.expression.help.selection": "Objects currently selected in the editor",
  "workspace.scripts.studio.expression.help.metadata": "Chart metadata: title, artist, BPM, offset",
  "workspace.scripts.studio.expression.help.trigger": "Context that invoked this script",
  "workspace.scripts.studio.expression.help.binding": "Object bound by the current loop iteration",
  "workspace.scripts.studio.expression.help.variable": "Script variable; reads its current value",
  "workspace.scripts.studio.expression.help.parameter": "Script parameter, read as params.<name>",
  "workspace.scripts.studio.expression.help.inline": "Inline variable provided by an extension",
} as const;
