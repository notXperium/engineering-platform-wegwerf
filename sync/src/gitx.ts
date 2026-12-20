// Dünne Hülle um dugite: jeder Git-Aufruf läuft mit einer von der „App“ kontrollierten Umgebung.
//
//  - eigene globale Git-Konfiguration (GIT_CONFIG_GLOBAL), die Konfiguration des Nutzers wird nie gelesen
//  - unter Linux/macOS keine Systemkonfiguration (dugite bindet dort sonst /etc/gitconfig ein)
//  - LFS-Inhalte werden nie nebenbei geladen (GIT_LFS_SKIP_SMUDGE=1), außer ein Aufruf verlangt es
//  - Anmeldung nur über die Umgebung des Kindprozesses, nie über Dateien der Arbeitskopie
//  - jeder Aufruf wird protokolliert (ohne Geheimnisse)
import { createWriteStream } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { exec, resolveEmbeddedGitDir, resolveGitBinary, spawn } from 'dugite';

export type AuthMethod = 'none' | 'extraheader' | 'helper' | 'askpass';

export interface Auth {
  method: AuthMethod;
  /** z. B. https://github.com/ – nur für diese Adresse wird das Token mitgeschickt */
  urlPrefix: string;
  username: string;
  token: string;
}

export interface GitResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  ms: number;
}

export interface RunOptions {
  env?: Record<string, string | undefined>;
  stdin?: string | Buffer;
  /** erlaubte Rückgabewerte; alles andere wirft GitFailed. Standard: [0] */
  ok?: number[];
  /** true: LFS darf Inhalte laden (GIT_LFS_SKIP_SMUDGE=0) */
  smudge?: boolean;
  /** true: Pfadangaben wörtlich nehmen (keine Muster) */
  literal?: boolean;
  /** Anmeldung für diesen Aufruf übersteuern (z. B. Gegenprobe ohne Token) */
  auth?: Auth | null;
  /** Aufruf nicht ins Rezept-Protokoll aufnehmen (Prüfbefehle) */
  quiet?: boolean;
}

export interface CommandRecord {
  cmd: string;
  cwd: string;
  exitCode: number;
  ms: number;
  env: string[];
}

export class GitFailed extends Error {
  readonly result: GitResult;
  readonly args: string[];
  constructor(args: string[], result: GitResult, redact: (s: string) => string) {
    super(`git ${redact(args.join(' '))} → ${result.exitCode}\n${redact(result.stderr.trim() || result.stdout.trim())}`);
    this.result = result;
    this.args = args;
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function quoteArg(a: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(a) ? a : `"${a.replace(/(["\\$`])/g, '\\$1')}"`;
}

export interface GitOptions {
  /** Ordner der App für Konfiguration und Hilfsdateien – außerhalb jeder Arbeitskopie */
  appDir: string;
  auth?: Auth;
  userName?: string;
  userEmail?: string;
}

export class Git {
  readonly appDir: string;
  readonly globalConfig: string;
  readonly askpassScript: string;
  auth: Auth | undefined;
  /** vollständiges Protokoll aller Aufrufe */
  readonly log: CommandRecord[] = [];
  /** Namen der Wurzelordner → Kürzel fürs Protokoll */
  private readonly labels = new Map<string, string>();
  private secrets: string[] = [];
  /** Umgebungsvariablen, die für jeden Aufruf zusätzlich gelten (z. B. „Netz weg“) */
  overrideEnv: Record<string, string | undefined> = {};
  /** Zusätzliche Konfiguration für jeden Aufruf, über GIT_CONFIG_COUNT (z. B. insteadOf für „Netz weg“) */
  overrideConfig: Array<[string, string]> = [];
  count429 = 0;

  constructor(opts: GitOptions) {
    this.appDir = opts.appDir;
    this.globalConfig = path.join(opts.appDir, 'gitconfig');
    this.askpassScript = path.join(opts.appDir, 'askpass.sh');
    this.auth = opts.auth;
    if (opts.auth) this.addSecret(opts.auth.token);
  }

  addSecret(token: string): void {
    if (!token) return;
    this.secrets.push(token, Buffer.from(`x-access-token:${token}`).toString('base64'));
  }

  redact = (s: string): string => {
    let out = s;
    for (const secret of this.secrets) out = out.split(secret).join('***');
    return out;
  };

  label(dir: string, name: string): void {
    this.labels.set(dir, name);
  }

  private short(dir: string): string {
    let best: [string, string] | undefined;
    for (const [d, name] of this.labels) {
      if ((dir === d || dir.startsWith(d + path.sep)) && (!best || d.length > best[0].length)) best = [d, name];
    }
    if (!best) return dir;
    return best[1] + dir.slice(best[0].length).split(path.sep).join('/');
  }

