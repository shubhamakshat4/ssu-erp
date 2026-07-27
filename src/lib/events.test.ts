import { afterEach, describe, expect, it, vi } from 'vitest';

import { createEventBus } from '@/lib/events';
import { resetLogSink, setLogSink, type LogRecord } from '@/lib/logger';

afterEach(() => {
  resetLogSink();
});

describe('createEventBus', () => {
  it('delivers an event to every subscriber', async () => {
    const bus = createEventBus();
    const first = vi.fn();
    const second = vi.fn();

    bus.subscribe('identity.person.created', first);
    bus.subscribe('identity.person.created', second);

    await bus.publish('identity.person.created', { personId: 'p-1' }, { actorAffiliationId: 'a-1' });

    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
  });

  it('stamps the envelope fields CLAUDE.md §2.6 requires', async () => {
    const bus = createEventBus();
    const event = await bus.publish(
      'affiliation.employment.confirmed',
      { affiliationId: 'a-9' },
      { actorAffiliationId: 'hr-1' },
    );

    expect(event.eventId).toMatch(/^[0-9a-f-]{36}$/);
    expect(event.name).toBe('affiliation.employment.confirmed');
    expect(event.occurredAt).toBeInstanceOf(Date);
    expect(event.actorAffiliationId).toBe('hr-1');
    expect(event.version).toBe(1);
    expect(event.payload).toEqual({ affiliationId: 'a-9' });
  });

  it('allows a null actor for system-initiated jobs', async () => {
    const bus = createEventBus();
    const event = await bus.publish(
      'leave.balance.adjusted',
      { affiliationId: 'a-1', leaveTypeId: 'lt-el' },
      { actorAffiliationId: null },
    );
    expect(event.actorAffiliationId).toBeNull();
  });

  it('does not deliver an event to subscribers of a different name', async () => {
    const bus = createEventBus();
    const wrongHandler = vi.fn();
    bus.subscribe('leave.application.approved', wrongHandler);

    await bus.publish('identity.person.created', { personId: 'p-1' }, { actorAffiliationId: null });

    expect(wrongHandler).not.toHaveBeenCalled();
  });

  it('never fails the publisher when a subscriber throws', async () => {
    const records: LogRecord[] = [];
    setLogSink({ write: (record) => records.push(record) });

    const bus = createEventBus();
    const healthy = vi.fn();
    bus.subscribe('leave.application.approved', () => {
      throw new Error('notification dispatch is down');
    });
    bus.subscribe('leave.application.approved', healthy);

    await expect(
      bus.publish(
        'leave.application.approved',
        { applicationId: 'app-1', affiliationId: 'a-1' },
        { actorAffiliationId: 'a-2' },
      ),
    ).resolves.toBeDefined();

    // The broken subscriber must not deprive the healthy one of the event.
    expect(healthy).toHaveBeenCalledOnce();
    expect(records).toHaveLength(1);
    expect(records[0]?.level).toBe('error');
  });

  it('awaits asynchronous subscribers before resolving', async () => {
    const bus = createEventBus();
    let settled = false;
    bus.subscribe('identity.person.created', async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      settled = true;
    });

    await bus.publish('identity.person.created', { personId: 'p-1' }, { actorAffiliationId: null });
    expect(settled).toBe(true);
  });

  it('stops delivering after unsubscribe', async () => {
    const bus = createEventBus();
    const handler = vi.fn();
    const unsubscribe = bus.subscribe('identity.person.created', handler);
    unsubscribe();

    await bus.publish('identity.person.created', { personId: 'p-1' }, { actorAffiliationId: null });
    expect(handler).not.toHaveBeenCalled();
  });

  it('accepts a supplied eventId and occurredAt so events can be replayed', async () => {
    const bus = createEventBus();
    const occurredAt = new Date('2026-01-15T04:30:00.000Z');
    const event = await bus.publish(
      'affiliation.employment.started',
      { affiliationId: 'a-1', personId: 'p-1' },
      { actorAffiliationId: null, eventId: 'fixed-id', occurredAt, version: 2 },
    );

    expect(event.eventId).toBe('fixed-id');
    expect(event.occurredAt).toBe(occurredAt);
    expect(event.version).toBe(2);
  });
});
