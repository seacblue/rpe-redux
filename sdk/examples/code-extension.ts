/** SDK example in TypeScript: a code Extension independent of standalone scripts. */

import type { TrustedExtensionApi, TrustedExtensionDefinition } from "@rpe-redux/extension-sdk";

/** A trusted extension that observes one host event. */
const definition: TrustedExtensionDefinition = {
  manifest: {
    id: "example.hello",
    name: "hello",
    version: "1.0.0",
    engines: { "rpe-redux": 1 },
    entry: "index.js",
    capabilities: ["events"],
    author: "Example Author",
    license: "MIT",
    sourceUrl: "https://example.com/hello",
  },
  activate(redux: TrustedExtensionApi) {
    redux.events.on("document:opened", () => {
      // A host event; nothing here can outlive the extension scope.
    });
  },
};

export default definition;
