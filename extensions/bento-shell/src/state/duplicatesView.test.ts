import { beforeEach, describe, expect, it } from 'vitest';
import { useDuplicatesViewStore } from './duplicatesView';

const OP = 'op-1';

describe('duplicates close notice', () => {
  beforeEach(() => {
    useDuplicatesViewStore.setState({ open: true, notice: null, pendingOperationId: null });
  });

  it('waits for the answer, then shows the number that really closed', () => {
    useDuplicatesViewStore.getState().closed(OP);
    expect(useDuplicatesViewStore.getState()).toMatchObject({ open: false, notice: null });

    useDuplicatesViewStore.getState().applyCloseResult({ operationId: OP, count: 2 });
    expect(useDuplicatesViewStore.getState().notice).toEqual({ operationId: OP, count: 2 });
  });

  it('shows nothing when nothing closed, or for a close it is not waiting for', () => {
    const store = useDuplicatesViewStore.getState();
    store.closed(OP);
    store.applyCloseResult({ operationId: 'older', count: 3 });
    expect(useDuplicatesViewStore.getState().notice).toBeNull();
    store.applyCloseResult({ operationId: OP, count: 0 });
    expect(useDuplicatesViewStore.getState()).toMatchObject({
      notice: null,
      pendingOperationId: null,
    });
  });

  it('drops a close still waiting when the notice is cleared (the window changed space)', () => {
    const store = useDuplicatesViewStore.getState();
    store.closed(OP);
    store.clearNotice();
    store.applyCloseResult({ operationId: OP, count: 2 });
    expect(useDuplicatesViewStore.getState().notice).toBeNull();
  });
});
