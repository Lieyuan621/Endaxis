/// <reference types="vite/client" />

declare module 'virtual:team-screenshot-catalog' {
  import type { CatalogEntries } from '@/ui/timeline/screenshot/reviewCatalog';

  export const entries: CatalogEntries;
  export const keys: readonly (readonly string[])[];
  export const artworkUrl: string;
}
