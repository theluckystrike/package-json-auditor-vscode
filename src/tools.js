'use strict';
// Pro tools for package.json & Lockfile Audit:
//   1. auditSupplyChain: Offline Markdown npm supply-chain and lifecycle-script audit.
//   2. diffPackages: Compare two package.json files in Markdown.
//   3. exportDepReport: Non-destructive Markdown and CSV dependency and script inventory export.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const {
  parsePackageFile,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildInventoryCsv,
  buildInventoryMarkdown,
} = require('./pkgview');

const MATCH_RE = /^(package\.json|pnpm-workspace\.yaml|\.npmrc|.*\.pkg\.json)$/i;

function uniquePath(targetPath) {
  if (!fs.existsSync(targetPath)) return targetPath;
  const dir = path.dirname(targetPath);
  const ext = path.extname(targetPath);
  const base = path.basename(targetPath, ext);
  for (let i = 1; i < 10000; i += 1) {
    const cand = path.join(dir, `${base}-${i}${ext}`);
    if (!fs.existsSync(cand)) return cand;
  }
  return path.join(dir, `${base}-${Date.now()}${ext}`);
}

async function resolveTargetUri(uri, provider, openLabel = 'Select package.json, pnpm-workspace.yaml or .npmrc file') {
  if (uri && uri.scheme) return uri;
  if (provider && provider.active && provider.active.uri) return provider.active.uri;
  const ed = vscode.window.activeTextEditor;
  if (ed && ed.document && MATCH_RE.test(path.basename(ed.document.uri.fsPath || ed.document.uri.path))) {
    return ed.document.uri;
  }
  const picked = await vscode.window.showOpenDialog({
    canSelectMany: false,
    filters: { 'Package Manifests': ['json', 'yaml', 'yml'] },
    openLabel,
  });
  return picked && picked[0] ? picked[0] : null;
}

function listPkgFilesInDir(dirPath, maxDepth = 4) {
  const out = [];
  function walk(dir, depth) {
    if (depth > maxDepth) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name === '.git' || e.name === 'dist' || e.name === 'build') continue;
      const full = path.join(dir, e.name);
      if (e.isFile() && MATCH_RE.test(e.name)) out.push(full);
      else if (e.isDirectory() && depth < maxDepth) walk(full, depth + 1);
    }
  }
  walk(dirPath, 0);
  return out.sort();
}

function createTools({ provider, pro, reach }) {
  async function auditSupplyChain(uri, opts = {}) {
    if (!(await pro.allowed('auditSupplyChain', opts))) return undefined;
    const target = await resolveTargetUri(uri, provider);
    if (!target) return undefined;

    const targetPath = target.fsPath;
    const isDir = target.scheme === 'file' && fs.existsSync(targetPath) && fs.statSync(targetPath).isDirectory();
    const files = isDir ? listPkgFilesInDir(targetPath) : [targetPath];
    if (!files.length) {
      vscode.window.showInformationMessage('No matching package.json, pnpm-workspace.yaml or .npmrc files were found in this folder.');
      return undefined;
    }

    const entries = [];
    for (const f of files) {
      const buf = f === targetPath && target.scheme !== 'file'
        ? Buffer.from(await vscode.workspace.fs.readFile(target))
        : fs.readFileSync(f);
      const label = isDir ? path.relative(targetPath, f) : path.basename(f);
      entries.push({ fileName: label, parsed: parsePackageFile(buf, label) });
    }
    const md = buildAuditMarkdown(entries);
    const doc = await vscode.workspace.openTextDocument({ content: md, language: 'markdown' });
    await vscode.window.showTextDocument(doc, { preview: false });
    await pro.produced('auditSupplyChain');
    if (reach) reach.refresh();
    return { files: files.length, markdown: md };
  }

  async function diffPackages(uri, opts = {}) {
    if (!(await pro.allowed('diffPackages', opts))) return undefined;
    const left = await resolveTargetUri(uri, provider, 'Select baseline package.json file');
    if (!left) return undefined;

    let right = opts.compareUri || null;
    if (!right) {
      const picked = await vscode.window.showOpenDialog({
        canSelectMany: false,
        filters: { 'Package JSON': ['json'] },
        openLabel: 'Select second package.json file to compare',
      });
      right = picked && picked[0] ? picked[0] : null;
    }
    if (!right) return undefined;

    const leftBuf = Buffer.from(await vscode.workspace.fs.readFile(left));
    const rightBuf = Buffer.from(await vscode.workspace.fs.readFile(right));
    const leftName = path.basename(left.fsPath || left.path);
    const rightName = path.basename(right.fsPath || right.path);
    const md = buildDiffMarkdown(
      leftName,
      parsePackageFile(leftBuf, leftName),
      rightName,
      parsePackageFile(rightBuf, rightName),
    );
    const doc = await vscode.workspace.openTextDocument({ content: md, language: 'markdown' });
    await vscode.window.showTextDocument(doc, { preview: false });
    await pro.produced('diffPackages');
    if (reach) reach.refresh();
    return { markdown: md };
  }

  async function exportDepReport(uri, opts = {}) {
    if (!(await pro.allowed('exportDepReport', opts))) return undefined;
    const target = await resolveTargetUri(uri, provider);
    if (!target) return undefined;

    const targetPath = target.fsPath;
    const bytes = await vscode.workspace.fs.readFile(target);
    const baseName = path.basename(targetPath);
    const parsed = parsePackageFile(Buffer.from(bytes), baseName);
    const stemRaw = baseName.replace(/[^a-zA-Z0-9._-]+/g, '_') || 'package';
    const defaultOut = uniquePath(path.join(path.dirname(targetPath), `${stemRaw}.deps.csv`));
    const saveUri = opts.outPath
      ? vscode.Uri.file(uniquePath(opts.outPath))
      : await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.file(defaultOut),
        filters: { 'CSV Dependency Report': ['csv'] },
        saveLabel: 'Save Markdown and CSV dependency report',
      });
    if (!saveUri) return undefined;

    const csvPath = uniquePath(saveUri.fsPath);
    const dir = path.dirname(csvPath);
    const stem = path.basename(csvPath, '.csv').replace(/\.deps$/i, '');
    const mdPath = uniquePath(path.join(dir, `${stem}.deps.md`));

    fs.writeFileSync(csvPath, buildInventoryCsv(parsed), 'utf8');
    fs.writeFileSync(mdPath, buildInventoryMarkdown(parsed, baseName), 'utf8');

    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(mdPath));
    await vscode.window.showTextDocument(doc, { preview: false });
    await pro.produced('exportDepReport');
    if (reach) reach.refresh();
    return { files: [csvPath, mdPath], entries: parsed.stats.rowCount };
  }

  return { auditSupplyChain, diffPackages, exportDepReport };
}

module.exports = { createTools, uniquePath, listPkgFilesInDir };
