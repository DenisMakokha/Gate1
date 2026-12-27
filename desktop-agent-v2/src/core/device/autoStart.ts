import { promises as fs } from 'fs';
import path from 'path';

// Starting the agent when the person signs in to the computer (04, section 3, the fifth screen;
// section 13). It is on by default, and the person can switch it off.

export type LoginItemApp = {
  setLoginItemSettings(settings: Record<string, unknown>): void;
};

export type AutoStartResult = { ok: true } | { ok: false; reason: string };

/** The entry a Linux desktop looks for in the autostart folder. */
export function autostartEntry(execPath: string, appName: string): string {
  // The desktop format escapes a double quote by doubling it inside the quoted Exec value
  const exec = execPath.replace(/"/g, '\\"');

  return [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${appName}`,
    'Comment=Gate 1 agent',
    `Exec="${exec}" --autostart`,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n');
}

/**
 * Switches start at login on or off for this system. Windows and macOS have a setting for it;
 * Linux is told by a file in the autostart folder.
 */
export async function applyStartAtLogin({
  app,
  platform,
  enabled,
  appName,
  execPath,
  autostartDir,
}: {
  app: LoginItemApp;
  platform: NodeJS.Platform;
  enabled: boolean;
  appName: string;
  execPath: string;
  autostartDir?: string;
}): Promise<AutoStartResult> {
  try {
    if (platform === 'win32') {
      // The executable and its argument are named, since the agent may be started before it is installed in the usual place
      app.setLoginItemSettings({ openAtLogin: enabled, openAsHidden: enabled, path: execPath, args: ['--autostart'] });

      return { ok: true };
    }

    if (platform === 'darwin') {
      // A packaged app is found by its own name; naming a path here would break the day it moves
      app.setLoginItemSettings({ openAtLogin: enabled, openAsHidden: enabled });

      return { ok: true };
    }

    if (platform === 'linux') {
      const dir = autostartDir ?? path.join(process.env.XDG_CONFIG_HOME ?? path.join(process.env.HOME ?? '', '.config'), 'autostart');
      const file = path.join(dir, 'gate1-agent.desktop');

      if (enabled) {
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(file, autostartEntry(execPath, appName), 'utf8');
      } else {
        await fs.rm(file, { force: true });
      }

      return { ok: true };
    }

    return { ok: false, reason: `Nothing knows how to start at login on ${platform}.` };
  } catch (error) {
    return { ok: false, reason: (error as Error)?.message ?? 'unknown' };
  }
}
