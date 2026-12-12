// install-hook: copy hooks/prepare-commit-msg into <repo>/.githooks and point git at it.
// Writes: <repo>/.githooks/prepare-commit-msg and (only when unset) local core.hooksPath.
// Undo: delete that file; `git config --unset core.hooksPath`.
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoRoot } from './git.js';
import { UserError } from './errors.js';

export const HOOK_SOURCE = join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'prepare-commit-msg');

function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/** Returns lines to print. Throws UserError when it refuses. */
export function installHook({ repo, force = false, source = HOOK_SOURCE }) {
  const root = repoRoot(repo);
  const dest = join(root, '.githooks', 'prepare-commit-msg');
  let hooksPath = '';
  try {
    hooksPath = git(root, ['config', '--get', 'core.hooksPath']);
  } catch (e) {
    // git exits 1 when the key is unset; anything else (timeout, broken repo) must not pass as "unset"
    if (e.status !== 1) throw new UserError(`Cannot read git config (${String(e.stderr || e.message).trim().split('\n')[0]}); nothing was changed`);
  }
  const normal = hooksPath.replace(/^\.\//, '').replace(/\/$/, '');
  if (hooksPath && normal !== '.githooks')
    throw new UserError(
      `core.hooksPath is already "${hooksPath}", so nothing was changed. Copy ${source} into that folder yourself, or run: git config core.hooksPath .githooks (then re-run install-hook).`,
    );
  if (!hooksPath && !force) {
    // pointing core.hooksPath at .githooks would silently switch off hooks the repo already runs
    let active = [];
    try {
      const dir = resolve(root, git(root, ['rev-parse', '--git-path', 'hooks']));
      active = readdirSync(dir).filter((f) => !f.endsWith('.sample') && !f.startsWith('.'));
    } catch {
      // no hooks folder
    }
    if (active.length)
      throw new UserError(
        `This repo already runs hooks from .git/hooks (${active.join(', ')}); setting core.hooksPath would turn them off, so nothing was changed. Move them into .githooks/ first, or re-run with --force.`,
      );
  }
  const want = readFileSync(source);
  if (existsSync(dest)) {
    if (readFileSync(dest).equals(want)) {
      chmodSync(dest, 0o755);
    } else if (!force) {
      throw new UserError(`${dest} already exists and differs. Re-run with --force to overwrite it.`);
    }
  }
  const lines = [];
  if (!existsSync(dest) || !readFileSync(dest).equals(want)) {
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(source, dest);
    chmodSync(dest, 0o755);
    lines.push(`Installed ${dest}`);
  } else lines.push(`Already installed: ${dest}`);
  if (!hooksPath) {
    try {
      git(root, ['config', '--local', 'core.hooksPath', '.githooks']);
      lines.push('Set core.hooksPath to .githooks');
    } catch (e) {
      throw new UserError(`Copied the hook but could not set core.hooksPath (${String(e.stderr || e.message).trim()}). Run: git config core.hooksPath .githooks`);
    }
  }
  lines.push('Undo: delete .githooks/prepare-commit-msg and run git config --unset core.hooksPath');
  return lines;
}
