#!/usr/bin/env node
// Writes the list the welcome page's installers page reads (deploy/nas/www/installers/index.html):
// beside the installers, manifest.json names the version, when they were built, and every file
// with its system, its processor type, its size and its hash, so that a copy can be checked.
//
//   node scripts/release-manifest.mjs <folder>                   → writes <folder>/manifest.json
//   node scripts/release-manifest.mjs <folder> --version 2.0.0   → the same, and refuses other versions
//   node scripts/release-manifest.mjs <folder> --built-at <time> → the same, with that time as the build's
//   node scripts/release-manifest.mjs <folder> --check           → checks the folder against its list
//   node scripts/release-manifest.mjs <folder> --print version|files → prints what the list says
//
// --require-all fails unless Windows, macOS and Linux each have an installer.
// docs/upgrade/04-editor-agent.md, section 13 (the agent's release, 2.8).
import { createHash } from 'crypto';
import { createReadStream } from 'fs';
import { readdir, readFile, stat, writeFile } from 'fs/promises';
import { join, resolve } from 'path';
import { realpathSync } from 'fs';
import { fileURLToPath } from 'url';

export const MANIFEST = 'manifest.json';
export const SYSTEMS = ['win', 'mac', 'linux'];
const ARCHES = ['x64', 'arm64', 'x86_64'];
const EXTENSIONS = ['dmg', 'zip'];

// What lies beside the installers and is not one: the list itself, what the release bundle
// adds, and what electron-builder writes for an updater (the agent has none)
const BESIDE = /^(manifest\.json|SHA256SUMS|SOURCE\.txt|README\.md|latest.*\.yml|\..*)$/;

// The names electron-builder gives the installers (package.json, "build"): the Windows setup, a
// disk image and a zip for macOS, an AppImage for Linux, each with its processor type
const INSTALLER = /^Gate 1 Agent-(Setup-)?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)-(x64|arm64|x86_64)\.(exe|dmg|zip|AppImage)$/;

// What a name says of a file, or why it cannot be an installer
export function describe(name) {
  const match = INSTALLER.exec(name);
  if (!match) return { error: 'is not named as an installer' };
  const [, setup, version, arch, extension] = match;
  const system = extension === 'exe' ? 'win' : extension === 'AppImage' ? 'linux' : 'mac';
  if (extension === 'exe' && !setup) return { error: 'is not named as the Windows installer ("Gate 1 Agent-Setup-<version>-x64.exe")' };
  if (extension !== 'exe' && setup) return { error: 'is named "Setup", which only the Windows installer is' };
  if (extension === 'exe' && arch !== 'x64') return { error: `is named for ${arch}, and there is no Windows installer for it` };
  if (extension === 'AppImage' && arch !== 'x86_64') return { error: `is named for ${arch}, and there is no Linux installer for it` };
  if (EXTENSIONS.includes(extension) && arch === 'x86_64') return { error: 'is named x86_64, where macOS installers are named x64 or arm64' };
  return { system, arch, version, extension };
}

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

const order = (a, b) =>
  SYSTEMS.indexOf(a.system) - SYSTEMS.indexOf(b.system) ||
  ARCHES.indexOf(a.arch) - ARCHES.indexOf(b.arch) ||
  EXTENSIONS.indexOf(a.extension) - EXTENSIONS.indexOf(b.extension);

const systemsMissing = (files) => SYSTEMS.filter((system) => !files.some((file) => file.system === system));

// Every installer in the folder, checked: one version, nothing that is not an installer
export async function list(folder) {
  const files = [];
  for (const name of (await readdir(folder)).sort()) {
    if (BESIDE.test(name)) continue;
    const file = join(folder, name);
    if (!(await stat(file)).isFile()) continue;
    const what = describe(name);
    if (what.error) throw new Error(`${name} ${what.error}.`);
    const info = await stat(file);
    files.push({ name, ...what, size: info.size, sha256: await sha256(file), modified: info.mtimeMs });
  }
  const versions = [...new Set(files.map((file) => file.version))].sort();
  if (versions.length > 1) throw new Error(`The installers are not of one version: ${versions.join(', ')}.`);
  return files.sort(order);
}

