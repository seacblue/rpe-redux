/** Welcome imports keep external charts on the conversion path. */
import assert from "node:assert/strict";
import test from "node:test";
import { ProjectHome } from "../../../frontend/screens/welcome/projectDocuments.ts";

function createHome(overrides = {}) {
  return new ProjectHome({
    openProject: async () => true,
    importFile: async () => "native-project",
    exportProject: async () => undefined,
    reportError: () => {},
    ...overrides,
  });
}

test("classified external charts are converted and never sent to native import", async () => {
  let nativeImports = 0;
  const home = createHome({
    importFile: async () => {
      nativeImports += 1;
      return "native-project";
    },
    classifyPaths: async () => [
      { path: "C:/chart.pec", kind: "chart", format: "pec", entry: "C:/chart.pec", valid: true },
    ],
    importExternalPath: async () => "converted-project",
  });
  try {
    assert.deepEqual(await home.importPaths(["C:/chart.pec"]), ["converted-project"]);
    assert.equal(nativeImports, 0);
  } finally {
    home.dispose();
  }
});

test("conversion failure does not fall through to the native RPE importer", async () => {
  let nativeImports = 0;
  const home = createHome({
    importFile: async () => {
      nativeImports += 1;
      return "native-project";
    },
    importRpePath: async () => null,
    importExternalPath: async () => null,
  });
  try {
    assert.deepEqual(await home.importPaths(["C:/chart.pec"]), []);
    assert.equal(nativeImports, 0);
  } finally {
    home.dispose();
  }
});

test("classified paths match normalized native path spelling", async () => {
  const home = createHome({
    classifyPaths: async () => [
      {
        path: "E:\\\\GAMES\\\\CHART",
        kind: "chart",
        format: "rpe",
        entry: "E:\\\\GAMES\\\\CHART",
        valid: true,
      },
    ],
    importRpePath: async () => ["rpe-project"],
    importExternalPath: async () => {
      throw new Error("must not fall through to external importer");
    },
  });
  try {
    assert.deepEqual(await home.importPaths(["e:/games/chart"]), ["rpe-project"]);
  } finally {
    home.dispose();
  }
});

test("classified RPE PEZ files go straight to the native import task", async () => {
  let rpeFolderProbes = 0;
  let nativeImports = 0;
  const home = createHome({
    importFile: async () => {
      nativeImports += 1;
      return "native-pez-project";
    },
    classifyPaths: async () => [
      {
        path: "E:\\charts\\RPG.pez",
        kind: "chart",
        format: "rpe",
        entry: "E:\\charts\\RPG.pez",
        valid: true,
      },
    ],
    importRpePath: async () => {
      rpeFolderProbes += 1;
      throw new Error("folder probe must not run for a PEZ file");
    },
  });
  try {
    assert.deepEqual(await home.importPaths(["E:\\charts\\RPG.pez"]), ["native-pez-project"]);
    assert.equal(nativeImports, 1);
    assert.equal(rpeFolderProbes, 0);
  } finally {
    home.dispose();
  }
});

test("duplicate native drop paths are imported once", async () => {
  let imports = 0;
  const home = createHome({
    importFile: async () => {
      imports += 1;
      return "native-project";
    },
    classifyPaths: async () => [
      { path: "C:/chart.json", kind: "chart", format: "rpe", entry: "C:/chart.json", valid: true },
    ],
    importRpePath: async () => null,
  });
  try {
    assert.deepEqual(await home.importPaths(["C:/chart.json", "c:\\chart.json"]), [
      "native-project",
    ]);
    assert.equal(imports, 1);
  } finally {
    home.dispose();
  }
});
