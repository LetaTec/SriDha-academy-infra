import type { LegalConfig, RenderMode } from './document.legal.js';

export type RenderOptions = {
  mode: RenderMode;
  legal: LegalConfig;
};

export type RenderedDocument = {
  bytes: Buffer;
  mode: RenderMode;
  // Every string drawn, in drawing order (sanitised: invisible characters removed)
  texts: string[];
  pageCount: number;
};
