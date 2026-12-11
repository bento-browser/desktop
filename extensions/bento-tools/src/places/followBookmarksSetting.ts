// Starts and stops the Bookmarks manager's store with its Settings switch. The background calls
// this once the settings have loaded, never before: a start ahead of them would read Places with
// the manager off. Boot does not wait for the read: the start announces its snapshot.
import type { BentoSettings } from '@shared/protocol';
import type { PlacesBookmarksStore } from './PlacesBookmarksStore';

interface SettingsSource {
  snapshot(): BentoSettings;
  onChange(listener: (next: BentoSettings) => void): () => void;
}

/**
 * Starts the store when the stored setting is on, and follows later changes of it: on starts it
 * and sends the snapshot to the open documents, off stops it. Other settings changes do nothing,
 * so a failed load is retried only by `bookmarks/requestSnapshot`. The boot start announces its
 * result too, since documents may connect while it reads. Resolves when the boot start settles.
 */
export function followBookmarksSetting(
  settings: SettingsSource,
  bookmarks: Pick<PlacesBookmarksStore, 'init' | 'stop'>,
): Promise<void> {
  let on = settings.snapshot().bookmarksEnabled === true;
  settings.onChange((next) => {
    const nextOn = next.bookmarksEnabled === true;
    if (nextOn === on) return;
    on = nextOn;
    // Inside the settings broadcast: a throw would keep later listeners from the change.
    try {
      if (on) void bookmarks.init({ announce: true });
      else bookmarks.stop();
    } catch (err) {
      console.error('[bento-tools] following the Bookmarks manager setting failed:', err);
    }
  });
  return on ? bookmarks.init({ announce: true }) : Promise.resolve();
}
