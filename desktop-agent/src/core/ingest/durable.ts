// Small files the agent must not lose or find half written: the open copy session, the
// reports still to be sent, the measured speed of a card. Written beside the file and
// renamed over it, so the file is either what was there or what is new.
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import { dirname } from 'path';

/** The new contents go beside the file and take its name once they are on the disk. */
export async function writeJson(file: string, value: unknown): Promise<void> {
  await fs.mkdir(dirname(file), { recursive: true });
  const beside = `${file}.${randomUUID()}.tmp`;
  const handle = await fs.open(beside, 'w');

  try {
    await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }

  await fs.rename(beside, file);
}

/** What the file holds, or the given value if there is none or it cannot be read. */
export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}
