/**
 * Numbering schemes — configuration, not demo data.
 *
 * These have to exist before a person or an affiliation can be created, because
 * CLAUDE.md §4 forbids application code from inventing a user-visible
 * identifier. The formats below are placeholders: ASM-21 is explicit that the
 * university's existing numbering may have to be honoured, and nobody has
 * confirmed it. Changing a format is a row update, not a rebuild.
 *
 * Idempotent — `next_value` is deliberately left alone on re-run, so reseeding
 * never hands out a number that has already been issued.
 */
import { PrismaClient } from '@prisma/client';

const SCHEMES = [
  {
    code: 'PERSON_UNIVERSITY_ID',
    name: 'Person — university id',
    prefix: 'SSU',
    suffix: null,
    padding: 6,
  },
  {
    code: 'EMPLOYEE_NUMBER',
    name: 'Affiliation — employee number',
    prefix: 'EMP',
    suffix: null,
    padding: 5,
  },
];

export async function seedNumberingSchemes(db: PrismaClient): Promise<void> {
  for (const scheme of SCHEMES) {
    await db.numberingScheme.upsert({
      where: { code: scheme.code },
      // Format may be corrected; the counter must never go backwards.
      update: { name: scheme.name, prefix: scheme.prefix, suffix: scheme.suffix, padding: scheme.padding },
      create: { ...scheme, nextValue: 1, status: 'ACTIVE' },
    });
    console.log(`  numbering scheme ${scheme.code} (${scheme.prefix}${'0'.repeat(scheme.padding - 1)}1)`);
  }
}

if (process.argv[1]?.includes('numbering')) {
  const db = new PrismaClient();
  console.log('Seeding numbering schemes…');
  seedNumberingSchemes(db)
    .then(() => console.log('Done.'))
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => db.$disconnect());
}
