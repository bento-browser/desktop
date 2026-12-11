import type { ExternalSessionCandidate, ExternalSessionSnapshot } from './sourceTypes';

declare global {
  namespace browser {
    const bentoExternalSessions: {
      listCandidates(): Promise<ExternalSessionCandidate[]>;
      /**
       * Reads a source's latest session. Without `forPreview` it also keeps the session's tab
       * icons for the merge's applyImportedFavicons call.
       */
      readSnapshot(
        sourceId: string,
        options?: { forPreview?: boolean },
      ): Promise<ExternalSessionSnapshot>;
      /**
       * Gives merged, still unloaded tabs the icons the source browser stored for their pages
       * (`url` is the source tab's URL), read from its icon store in one pass. Resolves to how
       * many tabs got one.
       */
      applyImportedFavicons(
        sourceId: string,
        tabs: Array<{ tabId: number; url: string }>,
      ): Promise<number>;
    };
  }
}

export {};
