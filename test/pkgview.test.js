'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  parsePackageFile,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildInventoryMarkdown,
  buildInventoryCsv,
} = require('../src/pkgview');
const { PkgViewModel } = require('../src/view');
const { editorHtml, csp } = require('../src/html');

const pkgPath = path.join(__dirname, '..', 'samples', 'package.json');
const npmrcPath = path.join(__dirname, '..', 'samples', '.npmrc');
const wsPath = path.join(__dirname, '..', 'samples', 'pnpm-workspace.yaml');
const pkgText = fs.readFileSync(pkgPath, 'utf8');
const npmrcText = fs.readFileSync(npmrcPath, 'utf8');
const wsText = fs.readFileSync(wsPath, 'utf8');

test('parsePackageFile parses scripts, dependencies, devDependencies, peerDependencies, overrides, workspaces and exports', () => {
  const p = parsePackageFile(pkgText, 'package.json');
  assert.equal(p.fileKind, 'package.json');
  assert.equal(p.pkgName, '@acme/web-checkout');
  assert.equal(p.pkgVersion, '2.4.1');
  assert.equal(p.scripts.length, 3);
  assert.equal(p.dependencies.length, 7);
  assert.equal(p.workspaceItems.length, 2);
  assert.equal(p.exportItems.length, 2);
});

test('static findings catch lifecycle scripts, wildcard/latest ranges, git+http URLs and missing engines/packageManager', () => {
  const p = parsePackageFile(pkgText, 'package.json');
  const rules = new Set(p.findings.map((f) => f.rule));
  assert.ok(rules.has('lifecycle-install-script'));
  assert.ok(rules.has('wildcard-dep-range'));
  assert.ok(rules.has('unpinned-git-dep'));
  assert.ok(rules.has('missing-engines-pm'));
});

test('.npmrc parser catches plaintext _authToken and masks value', () => {
  const p = parsePackageFile(npmrcText, '.npmrc');
  assert.equal(p.fileKind, '.npmrc');
  assert.ok(p.findings.some((f) => f.rule === 'plaintext-npmrc-token'));
  assert.ok(p.npmrcItems.some((item) => item.value.includes('***')));
});

test('pnpm-workspace.yaml parses workspace globs with zero findings', () => {
  const p = parsePackageFile(wsText, 'pnpm-workspace.yaml');
  assert.equal(p.fileKind, 'pnpm-workspace.yaml');
  assert.equal(p.workspaceItems.length, 3);
  assert.equal(p.findings.length, 0);
});

test('clean package.json with engines, packageManager and pinned deps produces zero findings', () => {
  const clean = JSON.stringify({
    name: 'clean-app',
    version: '1.0.0',
    engines: { node: '>=20.0.0' },
    packageManager: 'pnpm@9.12.0',
    scripts: { build: 'tsc', test: 'node --test' },
    dependencies: { express: '^4.21.0' },
  }, null, 2);
  const p = parsePackageFile(clean, 'package.json');
  assert.equal(p.findings.length, 0);
});

test('PkgViewModel filters by deps, scripts, structure, findings and text', () => {
  const p = parsePackageFile(pkgText, 'package.json');
  const vm = new PkgViewModel(p, 'package.json', pkgText.length);
  assert.equal(vm.totalCount(), p.rows.length);
  assert.equal(vm.setFilter({ kind: 'deps' }), 7);
  assert.equal(vm.setFilter({ kind: 'scripts' }), 3);
  assert.ok(vm.setFilter({ kind: 'structure' }) >= 4);
  assert.ok(vm.setFilter({ kind: 'findings' }) >= 4);
  assert.ok(vm.setFilter({ text: 'express' }) >= 1);
  const d = vm.detail(1);
  assert.ok(d && d.name && Array.isArray(d.attrs));
});

test('buildAuditMarkdown, buildDiffMarkdown, buildInventoryMarkdown and buildInventoryCsv produce valid output', () => {
  const left = parsePackageFile(pkgText, 'package.json');
  const right = parsePackageFile(JSON.stringify({ name: '@acme/web-checkout', version: '2.5.0', dependencies: { express: '^5.0.0' }, scripts: { build: 'tsc' } }), 'package.json');
  const audit = buildAuditMarkdown([{ fileName: 'package.json', parsed: left }]);
  assert.ok(audit.includes('# npm Supply-Chain & Lifecycle-Script Audit'));
  assert.ok(audit.includes('wildcard-dep-range'));

  const diff = buildDiffMarkdown('package.json', left, 'package.next.json', right);
  assert.ok(diff.includes('Dependency Changes'));
  assert.ok(diff.includes('Script Changes'));

  const md = buildInventoryMarkdown(left, 'package.json');
  assert.ok(md.includes('## Dependencies'));
  assert.ok(md.includes('express'));

  const csv = buildInventoryCsv(left);
  assert.ok(csv.startsWith('Category,Section,Name,Value,Status,Line\n'));
  assert.ok(csv.includes('express'));
});

test('editorHtml enforces strict CSP with nonce', () => {
  const c = csp('vscode-webview:', 'abc123');
  assert.ok(c.includes("default-src 'none'"));
  assert.ok(c.includes("script-src 'nonce-abc123'"));
  const html = editorHtml({ cspSource: 'vscode-webview:', script: 'v.js', styleUri: 'v.css', title: 'package.json', nonce: 'abc123' });
  assert.ok(html.includes('nonce="abc123"'));
  assert.ok(html.includes('zovoPkgview.getPro'));
});
