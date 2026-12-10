import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const ROOT_DIR = process.cwd();
const MONGO_DATA_DIR = path.join(ROOT_DIR, '.mongodb-data');
const MONGOD_EXE =
  process.env.MONGOD_PATH || 'C:\\Program Files\\MongoDB\\Server\\8.0\\bin\\mongod.exe';

function isPortOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const sock = new net.Socket();
    sock.setTimeout(800);
    sock.once('connect', () => {
      sock.destroy();
      resolve(true);
    });
    sock.once('error', () => {
      sock.destroy();
      resolve(false);
    });
    sock.once('timeout', () => {
      sock.destroy();
      resolve(false);
    });
    sock.connect(port, host);
  });
}

async function waitForPort(port, label, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await isPortOpen(port)) return true;
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error(`Timed out waiting for ${label} on port ${port}`);
}

const children = [];

function shutdown() {
  for (const proc of children) {
    try {
      proc.kill();
    } catch {}
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

async function main() {
  console.log('[Timetable Launcher] Booting SmartAttend Intelligent Timetable backend services...');

  // 1. MongoDB on :27017
  if (await isPortOpen(27017)) {
    console.log('[MongoDB] Already listening on 127.0.0.1:27017');
  } else if (fs.existsSync(MONGOD_EXE)) {
    fs.mkdirSync(MONGO_DATA_DIR, { recursive: true });
    console.log(`[MongoDB] Starting mongod on 127.0.0.1:27017 (dbpath: ${MONGO_DATA_DIR})`);
    const mongo = spawn(
      MONGOD_EXE,
      ['--dbpath', MONGO_DATA_DIR, '--port', '27017', '--bind_ip', '127.0.0.1'],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    mongo.stderr.on('data', (d) => process.stderr.write(`[MongoDB ERR] ${d}`));
    children.push(mongo);
    await waitForPort(27017, 'MongoDB');
    console.log('[MongoDB] Ready on 127.0.0.1:27017');
  } else {
    console.warn(`[MongoDB] mongod.exe not found at ${MONGOD_EXE}. Ensure MONGO_URI is reachable.`);
  }

  // 2. Python FastAPI OR-Tools CP-SAT Engine on :8001
  if (await isPortOpen(8001)) {
    console.log('[CP-SAT Engine] Already listening on 127.0.0.1:8001');
  } else {
    console.log('[CP-SAT Engine] Starting FastAPI + OR-Tools on 127.0.0.1:8001');
    const py = spawn(
      'python',
      ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8001'],
      { cwd: path.join(ROOT_DIR, 'timetable-engine'), stdio: 'inherit' }
    );
    children.push(py);
    await waitForPort(8001, 'CP-SAT Engine');
    console.log('[CP-SAT Engine] Ready on 127.0.0.1:8001');
  }

  // 3. Node.js Express Timetable API on :5001
  if (await isPortOpen(5001)) {
    console.log('[Express API] Already listening on 127.0.0.1:5001');
  } else {
    console.log('[Express API] Starting Node.js Express API on 127.0.0.1:5001');
    const nodeApi = spawn('node', ['src/index.js'], {
      cwd: path.join(ROOT_DIR, 'server'),
      stdio: 'inherit',
    });
    children.push(nodeApi);
    await waitForPort(5001, 'Express API');
    console.log('[Express API] Ready on 127.0.0.1:5001');
  }

  console.log('[Timetable Launcher] All services live: MongoDB (:27017), CP-SAT (:8001), Express (:5001).');
}

main().catch((err) => {
  console.error('[Timetable Launcher] Startup error:', err.message);
  shutdown();
});
