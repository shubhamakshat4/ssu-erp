/**
 * Proves the module boundary rule actually bites.
 *
 * Phase 0 acceptance requires that "a deliberate cross-module import fails
 * lint". A permanently-broken file in `src/` would make `pnpm lint` red
 * forever, so instead this script writes each violation, lints it, asserts the
 * expected outcome, and removes every file it created.
 *
 * Note that `import/no-restricted-paths` only reports on imports that actually
 * resolve, so a case that reaches into another module has to create the file it
 * reaches for. A check that silently passes because its target did not exist
 * would be worse than no check at all.
 *
 * Run this in CI alongside `pnpm lint`.
 */
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BOUNDARY_RULE = 'import/no-restricted-paths';

const STUB = 'export type Stub = string;\n';

/**
 * `subject` is the file that gets linted. `fixtures` are the files it imports,
 * created so the import resolves. `shouldFail: false` cases guard the opposite
 * risk — a rule so broad it forbids the structure CLAUDE.md §2.5 prescribes.
 */
const CASES = [
  {
    name: 'business module reaching into another module past its api/',
    rule: BOUNDARY_RULE,
    shouldFail: true,
    fixtures: [{ path: 'src/modules/platform/identity/domain/__boundary_target__.ts', source: STUB }],
    subject: {
      path: 'src/modules/business/leave/application/__boundary_check__.ts',
      source: "import type { Stub } from '@/modules/platform/identity/domain/__boundary_target__';\nexport type Use = Stub;\n",
    },
  },
  {
    name: 'platform module depending on a business module',
    rule: BOUNDARY_RULE,
    shouldFail: true,
    fixtures: [{ path: 'src/modules/business/leave/api/__boundary_target__.ts', source: STUB }],
    subject: {
      path: 'src/modules/platform/approval/application/__boundary_check__.ts',
      source: "import type { Stub } from '@/modules/business/leave/api/__boundary_target__';\nexport type Use = Stub;\n",
    },
  },
  {
    name: 'module ui reaching into another module past its api/',
    rule: BOUNDARY_RULE,
    shouldFail: true,
    fixtures: [
      { path: 'src/modules/platform/calendar/infrastructure/__boundary_target__.ts', source: STUB },
    ],
    subject: {
      path: 'src/modules/business/leave/ui/__boundary_check__.ts',
      source: "import type { Stub } from '@/modules/platform/calendar/infrastructure/__boundary_target__';\nexport type Use = Stub;\n",
    },
  },
  {
    name: 'route or lib code reaching into a module past its api/',
    rule: BOUNDARY_RULE,
    shouldFail: true,
    fixtures: [{ path: 'src/modules/platform/access/application/__boundary_target__.ts', source: STUB }],
    subject: {
      path: 'src/app/__boundary_check__.ts',
      source: "import type { Stub } from '@/modules/platform/access/application/__boundary_target__';\nexport type Use = Stub;\n",
    },
  },
  {
    name: 'business module importing a platform module through its api/ (permitted)',
    rule: BOUNDARY_RULE,
    shouldFail: false,
    fixtures: [{ path: 'src/modules/platform/calendar/api/__boundary_target__.ts', source: STUB }],
    subject: {
      path: 'src/modules/business/leave/application/__boundary_check__.ts',
      source: "import type { Stub } from '@/modules/platform/calendar/api/__boundary_target__';\nexport type Use = Stub;\n",
    },
  },
  {
    name: 'module importing its own domain from its own application (permitted, CLAUDE.md §2.5)',
    rule: BOUNDARY_RULE,
    shouldFail: false,
    fixtures: [{ path: 'src/modules/business/leave/domain/__boundary_target__.ts', source: STUB }],
    subject: {
      path: 'src/modules/business/leave/application/__boundary_check__.ts',
      source: "import type { Stub } from '@/modules/business/leave/domain/__boundary_target__';\nexport type Use = Stub;\n",
    },
  },
  {
    name: 'process.env read outside src/lib/config.ts',
    rule: 'no-restricted-syntax',
    shouldFail: true,
    fixtures: [],
    subject: {
      path: 'src/modules/platform/access/application/__boundary_check__.ts',
      source: 'export const secret = process.env.AUTH_SECRET;\n',
    },
  },
  {
    name: 'Prisma imported outside infrastructure/',
    rule: 'no-restricted-imports',
    shouldFail: true,
    fixtures: [],
    subject: {
      path: 'src/modules/business/leave/domain/__boundary_check__.ts',
      source: "import { PrismaClient } from '@prisma/client';\nexport type Client = PrismaClient;\n",
    },
  },
  {
    name: 'React imported into a domain/ folder',
    rule: 'no-restricted-imports',
    shouldFail: true,
    fixtures: [],
    subject: {
      path: 'src/modules/business/leave/domain/__boundary_check__.ts',
      source: "import type { ReactNode } from 'react';\nexport type Node = ReactNode;\n",
    },
  },
];

