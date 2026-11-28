// Time per CrowdSimulation.step() for growing crowds, uniformly spread and
// jammed into one spot. Runs the built package: `pnpm benchmark` builds first.
// `--docs` also writes the results into docs/BENCHMARK.md.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { arch, cpus } from 'node:os';
import { relative, resolve } from 'node:path';
import { buildGrid, COST_MIN, Pathfinder } from '@leptoquark1/openage-pfadfinder';
import { CrowdSimulation, DensityCostModel } from '../dist/index.js';

const COUNTS = [100, 500, 1_000, 5_000, 10_000];
const SIZE = 256;
const SECTOR_SIZE = 16;
const WARMUP = 40;
const TICKS = 60;
/** Agents per cell at the start of a jam. */
const JAM_DENSITY = 1.5;

interface Scenario {
  readonly label: string;
  readonly jam: boolean;
  readonly congestion: boolean;
}

/** The columns of the table. */
const SCENARIOS: readonly Scenario[] = [
  { label: 'Uniform', jam: false, congestion: false },
  { label: 'Uniform + congestion', jam: false, congestion: true },
  { label: 'Jam', jam: true, congestion: false },
  { label: 'Jam + congestion', jam: true, congestion: true },
];

const DOCS_FILE = resolve(import.meta.dirname, '../../../docs/BENCHMARK.md');
// markers of its own: the pathfinder's benchmark writes the `benchmark` block
const DOCS_START = '<!-- benchmark-crowd:start -->';
const DOCS_END = '<!-- benchmark-crowd:end -->';

/** The docs around the generated block. */
interface DocsFrame {
  readonly before: string;
  readonly after: string;
}

main(process.argv.slice(2));

function main(args: readonly string[]): void {
  const unknown = args.find(a => a !== '--docs');
  if (unknown !== undefined) {
    fail(`unknown argument "${unknown}", only --docs is supported`);
  }
  // read before measuring, so a missing block doesn't cost a full run
  const docs = args.includes('--docs') ? readDocs() : null;

  const table = renderTable();
  console.log(table);

  if (docs) {
    writeDocs(docs, table);
    console.error(`Updated ${relative(process.cwd(), DOCS_FILE)}`);
  }
}

/** Measures every count in every scenario, as a Markdown table. */
function renderTable(): string {
  const row = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;
  const rows = COUNTS.map(count => {
    const times = SCENARIOS.map(scenario => formatMs(medianStepTime(createCrowd(count, scenario))));
    return row([`**${count.toLocaleString('en')}**`, ...times]);
  });
  return [
    `Median time per \`step()\` (${TICKS} ticks after ${WARMUP} warm-up), ${SIZE}×${SIZE} map, sector size ${SECTOR_SIZE}`,
    '',
    row(['Agents', ...SCENARIOS.map(s => s.label)]),
    row(['---:', ...SCENARIOS.map(() => '---:')]),
    ...rows,
  ].join('\n');
}

function createCrowd(count: number, { jam, congestion }: Scenario): CrowdSimulation {
  const pathfinder = new Pathfinder();
  const costs = new Uint8Array(SIZE * SIZE).fill(COST_MIN);
  pathfinder.addGrid(buildGrid(costs, { width: SIZE, height: SIZE }, SECTOR_SIZE));
  const sim = new CrowdSimulation(pathfinder, 0, {
    timestep: 1 / 20,
    congestion: congestion ? new DensityCostModel() : null,
  });
  const rnd = random(12345);
  const center = SIZE / 2;
  // a jam starts in a square around its one goal
  const side = jam ? Math.sqrt(count / JAM_DENSITY) : SIZE;
  const origin = jam ? center - side / 2 : 0;
  for (let k = 0; k < count; k++) {
    sim.addAgent({
      position: { x: origin + rnd() * side, y: origin + rnd() * side },
      radius: 0.4,
      maxSpeed: 1.5 + rnd(),
      group: k % 8,
      goal: jam ? { ne: center, se: center } : { ne: Math.floor(rnd() * SIZE), se: Math.floor(rnd() * SIZE) },
    });
  }
  return sim;
}

function medianStepTime(sim: CrowdSimulation): number {
  for (let t = 0; t < WARMUP; t++) {
    sim.step();
  }
  const times: number[] = [];
  for (let t = 0; t < TICKS; t++) {
    const start = performance.now();
    sim.step();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

/** Seeded numbers in [0, 1), so every run measures the same crowds. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function formatMs(ms: number): string {
  return `${ms.toFixed(2)}&#x2009;<small>ms</small>`;
}

function readDocs(): DocsFrame {
  const text = existsSync(DOCS_FILE) ? readFileSync(DOCS_FILE, 'utf8') : '';
  const start = text.indexOf(DOCS_START);
  const end = text.indexOf(DOCS_END);
  if (start < 0 || end < start) {
    fail(`--docs: ${DOCS_FILE} needs a "${DOCS_START}" … "${DOCS_END}" block`);
  }
  return { before: text.slice(0, start + DOCS_START.length), after: text.slice(end) };
}

function writeDocs({ before, after }: DocsFrame, table: string): void {
  const host = [`Node ${process.version.split('.')[0]}`, cpus()[0]?.model.replace('Processor', '').trim(), arch()];
  writeFileSync(DOCS_FILE, `${before}\nHost: _${host.filter(Boolean).join(' · ')}_\n\n${table}\n${after}`);
}

/** Wrong call: exit 2. */
function fail(message: string): never {
  console.error(message);
  process.exit(2);
}
