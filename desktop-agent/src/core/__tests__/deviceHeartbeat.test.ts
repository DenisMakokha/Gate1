import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeviceHeartbeat, HEARTBEAT_EVERY_MS, type HeartbeatReport } from '../device/heartbeat';

const REPORT: HeartbeatReport = { disk: { type: 'ssd', free_mb: 412000 }, counts: { copying: 1 } };

/** A server that answers only when told to */
function slowServer() {
  let answer: (value: { config_version?: number }) => void = () => undefined;
  const deps = {
    send: vi.fn(() => new Promise<{ config_version?: number }>((resolve) => { answer = resolve; })),
    report: vi.fn(async () => REPORT),
    heard: vi.fn(),
    log: vi.fn(),
  };
  return { deps, answer: (value: { config_version?: number }) => answer(value) };
}

function made(answer: HeartbeatReport | Error = { config_version: 1743011523 } as unknown as HeartbeatReport, everyMs = HEARTBEAT_EVERY_MS) {
  const deps = {
    send: vi.fn(async (_report: HeartbeatReport) => {
      if (answer instanceof Error) throw answer;
      return answer as unknown as { config_version?: number };
    }),
    report: vi.fn(async () => REPORT),
    heard: vi.fn(),
    log: vi.fn(),
    everyMs,
  };
  return { deps, heartbeat: new DeviceHeartbeat(deps) };
}

describe('one heartbeat', () => {
  it('sends the report as things are now, and passes the version of the answer on', async () => {
    const { deps, heartbeat } = made();

    await expect(heartbeat.beat()).resolves.toBe('sent');
    expect(deps.report).toHaveBeenCalledTimes(1);
    expect(deps.send).toHaveBeenCalledWith(REPORT);
    expect(deps.heard).toHaveBeenCalledWith(1743011523, { config_version: 1743011523 });
    expect(deps.log).not.toHaveBeenCalled();
  });

  it('an answer without a version is heard of as such', async () => {
    const { deps, heartbeat } = made({} as unknown as HeartbeatReport);

    await heartbeat.beat();
    expect(deps.heard).toHaveBeenCalledWith(undefined, {});
  });

  it('a server that could not be reached is named once for as long as it lasts', async () => {
    const { deps, heartbeat } = made(new Error('connect ECONNREFUSED'));

    await expect(heartbeat.beat()).resolves.toBe('failed');
    await expect(heartbeat.beat()).resolves.toBe('failed');
    expect(deps.heard).not.toHaveBeenCalled();
    expect(deps.log).toHaveBeenCalledTimes(1);
    expect(deps.log).toHaveBeenCalledWith('device.heartbeat_failed', { reason: 'connect ECONNREFUSED' });
  });

  it('is named again after a heartbeat went through', async () => {
    const { deps, heartbeat } = made(new Error('down'));

    await heartbeat.beat();
    (deps.send as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ config_version: 5 });
    await expect(heartbeat.beat()).resolves.toBe('sent');
    await expect(heartbeat.beat()).resolves.toBe('failed');

    expect(deps.log).toHaveBeenCalledTimes(2);
  });

  it('does not send again while one is on its way', async () => {
    const slow = slowServer();
    const heartbeat = new DeviceHeartbeat(slow.deps);

    const first = heartbeat.beat();
    const second = heartbeat.beat();
    await vi.waitFor(() => expect(slow.deps.send).toHaveBeenCalledTimes(1));
    slow.answer({ config_version: 1 });

    expect(await first).toBe('sent');
    expect(await second).toBe('sent');
    expect(slow.deps.send).toHaveBeenCalledTimes(1);
    expect(slow.deps.report).toHaveBeenCalledTimes(1);

    // And the one after it is a new one
    const third = heartbeat.beat();
    await vi.waitFor(() => expect(slow.deps.send).toHaveBeenCalledTimes(2));
    slow.answer({ config_version: 1 });
    expect(await third).toBe('sent');
  });
});

describe('the loop', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('sends one every thirty seconds, and nothing before', async () => {
    const { deps, heartbeat } = made();
    heartbeat.start();
    expect(heartbeat.running).toBe(true);

    await vi.advanceTimersByTimeAsync(HEARTBEAT_EVERY_MS - 1);
    expect(deps.send).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(deps.send).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(HEARTBEAT_EVERY_MS * 3);
    expect(deps.send).toHaveBeenCalledTimes(4);
    heartbeat.stop();
  });

  it('started twice is one loop', async () => {
    const { deps, heartbeat } = made();
    heartbeat.start();
    heartbeat.start();

    await vi.advanceTimersByTimeAsync(HEARTBEAT_EVERY_MS);
    expect(deps.send).toHaveBeenCalledTimes(1);
    heartbeat.stop();
  });

  it('stops, and can be started again', async () => {
    const { deps, heartbeat } = made(undefined as unknown as HeartbeatReport, 1000);
    heartbeat.start();
    heartbeat.stop();
    expect(heartbeat.running).toBe(false);

    await vi.advanceTimersByTimeAsync(5000);
    expect(deps.send).not.toHaveBeenCalled();

    heartbeat.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(deps.send).toHaveBeenCalledTimes(1);
    heartbeat.stop();
  });

  it('does not wait for an answer to keep the time: a slow server piles nothing up', async () => {
    const slow = slowServer();
    const heartbeat = new DeviceHeartbeat({ ...slow.deps, everyMs: 1000 });
    heartbeat.start();

    await vi.advanceTimersByTimeAsync(3500);
    expect(slow.deps.send).toHaveBeenCalledTimes(1);

    slow.answer({ config_version: 1 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(slow.deps.send).toHaveBeenCalledTimes(2);
    slow.answer({ config_version: 1 });
    await vi.advanceTimersByTimeAsync(0);
    heartbeat.stop();
  });
});
