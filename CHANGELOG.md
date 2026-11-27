# Changelog

## 0.1.0

- First release: `package.json`, `pnpm-workspace.yaml`, `.npmrc` and `*.pkg.json` files in a read-only offline inspector, parsed locally in plain JavaScript with zero npm execution and zero cloud calls.
- Scripts, `dependencies`, `devDependencies`, `peerDependencies`, `overrides`, `workspaces`, `exports` and `.npmrc` explorer, plus static supply-chain security findings (`preinstall`/`postinstall`/`install` lifecycle scripts, wildcard `*`/`latest` ranges, `git+http://` or unpinned git URLs, missing `engines`/`packageManager`, plaintext `_authToken` in `.npmrc`).
- Zovo Pro tools with 1 free try each: Markdown npm supply-chain and lifecycle-script audit, two-file `package.json` diff, and Markdown plus CSV dependency and script inventory export. Get Zovo Pro first shows what Pro includes and the tries left, in an editor tab.
