/**
 * In-process domain event bus (CLAUDE.md §2.6).
 *
 * The interface is deliberately async and fire-and-forget so a durable broker
 * can be dropped in later without touching a single publisher.
 *
 * Naming: `<module>.<entity>.<pastTenseVerb>`.
 * Every envelope carries eventId, occurredAt, actorAffiliationId and version.
 *
 * A subscriber that throws never fails the publisher. Business transactions do
 * not roll back because a listener was broken.
 */
import { randomUUID } from 'node:crypto';

import { logger } from '@/lib/logger';

/**
 * Payloads for the events Release 1 publishes.
 *
 * Contracts are additive (CLAUDE.md §2.3 rule 6): add fields to these, never
 * remove, rename or repurpose one. Later releases append new keys to the map.
 */
export interface DomainEventPayloads {
  'identity.person.created': { readonly personId: string };
  'affiliation.employment.started': { readonly affiliationId: string; readonly personId: string };
  'affiliation.employment.confirmed': { readonly affiliationId: string };
  'affiliation.assignment.changed': { readonly affiliationId: string; readonly assignmentId: string };
  'affiliation.employment.ended': { readonly affiliationId: string };
  'approval.request.approved': { readonly requestId: string };
  'approval.request.rejected': { readonly requestId: string };
  'approval.request.returned': { readonly requestId: string };
  'leave.application.approved': { readonly applicationId: string; readonly affiliationId: string };
  'leave.balance.adjusted': { readonly affiliationId: string; readonly leaveTypeId: string };
}

export type DomainEventName = keyof DomainEventPayloads;

export interface DomainEvent<TName extends DomainEventName = DomainEventName> {
  readonly eventId: string;
  readonly name: TName;
  readonly occurredAt: Date;
  /** The affiliation that caused the event. Null only for system-initiated jobs. */
  readonly actorAffiliationId: string | null;
  /** Envelope version. Bumped when the payload shape changes incompatibly. */
  readonly version: number;
  readonly payload: DomainEventPayloads[TName];
}

export type DomainEventHandler<TName extends DomainEventName> = (
  event: DomainEvent<TName>,
) => void | Promise<void>;

export interface PublishOptions {
  readonly actorAffiliationId: string | null;
  readonly version?: number;
  /** Supplied by tests and by replay. Generated when absent. */
  readonly eventId?: string;
  readonly occurredAt?: Date;
}

const DEFAULT_EVENT_VERSION = 1;

type HandlerRegistry = Map<DomainEventName, Set<DomainEventHandler<DomainEventName>>>;

export interface EventBus {
  subscribe<TName extends DomainEventName>(name: TName, handler: DomainEventHandler<TName>): () => void;
  publish<TName extends DomainEventName>(
    name: TName,
    payload: DomainEventPayloads[TName],
    options: PublishOptions,
  ): Promise<DomainEvent<TName>>;
  /** Test helper. Drops every subscription. */
  clear(): void;
}

export function createEventBus(): EventBus {
  const handlers: HandlerRegistry = new Map();

  return {
    subscribe(name, handler) {
      const existing = handlers.get(name) ?? new Set();
      existing.add(handler as DomainEventHandler<DomainEventName>);
      handlers.set(name, existing);
      return () => {
        existing.delete(handler as DomainEventHandler<DomainEventName>);
      };
    },

    async publish(name, payload, options) {
      const event = {
        eventId: options.eventId ?? randomUUID(),
        name,
        occurredAt: options.occurredAt ?? new Date(),
        actorAffiliationId: options.actorAffiliationId,
        version: options.version ?? DEFAULT_EVENT_VERSION,
        payload,
      } as DomainEvent<typeof name>;

      const subscribers = handlers.get(name);
      if (subscribers === undefined || subscribers.size === 0) return event;

      // Settled, not all: one broken subscriber must not take down the others,
      // and must never fail the transaction that published the event.
      const outcomes = await Promise.allSettled(
        [...subscribers].map(async (handler) => handler(event as DomainEvent<DomainEventName>)),
      );

      for (const outcome of outcomes) {
        if (outcome.status === 'rejected') {
          logger.error('domain event handler failed', {
            event: name,
            eventId: event.eventId,
            reason: outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason),
          });
        }
      }

      return event;
    },

    clear() {
      handlers.clear();
    },
  };
}

/**
 * Application-wide bus. Held on `globalThis` so Next.js hot reload does not
 * strand subscriptions on a discarded module instance.
 */
const globalForEvents = globalThis as unknown as { __ssuEventBus?: EventBus };

export const events: EventBus = globalForEvents.__ssuEventBus ?? createEventBus();
globalForEvents.__ssuEventBus = events;
