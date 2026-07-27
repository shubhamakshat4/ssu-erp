'use client';

import { useState } from 'react';

import type { OrgTreeNode } from '@/modules/platform/organisation/api/organisation.types';

/**
 * The org tree: expandable, with headcount per node, and reparenting by drag.
 *
 * Drag is an affordance, not the mechanism. Every node also carries a "Move to"
 * select, because a tree that can only be reorganised by dragging is unusable
 * with a keyboard and unusable on a phone — and Phase 14 requires both.
 *
 * The move itself is a server action; this component only decides what to
 * submit. Reparenting is effective-dated and cycle-checked on the server, so a
 * drag that would detach a subtree is refused there and reported here.
 */

export interface OrgTreeProps {
  readonly nodes: readonly OrgTreeNode[];
  /** Every unit, flattened, for the "Move to" select. */
  readonly moveTargets: readonly { id: string; label: string }[];
  readonly onMove: (unitId: string, newParentId: string | null) => void;
  readonly canManage: boolean;
  readonly asOfLabel: string;
}

interface RowProps extends Omit<OrgTreeProps, 'nodes' | 'asOfLabel'> {
  readonly node: OrgTreeNode;
  readonly dragging: string | null;
  readonly setDragging: (id: string | null) => void;
  readonly dropTarget: string | null;
  readonly setDropTarget: (id: string | null) => void;
}

function Row({ node, dragging, setDragging, dropTarget, setDropTarget, moveTargets, onMove, canManage }: RowProps) {
  const [open, setOpen] = useState(true);
  const hasChildren = node.children.length > 0;
  const isDropTarget = dropTarget === node.unit.id && dragging !== node.unit.id;

  return (
    <li>
      <div
        draggable={canManage}
        onDragStart={(event) => {
          setDragging(node.unit.id);
          event.dataTransfer.effectAllowed = 'move';
        }}
        onDragEnd={() => {
          setDragging(null);
          setDropTarget(null);
        }}
        onDragOver={(event) => {
          if (!canManage || dragging === null || dragging === node.unit.id) return;
          event.preventDefault();
          setDropTarget(node.unit.id);
        }}
        onDragLeave={() => setDropTarget(null)}
        onDrop={(event) => {
          event.preventDefault();
          if (dragging !== null && dragging !== node.unit.id) onMove(dragging, node.unit.id);
          setDragging(null);
          setDropTarget(null);
        }}
        className={`flex flex-wrap items-center gap-2 rounded-md px-2 py-1.5 ${
          isDropTarget ? 'bg-primary/10 ring-primary/40 ring-2' : 'hover:bg-muted/40'
        } ${dragging === node.unit.id ? 'opacity-40' : ''}`}
      >
        {hasChildren ? (
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            aria-expanded={open}
            aria-label={`${open ? 'Collapse' : 'Expand'} ${node.unit.name}`}
            className="text-muted-foreground hover:text-foreground h-5 w-5 shrink-0 text-xs"
          >
            {open ? '▾' : '▸'}
          </button>
        ) : (
          <span className="h-5 w-5 shrink-0" aria-hidden />
        )}

        <span className="font-medium">{node.unit.name}</span>
        <span className="text-muted-foreground font-mono text-xs">{node.unit.code}</span>
        <span className="bg-secondary text-secondary-foreground rounded-full px-2 py-0.5 text-xs">
          {node.unit.type.toLowerCase().replace(/_/g, ' ')}
        </span>
        {node.unit.status === 'INACTIVE' && (
          <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-xs">inactive</span>
        )}

        <span className="text-muted-foreground ml-auto text-xs">
          {node.headcount} here
          {node.rollupHeadcount !== node.headcount && ` · ${node.rollupHeadcount} including sub-units`}
        </span>

        {canManage && (
          <label className="flex items-center gap-1 text-xs">
            <span className="sr-only">Move {node.unit.name} to</span>
            <select
              value=""
              onChange={(event) => {
                const value = event.target.value;
                if (value === '') return;
                onMove(node.unit.id, value === '__root__' ? null : value);
              }}
              className="border-input bg-background h-7 rounded-md border px-2 text-xs"
            >
              <option value="">Move to…</option>
              <option value="__root__">(top level)</option>
              {moveTargets
                .filter((target) => target.id !== node.unit.id)
                .map((target) => (
                  <option key={target.id} value={target.id}>
                    {target.label}
                  </option>
                ))}
            </select>
          </label>
        )}
      </div>

      {hasChildren && open && (
        <ul className="border-border ml-4 border-l pl-3">
          {node.children.map((child) => (
            <Row
              key={child.unit.id}
              node={child}
              dragging={dragging}
              setDragging={setDragging}
              dropTarget={dropTarget}
              setDropTarget={setDropTarget}
              moveTargets={moveTargets}
              onMove={onMove}
              canManage={canManage}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export function OrgTree({ nodes, moveTargets, onMove, canManage, asOfLabel }: OrgTreeProps) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  if (nodes.length === 0) {
    return (
      <div className="border-border text-muted-foreground rounded-lg border border-dashed p-12 text-center text-sm">
        <p className="font-medium">No organisation units exist as of {asOfLabel}.</p>
        <p className="mt-1">Create a top-level unit to start the hierarchy.</p>
      </div>
    );
  }

  return (
    <div>
      {canManage && (
        <p className="text-muted-foreground mb-3 text-xs">
          Drag a unit onto another to move it, or use “Move to”. Reparenting is recorded with an effective date,
          so a report run for an earlier date still shows the old structure.
        </p>
      )}
      <ul className="text-sm">
        {nodes.map((node) => (
          <Row
            key={node.unit.id}
            node={node}
            dragging={dragging}
            setDragging={setDragging}
            dropTarget={dropTarget}
            setDropTarget={setDropTarget}
            moveTargets={moveTargets}
            onMove={onMove}
            canManage={canManage}
          />
        ))}
      </ul>
    </div>
  );
}
