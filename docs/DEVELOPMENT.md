
## Development

Requires Node.js 22.18 or later, 24 or 26 and later (`engines` in the root `package.json`). The workspace builds, lints and tests both packages and the demo together.

```bash
pnpm install
pnpm build       # dist/ of both packages, also needed by the demo's typecheck and tests
pnpm lint
pnpm typecheck
pnpm test
pnpm test:coverage
pnpm test:perf   # timing-sensitive demo benchmarks (excluded from `pnpm test`)
pnpm check:package
```

Run everything that CI runs:

```bash
pnpm check
```

### Benchmarks

| Package | Command | Measures |
| --- | --- | --- |
| Pathfinder | `pnpm benchmark` | `updateCosts` single vs. batched, as a Markdown table (`--json` for JSON, `--pretty` for a terminal table) |
| Pathfinder | `pnpm benchmark latest` / `pnpm benchmark <other-build>` | The latest release or another build ("Then") against this build ("Now") |
| Crowd | `pnpm benchmark:crowd` | Time per `step()` for 100 to 10,000 agents, spread and jammed, with the default and the ORCA strategy |

Both commands take `--docs` to write their results to [docs/BENCHMARK.md](https://github.com/leptoquark1/openage-pfadfinder/blob/main/docs/BENCHMARK.md).

### Demo

An interactive playground: roaming mobs and moving obstacles on the pathfinder's flow fields, a crowd scene with groups
and switchable crowd strategies, and a live performance panel.

Running the demo requires built packages:

```bash
pnpm build
pnpm --filter @leptoquark1/openage-pfadfinder-demo dev
```

Watch the packages and the demo together with:

```bash
pnpm -r --parallel dev
```
