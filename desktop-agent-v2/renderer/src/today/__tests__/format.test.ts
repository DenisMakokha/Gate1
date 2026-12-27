import { describe, expect, it } from 'vitest';
import { cameraNumberIn } from '../types';
import { fileName, formatBytes, formatDuration, formatRate, timeLeft } from '../format';

describe('sizes and times as a person reads them', () => {
  it('says a size with just the precision a person needs', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(98_304)).toBe('96 KB');
    expect(formatBytes(851_968)).toBe('832 KB');
    expect(formatBytes(1_048_576)).toBe('1.0 MB');
    expect(formatBytes(90_177_536)).toBe('86 MB');
    expect(formatBytes(4_294_967_296)).toBe('4.00 GB');
    expect(formatBytes(4_831_838_208)).toBe('4.50 GB');
    expect(formatBytes(62_616_964_910)).toBe('58.3 GB');
    expect(formatBytes(Number.NaN)).toBe('0 B');
  });

  it('says a rate and a time, or nothing where there is nothing to go by', () => {
    expect(formatRate(90_177_536)).toBe('86 MB');
    expect(formatRate(0)).toBeNull();
    expect(formatRate(null)).toBeNull();
    expect(formatDuration(12)).toBe('under a minute');
    expect(formatDuration(95)).toBe('about 2 minutes');
    expect(formatDuration(60)).toBe('about 1 minute');
    expect(formatDuration(600)).toBe('about 10 minutes');
    expect(formatDuration(4_200)).toBe('about 1 hour 10 min');
    expect(formatDuration(7_200)).toBe('about 2 hours');
    expect(formatDuration(null)).toBeNull();
  });

  it('says what is left from the rate measured so far', () => {
    expect(timeLeft(10, 110, 10)).toBe(10);
    expect(timeLeft(110, 110, 10)).toBeNull();
    expect(timeLeft(10, 110, null)).toBeNull();
    expect(timeLeft(10, 110, 0)).toBeNull();
  });

  it('reads a camera number from the end of a card name, and the name of a file from its path', () => {
    expect(cameraNumberIn('SD-014')).toBe(14);
    expect(cameraNumberIn('CAM 7')).toBe(7);
    expect(cameraNumberIn('MAIN')).toBeNull();
    expect(cameraNumberIn('')).toBeNull();
    expect(fileName('DCIM/100MEDIA/FILE0001.MP4')).toBe('FILE0001.MP4');
    expect(fileName('A.MP4')).toBe('A.MP4');
  });
});
