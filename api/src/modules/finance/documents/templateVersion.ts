// Recorded with every stored document. Bump it whenever the rendered output
// of ANY document can change (layout, fonts, wording constants, theme). The
// byte-level golden test (documents.golden.test.ts) fails when output
// changes without a bump. Stored documents are never re-rendered, so a bump
// only affects documents rendered afterwards.
export const TEMPLATE_VERSION = 'sridha-document-v2';
