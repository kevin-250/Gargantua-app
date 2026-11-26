import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RecommendedPlugin, SkillInfo } from '../shared/model';

// Skills are folders with a SKILL.md (same format for Claude Code and Codex):
// https://code.claude.com/docs/en/skills
const home = os.homedir();
const CLAUDE_PERSONAL = path.join(home, '.claude', 'skills');
const CODEX_DIRS = [path.join(home, '.agents', 'skills'), path.join(home, '.codex', 'skills')];

/** name and description from SKILL.md frontmatter; folded (">" / "|") descriptions included. */
export function skillMeta(md: string, fallback: string) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md)?.[1] ?? '';
  const field = (k: string) => {
    const m = new RegExp(`^${k}:[ \\t]*(.*)$`, 'm').exec(fm);
    if (!m) return undefined;
    let v = m[1].trim();
    if (/^[>|][-+]?$/.test(v) || !v) {
      const rest = fm.slice(m.index + m[0].length).split(/\r?\n/).slice(1);
      v = rest.slice(0, rest.findIndex((l) => l && !/^\s/.test(l)) >>> 0).map((l) => l.trim()).join(' ').trim();
    }
    return v.replace(/^(["'])(.*)\1$/, '$2');
  };
  return { name: field('name') || fallback, description: field('description') ?? '' };
}

async function scan(root: string, source: string, idOf: (name: string) => string, codex = false): Promise<SkillInfo[]> {
  const out: SkillInfo[] = [];
  for (const dir of await fs.readdir(root).catch(() => [] as string[])) {
    const md = await fs.readFile(path.join(root, dir, 'SKILL.md'), 'utf8').catch(() => null);
    if (md === null) continue;
    const { name, description } = skillMeta(md, dir);
    out.push({ id: idOf(name), name, description, source, ...(codex ? { codex: true } : {}) });
  }
  return out;
}

/** Plugins the user has turned on (settings.json enabledPlugins), with where they are installed. */
async function enabledPlugins() {
  const read = (f: string) => fs.readFile(f, 'utf8').then((s) => JSON.parse(s), () => ({}));
  const settings = await read(path.join(home, '.claude', 'settings.json'));
  const installed = (await read(path.join(home, '.claude', 'plugins', 'installed_plugins.json'))).plugins ?? {};
  return Object.entries((settings.enabledPlugins ?? {}) as Record<string, boolean>)
    .filter(([, on]) => on)
    .flatMap(([key]) => {
      const at = (installed[key] as { installPath?: string }[] | undefined)?.at(-1)?.installPath;
      return at ? [{ name: key.split('@')[0], dir: at }] : [];
    });
}

/**
 * Every skill an agent working in `cwd` can use: personal, the project's, enabled plugins' (plugin:skill),
 * and Codex skills not already present in Claude (those must be added before Claude can load them).
 */
export async function listSkills(cwd?: string): Promise<SkillInfo[]> {
  const claude = [
    ...(await scan(CLAUDE_PERSONAL, 'Personal', (n) => n)),
    ...(cwd ? await scan(path.join(cwd, '.claude', 'skills'), 'This project', (n) => n) : []),
    ...(await Promise.all((await enabledPlugins()).map((p) => scan(path.join(p.dir, 'skills'), `Plugin ${p.name}`, (n) => `${p.name}:${n}`)))).flat(),
  ];
  const have = new Set(claude.map((s) => s.name));
  const codex = (await Promise.all(CODEX_DIRS.map((d) => scan(d, 'Codex', (n) => `codex:${n}`, true)))).flat().filter((s) => !have.has(s.name));
  const seen = new Set<string>();
  return [...claude, ...codex].filter((s) => !seen.has(s.id) && seen.add(s.id));
}

/**
 * Copies a Codex skill into the user's personal Claude skills so Claude agents can load it.
 * Only names from the Codex folders are accepted; an existing Claude skill is never overwritten.
 */
export async function addCodexSkill(name: string): Promise<string> {
  for (const root of CODEX_DIRS) {
    for (const dir of await fs.readdir(root).catch(() => [] as string[])) {
      const md = await fs.readFile(path.join(root, dir, 'SKILL.md'), 'utf8').catch(() => null);
      if (md === null || skillMeta(md, dir).name !== name) continue;
      const target = path.join(CLAUDE_PERSONAL, dir);
      if (await fs.stat(target).then(() => true, () => false)) throw new Error(`A Claude skill folder named ${dir} already exists.`);
      await fs.cp(path.join(root, dir), target, { recursive: true, errorOnExist: true });
      return name;
    }
  }
  throw new Error(`No Codex skill named ${name}.`);
}

export const hasPonytail = async () => (await enabledPlugins()).some((p) => p.name === 'ponytail');

// shortcut: a fixed list checked Nov 2026 (official repos, each with a Claude plugin marketplace); revisit when one moves.
export const RECOMMENDED: Omit<RecommendedPlugin, 'installed'>[] = [
  {
    id: 'ponytail',
    name: 'Ponytail',
    what: 'Agents write the smallest change that works: less code, fewer tokens. Adds the Ponytail level picker to Claude agents.',
    repo: 'https://github.com/DietrichGebert/ponytail',
    marketplace: 'DietrichGebert/ponytail',
    plugin: 'ponytail@ponytail',
  },
  {
    id: 'caveman',
    name: 'Caveman',
    what: 'Shorter answers with the technical details kept: fewer output tokens.',
    repo: 'https://github.com/JuliusBrussee/caveman',
    marketplace: 'JuliusBrussee/caveman',
    plugin: 'caveman@caveman',
  },
  {
    id: 'rtk',
    name: 'RTK',
    what: 'Trims command output (git, tests, builds) before the agent reads it. A separate program: install it from its page.',
    repo: 'https://github.com/rtk-ai/rtk',
  },
];

export async function recommendedPlugins(): Promise<RecommendedPlugin[]> {
  const on = new Set((await enabledPlugins()).map((p) => p.name));
  return RECOMMENDED.map((r) => ({ ...r, installed: !!r.plugin && on.has(r.plugin.split('@')[0]) }));
}
