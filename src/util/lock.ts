/**
 * A file lock that keeps overlapping cron runs from writing the same export twice.
 *
 * `wx` gives us an atomic create-or-fail. A lock whose owning process is gone is treated
 * as stale and taken over, so a crashed run does not block the next scheduled one.
 */

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export class LockBusyError extends Error {
  constructor(
    readonly file: string,
    readonly holder: LockInfo,
  ) {
    super(`Lock ${file} is held by pid ${holder.pid} since ${holder.acquiredAt}`);
    this.name = 'LockBusyError';
  }
}

interface LockInfo {
  pid: number;
  acquiredAt: string;
  account: string;
}

export interface Lock {
  release(): Promise<void>;
}

/** Acquires `file`, throwing {@link LockBusyError} if another live process holds it. */
export async function acquireLock(file: string, account: string): Promise<Lock> {
  await mkdir(dirname(file), { recursive: true });
  const info: LockInfo = { pid: process.pid, acquiredAt: new Date().toISOString(), account };

  try {
    await writeFile(file, JSON.stringify(info), { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const existing = await readLock(file);
    if (existing && isAlive(existing.pid)) throw new LockBusyError(file, existing);
    // Stale lock from a crashed run — take it over.
    await writeFile(file, JSON.stringify(info));
  }

  return {
    async release() {
      await rm(file, { force: true });
    },
  };
}

async function readLock(file: string): Promise<LockInfo | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as LockInfo;
  } catch {
    return null;
  }
}

function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    // Signal 0 performs the permission and existence check without delivering a signal.
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
