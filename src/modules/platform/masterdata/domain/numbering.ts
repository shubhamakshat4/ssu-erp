/**
 * Numbering scheme formatting. Pure.
 *
 * The scheme codes are constants because application code refers to them; the
 * *format* is configuration, because ASM-21 is explicit that the university's
 * existing numbering may have to be honoured and nobody has confirmed it yet.
 */

export const NUMBERING_SCHEMES = {
  /** person.university_id — the permanent identifier for a human being. */
  PERSON_UNIVERSITY_ID: 'PERSON_UNIVERSITY_ID',
  /** affiliation.employee_number — issued per employment, not per person. */
  EMPLOYEE_NUMBER: 'EMPLOYEE_NUMBER',
} as const;

export type NumberingSchemeCode = (typeof NUMBERING_SCHEMES)[keyof typeof NUMBERING_SCHEMES];

export interface NumberFormat {
  readonly prefix: string | null;
  readonly suffix: string | null;
  readonly padding: number;
}

export function formatNumber(format: NumberFormat, value: number): string {
  const digits = String(value).padStart(Math.max(format.padding, 1), '0');
  return `${format.prefix ?? ''}${digits}${format.suffix ?? ''}`;
}
