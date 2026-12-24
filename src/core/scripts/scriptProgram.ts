/** Core script program model shared by every script adapter.
 * What one Extension script is: the host-owned program a package contributes.
 *
 * A script is either a program in the script language or code the package runs
 * itself. Both are first-class, because an author who ships an entry module can
 * write behaviour the language does not express, and an author who ships data
 * gets a program the host owns end to end.
 *
 * The program shape is the compiler's own AST, stored as written. It carries no
 * parsed form, no inferred type, and no runtime state: what a program does is
 * decided by compiling it, which is what keeps a stored script, the builtin
 * catalogue, and the inspector speaking one vocabulary.
 */

import type { Program } from "./compiler/ast.ts";

/** A program in the script language, as a package stores it. */
export interface ScriptProgram {
  /** The program text the editor shows; empty when the program was authored as data. */
  readonly source: string;
  /** The program's statements, in order. */
  readonly statements: Program["statements"];
  /** Named yellow procedures invoked by goto; the red main flow stays the entry. */
  readonly procedures?: Program["procedures"];
}

/** One script body: a program in the script language, or code the package runs. */
export type ScriptBody =
  | { readonly kind: "program"; readonly program: ScriptProgram }
  | { readonly kind: "code"; readonly source?: string };

/** Return whether a script body needs the language compiler at all. */
export function isProgramBody(body: ScriptBody): body is Extract<ScriptBody, { kind: "program" }> {
  return body.kind === "program";
}

/**
 * Read a program from a stored definition, accepting the two spellings a package
 * can persist: the explicit `program` object, or the package's own source text
 * when the program was authored as code. A definition with neither is code.
 */
export function programOf(definition: {
  readonly program?: ScriptProgram | undefined;
  readonly source?: string | undefined;
}): ScriptProgram | undefined {
  return definition.program;
}
