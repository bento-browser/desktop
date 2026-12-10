// Pointer drag for the content area, in the PinnedPanels pattern: a press becomes a drag after 4px
// of movement, the pointer is captured only then (so a click still reaches its target), the
// insertion line is an overlay that never reflows the nodes, and nothing is sent until the
// pointer is released. Sources are the selected nodes of the content or an open tab of the drawer;
// targets are a folder (a tile or row of the content, or a row of the folder tree: the drop goes
// into it) or a slot between the nodes of a folder shown in its own order.
//
// While a drag runs the hook draws imperatively (a clone of the pressed element follows the
// pointer, the line or the highlighted target follows the drop) from one animation frame loop that
// also scrolls the list under the pointer near its edges, so a pointer move costs no React render.
// React hears only of the start and the end.
//
// Once a press has become a drag, what is under it must not activate when the button is released,
// however the drag ended (dropped, or cancelled with Esc while the button is still down): the click
// suppressor stays armed from the start of the drag until that release has passed.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { createClickSuppressor } from './clickSuppressor';
import { contains, contentDrop, type Box, type DropLine, type NodeBox } from './drop';
import { recordFlip, type FlipRecord } from './flip';
import type { ViewLayout } from './types';

export type DragSource =
  { kind: 'nodes'; guids: readonly string[] } | { kind: 'tab'; id: number };

/** Where a drop lands: into a folder (appended), or at a slot of the shown folder. */
export type DropTarget = { kind: 'into'; guid: string } | { kind: 'slot'; slot: number };

/** The press has to move this far before it is a drag. */
const DRAG_THRESHOLD_PX = 4;
/** Autoscroll: how close to an edge scrolling starts, and how far it moves per frame. */
const EDGE_PX = 48;
const SCROLL_STEP_PX = 14;

interface Target {
  drop: DropTarget;
  line: DropLine | null;
  /** The folder to highlight, for a drop into one. */
  element: Element | null;
}

interface Session {
  source: DragSource;
  element: HTMLElement;
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  dragging: boolean;
  captured: boolean;
  ghost: HTMLElement | null;
  /** Where the pointer was in the pressed element when the press began. */
  grabX: number;
  grabY: number;
  rootLeft: number;
  rootTop: number;
  target: Target | null;
  highlighted: Element | null;
  frame: number;
  stop: () => void;
}

export interface NodeDragConfig {
  rootRef: RefObject<HTMLElement | null>;
  /** The content's listbox: the drop area for slots, and a scroller. */
  contentRef: RefObject<HTMLElement | null>;
  layout: ViewLayout;
  /** The nodes shown, so an append is the slot after the last. */
  count: number;
  /** Slots order a real folder: it is shown in its own order, not searched or sorted. */
  reorderable: boolean;
  /** The content takes an open tab (a real folder, not a tag or a search). */
  appendable: boolean;
  canDropInto: (guid: string, source: DragSource) => boolean;
  /** Called on release over a target; the view sends the move or the save. */
  onDrop: (source: DragSource, target: DropTarget) => void;
  /** Where everything was just before a drop, for the settle once the mirror changes. */
  onFlip: (record: FlipRecord) => void;
}

function boxOf(element: Element): Box {
  const { left, top, right, bottom } = element.getBoundingClientRect();
  return { left, top, right, bottom };
}

/** Marks the folder a drop would go into; clears the mark it set before. */
function highlight(session: Session, element: Element | null): void {
  if (session.highlighted === element) return;
  session.highlighted?.removeAttribute('data-bm-drop-target');
  element?.setAttribute('data-bm-drop-target', '');
  session.highlighted = element;
}

const GHOST_STRIP = [
  'data-bm-guid',
  'data-bm-tab-id',
  'data-bm-flip',
  'data-bm-url',
  'data-bm-index',
  'role',
];

