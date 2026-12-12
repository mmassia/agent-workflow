// Schedule `report` locally. Pure renderers (tested) plus thin installers.
// Writes: macOS the launch agent plist; Linux the user crontab only with --install;
// Windows nothing (prints a schtasks command). Undo: `schedule --off`.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { UserError } from './errors.js';

export const LABEL = 'io.github.mmassia.agent-workflow';
export const CRON_MARK = '# agent-workflow';
const TIMEOUT = 15000;

export function parseAt(at = '09:00') {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(at);
  if (!m) throw new UserError(`Invalid --at "${at}": use HH:MM, 24 hour`);
  return { hour: Number(m[1]), minute: Number(m[2]) };
}

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Pure. The launch agent plist: runs `<node> <bin> report`. Week = Mondays. */
export function plist({ node, bin, every, at }) {
  const { hour, minute } = parseAt(at);
  const when = [`<key>Hour</key><integer>${hour}</integer>`, `<key>Minute</key><integer>${minute}</integer>`];
  if (every === 'week') when.unshift('<key>Weekday</key><integer>1</integer>');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(node)}</string>
    <string>${xml(bin)}</string>
    <string>report</string>
  </array>
  <key>StartCalendarInterval</key>
  <dict>${when.join('')}</dict>
</dict>
</plist>
`;
}

const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** Pure. One crontab line, tagged so it can be found and replaced. */
export function cronLine({ node, bin, every, at }) {
  const { hour, minute } = parseAt(at);
  const cmd = `${shq(node)} ${shq(bin)} report`.replace(/%/g, '\\%');
  return `${minute} ${hour} * * ${every === 'week' ? 1 : '*'} ${cmd} ${CRON_MARK}`;
}

/** Pure. Remove tagged lines from a crontab text. */
export const stripCron = (text) => text.split('\n').filter((l) => !l.includes(CRON_MARK)).join('\n');

/** Pure. schtasks create (replaces by name with /f) and delete commands. */
export function schtasks({ node, bin, every, at }) {
  const { hour, minute } = parseAt(at);
  const t = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  const run = `\\"${node}\\" \\"${bin}\\" report`;
  return {
    create: `schtasks /Create /F /TN agent-workflow /SC ${every === 'week' ? 'WEEKLY /D MON' : 'DAILY'} /ST ${t} /TR "${run}"`,
    remove: 'schtasks /Delete /F /TN agent-workflow',
  };
}

export const plistPath = (home = homedir()) => join(home, 'Library', 'LaunchAgents', `${LABEL}.plist`);

function run(cmd, args, input) {
  return execFileSync(cmd, args, { encoding: 'utf8', timeout: TIMEOUT, input, stdio: ['pipe', 'pipe', 'pipe'] });
}

function writeAtomic(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, text);
    renameSync(tmp, file);
  } catch (e) {
    try {
      unlinkSync(tmp);
    } catch {
      // nothing to remove
    }
    throw e;
  }
}

/**
 * Install / remove / report the schedule. Returns text lines to print.
 * opts: {platform, node, bin, every, at, off, status, install, dryRun, home, uid}
 */
export function schedule(opts) {
  const { platform = process.platform, node = stableNode(), bin, every, at = '09:00', off, status, install, dryRun, home = homedir() } = opts;
  const uid = opts.uid ?? (process.getuid ? process.getuid() : 0);
  if (!off && !status && !['day', 'week'].includes(every)) throw new UserError('schedule needs --every day|week (or --off, --status)');
  const spec = { node, bin, every, at };
  const lines = [];

  if (platform === 'darwin') {
    const file = plistPath(home);
    const domain = `gui/${uid}`;
    if (status) {
      let loaded = false;
      try {
        run('launchctl', ['print', `${domain}/${LABEL}`]);
        loaded = true;
      } catch {
        // not loaded
      }
      return [existsSync(file) ? `Plist: ${file}` : 'No schedule installed', existsSync(file) ? `Loaded: ${loaded ? 'yes' : 'no'}` : ''].filter(Boolean);
    }
    if (off) {
      if (dryRun) return [`Would run: launchctl bootout ${domain}/${LABEL}`, `Would delete: ${file}`];
      try {
        run('launchctl', ['bootout', `${domain}/${LABEL}`]);
      } catch {
        // not loaded: fine
      }
      if (existsSync(file)) unlinkSync(file);
      return ['Schedule removed'];
    }
    const text = plist(spec);
    if (dryRun) return [`Would write ${file}:`, text, `Would run: launchctl bootout ${domain}/${LABEL} (ignored if not loaded)`, `Would run: launchctl bootstrap ${domain} ${file}`];
    try {
      run('launchctl', ['bootout', `${domain}/${LABEL}`]);
    } catch {
      // not loaded: fine, this makes a re-run replace instead of duplicate
    }
    writeAtomic(file, text);
    try {
      run('launchctl', ['bootstrap', domain, file]);
    } catch (e) {
      unlinkSync(file); // undo: no plist left behind that was never loaded
      throw new UserError(`launchctl bootstrap failed (${String(e.stderr || e.message).trim().split('\n')[0]}); nothing is scheduled`);
    }
    return [`Scheduled: report every ${every} at ${at}`, `Plist: ${file}`, 'Undo: agent-workflow schedule --off'];
  }

  if (platform === 'win32') {
    const t = schtasks(spec);
    if (status) return ['Check with: schtasks /Query /TN agent-workflow'];
    if (off) return ['Run this to remove it:', t.remove];
    return ['Run this to schedule it:', t.create, 'Undo: ' + t.remove];
  }

  // Linux and others: cron
  if (status) {
    let text = '';
    try {
      text = run('crontab', ['-l']);
    } catch {
      // no crontab
    }
    const l = text.split('\n').filter((x) => x.includes(CRON_MARK));
    return l.length ? ['Crontab entry:', ...l] : ['No schedule installed'];
  }
  const line = cronLine(spec);
  if (!install) {
    return off
      ? [`To remove, delete the line ending in "${CRON_MARK}" from \`crontab -e\`, or run: agent-workflow schedule --off --install`]
      : ['Add this line with `crontab -e` (or run again with --install to add it for you):', line];
  }
  let current = '';
  try {
    current = run('crontab', ['-l']);
  } catch (e) {
    if (!/no crontab/i.test(String(e.stderr))) throw new UserError(`Cannot read the crontab (${String(e.stderr || e.message).trim().split('\n')[0]}); not changing it`);
  }
  const kept = stripCron(current).replace(/\n+$/, '');
  const next = off ? kept : `${kept ? kept + '\n' : ''}${line}`;
  if (dryRun) return [off ? 'Would remove the agent-workflow line from the crontab' : 'Would install this crontab:', next];
  try {
    run('crontab', ['-'], next ? next + '\n' : '');
  } catch (e) {
    throw new UserError(`crontab write failed (${String(e.stderr || e.message).trim().split('\n')[0]}); not changed`);
  }
  return [off ? 'Schedule removed' : `Scheduled: report every ${every} at ${at}`, 'Undo: agent-workflow schedule --off --install'];
}

/**
 * The node to put in a scheduled job. process.execPath is often a versioned
 * install path (Homebrew's Cellar/node/24.1.0, nvm's versions/v24.1.0) that a
 * later upgrade deletes; prefer a PATH entry that resolves to the same binary,
 * such as /opt/homebrew/bin/node, which upgrades re-point.
 */
export function stableNode(execPath = process.execPath, pathEnv = process.env.PATH || '', real = realpathSafe) {
  const target = real(execPath);
  for (const dir of pathEnv.split(delimiter)) {
    if (!dir) continue;
    for (const name of ['node', 'node.exe']) {
      const candidate = join(dir, name);
      if (candidate !== execPath && target && real(candidate) === target) return candidate;
    }
  }
  return execPath;
}

function realpathSafe(p) {
  try { return realpathSync(p); } catch { return null; }
}