  /** Schreibt die Konfiguration der App. Enthält nie ein Geheimnis. */
  async setup(userName = 'Sync-Versuch', userEmail = 'sync-versuch@example.invalid'): Promise<void> {
    await fs.mkdir(this.appDir, { recursive: true });
    const lines = [
      '# Von der App geschrieben. Die Git-Konfiguration des Nutzers wird nicht gelesen.',
      '[user]',
      `\tname = ${userName}`,
      `\temail = ${userEmail}`,
      '[init]',
      '\tdefaultBranch = main',
      '[core]',
      '\tautocrlf = false',
      '\tlongpaths = true',
      '\tquotepath = false',
      '\tprecomposeunicode = true',
      '\tfsmonitor = false',
      '[filter "lfs"]',
      '\tclean = git-lfs clean -- %f',
      '\tsmudge = git-lfs smudge -- %f',
      '\tprocess = git-lfs filter-process',
      '\trequired = true',
      '[credential]',
      '\thelper =',
      '[commit]',
      '\tgpgsign = false',
      '[tag]',
      '\tgpgsign = false',
      '[gc]',
      '\tauto = 0',
      '[maintenance]',
      '\tauto = false',
      '[merge]',
      '\trenames = false',
      '[diff]',
      '\trenames = false',
      '[pull]',
      '\tff = only',
      '[advice]',
      '\tdetachedHead = false',
      '[protocol "file"]',
      '\tallow = always',
      '',
    ];
    if (process.env.SPIKE_LFS_CONCURRENCY) lines.push('[lfs]', `\tconcurrenttransfers = ${Number(process.env.SPIKE_LFS_CONCURRENCY)}`, '');
    await fs.writeFile(this.globalConfig, lines.join('\n'));
    // Hilfsskript für die Variante GIT_ASKPASS: gibt Werte aus der Umgebung aus, enthält selbst kein Geheimnis.
    await fs.writeFile(
      this.askpassScript,
      ['#!/bin/sh', 'case "$1" in', '  Username*) printf \'%s\\n\' "$SPIKE_GIT_USERNAME" ;;', '  *) printf \'%s\\n\' "$SPIKE_GIT_PASSWORD" ;;', 'esac', ''].join('\n'),
      { mode: 0o755 },
    );
  }

  private authEnv(auth: Auth | null | undefined): { env: Record<string, string | undefined>; config: Array<[string, string]> } {
    if (!auth || auth.method === 'none') return { env: {}, config: [] };
    const prefix = auth.urlPrefix;
    switch (auth.method) {
      case 'extraheader': {
        const basic = Buffer.from(`${auth.username}:${auth.token}`).toString('base64');
        return { env: {}, config: [[`http.${prefix}.extraheader`, `AUTHORIZATION: basic ${basic}`]] };
      }
      case 'helper':
        return {
          env: { SPIKE_GIT_USERNAME: auth.username, SPIKE_GIT_PASSWORD: auth.token },
          config: [
            ['credential.helper', ''],
            [
              `credential.${prefix.replace(/\/$/, '')}.helper`,
              '!f() { test "$1" = get && printf \'username=%s\\npassword=%s\\n\' "$SPIKE_GIT_USERNAME" "$SPIKE_GIT_PASSWORD"; }; f',
            ],
          ],
        };
      case 'askpass':
        return {
          env: { GIT_ASKPASS: this.askpassScript, SPIKE_GIT_USERNAME: auth.username, SPIKE_GIT_PASSWORD: auth.token },
          config: [],
        };
    }
  }

  /** Umgebung für einen Aufruf. dugite legt process.env darunter; `undefined` entfernt eine Variable. */
  buildEnv(options: RunOptions = {}): Record<string, string | undefined> {
    const env: Record<string, string | undefined> = {};
    // Nichts aus der Umgebung des Nutzers darf Git steuern (außer dem CA-Bündel, das ein Firmen-Proxy braucht).
    for (const key of Object.keys(process.env)) {
      if (/^GIT_/i.test(key) && key.toUpperCase() !== 'GIT_SSL_CAINFO') env[key] = undefined;
    }
    for (const key of ['GH_TOKEN', 'GITHUB_TOKEN', 'SPIKE_GH_TOKEN', 'SSH_ASKPASS']) env[key] = undefined;
    env.GIT_CONFIG_GLOBAL = this.globalConfig;
    if (process.platform !== 'win32') env.GIT_CONFIG_NOSYSTEM = '1';
    env.GIT_TERMINAL_PROMPT = '0';
    env.GCM_INTERACTIVE = 'never';
    env.GIT_LFS_SKIP_SMUDGE = options.smudge ? '0' : '1';
    if (options.literal) env.GIT_LITERAL_PATHSPECS = '1';
    const auth = this.authEnv(options.auth === undefined ? this.auth : options.auth);
    Object.assign(env, auth.env);
    const config = [...auth.config, ...this.overrideConfig];
    if (config.length > 0) {
      env.GIT_CONFIG_COUNT = String(config.length);
      config.forEach(([k, v], i) => {
        env[`GIT_CONFIG_KEY_${i}`] = k;
        env[`GIT_CONFIG_VALUE_${i}`] = v;
      });
    }
    Object.assign(env, this.overrideEnv, options.env ?? {});
    return env;
  }