export function useNodeDrag(config: NodeDragConfig) {
  const configRef = useRef(config);
  configRef.current = config;
  const sessionRef = useRef<Session | null>(null);
  const [suppressor] = useState(() => createClickSuppressor(() => window));
  const lineRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<DragSource | null>(null);

  const nodeBox = (element: Element): NodeBox => {
    const kind = element.getAttribute('data-kind');
    return {
      guid: element.getAttribute('data-bm-guid') ?? '',
      index: Number(element.getAttribute('data-bm-index') ?? 0),
      kind: kind === 'folder' || kind === 'separator' ? kind : 'bookmark',
      box: boxOf(element),
    };
  };

  const targetAt = useCallback((session: Session): Target | null => {
    const { contentRef, layout, count, reorderable, appendable, canDropInto } = configRef.current;
    const { source } = session;
    const point = { x: session.x, y: session.y };
    const hit = document.elementFromPoint(point.x, point.y);

    const treeRow = hit?.closest('[data-bm-tree-guid]');
    if (treeRow) {
      const guid = treeRow.getAttribute('data-bm-tree-guid') ?? '';
      return canDropInto(guid, source)
        ? { drop: { kind: 'into', guid }, line: null, element: treeRow }
        : null;
    }

    const content = contentRef.current;
    if (!content || !contains(boxOf(content), point)) return null;
    // Nodes take a slot only in a folder shown in its own order; a tab is saved into any folder.
    const takesSlot = source.kind === 'nodes' ? reorderable : appendable;

    const node = hit?.closest('[data-bm-guid]') ?? null;
    const boxes = node
      ? [nodeBox(node)]
      : Array.from(content.querySelectorAll('[data-bm-guid]'), nodeBox);
    const result = contentDrop(boxes, point, layout);
    if (!result) {
      // An empty folder: anywhere in it appends.
      return takesSlot ? { drop: { kind: 'slot', slot: 0 }, line: null, element: null } : null;
    }
    if (result.kind === 'into') {
      return canDropInto(result.guid, source)
        ? { drop: { kind: 'into', guid: result.guid }, line: null, element: node }
        : null;
    }
    if (!takesSlot) return null;
    // An open tab dropped on a folder shown in another order is appended.
    if (source.kind === 'tab' && !reorderable) {
      return { drop: { kind: 'slot', slot: count }, line: null, element: null };
    }
    return { drop: { kind: 'slot', slot: result.slot }, line: result.line, element: null };
  }, []);

  const draw = useCallback(
    (session: Session) => {
      const line = lineRef.current;
      const content = configRef.current.contentRef.current;
      const target = targetAt(session);
      session.target = target;
      if (session.ghost) {
        session.ghost.style.transform = `translate(${session.x - session.rootLeft - session.grabX}px, ${
          session.y - session.rootTop - session.grabY
        }px)`;
      }
      highlight(session, target?.element ?? null);
      // A drop that appends to a folder with no line to show lights up the whole content.
      content?.toggleAttribute(
        'data-bm-drop-active',
        target?.drop.kind === 'slot' && target.line === null,
      );
      if (!line) return;
      if (!target?.line) {
        line.hidden = true;
        return;
      }
      const style = line.style;
      const shown = target.line;
      if (shown.orientation === 'vertical') {
        line.dataset.orientation = 'vertical';
        style.left = `${shown.x - session.rootLeft}px`;
        style.top = `${shown.top - session.rootTop}px`;
        style.width = '';
        style.height = `${shown.bottom - shown.top}px`;
      } else {
        line.dataset.orientation = 'horizontal';
        style.left = `${shown.left - session.rootLeft}px`;
        style.top = `${shown.y - session.rootTop}px`;
        style.width = `${shown.right - shown.left}px`;
        style.height = '';
      }
      line.hidden = false;
    },
    [targetAt],
  );

  /** Scrolls the list under the pointer (content, folder tree or drawer) near its top or bottom. */
  const autoscroll = useCallback((session: Session) => {
    const scroller = document
      .elementFromPoint(session.x, session.y)
      ?.closest<HTMLElement>('[data-bm-scroll]');
    if (!scroller) return;
    const area = boxOf(scroller);
    if (session.y < area.top + EDGE_PX) scroller.scrollTop -= SCROLL_STEP_PX;
    else if (session.y > area.bottom - EDGE_PX) scroller.scrollTop += SCROLL_STEP_PX;
  }, []);

  const perform = useCallback((session: Session) => {
    const { rootRef, onDrop, onFlip } = configRef.current;
    const { source, target } = session;
    if (!target || !rootRef.current) return;
    const flip = recordFlip(rootRef.current);
    // The dragged node settles from where it was let go, not from where it sat.
    const ghost = session.ghost?.getBoundingClientRect();
    if (ghost && source.kind === 'nodes' && source.guids.length === 1) {
      flip.rects.set(source.guids[0]!, ghost);
    }
    onFlip(flip);
    onDrop(source, target.drop);
  }, []);

  const finish = useCallback(
    (commit: boolean) => {
      const session = sessionRef.current;
      if (!session) return;
      sessionRef.current = null;
      session.stop();
      cancelAnimationFrame(session.frame);
      if (session.captured) {
        try {
          session.element.releasePointerCapture(session.pointerId);
        } catch {
          // The capture may already be released by a cancelled pointer.
        }
      }
      if (session.dragging) {
        const { rootRef, contentRef } = configRef.current;
        rootRef.current?.removeAttribute('data-bm-dragging');
        contentRef.current?.removeAttribute('data-bm-drop-active');
        highlight(session, null);
        if (lineRef.current) lineRef.current.hidden = true;
        if (commit) perform(session);
        session.ghost?.remove();
        setActive(null);
      }
    },
    [perform],
  );

  const startDragging = useCallback(
    (session: Session) => {
      const root = configRef.current.rootRef.current;
      if (!root) return;
      session.dragging = true;
      // Armed until the button is released and its click has passed, whatever ends the drag first.
      suppressor.begin(session.pointerId, false);
      try {
        session.element.setPointerCapture(session.pointerId);
        session.captured = true;
      } catch {
        // Without capture the drag works while the pointer stays inside the window.
      }
      const pressed = session.element;
      const box = pressed.getBoundingClientRect();
      const rootBox = root.getBoundingClientRect();
      session.rootLeft = rootBox.left;
      session.rootTop = rootBox.top;
      session.grabX = session.startX - box.left;
      session.grabY = session.startY - box.top;
      const ghost = pressed.cloneNode(true) as HTMLElement;
      for (const node of [ghost, ...ghost.querySelectorAll('[id]')]) node.removeAttribute('id');
      for (const name of GHOST_STRIP) ghost.removeAttribute(name);
      ghost.classList.add('bento-bookmarks__ghost');
      ghost.setAttribute('aria-hidden', 'true');
      // A grid tile is stretched to its row; pinning both sides keeps the clone that size.
      ghost.style.width = `${box.width}px`;
      ghost.style.height = `${box.height}px`;
      if (session.source.kind === 'nodes' && session.source.guids.length > 1) {
        ghost.dataset.bmCount = String(session.source.guids.length);
      }
      root.append(ghost);
      session.ghost = ghost;
      root.setAttribute('data-bm-dragging', session.source.kind);
      setActive(session.source);
      const tick = () => {
        if (sessionRef.current !== session) return;
        autoscroll(session);
        draw(session);
        session.frame = requestAnimationFrame(tick);
      };
      session.frame = requestAnimationFrame(tick);
    },
    [autoscroll, draw, suppressor],
  );

  const begin = useCallback(
    (event: ReactPointerEvent<HTMLElement>, source: DragSource) => {
      if (event.button !== 0 || sessionRef.current) return;
      // A press with a modifier selects; it is not the start of a drag.
      if (event.shiftKey || event.metaKey || event.ctrlKey) return;
      if (event.target instanceof Element && event.target.closest('[data-bm-no-drag]')) return;
      const element = event.currentTarget;
      const onMove = (move: PointerEvent) => {
        const session = sessionRef.current;
        if (!session || move.pointerId !== session.pointerId) return;
        session.x = move.clientX;
        session.y = move.clientY;
        if (session.dragging) return;
        const dx = move.clientX - session.startX;
        const dy = move.clientY - session.startY;
        if (dx * dx + dy * dy >= DRAG_THRESHOLD_PX ** 2) startDragging(session);
      };
      const onUp = (up: PointerEvent) => {
        if (up.pointerId !== sessionRef.current?.pointerId) return;
        const session = sessionRef.current;
        session.x = up.clientX;
        session.y = up.clientY;
        if (session.dragging) draw(session);
        finish(true);
      };
      const onCancel = () => finish(false);
      const onKey = (key: KeyboardEvent) => {
        if (key.key !== 'Escape' || !sessionRef.current?.dragging) return;
        key.preventDefault();
        key.stopPropagation();
        finish(false);
      };
      const onVisibility = () => {
        if (document.hidden) finish(false);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('keydown', onKey, true);
      window.addEventListener('blur', onCancel);
      document.addEventListener('visibilitychange', onVisibility);
      sessionRef.current = {
        source,
        element,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        x: event.clientX,
        y: event.clientY,
        dragging: false,
        captured: false,
        ghost: null,
        grabX: 0,
        grabY: 0,
        rootLeft: 0,
        rootTop: 0,
        target: null,
        highlighted: null,
        frame: 0,
        stop: () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onCancel);
          window.removeEventListener('keydown', onKey, true);
          window.removeEventListener('blur', onCancel);
          document.removeEventListener('visibilitychange', onVisibility);
        },
      };
    },
    [draw, finish, startDragging],
  );

  // A drag does not outlive the view.
  useEffect(
    () => () => {
      finish(false);
      suppressor.end();
    },
    [finish, suppressor],
  );

  /** True for the press that began a drag, through its release: a click checks it before it
   * selects or opens. */
  const isSuppressed = suppressor.isActive;

  /** Drops the drag in progress for good: the view is going away, so the release is moot. */
  const cancel = useCallback(() => {
    finish(false);
    suppressor.end();
  }, [finish, suppressor]);

  return { begin, active, lineRef, isSuppressed, cancel };
}
