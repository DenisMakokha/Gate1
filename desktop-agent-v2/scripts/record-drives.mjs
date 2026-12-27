#!/usr/bin/env node
// Records what a computer says of the drives and cards in it, exactly as the agent's
// readers ask (core/drives), so that a recording made on hardware can become a fixture
// of the tests (docs/upgrade/04-editor-agent.md, section 13; the hardware matrix, 2.7).
//
//   node scripts/record-drives.mjs                 → writes recorded/<system>-<time>.json
//   node scripts/record-drives.mjs --label SD-014  → the same, named for the card in the reader
//
// Run it on the machine, with the card in the reader. It asks the system only what the agent
// asks; it reads nothing on the card and writes nothing to it. With the agent built
// (npm run build:main), it also prints what the agent would make of the answer.
import { execFile } from 'child_process';
import { mkdir, writeFile } from 'fs/promises';
import { arch, platform, release } from 'os';
import { join } from 'path';
import { promisify } from 'util';

const here = new URL('.', import.meta.url).pathname;
const run = promisify(execFile);
const label = process.argv.includes('--label') ? process.argv[process.argv.indexOf('--label') + 1] : null;
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const host = { platform: platform(), release: release(), arch: arch(), node: process.version };

async function powershell(script) {
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

async function record() {
  if (platform() === 'darwin') {
    const { stdout: listText } = await run('sh', ['-c', 'diskutil list -plist external physical | plutil -convert json -o - -']);
    const list = JSON.parse(listText);
    const info = {};

    // Every mounted partition of the list, as the reader asks for each
    for (const disk of list.AllDisksAndPartitions ?? []) {
      for (const partition of [disk, ...(disk.Partitions ?? [])]) {
        if (!partition.MountPoint) continue;
        const { stdout } = await run('sh', ['-c', 'diskutil info -plist "$1" | plutil -convert json -o - -', 'sh', partition.DeviceIdentifier]);
        info[partition.DeviceIdentifier] = JSON.parse(stdout);
      }
    }

    return { list, info };
  }

  if (platform() === 'win32') {
    const { WINDOWS_DRIVES_SCRIPT } = await import(join(here, '..', 'dist', 'core', 'drives', 'windows.js'));
    const text = await powershell(WINDOWS_DRIVES_SCRIPT.join('\n'));

    return { answer: JSON.parse(text) };
  }

  const { LSBLK_ARGS } = await import(join(here, '..', 'dist', 'core', 'drives', 'linux.js'));
  const { stdout } = await run('lsblk', LSBLK_ARGS);

  return { answer: JSON.parse(stdout) };
}

const recording = {
  $recorded: true,
  $recordedAt: new Date().toISOString(),
  $host: host,
  ...(label ? { $card: label } : {}),
  ...(await record()),
};

const folder = join(here, '..', 'recorded');
const file = join(folder, `${platform()}-${label ?? 'drives'}-${stamp}.json`);

await mkdir(folder, { recursive: true });
await writeFile(file, `${JSON.stringify(recording, null, 2)}\n`);

console.log(`Recorded ${file}`);

// What the agent would make of it, when the agent is built
try {
  const { listDrives } = await import(join(here, '..', 'dist', 'core', 'drives', 'index.js'));
  const scripted = async (command, args) => {
    if (platform() === 'win32') return JSON.stringify(recording.answer);
    if (platform() === 'linux') return JSON.stringify(recording.answer);

    return args[0] === '-c' && args[1].startsWith('diskutil list') ? JSON.stringify(recording.list) : JSON.stringify(recording.info[args[2]] ?? {});
  };

  for (const drive of await listDrives({ platform: platform(), run: scripted })) {
    console.log(`  ${drive.mountPoint}  ${drive.label || '(no name)'}  ${drive.fileSystem}  ${drive.bus}  ${drive.removable ? 'removable' : 'fixed'}  ${drive.id}`);
  }
} catch {
  console.log('  (build the agent, npm run build:main, to see what it would make of this)');
}
