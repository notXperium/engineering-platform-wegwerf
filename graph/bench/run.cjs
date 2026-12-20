// Starts Electron with the benchmark. On Linux without a display it wraps the call in xvfb-run.
'use strict';
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const electron = require('electron'); // path to the binary
const root = path.resolve(__dirname, '..');
const args = [root, ...process.argv.slice(2)];
let cmd = electron; let cmdArgs = args;
if (process.platform === 'linux') {
  cmdArgs = ['--no-sandbox', ...args];
  if (!process.env.DISPLAY) { cmd = 'xvfb-run'; cmdArgs = ['-a', '-s', '-screen 0 1920x1200x24', electron, ...cmdArgs]; }
}
const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit', env: { ...process.env, ELECTRON_ENABLE_LOGGING: '0' } });
process.exit(r.status ?? 1);
