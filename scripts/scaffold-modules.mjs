/**
 * Creates the module folder tree from CLAUDE.md §2.2 and §2.5.
 *
 * Idempotent: re-running never overwrites an existing file. Run it after adding
 * a module to the lists below, and add the same module to eslint.config.js so
 * the boundary rule covers it.
 */
import { mkdir, writeFile, access } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const PLATFORM_MODULES = {
  identity: 'Person, identifiers, addresses, user accounts',
  organisation: 'Legal entity, org unit, designation, grade, cost centre, location',
  affiliation: 'Affiliation, assignment, employment status history',
  access: 'Roles, permissions, scoped assignment, authorisation',
  calendar: 'Working patterns, holidays, working-day calculation',
  approval: 'Workflows, routing, committees, delegation, decisions',
  document: 'Upload, versioning, expiry, access control',
  notification: 'Templates, dispatch, in-app inbox',
  audit: 'Change capture and query',
  masterdata: 'Reference codes, numbering schemes, bulk import',
};

const BUSINESS_MODULES = {
  employee: 'Employee master (Release 1)',
  leave: 'Configuration, rules engine, application, balance (Release 1)',
  attendance: 'Release 2',
  lifecycle: 'Release 3',
  recruitment: 'Release 4',
  performance: 'Release 5',
};

const LAYERS = {
  api: 'The ONLY folder other modules may import.',
  domain: 'Entities, value objects, business rules. Pure: no I/O, no Prisma, no React.',
  application: 'Use cases and orchestration.',
  infrastructure: 'Repositories and Prisma access. The only place a vendor SDK may be imported.',
  ui: 'React components specific to this module.',
};

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function writeIfAbsent(path, contents) {
  if (await exists(path)) return false;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, contents, 'utf8');
  return true;
}

async function scaffoldModule(layer, name, description) {
  const base = join(ROOT, 'src', 'modules', layer, name);
  let created = 0;

  for (const [folder, note] of Object.entries(LAYERS)) {
    const marker = join(base, folder, '.gitkeep');
    if (await writeIfAbsent(marker, `${note}\n`)) created += 1;
  }

  const barrel = join(base, 'api', 'index.ts');
  const wrote = await writeIfAbsent(
    barrel,
    `/**\n` +
      ` * ${layer}/${name} — ${description}\n` +
      ` *\n` +
      ` * Public surface of this module. Other modules import from here and\n` +
      ` * nowhere else (CLAUDE.md §2.3). Contracts are additive: add exports,\n` +
      ` * never remove, rename or repurpose one.\n` +
      ` */\n` +
      `export {};\n`,
  );
  if (wrote) created += 1;

  return created;
}

const summary = [];

for (const [name, description] of Object.entries(PLATFORM_MODULES)) {
  summary.push([`platform/${name}`, await scaffoldModule('platform', name, description)]);
}
for (const [name, description] of Object.entries(BUSINESS_MODULES)) {
  summary.push([`business/${name}`, await scaffoldModule('business', name, description)]);
}

const total = summary.reduce((sum, [, count]) => sum + count, 0);
console.log(`Scaffolded ${summary.length} modules, ${total} file(s) created.`);
for (const [name, count] of summary) {
  console.log(`  ${count === 0 ? 'ok  ' : 'new '} ${name}${count === 0 ? '' : ` (${count})`}`);
}