  private record(args: string[], cwd: string, options: RunOptions, exitCode: number, ms: number): void {
    const envNotes: string[] = [];
    if (options.smudge) envNotes.push('GIT_LFS_SKIP_SMUDGE=0');
    if (options.literal) envNotes.push('GIT_LITERAL_PATHSPECS=1');
    for (const [k, v] of Object.entries(options.env ?? {})) envNotes.push(`${k}=${v === undefined ? '' : this.redact(this.short(v))}`);
    this.log.push({
      cmd: 'git ' + args.map((a) => quoteArg(this.redact(this.short(a)))).join(' '),
      cwd: this.short(cwd),
      exitCode,
      ms: Math.round(ms),
      env: envNotes,
    });
  }

  /** Führt git aus. Bei HTTP 429 wird fünf Sekunden gewartet und genau einmal wiederholt. */
  async run(args: string[], cwd: string, options: RunOptions = {}): Promise<GitResult> {
    const env = this.buildEnv(options);
    let result: GitResult | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const t0 = performance.now();
      const r = await exec(args, cwd, { env, stdin: options.stdin, maxBuffer: 256 * 1024 * 1024 });
      result = { stdout: r.stdout, stderr: r.stderr, exitCode: r.exitCode, ms: performance.now() - t0 };
      if (!options.quiet) this.record(args, cwd, options, result.exitCode, result.ms);
      if (result.exitCode !== 0 && /\b429\b/.test(result.stderr) && attempt === 0) {
        this.count429++;
        await sleep(5000);
        continue;
      }
      break;
    }
    const ok = options.ok ?? [0];
    if (!ok.includes(result!.exitCode)) throw new GitFailed(args, result!, this.redact);
    return result!;
  }

  /** Standardausgabe ohne abschließenden Zeilenumbruch. */
  async out(args: string[], cwd: string, options: RunOptions = {}): Promise<string> {
    return (await this.run(args, cwd, { quiet: true, ...options })).stdout.replace(/\r?\n$/, '');
  }

  /** Standardausgabe als Bytes (z. B. git cat-file). */
  async bytes(args: string[], cwd: string, options: RunOptions = {}): Promise<Buffer> {
    const env = this.buildEnv(options);
    const t0 = performance.now();
    const r = await exec(args, cwd, { env, stdin: options.stdin, encoding: 'buffer', maxBuffer: 1024 * 1024 * 1024 });
    const ms = performance.now() - t0;
    if (!options.quiet) this.record(args, cwd, options, r.exitCode, ms);
    const ok = options.ok ?? [0];
    if (!ok.includes(r.exitCode)) {
      throw new GitFailed(args, { stdout: '', stderr: r.stderr.toString('utf8'), exitCode: r.exitCode, ms }, this.redact);
    }
    return r.stdout;
  }

  /** Leitet die Standardausgabe in eine Datei, ohne sie im Speicher zu halten (große Dateien). */
  async toFile(args: string[], cwd: string, outFile: string, options: RunOptions = {}): Promise<GitResult> {
    const env = this.buildEnv(options);
    const t0 = performance.now();
    const child = spawn(args, cwd, { env });
    const out = createWriteStream(outFile);
    let stderr = '';
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
    child.stdout.pipe(out);
    if (options.stdin !== undefined) child.stdin.end(options.stdin);
    else child.stdin.end();
    const exitCode = await new Promise<number>((resolve, reject) => {
      child.on('error', reject);
      child.on('close', (code) => resolve(code ?? -1));
    });
    await new Promise<void>((resolve, reject) => {
      if (out.writableFinished) return resolve();
      out.on('finish', () => resolve());
      out.on('error', reject);
    });
    const result = { stdout: '', stderr, exitCode, ms: performance.now() - t0 };
    if (!options.quiet) this.record(args, cwd, options, exitCode, result.ms);
    const ok = options.ok ?? [0];
    if (!ok.includes(exitCode)) throw new GitFailed(args, result, this.redact);
    return result;
  }

  /** Schneidet das Protokoll ab `from` als lesbare Befehlsfolge aus. */
  commandsSince(from: number): string[] {
    return this.log.slice(from).map((c) => `${c.env.length ? c.env.join(' ') + ' ' : ''}${c.cmd}    [in ${c.cwd}${c.exitCode ? `, Rückgabe ${c.exitCode}` : ''}]`);
  }
}

export function dugiteGitDir(): string {
  return resolveEmbeddedGitDir();
}
export function dugiteGitBinary(): string {
  return resolveGitBinary();
}
