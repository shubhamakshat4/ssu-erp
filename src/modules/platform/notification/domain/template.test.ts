import { describe, expect, it } from 'vitest';

import {
  fallbackFor,
  missingPlaceholders,
  placeholdersIn,
  render,
  renderTemplate,
} from '@/modules/platform/notification/domain/template';

describe('render', () => {
  it('substitutes a placeholder', () => {
    expect(render('Hello {{name}}', { name: 'Ananya' })).toBe('Hello Ananya');
  });

  it('substitutes the same placeholder more than once', () => {
    expect(render('{{a}} and {{a}}', { a: 'x' })).toBe('x and x');
  });

  it('tolerates spacing inside the braces', () => {
    expect(render('{{ name }}', { name: 'Ananya' })).toBe('Ananya');
  });

  it('renders a missing value as an em dash, not as the raw placeholder', () => {
    // "from — to —" is obviously broken. "from  to " looks like a formatting
    // quirk and gets ignored.
    expect(render('from {{a}} to {{b}}', {})).toBe('from — to —');
  });

  it('treats null, undefined and empty string alike', () => {
    expect(render('{{a}}{{b}}{{c}}', { a: null, b: undefined, c: '' })).toBe('———');
  });

  it('renders a number', () => {
    expect(render('{{days}} days', { days: 4.5 })).toBe('4.5 days');
  });

  it('leaves text with no placeholders untouched', () => {
    expect(render('Nothing to substitute', {})).toBe('Nothing to substitute');
  });

  it('ignores something that only looks like a placeholder', () => {
    expect(render('{ name } and {{{}}}', { name: 'x' })).toBe('{ name } and {{{}}}');
  });
});

describe('placeholdersIn', () => {
  it('lists each placeholder once', () => {
    expect(placeholdersIn('{{a}} {{b}} {{a}}')).toEqual(['a', 'b']);
  });

  it('returns nothing for a plain string', () => {
    expect(placeholdersIn('plain')).toEqual([]);
  });
});

describe('missingPlaceholders', () => {
  it('names the ones the payload does not supply', () => {
    expect(missingPlaceholders('{{a}} {{b}}', { a: 'given' })).toEqual(['b']);
  });

  it('names none when everything is supplied', () => {
    expect(missingPlaceholders('{{a}}', { a: 'given' })).toEqual([]);
  });
});

describe('renderTemplate', () => {
  const template = {
    subjectTemplate: '{{leaveType}} approved',
    bodyTemplate: 'Your {{leaveType}} from {{fromDate}} to {{toDate}} was approved by {{approver}}.',
  };

  it('renders subject and body together', () => {
    const result = renderTemplate(template, {
      leaveType: 'Casual Leave',
      fromDate: '2026-01-26',
      toDate: '2026-01-28',
      approver: 'Dr Sahoo',
    });
    expect(result.subject).toBe('Casual Leave approved');
    expect(result.body).toContain('from 2026-01-26 to 2026-01-28');
    expect(result.missing).toEqual([]);
  });

  it('reports what was missing without failing', () => {
    // A notification with a gap is still worth sending; refusing to send it
    // would mean nobody is told their leave was approved.
    const result = renderTemplate(template, { leaveType: 'Casual Leave' });
    expect(result.subject).toBe('Casual Leave approved');
    expect([...result.missing].sort()).toEqual(['approver', 'fromDate', 'toDate']);
  });
});

describe('fallbackFor', () => {
  it('says which template was missing', () => {
    const result = fallbackFor('leave.application.approved', { days: 3 });
    expect(result.subject).toContain('leave.application.approved');
    expect(result.body).toContain('No template is configured');
  });

  it('includes the payload so the message still carries the facts', () => {
    expect(fallbackFor('some.code', { days: 3, leaveType: 'CL' }).body).toContain('days: 3');
  });

  it('omits empty values rather than printing blanks', () => {
    expect(fallbackFor('some.code', { a: 'x', b: null }).body).not.toContain('b:');
  });
});
