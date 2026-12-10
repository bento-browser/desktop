// Starts and stops the Bookmarks manager's store with its Settings switch. The background calls
// this once the settings have loaded, never before: a start ahead of them would read Places with
// the manager off.
import type { BentoSettings } from '@shared/protocol';
import type { PlacesBookmarksStore } from './PlacesBookmarksStore';

interface SettingsSource {
  snapshot(): BentoSettings;
  onChange(listener: (next: BentoSettings) => void): () => void;
}

/**
 * Starts the store when the stored setting is on, and follows later changes: on starts it and
 * sends the snapshot to the open documents, off stops it. The listener runs for every settings
 * change; `init` and `stop` are no-ops when nothing changed. Resolves when the boot start settles.
 */
export function followBookmarksSetting(
  settings: SettingsSource,
  bookmarks: Pick<PlacesBookmarksStore, 'init' | 'stop'>,
): Promise<void> {
  settings.onChange((next) => {
    // Inside the settings broadcast: a throw would keep later listeners from the change.
    try {
      if (next.bookmarksEnabled === true) void bookmarks.init({ announce: true });
      else bookmarks.stop();
    } catch (err) {
      console.error('[bento-tools] following the Bookmarks manager setting failed:', err);
    }
  });
  return settings.snapshot().bookmarksEnabled === true ? bookmarks.init() : Promise.resolve();
}