export async function writeManifest(folder, { version, builtAt, requireAll = false } = {}) {
  const files = await list(folder);
  if (files.length === 0) throw new Error(`No installer is in ${folder}.`);
  if (version && files[0].version !== version) throw new Error(`The installers are version ${files[0].version}, not ${version}.`);
  if (builtAt && Number.isNaN(Date.parse(builtAt))) throw new Error(`--built-at is not a time: ${builtAt}`);
  const missing = systemsMissing(files);
  if (requireAll && missing.length > 0) throw new Error(`No installer for ${missing.join(', ')}.`);
  const manifest = {
    version: files[0].version,
    // The time given (when the files were built, from the run that built them), or the newest of the files
    builtAtIso: new Date(builtAt ?? Math.max(...files.map((file) => file.modified))).toISOString(),
    files: files.map(({ name, system, arch, size, sha256: hash }) => ({ file: name, system, arch, size, sha256: hash })),
  };
  await writeFile(join(folder, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

// What is wrong with a folder and its list: a file missing, changed, or not listed; empty when all is well
export async function check(folder, { requireAll = false } = {}) {
  let manifest;
  try {
    manifest = JSON.parse(await readFile(join(folder, MANIFEST), 'utf8'));
  } catch {
    return [`${MANIFEST} is missing or not readable.`];
  }
  if (typeof manifest.version !== 'string' || !Array.isArray(manifest.files) || manifest.files.length === 0) return [`${MANIFEST} does not list any file.`];
  const problems = [];
  for (const entry of manifest.files) {
    const what = describe(entry.file);
    if (what.error) {
      problems.push(`${entry.file} ${what.error}.`);
      continue;
    }
    if (what.version !== manifest.version) problems.push(`${entry.file} is version ${what.version}; the list says ${manifest.version}.`);
    if (entry.system !== what.system || entry.arch !== what.arch) problems.push(`${entry.file} is listed as ${entry.system} ${entry.arch}; its name says ${what.system} ${what.arch}.`);
    try {
      const info = await stat(join(folder, entry.file));
      if (info.size !== entry.size) problems.push(`${entry.file} is ${info.size} bytes; the list says ${entry.size}.`);
      else if ((await sha256(join(folder, entry.file))) !== entry.sha256) problems.push(`${entry.file} is not the file the list names: its hash differs.`);
    } catch {
      problems.push(`${entry.file} is missing.`);
    }
  }
  const listed = new Set(manifest.files.map((entry) => entry.file));
  for (const name of (await readdir(folder)).sort()) {
    if (!BESIDE.test(name) && !listed.has(name)) problems.push(`${name} is in the folder and not in the list.`);
  }
  const missing = systemsMissing(manifest.files);
  if (requireAll && missing.length > 0) problems.push(`No installer for ${missing.join(', ')}.`);
  return problems;
}

// What the command line asks: the folder, and the options with the value each takes
export function parse(argv) {
  const options = { folder: undefined, version: undefined, builtAt: undefined, print: undefined, check: false, requireAll: false };
  const valueOf = { '--version': 'version', '--built-at': 'builtAt', '--print': 'print' };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    // An option with its value; one without it is not understood
    if (valueOf[arg]) {
      if (index + 1 >= argv.length) return null;
      options[valueOf[arg]] = argv[++index];
    } else if (arg === '--check') options.check = true;
    else if (arg === '--require-all') options.requireAll = true;
    else if (!arg.startsWith('--') && !options.folder) options.folder = arg;
    else return null;
  }
  // Checking and printing are each an end in themselves
  return options.folder && !(options.check && options.print) ? options : null;
}

async function main(argv) {
  const options = parse(argv);
  if (!options) {
    process.stderr.write('Usage: node scripts/release-manifest.mjs <folder> [--version <version>] [--built-at <time>] [--check | --print version|files] [--require-all]\n');
    return 2;
  }
  const { folder, check: asCheck, print, version, builtAt, requireAll } = options;
  if (asCheck) {
    const problems = await check(folder, { requireAll });
    for (const problem of problems) process.stderr.write(`${problem}\n`);
    return problems.length === 0 ? 0 : 1;
  }
  if (print) {
    const manifest = JSON.parse(await readFile(join(folder, MANIFEST), 'utf8'));
    if (print === 'version') process.stdout.write(`${manifest.version}\n`);
    else if (print === 'files') for (const entry of manifest.files) process.stdout.write(`${entry.file}\n`);
    else {
      process.stderr.write('--print is followed by version or files\n');
      return 2;
    }
    return 0;
  }
  const manifest = await writeManifest(folder, { version, builtAt, requireAll });
  for (const file of manifest.files) process.stdout.write(`${file.system} ${file.arch}  ${file.file}  ${file.size} bytes  ${file.sha256}\n`);
  process.stdout.write(`${MANIFEST}: version ${manifest.version}, built ${manifest.builtAtIso}\n`);
  return 0;
}

// Run as a command (not read as a module by its test or by another script)
const asCommand = process.argv[1] && (() => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (asCommand) {
  main(process.argv.slice(2)).then(
    (code) => { process.exit(code); },
    (error) => { process.stderr.write(`Error: ${error.message}\n`); process.exit(1); },
  );
}
