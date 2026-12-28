# Bundled Extensions

Each child directory would be one built-in Extension package. The folder name equals the manifest `id`, and the package is compiled into the application from this directory. The runtime and manifest contract live in `src/core/extensions/`. Extensions are code packages with an `entry`; scripts are a separate domain and do not belong in this folder.

```text
example.extension/
  manifest.json
  i18n.json
  index.js
```

## Manifest

`manifest.json` declares `kind`, `id`, `version`, `engines`, `capabilities`, `entry`, optional `i18n`, optional `assets`, optional `collaboration`, and the localized text. `assets` maps local names to package-relative media files; the sandbox reads them through `redux.extension.assets.url()` or `redux.extension.assets.read()`. `engines` accepts the legacy integer host major or a semver range string over the full host version (for example `">=1.0.0-a1 <2.0.0"`). The entry module provides a default definition and `activate(redux)`. Extension manifests do not embed scripts or script shortcuts.

The host validates the manifest and capability names. Catalog keys are bare; `extension.` and `extension::` prefixes are reserved, and category text is derived from the package owner and id. `author`, `license`, and provenance fields are metadata; they do not grant trust. `collaboration` is `local` by default. Use `chart` when the package's result is carried by normal chart transactions or room assets, and `shared-service` only when clients using the feature must install the same package. Room asset uploading never installs or executes Extension files.

## Official scripts

Shipped scripts no longer live inside an Extension package. Each one is its own folder under `src/assets/scripts/<id>/` with `script.json` and `i18n.json`; for example `mirror-y` ships its own default `A` shortcut and runs as a whole script from the script registry.

Extension packages a user installs or drops beside the application live in the host's `extensions/` roots and are not part of this tree; see [Extensions](../../../docs/extensions.md) for the full contract.
