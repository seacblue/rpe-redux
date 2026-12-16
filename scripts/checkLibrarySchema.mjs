/**
 * Check or regenerate the Go embed copy of the canonical library SQLite schema.
 * The browser imports the canonical file directly; Go embeds this generated
 * copy because `go:embed` cannot reach outside its package directory.
 */
import { copyFileSync, readFileSync } from "node:fs";

const canonical = new URL("../src/core/global/library/librarySchema.sql", import.meta.url);
const goEmbed = new URL("../src/backend/internal/store/librarySchema.sql", import.meta.url);

if (process.argv.includes("--write")) {
  copyFileSync(canonical, goEmbed);
  console.log("Generated the Go embed copy of the canonical library schema.");
} else {
  const source = readFileSync(canonical, "utf8");
  const embedded = readFileSync(goEmbed, "utf8");
  if (source !== embedded) {
    console.error(
      "The Go embed copy is out of date. Run `npm run library-schema:generate` and include both files.",
    );
    process.exitCode = 1;
  } else {
    console.log("The Go embed copy matches the canonical library schema.");
  }
}
