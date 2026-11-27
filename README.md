# package.json & Lockfile Audit for VS Code

Inspect `package.json`, `pnpm-workspace.yaml`, `.npmrc` and `*.pkg.json` files in VS Code without running npm, pnpm, yarn or calling any cloud service. Large JavaScript and TypeScript manifests often hide `preinstall` or `postinstall` lifecycle scripts, wildcard `*` or `latest` version ranges, `git+http://` or unpinned git URLs, missing `engines` or `packageManager` pins, or plaintext `_authToken` values in `.npmrc`. This extension parses package manifests and registry configs locally in plain JavaScript with zero npm execution or network calls.

![package.json & Lockfile Audit showing scripts, dependencies, overrides, workspaces, exports and supply-chain security findings](images/screenshot.png)

## What it opens

- `package.json` and `*.pkg.json` manifests (`scripts`, `dependencies`, `devDependencies`, `peerDependencies`, `optionalDependencies`, `overrides`, `resolutions`, `workspaces` and `exports`).
- `pnpm-workspace.yaml` monorepo workspace definitions.
- `.npmrc` registry and authentication config files.
- Any matching file via the Command Palette or Explorer context menu (Open in package.json & Lockfile Audit).
- Nothing to install, no npm or Node subprocess started, no cloud or network calls.

## The free part

- Dependency explorer: lists `dependencies`, `devDependencies`, `peerDependencies`, `optionalDependencies` and `overrides` in one searchable table with line numbers and version specifiers.
- Scripts and entrypoints view: shows every npm script, `exports` subpath map, `bin` entry and workspace glob side by side.
- Static supply-chain findings: flags `preinstall`, `install` and `postinstall` lifecycle scripts, wildcard `*` or `latest` version ranges, `git+http://` or unpinned git URLs, missing `engines` or `packageManager`, and plaintext `_authToken` entries in `.npmrc`.

## The Pro tools, with 1 free try

Pro adds the audit, diff and export steps: generate a Markdown npm supply-chain and lifecycle-script audit for one file or a folder, compare two `package.json` files in Markdown, or export Markdown and CSV dependency and script inventories locally. Your first try of each Pro tool is free. Zovo Pro is USD 19 once, and the team licence is USD 59.

## Why not plain text

Reading a 300-line `package.json` or `.npmrc` in plain text makes it easy to overlook a `postinstall` hook, a `*` or `latest` range, an unpinned `git+http://` dependency, or a committed `_authToken`. A local inspector puts dependencies, scripts, exports and supply-chain findings on one screen.

## More tools by Zovo

See full docs and install options at [vscode.zovo.one/extensions/zovo-package-json-auditor/](https://vscode.zovo.one/extensions/zovo-package-json-auditor/), browse all Zovo VS Code extensions at [vscode.zovo.one](https://vscode.zovo.one/), or explore [Zovo Pro](https://vscode.zovo.one/pro/).
