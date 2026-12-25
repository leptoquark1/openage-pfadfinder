import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { arch, cpus, tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Types come from the sources; at runtime the built `dist/` is loaded dynamically.
import type * as Core from '../src/index.ts';
import type * as Shared from '../src/shared/index.ts';

const args = process.argv.slice(2);
const IS_OUTPUT_JSON = args.includes('--json');
const IS_OUTPUT_PRETTY = args.includes('--pretty');
const IS_DOCS = args.includes('--docs');
/** The docs block on stdout: like `--docs`, but combinable with `--full` and a Then build. */
const IS_OUTPUT_MD = args.includes('--md');
const IS_EXTENDED = IS_DOCS || args.includes('--full');
const IS_SILENT = args.includes('--silent');

/** Wrong call or unloadable build: exit 2, so 1 always means "Then is faster". */
const fail = (message: string): never => {
  console.error(message);
  process.exit(2);
};

const ROUNDS = IS_EXTENDED ? 60 : 40;
/** Ratios within ±5 % of 1 count as noise, for coloring and the exit code. */
const NOISE = 0.05;
const PRECISION = 2;
const SECTOR_SIZE = 16;
const GRID_OPTIONS: Core.GridOptions = { portalCosts: args.includes('--terrain') ? 'terrain' : 'distance' };
const SIZES = IS_EXTENDED ? [512, 240, 64] : [64, 32];
const CHANGES = IS_EXTENDED ? [500, 100, 50, 10] : [35, 10];
const PLAN_SIZES = IS_EXTENDED ? [1024, 512, 240] : [256, 64];
/** Paths per timed pass, and passes per workload (their median counts; even, so each build runs first equally often). */
const PLAN_REQUESTS = IS_EXTENDED ? 1000 : 400;
const PLAN_ROUNDS = IS_EXTENDED ? 16 : 12;
/** Maps and requests depend only on this and the map size, not on which builds run. */
const PLAN_SEED = 20_000;

/** Accepts a package dir or its dist dir; relative paths resolve against the cwd. */
const toDist = (dir: string): string => {
  const target = resolve(dir);
  return existsSync(resolve(target, 'shared/index.js')) ? target : resolve(target, 'dist');
};
/** The package this script belongs to, i.e. the parent of `scripts/`. */
const PKG_DIR = resolve(import.meta.dirname, '..');
/** Relative to the cwd or absolute, whichever is shorter. */
const short = (dir: string) => {
  const rel = relative(process.cwd(), dir) || '.';
  return rel.length <= dir.length ? rel : dir;
};

type Lib = typeof Shared;
type Grid = ReturnType<Lib['buildGrid']>;
/** `label` names the build in the output: a short path or `<package>@<version>`. */
type Build = { name: string; dir: string; label: string; lib: Lib; core: typeof Core };

const load = async (name: string, dir: string, label = short(dir)): Promise<Build> => {
  const entry = resolve(dir, 'shared/index.js');
  const coreEntry = resolve(dir, 'index.js');
  for (const file of [entry, coreEntry]) {
    if (!existsSync(file)) {
      fail(`${name} build not found: ${file} is missing (run \`pnpm build\` there)`);
    }
  }
  return {
    name,
    dir,
    label,
    lib: (await import(pathToFileURL(entry).href)) as Lib,
    core: (await import(pathToFileURL(coreEntry).href)) as typeof Core,
  };
};

const PKG_NAME = (JSON.parse(readFileSync(resolve(PKG_DIR, 'package.json'), 'utf8')) as { name: string }).name;
/** A Then argument that is no existing path but looks like this is fetched from npm. */
const VERSION_RE = /^(?:latest|next|\d+\.\d+\.\d+(?:-[\w.]+)?)$/;

const exec = (cmd: string, cmdArgs: string[], cwd = PKG_DIR) =>
  execFileSync(cmd, cmdArgs, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    // npm and pnpm are .cmd scripts on Windows.
    shell: process.platform === 'win32',
  });

/** Temp dir for a fetched Then build, removed on exit. */
const tempDir = () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pfadfinder-bench-'));
  process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));
  return tmp;
};

const errorDetail = (error: unknown) => (error as { stderr?: string }).stderr?.trim() || String(error);

/** Downloads a published version into a temp dir and returns its dist dir. */
const fetchRelease = (spec: string): { dir: string; label: string } => {
  const tmp = tempDir();

  try {
    const packed = JSON.parse(exec('npm', ['pack', `${PKG_NAME}@${spec}`, '--json', '--pack-destination', tmp]));
    const { filename, version } = (packed as { filename: string; version: string }[])[0]!;
    exec('tar', ['-xzf', join(tmp, filename), '-C', tmp]);
    return { dir: join(tmp, 'package', 'dist'), label: `${PKG_NAME}@${version}` };
  } catch (error) {
    return fail(`Then version "${spec}" could not be fetched from npm:\n${errorDetail(error)}`);
  }
};

