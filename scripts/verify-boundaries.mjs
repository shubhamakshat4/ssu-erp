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
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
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

if (failures > 0) {
  console.log(`\n${failures} of ${CASES.length} boundary checks failed.`);
  process.exitCode = 1;
} else {
  console.log(`\nAll ${CASES.length} boundary checks passed.`);
}
