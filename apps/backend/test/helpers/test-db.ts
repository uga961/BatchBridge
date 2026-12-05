import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface TempDbHandle {
  url: string;
  cleanup: () => void;
}

export function createTempDb(): TempDbHandle {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'batchbridge-test-'));
  const dbPath = path.join(dir, 'test.db');
  return {
    url: `file:${dbPath}`,
    cleanup: () => {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
