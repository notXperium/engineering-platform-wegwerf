const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const smoke = process.argv.includes('--smoke-test') || process.env.SMOKE_TEST === '1';

app.whenReady().then(() => {
  const w = new BrowserWindow({ width: 480, height: 200 });
  w.loadFile('index.html');
  if (smoke) {
    w.webContents.once('did-finish-load', () => {
      const line = `SMOKE-OK electron=${process.versions.electron} platform=${process.platform} arch=${process.arch} window=loaded`;
      console.log(line);
      try {
        fs.appendFileSync(process.env.SMOKE_OUT || path.join(os.tmpdir(), 'platform-testbuild-smoke.txt'), line + '\n');
      } catch (e) { console.error(e); }
      setTimeout(() => app.exit(0), 2000);
    });
    // Sicherheitsnetz: falls das Fenster nie fertig laedt
    setTimeout(() => app.exit(3), 30000);
  }
});
app.on('window-all-closed', () => app.quit());