const eslint = new ESLint({ cwd: ROOT });

async function write(file) {
  const absolute = join(ROOT, file.path);
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, file.source, 'utf8');
  return absolute;
}

async function runCase(testCase) {
  const written = [];
  try {
    for (const fixture of testCase.fixtures) written.push(await write(fixture));
    const subject = await write(testCase.subject);
    written.push(subject);

    const [result] = await eslint.lintFiles([subject]);
    const messages = result?.messages ?? [];
    const hits = messages.filter((message) => message.ruleId === testCase.rule);
    return {
      passed: testCase.shouldFail ? hits.length > 0 : hits.length === 0,
      detail: hits[0]?.message ?? messages[0]?.message ?? '',
    };
  } finally {
    for (const path of written) await rm(path, { force: true });
  }
}

let failures = 0;

for (const testCase of CASES) {
  const { passed, detail } = await runCase(testCase);
  const expectation = testCase.shouldFail ? 'must fail lint' : 'must pass lint';

  if (passed) {
    console.log(`  ok   ${testCase.name} — ${expectation}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${testCase.name} — ${expectation}`);
    if (detail) console.log(`       ${detail}`);
  }
}

// ---------------------------------------------------------------------------
// The module dependency graph must stay acyclic.
//
// The lint rule enforces that modules talk only through `api/`; it says nothing
// about *direction*. Two modules that each import the other's api pass lint
// perfectly and are still a cycle — and a cycle is what turns "extract this
// module later" from a decision into an excavation.
//
// The graph is read from the imports themselves rather than declared, so it
// cannot drift out of date.
// ---------------------------------------------------------------------------

const MODULE_IMPORT = /@\/modules\/(platform|business)\/([a-z-]+)\/api/g;

async function* sourceFiles(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      yield* sourceFiles(path);
    } else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.test.ts')) {
      yield path;
    }
  }
}

async function buildModuleGraph() {
  const root = join(ROOT, 'src', 'modules');
  const graph = new Map();

  for await (const file of sourceFiles(root)) {
    const parts = relative(root, file).split(sep);
    const [layer, name] = parts;
    if (layer === undefined || name === undefined) continue;

    const self = `${layer}/${name}`;
    const edges = graph.get(self) ?? new Set();

    for (const match of (await readFile(file, 'utf8')).matchAll(MODULE_IMPORT)) {
      const target = `${match[1]}/${match[2]}`;
      if (target !== self) edges.add(target);
    }

    graph.set(self, edges);
  }

  return graph;
}

/** Depth-first search returning the first cycle found, as a readable path. */
function findCycle(graph) {
  const visiting = new Set();
  const done = new Set();

  const walk = (node, path) => {
    if (visiting.has(node)) return [...path.slice(path.indexOf(node)), node];
    if (done.has(node)) return null;

    visiting.add(node);
    for (const next of graph.get(node) ?? []) {
      const cycle = walk(next, [...path, node]);
      if (cycle !== null) return cycle;
    }
    visiting.delete(node);
    done.add(node);
    return null;
  };

  for (const node of graph.keys()) {
    const cycle = walk(node, []);
    if (cycle !== null) return cycle;
  }
  return null;
}

const graph = await buildModuleGraph();
const cycle = findCycle(graph);

console.log('');
if (cycle === null) {
  const edges = [...graph.entries()].filter(([, targets]) => targets.size > 0);
  console.log('  ok   the module dependency graph is acyclic');
  for (const [from, targets] of edges.sort(([a], [b]) => a.localeCompare(b))) {
    console.log(`       ${from} → ${[...targets].sort().join(', ')}`);
  }
} else {
  failures += 1;
  console.log(`  FAIL the module dependency graph contains a cycle: ${cycle.join(' → ')}`);
}

const total = CASES.length + 1;

if (failures > 0) {
  console.log(`\n${failures} of ${total} boundary checks failed.`);
  process.exitCode = 1;
} else {
  console.log(`\nAll ${total} boundary checks passed.`);
}
