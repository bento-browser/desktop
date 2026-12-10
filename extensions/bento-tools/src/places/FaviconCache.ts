// In-memory LRU of page URL to favicon data URI, or null when Firefox has no icon for the page.
// A Map keeps insertion order, so the first key is the least recently used.

export class FaviconCache {
  readonly #entries = new Map<string, string | null>();

  constructor(readonly limit: number) {}

  /** The cached icon, null for a known absence, undefined when the URL was never fetched. */
  get(url: string): string | null | undefined {
    const entry = this.#entries.get(url);
    if (entry === undefined) return undefined;
    this.#entries.delete(url);
    this.#entries.set(url, entry);
    return entry;
  }

  set(url: string, dataUrl: string | null): void {
    this.#entries.delete(url);
    this.#entries.set(url, dataUrl);
    for (const oldest of this.#entries.keys()) {
      if (this.#entries.size <= this.limit) break;
      this.#entries.delete(oldest);
    }
  }

  /** Whether the URL was cached. */
  delete(url: string): boolean {
    return this.#entries.delete(url);
  }

  clear(): void {
    this.#entries.clear();
  }
}
