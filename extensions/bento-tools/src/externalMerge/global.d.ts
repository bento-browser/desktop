import type { ExternalSessionCandidate, ExternalSessionSnapshot } from './sourceTypes';

declare global {
  namespace browser {
    const bentoExternalSessions: {
      listCandidates(): Promise<ExternalSessionCandidate[]>;
      readSnapshot(sourceId: string): Promise<ExternalSessionSnapshot>;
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
