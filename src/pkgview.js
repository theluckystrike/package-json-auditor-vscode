'use strict';
// Offline parser, static supply-chain security analyzer, audit/diff Markdown builders and CSV exporter
// for package.json, pnpm-workspace.yaml, .npmrc and *.pkg.json files. Zero npm CLI or network calls.

const LIFECYCLE_SCRIPTS = new Set([
  'preinstall',
  'install',
  'postinstall',
  'preuninstall',
  'uninstall',
  'postuninstall',
]);

function findKeyLine(lines, key, startLine = 0) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`"${escaped}"\\s*:`);
  for (let i = startLine; i < lines.length; i += 1) {
    if (re.test(lines[i])) return i + 1;
  }
  return 1;
}

function isWildcardSpec(spec) {
  const s = String(spec || '').trim().toLowerCase();
  return s === '*' || s === 'latest' || s === 'next' || s === 'x' || s === '';
}

function isUnpinnedGitSpec(spec) {
  const s = String(spec || '').trim();
  if (/^git\+http:\/\//i.test(s)) return 'git+http';
  if (/^git:\/\//i.test(s)) return 'git-insecure';
  if (/^(git\+https?:\/\/|git\+ssh:\/\/|github:|gitlab:|bitbucket:)/i.test(s)) {
    const hashIdx = s.indexOf('#');
    if (hashIdx === -1) return 'unpinned-git';
    const ref = s.slice(hashIdx + 1).trim();
    if (!ref || /^(main|master|develop|dev|head)$/i.test(ref)) return 'unpinned-git';
  }
  return '';
}

function parsePackageFile(input, fileName = 'package.json') {
  const text = Buffer.isBuffer(input) ? input.toString('utf8') : String(input || '');
  const lines = text.split(/\r?\n/);
  const baseName = String(fileName || 'package.json').split(/[\\/]/).pop().toLowerCase();

  const rows = [];
  const dependencies = [];
  const scripts = [];
  const workspaceItems = [];
  const exportItems = [];
  const npmrcItems = [];
  const findings = [];
  let rowIndex = 0;

  function addRow(entry) {
    rowIndex += 1;
    const row = {
      index: rowIndex,
      line: entry.line,
      name: entry.name,
      kind: entry.kind,
      section: entry.section,
      signature: entry.signature,
      badge: entry.badge || '',
      risk: 'ok',
      errorCount: 0,
      warningCount: 0,
      findings: [],
      raw: entry.raw || '',
      attrs: entry.attrs || [],
    };
    rows.push(row);
    return row;
  }

  function addFinding(row, severity, category, rule, line, target, message) {
    const f = { severity, category, rule, line, target, message };
    findings.push(f);
    if (row) {
      row.findings.push(f);
      if (severity === 'error') row.errorCount += 1;
      else row.warningCount += 1;
      row.risk = row.errorCount > 0 ? 'error' : 'warning';
    }
  }

  let fileKind = 'package.json';
  let pkgName = '(unnamed)';
  let pkgVersion = '(none)';
  let packageManager = '(unspecified)';
  let enginesSummary = '(unspecified)';

  if (baseName === '.npmrc' || baseName.endsWith('.npmrc')) {
    fileKind = '.npmrc';
    pkgName = '.npmrc';
    for (let i = 0; i < lines.length; i += 1) {
      const raw = lines[i];
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
      const eq = trimmed.indexOf('=');
      if (eq < 1) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      const isSecretKey = /(_authToken|_auth|_password|password|token)$/i.test(key);
      const isEnvRef = /^\$\{[^}]+\}$/.test(val);
      const maskedVal = isSecretKey && !isEnvRef && val.length > 6 ? `${val.slice(0, 4)}***` : val;
      const item = { line: i + 1, key, value: maskedVal, raw };
      npmrcItems.push(item);
      const row = addRow({
        line: i + 1,
        name: key,
        kind: 'npmrc',
        section: '.npmrc',
        signature: maskedVal,
        badge: isSecretKey ? 'auth' : 'config',
        raw: isSecretKey && !isEnvRef ? `${key}=${maskedVal}` : raw,
        attrs: [
          { key: 'Setting', value: key },
          { key: 'Value', value: maskedVal },
        ],
      });
      if (isSecretKey && !isEnvRef && val) {
        addFinding(
          row,
          'error',
          'Credentials',
          'plaintext-npmrc-token',
          i + 1,
          key,
          `Plaintext auth credential in "${key}"; use an environment variable like \${NPM_TOKEN} instead.`,
        );
      }
      if (/^http:\/\//i.test(val) && /registry/i.test(key)) {
        addFinding(
          row,
          'warning',
          'Transport',
          'insecure-registry-url',
          i + 1,
          key,
          `Registry URL "${val}" uses plaintext http:// instead of https://.`,
        );
      }
    }
  } else if (baseName === 'pnpm-workspace.yaml' || baseName.endsWith('.yaml') || baseName.endsWith('.yml')) {
    fileKind = 'pnpm-workspace.yaml';
    pkgName = 'pnpm-workspace';
    let inPackages = false;
    for (let i = 0; i < lines.length; i += 1) {
      const raw = lines[i];
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      if (/^packages\s*:/i.test(trimmed)) {
        inPackages = true;
        continue;
      }
      if (inPackages && trimmed.startsWith('-')) {
        const glob = trimmed.replace(/^-\s*/, '').replace(/^['"]|['"]$/g, '').trim();
        if (glob) {
          workspaceItems.push({ line: i + 1, source: 'pnpm-workspace', pattern: glob });
          addRow({
            line: i + 1,
            name: glob,
            kind: 'workspace',
            section: 'packages',
            signature: 'pnpm workspace glob',
            badge: 'workspace',
            raw,
            attrs: [{ key: 'Workspace Glob', value: glob }],
          });
        }
      } else if (/^[a-zA-Z0-9_-]+\s*:/.test(trimmed)) {
        inPackages = false;
        const idx = trimmed.indexOf(':');
        const k = trimmed.slice(0, idx).trim();
        const v = trimmed.slice(idx + 1).trim();
        addRow({
          line: i + 1,
          name: k,
          kind: 'meta',
          section: 'pnpm-workspace',
          signature: v || '(section)',
          badge: 'config',
          raw,
          attrs: [{ key: 'Key', value: k }, { key: 'Value', value: v || '(block)' }],
        });
      }
    }
  } else {
    fileKind = 'package.json';
    let data;
    try {
      data = JSON.parse(text);
    } catch (err) {
      throw new Error(`Invalid JSON in ${fileName}: ${err.message}`);
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error(`Expected a JSON object at top level of ${fileName}.`);
    }

    pkgName = typeof data.name === 'string' && data.name.trim() ? data.name.trim() : '(unnamed)';
    pkgVersion = typeof data.version === 'string' && data.version.trim() ? data.version.trim() : '(none)';
    if (typeof data.packageManager === 'string' && data.packageManager.trim()) {
      packageManager = data.packageManager.trim();
    }
    if (data.engines && typeof data.engines === 'object' && Object.keys(data.engines).length) {
      enginesSummary = Object.entries(data.engines).map(([k, v]) => `${k} ${v}`).join(', ');
    }

    const metaRow = addRow({
      line: findKeyLine(lines, 'name'),
      name: `${pkgName}@${pkgVersion}`,
      kind: 'meta',
      section: 'package',
      signature: `engines: ${enginesSummary} | pm: ${packageManager}`,
      badge: data.private ? 'private' : 'public',
      raw: JSON.stringify({ name: data.name, version: data.version, private: data.private, type: data.type, engines: data.engines, packageManager: data.packageManager }, null, 2),
      attrs: [
        { key: 'Name', value: pkgName },
        { key: 'Version', value: pkgVersion },
        { key: 'Engines', value: enginesSummary },
        { key: 'Package Manager', value: packageManager },
        { key: 'Private', value: data.private ? 'true' : 'false' },
      ],
    });

    if (!data.engines && !data.packageManager) {
      addFinding(
        metaRow,
        'warning',
        'Reproducibility',
        'missing-engines-pm',
        metaRow.line,
        pkgName,
        'Neither "engines" nor "packageManager" is specified; pin Node and package manager versions for reproducible builds.',
      );
    }

    // Scripts
    if (data.scripts && typeof data.scripts === 'object') {
      const secStart = Math.max(0, findKeyLine(lines, 'scripts') - 1);
      for (const [name, cmd] of Object.entries(data.scripts)) {
        const line = findKeyLine(lines, name, secStart);
        const cmdStr = String(cmd || '');
        const isLifecycle = LIFECYCLE_SCRIPTS.has(name.toLowerCase());
        const item = { line, name, command: cmdStr, isLifecycle };
        scripts.push(item);
        const row = addRow({
          line,
          name,
          kind: 'script',
          section: 'scripts',
          signature: cmdStr,
          badge: isLifecycle ? 'lifecycle' : 'script',
          raw: `"${name}": ${JSON.stringify(cmdStr)}`,
          attrs: [
            { key: 'Script', value: name },
            { key: 'Command', value: cmdStr },
            { key: 'Lifecycle Hook', value: isLifecycle ? 'yes' : 'no' },
          ],
        });
        if (isLifecycle) {
          addFinding(
            row,
            'warning',
            'Supply Chain',
            'lifecycle-install-script',
            line,
            name,
            `Lifecycle script "${name}" runs automatically during package install; review "${cmdStr}" carefully.`,
          );
        }
      }
    }

    // Dependency groups
    const depSections = [
      ['dependencies', 'dep'],
      ['devDependencies', 'devDep'],
      ['peerDependencies', 'peerDep'],
      ['optionalDependencies', 'optDep'],
      ['overrides', 'override'],
      ['resolutions', 'override'],
    ];
    for (const [sec, kind] of depSections) {
      const group = data[sec];
      if (!group || typeof group !== 'object') continue;
      const secStart = Math.max(0, findKeyLine(lines, sec) - 1);
      for (const [depName, rawSpec] of Object.entries(group)) {
        const spec = typeof rawSpec === 'string' ? rawSpec : JSON.stringify(rawSpec);
        const line = findKeyLine(lines, depName, secStart);
        dependencies.push({ line, group: sec, name: depName, spec });
        const row = addRow({
          line,
          name: depName,
          kind,
          section: sec,
          signature: spec,
          badge: sec,
          raw: `"${depName}": ${JSON.stringify(rawSpec)}`,
          attrs: [
            { key: 'Package', value: depName },
            { key: 'Version / Spec', value: spec },
            { key: 'Group', value: sec },
          ],
        });

        if (typeof rawSpec === 'string') {
          if (isWildcardSpec(rawSpec)) {
            addFinding(
              row,
              'error',
              'Pinning',
              'wildcard-dep-range',
              line,
              depName,
              `Dependency "${depName}" uses unpinned range "${rawSpec}"; pin to a concrete semver range.`,
            );
          } else {
            const gitIssue = isUnpinnedGitSpec(rawSpec);
            if (gitIssue) {
              addFinding(
                row,
                'error',
                'Supply Chain',
                'unpinned-git-dep',
                line,
                depName,
                `Dependency "${depName}" uses ${gitIssue === 'git+http' ? 'insecure git+http:// URL' : 'unpinned git URL'} "${rawSpec}".`,
              );
            }
          }
        }
      }
    }

    // Workspaces
    const wsList = Array.isArray(data.workspaces)
      ? data.workspaces
      : (data.workspaces && Array.isArray(data.workspaces.packages) ? data.workspaces.packages : []);
    if (wsList.length) {
      const wsLine = findKeyLine(lines, 'workspaces');
      for (const pattern of wsList) {
        workspaceItems.push({ line: wsLine, source: 'package.json', pattern: String(pattern) });
        addRow({
          line: wsLine,
          name: String(pattern),
          kind: 'workspace',
          section: 'workspaces',
          signature: 'workspace glob',
          badge: 'workspace',
          raw: `"workspaces": ${JSON.stringify(pattern)}`,
          attrs: [{ key: 'Workspace Glob', value: String(pattern) }],
        });
      }
    }

    // Exports
    if (data.exports != null) {
      const exLine = findKeyLine(lines, 'exports');
      if (typeof data.exports === 'string') {
        exportItems.push({ line: exLine, subpath: '.', target: data.exports });
        addRow({
          line: exLine,
          name: '.',
          kind: 'export',
          section: 'exports',
          signature: data.exports,
          badge: 'export',
          raw: `"exports": ${JSON.stringify(data.exports)}`,
          attrs: [{ key: 'Subpath', value: '.' }, { key: 'Target', value: data.exports }],
        });
      } else if (typeof data.exports === 'object') {
        for (const [subpath, target] of Object.entries(data.exports)) {
          const val = typeof target === 'string' ? target : JSON.stringify(target);
          exportItems.push({ line: exLine, subpath, target: val });
          addRow({
            line: exLine,
            name: subpath,
            kind: 'export',
            section: 'exports',
            signature: val,
            badge: 'export',
            raw: `"${subpath}": ${JSON.stringify(target)}`,
            attrs: [{ key: 'Subpath', value: subpath }, { key: 'Target', value: val }],
          });
        }
      }
    }
  }

  const findingErrors = findings.filter((f) => f.severity === 'error').length;
  const findingWarnings = findings.filter((f) => f.severity === 'warning').length;

  return {
    fileName,
    fileKind,
    pkgName,
    pkgVersion,
    packageManager,
    enginesSummary,
    totalLines: lines.length,
    dependencies,
    scripts,
    workspaceItems,
    exportItems,
    npmrcItems,
    rows,
    findings,
    stats: {
      rowCount: rows.length,
      depCount: dependencies.length,
      scriptCount: scripts.length,
      workspaceCount: workspaceItems.length,
      exportCount: exportItems.length,
      findingErrors,
      findingWarnings,
    },
  };
}

function escMd(s) {
  return String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function csvCell(s) {
  const str = String(s == null ? '' : s);
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

function buildAuditMarkdown(entries) {
  const list = Array.isArray(entries) ? entries : [];
  let totalErrors = 0;
  let totalWarnings = 0;
  let totalDeps = 0;
  let totalScripts = 0;

  for (const e of list) {
    totalErrors += e.parsed.stats.findingErrors;
    totalWarnings += e.parsed.stats.findingWarnings;
    totalDeps += e.parsed.stats.depCount;
    totalScripts += e.parsed.stats.scriptCount;
  }

  const out = [
    '# npm Supply-Chain & Lifecycle-Script Audit',
    '',
    `- **Files audited:** ${list.length}`,
    `- **Dependencies & overrides:** ${totalDeps}`,
    `- **Scripts:** ${totalScripts}`,
    `- **Errors:** ${totalErrors}`,
    `- **Warnings:** ${totalWarnings}`,
    '',
  ];

  for (const e of list) {
    const p = e.parsed;
    out.push(`## ${e.fileName}`);
    out.push('');
    out.push(`- **Package:** \`${p.pkgName}\` (\`${p.pkgVersion}\`) · **Engines:** \`${p.enginesSummary}\` · **Package Manager:** \`${p.packageManager}\``);
    out.push(`- **Counts:** ${p.stats.depCount} dependencies, ${p.stats.scriptCount} scripts, ${p.stats.workspaceCount} workspaces, ${p.stats.exportCount} exports`);
    out.push('');
    if (!p.findings.length) {
      out.push('No static supply-chain or lifecycle-script findings.');
      out.push('');
    } else {
      out.push('| Severity | Category | Rule | Line | Target | Finding |');
      out.push('| --- | --- | --- | ---: | --- | --- |');
      for (const f of p.findings) {
        out.push(`| ${f.severity.toUpperCase()} | ${escMd(f.category)} | \`${escMd(f.rule)}\` | ${f.line} | \`${escMd(f.target)}\` | ${escMd(f.message)} |`);
      }
      out.push('');
    }
  }
  return out.join('\n');
}

function buildDiffMarkdown(leftName, left, rightName, right) {
  const out = [
    `# package.json Diff: ${leftName} vs ${rightName}`,
    '',
    '| Field | Baseline | Target |',
    '| --- | --- | --- |',
    `| Package | \`${escMd(left.pkgName)}\` | \`${escMd(right.pkgName)}\` |`,
    `| Version | \`${escMd(left.pkgVersion)}\` | \`${escMd(right.pkgVersion)}\` |`,
    `| Engines | \`${escMd(left.enginesSummary)}\` | \`${escMd(right.enginesSummary)}\` |`,
    `| Package Manager | \`${escMd(left.packageManager)}\` | \`${escMd(right.packageManager)}\` |`,
    `| Dependencies | ${left.stats.depCount} | ${right.stats.depCount} |`,
    `| Scripts | ${left.stats.scriptCount} | ${right.stats.scriptCount} |`,
    '',
  ];

  const lDeps = new Map(left.dependencies.map((d) => [`${d.group}:${d.name}`, d]));
  const rDeps = new Map(right.dependencies.map((d) => [`${d.group}:${d.name}`, d]));
  const allDepKeys = [...new Set([...lDeps.keys(), ...rDeps.keys()])].sort();

  const depChanges = [];
  for (const k of allDepKeys) {
    const a = lDeps.get(k);
    const b = rDeps.get(k);
    if (!a && b) depChanges.push(`| Added | ${escMd(b.group)} | \`${escMd(b.name)}\` | — | \`${escMd(b.spec)}\` |`);
    else if (a && !b) depChanges.push(`| Removed | ${escMd(a.group)} | \`${escMd(a.name)}\` | \`${escMd(a.spec)}\` | — |`);
    else if (a.spec !== b.spec) depChanges.push(`| Changed | ${escMd(a.group)} | \`${escMd(a.name)}\` | \`${escMd(a.spec)}\` | \`${escMd(b.spec)}\` |`);
  }

  out.push('## Dependency Changes');
  out.push('');
  if (!depChanges.length) {
    out.push('No dependency changes.');
  } else {
    out.push('| Change | Group | Package | Baseline | Target |');
    out.push('| --- | --- | --- | --- | --- |');
    out.push(...depChanges);
  }
  out.push('');

  const lScripts = new Map(left.scripts.map((s) => [s.name, s.command]));
  const rScripts = new Map(right.scripts.map((s) => [s.name, s.command]));
  const allScripts = [...new Set([...lScripts.keys(), ...rScripts.keys()])].sort();
  const scriptChanges = [];
  for (const name of allScripts) {
    const a = lScripts.get(name);
    const b = rScripts.get(name);
    if (a !== b) scriptChanges.push(`| \`${escMd(name)}\` | \`${escMd(a || '(none)')}\` | \`${escMd(b || '(none)')}\` |`);
  }

  out.push('## Script Changes');
  out.push('');
  if (!scriptChanges.length) {
    out.push('No script changes.');
  } else {
    out.push('| Script | Baseline | Target |');
    out.push('| --- | --- | --- |');
    out.push(...scriptChanges);
  }
  out.push('');
  return out.join('\n');
}

function buildInventoryMarkdown(parsed, fileName) {
  const out = [
    `# Dependency & Script Inventory: ${fileName}`,
    '',
    `- **Package:** \`${parsed.pkgName}\` (\`${parsed.pkgVersion}\`)`,
    `- **Engines:** \`${parsed.enginesSummary}\``,
    `- **Package Manager:** \`${parsed.packageManager}\``,
    `- **Dependencies:** ${parsed.stats.depCount}`,
    `- **Scripts:** ${parsed.stats.scriptCount}`,
    '',
    '## Dependencies',
    '',
  ];
  if (!parsed.dependencies.length) {
    out.push('No dependencies declared.');
  } else {
    out.push('| Line | Group | Package | Specifier |');
    out.push('| ---: | --- | --- | --- |');
    for (const d of parsed.dependencies) {
      out.push(`| ${d.line} | ${escMd(d.group)} | \`${escMd(d.name)}\` | \`${escMd(d.spec)}\` |`);
    }
  }
  out.push('');
  if (parsed.scripts.length) {
    out.push('## Scripts', '', '| Line | Script | Command | Lifecycle |', '| ---: | --- | --- | --- |');
    for (const s of parsed.scripts) {
      out.push(`| ${s.line} | \`${escMd(s.name)}\` | \`${escMd(s.command)}\` | ${s.isLifecycle ? 'yes' : 'no'} |`);
    }
    out.push('');
  }
  return out.join('\n');
}

function buildInventoryCsv(parsed) {
  const lines = ['Category,Section,Name,Value,Status,Line'];
  for (const r of parsed.rows) {
    lines.push([
      csvCell(r.kind),
      csvCell(r.section),
      csvCell(r.name),
      csvCell(r.signature),
      csvCell(r.risk),
      csvCell(r.line),
    ].join(','));
  }
  return `${lines.join('\n')}\n`;
}

module.exports = {
  parsePackageFile,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildInventoryMarkdown,
  buildInventoryCsv,
};
