/// <reference types="vite/client" />

declare module 'virtual:team-screenshot-catalog' {
  export const entries: import('./ui/timeline/screenshot/reviewCatalog').CatalogEntries;
  export const keys: readonly (readonly string[])[];
  export const artworkUrl: string;
}