/** The commit of a branch, tag or (short) hash, or undefined if it is none. */
const resolveRef = (ref: string): string | undefined => {
  try {
    return exec('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).trim();
  } catch {
    return undefined;
  }
};

/**
 * Exports the repo at a commit into a temp dir and builds this package there with
 * this checkout's TypeScript. Only committed files count, local changes don't.
 */
const buildRef = (ref: string, commit: string): { dir: string; label: string } => {
  const tmp = tempDir();
  const hash = commit.slice(0, 7);
  const label = commit.startsWith(ref) ? hash : `${ref} (${hash})`;
  if (!IS_SILENT) {
    console.error(`Building Then from ${label} …`);
  }

  try {
    // The package dir in the repo, e.g. "packages/pfadfinder/".
    const prefix = exec('git', ['rev-parse', '--show-prefix']).trim();
    const repo = join(tmp, 'repo');
    const pkg = join(repo, prefix);
    mkdirSync(repo);
    // From a subdir, git archive would limit the export to that subdir.
    const root = exec('git', ['rev-parse', '--show-toplevel']).trim();
    try {
      exec('git', ['cat-file', '-e', `${commit}:${prefix}tsconfig.build.json`], root);
    } catch {
      return fail(`Then ref "${ref}" has no buildable package at ${prefix}, try its npm version instead`);
    }
    exec('git', ['archive', '--format=tar', '-o', join(tmp, 'src.tar'), commit], root);
    exec('tar', ['-xf', join(tmp, 'src.tar'), '-C', repo]);
    exec('pnpm', ['exec', 'tsc', '-p', join(pkg, 'tsconfig.build.json')]);
    return { dir: join(pkg, 'dist'), label };
  } catch (error) {
    const detail = (error as { stdout?: string }).stdout?.trim() || errorDetail(error);
    return fail(`Then ref "${ref}" could not be built:\n${detail}`);
  }
};

const DOCS_FILE = resolve(PKG_DIR, '../../docs/BENCHMARK.md');
const DOCS_START = '<!-- benchmark:start -->';
const DOCS_END = '<!-- benchmark:end -->';

const thenArg = args.find(a => !a.startsWith('--'));

/** Fails before measuring, so a wrong call doesn't cost a full run. */
const docsTemplate = (() => {
  if (!IS_DOCS) {
    return undefined;
  }
  if (thenArg !== undefined) {
    fail(`--docs documents this build only, drop the Then build "${thenArg}"`);
  }
  const text = existsSync(DOCS_FILE) ? readFileSync(DOCS_FILE, 'utf8') : '';
  const start = text.indexOf(DOCS_START);
  const end = text.indexOf(DOCS_END);
  if (start < 0 || end < start) {
    fail(`--docs: ${DOCS_FILE} needs a "${DOCS_START}" … "${DOCS_END}" block`);
  }
  return { before: text.slice(0, start + DOCS_START.length), after: text.slice(end) };
})();

const nowDir = toDist(PKG_DIR);
/** Then, unless it is an existing path: a published version first, then a git ref. */
const release = (() => {
  if (thenArg === undefined || existsSync(thenArg)) {
    return undefined;
  }
  if (VERSION_RE.test(thenArg)) {
    return fetchRelease(thenArg);
  }
  const commit = resolveRef(thenArg);
  return commit
    ? buildRef(thenArg, commit)
    : fail(`Then "${thenArg}" is no path, published version (latest, 1.1.0, …) or git ref`);
})();
const thenDir = release?.dir ?? (thenArg === undefined ? undefined : toDist(thenArg));

const now = await load('Now', nowDir);
const then = thenDir === undefined || thenDir === nowDir ? undefined : await load('Then', thenDir, release?.label);
const builds = then ? [then, now] : [now];

// Keep stdout pure JSON with `--json`.
const log = IS_SILENT ? () => {} : IS_OUTPUT_JSON || IS_OUTPUT_MD ? console.error : console.log;

log(then ? `Benchmark (Now: ${now.label} vs. Then: ${then.label})` : `Benchmark (${now.label})`);
log();

const ERR_COLOR = process.stderr.isTTY && !process.env.NO_COLOR;

/**
 * Single-line progress spinner on stderr, only on a terminal. The benchmark
 * blocks the event loop, so frames advance from `tick()` instead of a timer.
 */
const spinner = (() => {
  const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
  const enabled = process.stderr.isTTY && !IS_SILENT;
  let frame = 0;
  let last = 0;
  let label = '';
  /** `performance.now()` at which the run is expected to end, if known. */
  let deadline: number | undefined;

  /** E.g. "~1m 05s left"; seconds only below a minute, "estimating…" until known. */
  const countdown = (t: number) => {
    let text = 'estimating…';
    if (deadline !== undefined) {
      const sec = Math.max(0, Math.ceil((deadline - t) / 1000));
      text = `~${sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, '0')}s`} left`;
    }
    // Indented below the label, past the spinner symbol.
    return ERR_COLOR ? `  \x1b[2m${text}\x1b[0m` : `  ${text}`;
  };

  const draw = (force: boolean) => {
    const t = performance.now();
    if (!enabled || (!force && t - last < 80)) {
      return;
    }
    last = t;
    const symbol = FRAMES[frame++ % FRAMES.length]!;
    const status = `${ERR_COLOR ? `\x1b[36m${symbol}\x1b[0m` : symbol} ${label}`;
    // Two lines: status, then the countdown; the cursor goes back to the first line.
    process.stderr.write(`\r\x1b[2K${status}\n\x1b[2K${countdown(t)}\x1b[1A\r`);
  };

  return {
    set: (text: string, end?: number) => {
      label = text;
      deadline = end;
      draw(true);
    },
    tick: () => draw(false),
    stop: () => enabled && process.stderr.write('\r\x1b[2K\n\x1b[2K\x1b[1A\r'),
  };
})();

const { COST_IMPASSABLE, COST_MIN } = now.lib;

let seed = 1;
const rnd = () => {
  seed = (seed * 1103515245 + 12345) >>> 0;
  return seed / 2 ** 32;
};

type Tile = { ne: number; se: number };

/** Pick `n` random passable tiles (duplicates possible on small maps). */
const pick = (costs: Uint8Array, size: number, n: number): Tile[] => {
  const out: Tile[] = [];

  while (out.length < n) {
    const i = Math.floor(rnd() * costs.length);
    if (costs[i] !== COST_IMPASSABLE) {
      out.push({ ne: i % size, se: Math.floor(i / size) });
    }
  }

  return out;
};

const setCosts = (grid: Grid, tiles: Tile[], cost: number, batched: boolean) => {
  if (batched) {
    grid.updateCosts(tiles.map(p => ({ ...p, cost })));
    return;
  }
  for (const p of tiles) {
    grid.updateCosts([{ ...p, cost }]);
  }
};

/** Mean time in ms of blocking all tiles and of opening them again. */
const timeUpdatePass = (grid: Grid, tiles: Tile[], batched: boolean): number => {
  const t0 = performance.now();
  for (const cost of [COST_IMPASSABLE, COST_MIN]) {
    setCosts(grid, tiles, cost, batched);
  }
  spinner.tick();
  return (performance.now() - t0) / 2;
};

type Mode = 'single' | 'batched';
type Timing = { single: number; batched: number; factor: number };

const MODES = ['single', 'batched'] as const;
const MODE_LABEL: Record<Mode, string> = { single: 'Single', batched: 'Batched' };
const TOTAL = SIZES.length * CHANGES.length * MODES.length;
let step = 0;

/**
 * Rough relative cost of one timed step, fitted to the `--docs` run: single
 * calls grow linearly with the changes, one batched call clearly less.
 */
const stepWeight = (size: number, n: number, mode: Mode) =>
  mode === 'single' ? n * size ** 1.3 : n ** 0.65 * size ** 1.45;

/**
 * Remaining-time estimate: the time spent per weight unit so far, per mode,
 * times the weight still to run. Unknown until both modes ran once.
 */
const eta = (() => {
  const spent: Record<Mode, number> = { single: 0, batched: 0 };
  const done: Record<Mode, number> = { single: 0, batched: 0 };
  const left: Record<Mode, number> = { single: 0, batched: 0 };
  for (const size of SIZES) {
    for (const n of CHANGES) {
      for (const mode of MODES) {
        left[mode] += stepWeight(size, n, mode);
      }
    }
  }
  let current: { mode: Mode; weight: number; t0: number } | undefined;

  /** Starts a step and returns the expected end of the whole run. */
  return (size: number, n: number, mode: Mode): number | undefined => {
    const t = performance.now();
    if (current) {
      spent[current.mode] += t - current.t0;
      done[current.mode] += current.weight;
      left[current.mode] -= current.weight;
    }
    current = { mode, weight: stepWeight(size, n, mode), t0: t };

    if (MODES.some(m => done[m] === 0)) {
      return undefined;
    }
    return t + MODES.reduce((sum, m) => sum + (left[m] * spent[m]) / done[m], 0);
  };
})();

const round = (v: number, digits = PRECISION) => +v.toFixed(digits);

const median = (values: number[]): number => {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

type UpdateRun = { name: string; grid: Grid };

const updateRunsOn = (costs: Uint8Array, size: number): UpdateRun[] =>
  builds.map(({ name, lib }) => ({
    name,
    grid: lib.buildGrid(costs.slice(), { width: size, height: size }, SECTOR_SIZE, 0, GRID_OPTIONS),
  }));

/**
 * Median time per update pass of each build. All builds get the same tiles
 * and take turns round by round, in alternating order (see `timeBuilds()`).
 */
const timeUpdates = (
  runs: UpdateRun[],
  costs: Uint8Array,
  size: number,
  n: number,
  batched: boolean,
  rounds = ROUNDS,
): Record<string, number> => {
  const times = new Map(runs.map(run => [run.name, [] as number[]]));

  for (let r = 0; r < rounds; r++) {
    const tiles = pick(costs, size, n);
    for (const { name, grid } of r % 2 ? runs.toReversed() : runs) {
      times.get(name)!.push(timeUpdatePass(grid, tiles, batched));
    }
  }

  return Object.fromEntries(runs.map(({ name }) => [name, median(times.get(name)!)]));
};

const measure = (costs: Uint8Array, size: number, n: number, caseSeed: number): Record<string, Timing> => {
  const runs = updateRunsOn(costs, size);
  const timed = (mode: Mode) => {
    spinner.set(`[${++step}/${TOTAL}] ${size}×${size} · ${n} changes · ${MODE_LABEL[mode]}`, eta(size, n, mode));
    seed = caseSeed;
    return timeUpdates(runs, costs, size, n, mode === 'batched');
  };
  const singles = timed('single');
  const batches = timed('batched');

  return Object.fromEntries(
    runs.map(({ name }) => {
      const single = singles[name]!;
      const batched = batches[name]!;
      return [name, { single, batched, factor: single / batched }];
    }),
  );
};

type Result = { map: number; changes: number; timings: Record<string, Timing> };

const results: Result[] = [];

/**
 * Untimed rounds first: each build is a separate module copy with its own
 * JIT state. The builds take turns here too; warmed up one after the other,
 * identical builds differ by up to 8 %. The seed is restored, so the maps
 * stay the same.
 */
const WARMUP_SIZE = 64;
const WARMUP_ROUNDS = 300;
const warmupSeed = seed;
{
  const costs = new Uint8Array(WARMUP_SIZE * WARMUP_SIZE).map(() => (rnd() < 0.15 ? COST_IMPASSABLE : COST_MIN));
  const runs = updateRunsOn(costs, WARMUP_SIZE);
  spinner.set('Warming up');
  for (const batched of [false, true]) {
    timeUpdates(runs, costs, WARMUP_SIZE, 30, batched, WARMUP_ROUNDS);
  }
}
seed = warmupSeed;

for (const size of SIZES.toReversed()) {
  for (const changes of CHANGES) {
    const costs = new Uint8Array(size * size).map(() => (rnd() < 0.15 ? COST_IMPASSABLE : COST_MIN));
    const caseSeed = seed;
    results.push({ map: size, changes, timings: measure(costs, size, changes, caseSeed) });
  }
}

// ---------------------------------------------------------------- path planning

type Workload = 'first' | 'repeated' | 'shared';
type PathRequest = { gridId: number; start: Tile; target: Tile };
type PlanResult = { map: number; workload: Workload; timings: Record<string, number> };

const WORKLOADS = ['first', 'repeated', 'shared'] as const;
const WORKLOAD_LABEL: Record<Workload, string> = {
  first: 'First requests',
  repeated: 'Repeated',
  shared: 'Shared target',
};

const pathfinderFor = (build: Build, grid: Grid) => {
  const pathfinder = new build.core.Pathfinder();
  pathfinder.addGrid(grid);
  return pathfinder;
};

/** Time per path in µs for one pass over the requests. */
const timePass = (pathfinder: Core.Pathfinder, requests: PathRequest[]): number => {
  const t0 = performance.now();
  for (const request of requests) {
    pathfinder.getPath(request);
  }
  spinner.tick();
  return ((performance.now() - t0) / requests.length) * 1000;
};

type PlanRun = { name: string; pathfinder: () => Core.Pathfinder };

/**
 * Median time per path of each build. The builds take turns pass by pass, in
 * alternating order, so neither gains from running first or from the heap
 * and JIT state the other one left behind.
 */
const timeBuilds = (runs: PlanRun[], requests: PathRequest[]): Record<string, number> => {
  const passes = new Map(runs.map(run => [run.name, [] as number[]]));

  for (let r = 0; r < PLAN_ROUNDS; r++) {
    for (const run of r % 2 ? runs.toReversed() : runs) {
      passes.get(run.name)!.push(timePass(run.pathfinder(), requests));
    }
  }

  return Object.fromEntries(runs.map(run => [run.name, median(passes.get(run.name)!)]));
};

/** First requests fill an empty cache; the others run on a filled one. */
const measurePlanning = (
  costs: Uint8Array,
  size: number,
  distinct: PathRequest[],
  shared: PathRequest[],
): Record<Workload, Record<string, number>> => {
  const states = builds.map(build => {
    const grid = build.lib.buildGrid(costs.slice(), { width: size, height: size }, SECTOR_SIZE, 0, GRID_OPTIONS);
    return { build, grid, filled: pathfinderFor(build, grid) };
  });

  const first = timeBuilds(
    states.map(({ build, grid }) => ({ name: build.name, pathfinder: () => pathfinderFor(build, grid) })),
    distinct,
  );

  for (const { filled } of states) {
    for (const request of [...distinct, ...shared]) {
      filled.getPath(request);
    }
  }
  const onFilled = states.map(({ build, filled }) => ({ name: build.name, pathfinder: () => filled }));

  return { first, repeated: timeBuilds(onFilled, distinct), shared: timeBuilds(onFilled, shared) };
};

/** A map with its requests: every unit its own target, and all units one target. */
const planCase = (size: number, requests: number) => {
  seed = PLAN_SEED + size;
  const costs = new Uint8Array(size * size).map(() => (rnd() < 0.15 ? COST_IMPASSABLE : COST_MIN));
  const distinct = pick(costs, size, requests).map(start => ({
    gridId: 0,
    start,
    target: pick(costs, size, 1)[0]!,
  }));
  const groupTarget = pick(costs, size, 1)[0]!;
  const shared = pick(costs, size, requests).map(start => ({ gridId: 0, start, target: groupTarget }));
  return { costs, distinct, shared };
};

const planResults: PlanResult[] = [];

// Same reason as the warm-up above: every build has its own JIT state.
{
  spinner.set('Warming up (paths)');
  const { costs, distinct, shared } = planCase(WARMUP_SIZE, 200);
  measurePlanning(costs, WARMUP_SIZE, distinct, shared);
}

let planStep = 0;
for (const size of PLAN_SIZES.toReversed()) {
  spinner.set(`[paths ${++planStep}/${PLAN_SIZES.length}] ${size}×${size}`);
  const { costs, distinct, shared } = planCase(size, PLAN_REQUESTS);
  const timings = measurePlanning(costs, size, distinct, shared);

  for (const workload of WORKLOADS) {
    planResults.push({ map: size, workload, timings: timings[workload] });
  }
}
planResults.sort((a, b) => b.map - a.map);

spinner.stop();

const speedup = (r: Result, mode: Mode) => r.timings.Then![mode] / r.timings.Now![mode];

// ---------------------------------------------------------------- output

const USE_COLOR = process.stdout.isTTY && !process.env.NO_COLOR;
const sgr = (code: string) => (s: string) => (USE_COLOR ? `\x1b[${code}m${s}\x1b[0m` : s);
const bold = sgr('1');
const dim = sgr('2');
const green = sgr('32');
const red = sgr('31');
const plain = (s: string) => s;

type Style = (s: string) => string;

/** Green when the ratio favors the right side, red when it loses, dim within ±5 % noise. */
const colorRatio = (ratio: number): Style => (ratio >= 1 + NOISE ? green : ratio <= 1 - NOISE ? red : dim);

/** A matrix row: one per map size, split by mode when two builds are compared. */
type Row = { map: number; mode?: Mode };
/** `md`: the value with HTML for Markdown; `text` stays plain for the terminal. */
type Cell = { text: string; style: Style; md?: string };
/** `changes` set: a value column inside that column group; unset: a leading label column. */
type Column = { header: string; changes?: number; cell: (row: Row) => Cell };

const rows: Row[] = then ? SIZES.flatMap(map => MODES.map(mode => ({ map, mode }))) : SIZES.map(map => ({ map }));

const resultOf = (map: number, changes: number) => results.find(r => r.map === map && r.changes === changes)!;
const ms = (v: number): Cell => ({
  text: `${v.toFixed(PRECISION)} ms`,
  md: `${v.toFixed(PRECISION)}&#x2009;<small>ms</small>`,
  style: plain,
});
const ratio = (v: number): Cell => ({
  text: `${v.toFixed(PRECISION)}×`,
  md: `${v.toFixed(PRECISION)}&#x2009;<small>×</small>&nbsp;`,
  style: colorRatio(v),
});

const valueColumns = (changes: number): Column[] => {
  const at = (row: Row) => resultOf(row.map, changes);

  return then
    ? [
        { header: 'Then', changes, cell: row => ms(at(row).timings.Then![row.mode!]) },
        { header: 'Now', changes, cell: row => ms(at(row).timings.Now![row.mode!]) },
        { header: 'Speedup', changes, cell: row => ratio(speedup(at(row), row.mode!)) },
      ]
    : [
        { header: 'Single', changes, cell: row => ms(at(row).timings.Now!.single) },
        { header: 'Batched', changes, cell: row => ms(at(row).timings.Now!.batched) },
        { header: 'Factor', changes, cell: row => ratio(at(row).timings.Now!.factor) },
      ];
};

const columns: Column[] = [
  { header: 'Map', cell: row => ({ text: `${row.map}×${row.map}`, style: bold }) },
  ...(then ? [{ header: 'Mode', cell: (row: Row) => ({ text: MODE_LABEL[row.mode!], style: plain }) }] : []),
  ...CHANGES.flatMap(valueColumns),
];

const isLabel = (c: Column) => c.changes === undefined;
/** In comparison blocks the map is only named on its first row. */
const firstOfMap = (i: number) => i === 0 || rows[i - 1]!.map !== rows[i]!.map;

/** Median ratio over all cases: Now vs. Then when comparing, batched vs. single otherwise. */
const ratios = then
  ? results.flatMap(r => MODES.map(mode => speedup(r, mode)))
  : results.map(r => r.timings.Now!.factor);
const MEDIAN = median(ratios);

/** E.g. "Now is 1.12× faster than Then"; below 1 the inverse is reported as slower. */
const summaryHead = (() => {
  const [subject, other] = then ? ['Now', 'Then'] : ['Batching', 'single calls'];
  const verdict = MEDIAN >= 1 ? `${MEDIAN.toFixed(PRECISION)}× faster` : `${(1 / MEDIAN).toFixed(PRECISION)}× slower`;
  return `${subject} is ${verdict} than ${other}`;
})();
const summaryDetail = `(median of ${ratios.length} cases)`;
const summary = `${summaryHead} ${summaryDetail}`;

const planSpeedup = (r: PlanResult) => r.timings.Then! / r.timings.Now!;
const PLAN_MEDIAN = then ? median(planResults.map(planSpeedup)) : undefined;
const planSummary =
  PLAN_MEDIAN === undefined
    ? undefined
    : `Now plans paths ${
        PLAN_MEDIAN >= 1
          ? `${PLAN_MEDIAN.toFixed(PRECISION)}× faster`
          : `${(1 / PLAN_MEDIAN).toFixed(PRECISION)}× slower`
      } than Then`;
const planDetail = `(median of ${planResults.length} cases)`;
const planLegend = `Time per path (\`getPath\`), ${PLAN_REQUESTS} paths, median of ${PLAN_ROUNDS} passes`;

const legend = then
  ? `Time per update pass, ${ROUNDS} rounds · Speedup = Then / Now`
  : `Time per update pass, ${ROUNDS} rounds · Factor = Single / Batched`;

type ColumnGroup = { label: string; cols: number[] };

/** Consecutive columns of the same group share one spanning header. */
const groupColumns = (): ColumnGroup[] => {
  const groups: ColumnGroup[] = [];
  columns.forEach((c, i) => {
    const prev = groups.at(-1);
    if (!isLabel(c) && prev && columns[prev.cols[0]!]!.changes === c.changes) {
      prev.cols.push(i);
    } else {
      groups.push({ label: isLabel(c) ? '' : `${c.changes} changes`, cols: [i] });
    }
  });
  return groups;
};

const spanWidth = (widths: number[], cols: number[]) => cols.reduce((sum, i) => sum + widths[i]! + 3, -3);

/** Column widths that fit headers, values and the spanning group headers. */
const matrixWidths = (cells: Cell[][], groups: ColumnGroup[]): number[] => {
  const widths = columns.map((c, i) => Math.max(c.header.length, ...cells.map(r => r[i]!.text.length)));
  for (const { label, cols } of groups) {
    const missing = label.length - spanWidth(widths, cols);
    widths[cols.at(-1)!]! += Math.max(0, missing);
  }
  return widths;
};

const center = (s: string, w: number) => s.padStart(s.length + Math.floor((w - s.length) / 2)).padEnd(w);

const matrixRow = (widths: number[], values: string[], style: (i: number) => Style): string => {
  const bar = dim('│');
  // Pad before styling, ANSI codes would break the width calculation.
  const pad = (s: string, i: number) => (isLabel(columns[i]!) ? s.padEnd(widths[i]!) : s.padStart(widths[i]!));
  return bar + values.map((v, i) => ` ${style(i)(pad(v, i))} `).join(bar) + bar;
};

type Line = { left: string; join: (i: number) => string; right: string; fill?: (i: number) => string };

const matrixLine = (widths: number[], { left, join, right, fill = () => '─' }: Line): string =>
  dim(left + widths.map((w, i) => (i ? join(i) : '') + fill(i).repeat(w + 2)).join('') + right);

const joinBelowGroupHeader = (i: number, isGroupStart: boolean): string => {
  if (isLabel(columns[i]!)) {
    return '│';
  }
  if (isLabel(columns[i - 1]!)) {
    return '├';
  }
  return isGroupStart ? '┼' : '┬';
};

const matrixHead = (widths: number[], groups: ColumnGroup[]): string[] => {
  const bar = dim('│');
  const groupStart = new Set(groups.map(g => g.cols[0]!));
  const groupLabels = groups.map(g => ` ${bold(center(g.label, spanWidth(widths, g.cols)))} `);

  return [
    matrixLine(widths, { left: '┌', join: i => (groupStart.has(i) ? '┬' : '─'), right: '┐' }),
    bar + groupLabels.join(bar) + bar,
    matrixLine(widths, {
      left: '│',
      join: i => joinBelowGroupHeader(i, groupStart.has(i)),
      right: '┤',
      fill: i => (isLabel(columns[i]!) ? ' ' : '─'),
    }),
    matrixRow(
      widths,
      columns.map(c => c.header),
      () => bold,
    ),
    matrixLine(widths, { left: '├', join: () => '┼', right: '┤' }),
  ];
};

/** When comparing, each map is a block of rows that names the map only once. */
const matrixBodyRow = (widths: number[], cells: Cell[], i: number): string[] => {
  const values = cells.map(c => c.text);
  const style = (c: number) => cells[c]!.style;
  if (!then) {
    return [matrixRow(widths, values, style)];
  }
  if (!firstOfMap(i)) {
    return [matrixRow(widths, ['', ...values.slice(1)], style)];
  }
  const separator = i > 0 ? [matrixLine(widths, { left: '├', join: () => '┼', right: '┤' })] : [];
  return [...separator, matrixRow(widths, values, style)];
};

/**
 * Box-drawn terminal matrix: a spanning header per number of changes above
 * the compared values, right-aligned numbers and ratios colored by who wins.
 */
const prettyMatrix = (): string => {
  const cells = rows.map(row => columns.map(c => c.cell(row)));
  const groups = groupColumns();
  const widths = matrixWidths(cells, groups);

  return [
    ...matrixHead(widths, groups),
    ...cells.flatMap((rowCells, i) => matrixBodyRow(widths, rowCells, i)),
    matrixLine(widths, { left: '└', join: () => '┴', right: '┘' }),
    bold(colorRatio(MEDIAN)(summary)),
    dim(legend),
  ].join('\n');
};

const us = (v: number): Cell => ({
  text: `${v.toFixed(1)} µs`,
  md: `${v.toFixed(1)}&#x2009;<small>µs</small>`,
  style: plain,
});
const PLAN_HEADERS = then ? ['Then', 'Now', 'Speedup'] : ['Time'];
const planCells = (r: PlanResult): Cell[] =>
  then ? [us(r.timings.Then!), us(r.timings.Now!), ratio(planSpeedup(r))] : [us(r.timings.Now!)];
/** The map is only named on the first row of its workloads. */
const planMapLabel = (i: number) =>
  i === 0 || planResults[i - 1]!.map !== planResults[i]!.map ? `${planResults[i]!.map}×${planResults[i]!.map}` : '';

const prettyPlanning = (): string => {
  const head = ['Map', 'Workload', ...PLAN_HEADERS];
  const body: Cell[][] = planResults.map((r, i) => [
    { text: planMapLabel(i), style: bold },
    { text: WORKLOAD_LABEL[r.workload], style: plain },
    ...planCells(r),
  ]);
  const widths = head.map((h, c) => Math.max(h.length, ...body.map(row => row[c]!.text.length)));
  const line = (left: string, join: string, right: string) =>
    dim(left + widths.map(w => '─'.repeat(w + 2)).join(join) + right);
  const bar = dim('│');
  const pad = (s: string, c: number) => (c < 2 ? s.padEnd(widths[c]!) : s.padStart(widths[c]!));

  return [
    line('┌', '┬', '┐'),
    bar + head.map((h, c) => ` ${bold(pad(h, c))} `).join(bar) + bar,
    line('├', '┼', '┤'),
    ...body.map(row => bar + row.map((cell, c) => ` ${cell.style(pad(cell.text, c))} `).join(bar) + bar),
    line('└', '┴', '┘'),
    ...(planSummary ? [bold(colorRatio(PLAN_MEDIAN!)(`${planSummary} ${planDetail}`))] : []),
    dim(planLegend),
  ].join('\n');
};

const pretty = (): string => `${prettyMatrix()}\n\n${prettyPlanning()}`;

const markdownPlanning = (): string =>
  [
    `Time per path (\`getPath\`), **${PLAN_REQUESTS} paths**, median of **${PLAN_ROUNDS} passes**`,
    ``,
    `| Map | Workload | ${PLAN_HEADERS.join(' | ')} |`,
    `| :--- | :--- | ${PLAN_HEADERS.map(() => '---:').join(' | ')} |`,
    ...planResults.map((r, i) => {
      const label = planMapLabel(i);
      const values = planCells(r).map(c => c.md ?? c.text);
      return `| ${label && `**${label}**`} | ${WORKLOAD_LABEL[r.workload]} | ${values.join(' | ')} |`;
    }),
    ...(planSummary ? [``, `**${planSummary}** <small>${planDetail}</small>`] : []),
  ].join('\n');

const MD_KEYS = then ? ['◁', '▷', '×'] : ['•', '⇉', '×'];
const MD_RULE = '⎯⎯⎯&nbsp;&nbsp;';

const markdownUpdates = (): string => {
  const [keyA, keyB, keyRatio] = MD_KEYS;
  const label = (row: Row) => {
    const name = `**${row.map}×${row.map}**${row.mode ? ` · ${MODE_LABEL[row.mode]}` : ''}`;
    const keys = `${keyA}<br/>${keyB}<br/><br/>${keyRatio}`;
    return `<div align="left">${name}</div><div align="right">${keys}</div>`;
  };
  const cell = (row: Row, changes: number) => {
    const [a, b, r] = valueColumns(changes).map(c => {
      const value = c.cell(row);
      return value.md ?? value.text;
    });
    return `<br/>${a}<br/>${b}<br/>${MD_RULE}<br/>${r}`;
  };
  /** Quoted key line; the source lines join into one paragraph, spaced by `&nbsp;`. */
  const keyLegend = [
    ['Δ', 'Changes per pass'],
    ['↔', 'Map size'],
    ...(then
      ? [
          [keyA, 'Then'],
          [keyB, 'Now'],
          [keyRatio, 'Speedup'],
        ]
      : [
          [keyA, 'Single'],
          [keyB, 'Batched'],
          [keyRatio, 'Factor'],
        ]),
  ]
    .map(([key, text]) => `> **${key}** &nbsp; <small>_${text}_</small>`)
    .join(`${'&nbsp;'.repeat(4)}\n`);
  const corner = '**<div align="right">Δ</div><div align="left">&nbsp;↔</div>**';

  return [
    `Time per update pass, **${ROUNDS} rounds**`,
    ``,
    `| ${corner} | ${CHANGES.map(n => `**${n}**<br><br>`).join(' | ')} |`,
    `| :--- | ${CHANGES.map(() => '---:').join(' | ')} |`,
    ...rows.map(row => `| ${[label(row), ...CHANGES.map(n => cell(row, n))].join(' | ')} |`),
    ``,
    `**${summaryHead}** <small>${summaryDetail}</small>`,
    '',
    keyLegend,
  ].join('\n');
};

const markdown = (): string => `${markdownUpdates()}\n\n${markdownPlanning()}`;

const json = (): unknown => {
  if (!then) {
    return {
      results: results.map(r => ({ map: r.map, changes: r.changes, ...r.timings.Now })),
      planning: planResults.map(r => ({ map: r.map, workload: r.workload, us: round(r.timings.Now!) })),
    };
  }

  return {
    // biome-ignore lint/suspicious/noThenProperty: plain JSON output, never awaited
    builds: { then: release ? then.label : then.dir, now: now.dir },
    median: MEDIAN,
    results: results.map(r => ({
      map: r.map,
      changes: r.changes,
      // biome-ignore lint/suspicious/noThenProperty: plain JSON output, never awaited
      then: r.timings.Then,
      now: r.timings.Now,
      speedup: { single: speedup(r, 'single'), batched: speedup(r, 'batched') },
    })),
    planning: {
      median: PLAN_MEDIAN,
      results: planResults.map(r => ({
        map: r.map,
        workload: r.workload,
        // biome-ignore lint/suspicious/noThenProperty: plain JSON output, never awaited
        then: round(r.timings.Then!),
        now: round(r.timings.Now!),
        speedup: planSpeedup(r),
      })),
    },
  };
};

/** Generated docs block: what ran where (and which builds, when comparing), then the Markdown matrix. */
const docs = (): string => {
  const env = [`Node ${process.version.split('.')[0]}`, cpus()[0]?.model.replace('Processor', '').trim(), `${arch()}`]
    .filter(Boolean)
    .join(' · ');

  const compared = then ? `Then: \`${then.label}\` · Now: \`${now.label}\`\n\n` : '';

  return `\nHost: _${env}_\n\n${compared}${markdown()}\n`;
};

if (docsTemplate) {
  writeFileSync(DOCS_FILE, docsTemplate.before + docs() + docsTemplate.after);
  if (!IS_SILENT) {
    console.error(`Updated ${short(DOCS_FILE)}\n`);
  }
}

if (!IS_SILENT) {
  const output = IS_OUTPUT_JSON
    ? JSON.stringify(json(), undefined, 2)
    : IS_OUTPUT_PRETTY
      ? pretty()
      : IS_OUTPUT_MD
        ? docs().trim()
        : markdown();
  console.log(output);
}

// Fail the comparison when Then is faster beyond noise, e.g. for CI. Each
// suite counts on its own, so gains in one cannot hide a regression in the other.
const slower = then
  ? [...(MEDIAN <= 1 - NOISE ? ['cost updates'] : []), ...(PLAN_MEDIAN! <= 1 - NOISE ? ['path planning'] : [])]
  : [];
if (slower.length > 0) {
  if (!IS_SILENT) {
    console.error(`\nThen is faster than Now beyond the ${NOISE * 100} % noise margin: ${slower.join(', ')}`);
  }
  process.exitCode = 1;
}
