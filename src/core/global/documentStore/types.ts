/** Durable workspace state stored beside a project document store. */
export interface DocumentViewState {
  lineIndex?: number;
}

/** A lightweight project document store reference carried with an opened document. */
export interface DocumentRef {
  id?: string;
  /** Optimistic-concurrency token returned by the last load or save. */
  revision?: number;
  name?: string;
  group?: string;
  /** Cover asset name resolved by the documentStore when the chart was written. */
  background?: string;
  /** Generated low-resolution cover used by welcome-page previews. */
  thumbnail?: string;
  assetFolders?: string[];
  viewState?: DocumentViewState;
}
