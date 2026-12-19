/**
 * Check or regenerate the Go embed copy of the canonical Project SQLite schema.
 * The browser imports the canonical file directly; Go embeds this generated
 * copy because `go:embed` cannot reach outside its package directory.
 */
import { copyFileSync, readFileSync } from "node:fs";

const canonical = new URL("../src/core/global/documentStore/projectSchema.sql", import.meta.url);
const goEmbed = new URL("../src/backend/internal/store/projectSchema.sql", import.meta.url);

if (process.argv.includes("--write")) {
  copyFileSync(canonical, goEmbed);
  console.log("Generated the Go embed copy of the canonical Project schema.");
} else {
  const source = readFileSync(canonical, "utf8");
  const embedded = readFileSync(goEmbed, "utf8");
  if (source !== embedded) {
    console.error(
      "The Go embed copy is out of date. Run `npm run project-schema:generate` and include both files.",
    );
    process.exitCode = 1;
  } else {
    console.log("The Go embed copy matches the canonical Project schema.");
  }
}
