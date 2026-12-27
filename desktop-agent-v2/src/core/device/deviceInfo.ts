import os from 'os';

// What this computer is, as the server is told (03, section 2).

export type Platform = 'windows' | 'macos' | 'linux';

export function platformName(platform: NodeJS.Platform = os.platform()): Platform {
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'macos';

  return 'linux';
}

/** The computer's name as the person knows it. */
export function computerName(): string {
  return os.hostname() || 'This computer';
}

/**
 * The system's version in a few characters: "Windows 10.0.22631", "Linux 6.8.0". On macOS the
 * kernel's version is not the one people know, so the product version is asked for separately
 * (`sw_vers -productVersion`) and named when it is at hand: "macOS 26.5.2".
 */
export function systemVersion(platform: NodeJS.Platform = os.platform(), release: string = os.release(), productVersion?: string | null): string {
  if (platform === 'win32') return `Windows ${release}`;
  if (platform === 'darwin') return productVersion ? `macOS ${productVersion}` : `Darwin ${release}`;

  return `Linux ${release}`;
}
