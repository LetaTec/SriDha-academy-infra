import {
  CONTENT_WIDTH,
  PAGE,
  PdfCanvas,
  THEME,
  type TextStyle,
} from './pdfCanvas.js';

// Layout building blocks shared by the invoice and the credit note. The
// look is deliberately plain: white page, forest-green headings, a gold
// rule, thin square-cornered boxes, no gradients or shadows.

const LEFT = PAGE.marginX;
const RIGHT = PAGE.marginX + CONTENT_WIDTH;

export type Continuation = () => void;

// Makes room for `height` more points, starting a new page (with its
// continuation heading) when the current one cannot hold it
export const startContinuationPage = (
  canvas: PdfCanvas,
  continuation: string,
): void => {
  canvas.addPage();
  canvas.text(continuation, LEFT, PAGE.top - 12, CONTENT_WIDTH, {
    size: 8,
    color: THEME.muted,
  });
  canvas.rule(LEFT, PAGE.top + 1, RIGHT, THEME.gold, 1);
  canvas.y = PAGE.top + 10;
};

export const ensureSpace = (
  canvas: PdfCanvas,
  height: number,
  continuation: string,
): void => {
  if (canvas.y + height <= PAGE.bottom) return;
  startContinuationPage(canvas, continuation);
};

export const drawHeader = (
  canvas: PdfCanvas,
  header: {
    brand: string;
    legalName: string;
    title: string;
    reference: string;
  },
): void => {
  const leftWidth = CONTENT_WIDTH * 0.5;
  const rightX = LEFT + leftWidth + 10;
  const rightWidth = CONTENT_WIDTH - leftWidth - 10;
  const top = canvas.y;
  const brandHeight = canvas.text(header.brand, LEFT, top, leftWidth, {
    size: 20,
    bold: true,
    color: THEME.green,
  });
  const nameHeight = canvas.text(
    header.legalName,
    LEFT,
    top + brandHeight + 2,
    leftWidth,
    { size: 8, color: THEME.muted },
  );
  const titleHeight = canvas.text(header.title, rightX, top, rightWidth, {
    // A long title (the specimen's marker text) is set smaller
    size: header.title.length > 30 ? 10 : 16,
    bold: true,
    color: THEME.green,
    align: 'right',
  });
  const referenceHeight = canvas.text(
    header.reference,
    rightX,
    top + titleHeight + 2,
    rightWidth,
    { size: 10, bold: true, align: 'right' },
  );
  const bottom =
    top +
    Math.max(brandHeight + 2 + nameHeight, titleHeight + 2 + referenceHeight);
  canvas.rule(LEFT, bottom + 8, RIGHT, THEME.gold, 1.5);
  canvas.y = bottom + 18;
};

// Label / value pairs in two columns
export const drawFacts = (
  canvas: PdfCanvas,
  facts: ReadonlyArray<readonly [string, string]>,
  continuation: string,
): void => {
  const columnWidth = (CONTENT_WIDTH - 20) / 2;
  const labelWidth = 92;
  for (let index = 0; index < facts.length; index += 2) {
    const pair = facts.slice(index, index + 2);
    const heights = pair.map(([, value]) =>
      Math.max(
        canvas.measure(value, columnWidth - labelWidth, { size: 9 }),
        canvas.measure(pair[0][0], labelWidth - 6, { size: 8 }),
      ),
    );
    const rowHeight = Math.max(...heights) + 3;
    ensureSpace(canvas, rowHeight, continuation);
    pair.forEach(([label, value], column) => {
      const x = LEFT + column * (columnWidth + 20);
      canvas.text(label, x, canvas.y, labelWidth - 6, {
        size: 8,
        color: THEME.muted,
      });
      canvas.text(value, x + labelWidth, canvas.y, columnWidth - labelWidth, {
        size: 9,
      });
    });
    canvas.y += rowHeight;
  }
  canvas.y += 6;
};

export type PartyBlock = {
  heading: string;
  // [text, bold]
  lines: ReadonlyArray<readonly [string, boolean]>;
};

// Two boxes side by side; both as tall as the taller
export const drawParties = (
  canvas: PdfCanvas,
  left: PartyBlock,
  right: PartyBlock,
  continuation: string,
): void => {
  const width = (CONTENT_WIDTH - 12) / 2;
  const inner = width - 16;
  const heightOf = (block: PartyBlock) =>
    block.lines.reduce(
      (sum, [line, bold]) =>
        sum + canvas.measure(line, inner, { size: 9, bold }) + 2,
      0,
    ) + 30;
  const boxHeight = Math.max(heightOf(left), heightOf(right));
  ensureSpace(canvas, boxHeight, continuation);
  [left, right].forEach((block, column) => {
    const x = LEFT + column * (width + 12);
    canvas.box(x, canvas.y, width, boxHeight, { stroke: THEME.rule });
    canvas.box(x, canvas.y, width, 18, { fill: THEME.ivory });
    canvas.text(block.heading, x + 8, canvas.y + 5, inner, {
      size: 8,
      bold: true,
      color: THEME.green,
    });
    let y = canvas.y + 26;
    for (const [line, bold] of block.lines) {
      const used = canvas.text(line, x + 8, y, inner, { size: 9, bold });
      y += used + 2;
    }
  });
  canvas.y += boxHeight + 12;
};

export type Column = {
  header: string;
  width: number;
  align?: 'left' | 'right' | 'center';
  bold?: boolean;
};

// A ruled table. Money cells are drawn on one line and never truncated;
// the description column wraps and a row never splits across pages.
export const drawTable = (
  canvas: PdfCanvas,
  columns: ReadonlyArray<Column>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
  continuation: string,
  options: { moneyColumns?: ReadonlySet<number> } = {},
): void => {
  const pad = 6;
  const drawHeaderRow = () => {
    const height =
      Math.max(
        ...columns.map(col =>
          canvas.measure(col.header, col.width - pad * 2, {
            size: 8,
            bold: true,
          }),
        ),
      ) + 10;
    canvas.box(LEFT, canvas.y, CONTENT_WIDTH, height, {
      fill: THEME.ivory,
      stroke: THEME.rule,
    });
    let x = LEFT;
    for (const col of columns) {
      canvas.text(col.header, x + pad, canvas.y + 5, col.width - pad * 2, {
        size: 8,
        bold: true,
        color: THEME.green,
        align: col.align,
      });
      x += col.width;
    }
    canvas.y += height;
  };

  ensureSpace(canvas, 60, continuation);
  drawHeaderRow();
  for (const row of rows) {
    const money = options.moneyColumns ?? new Set<number>();
    const height =
      Math.max(
        ...row.map((cell, index) =>
          money.has(index)
            ? 11
            : canvas.measure(cell, columns[index].width - pad * 2, {
                size: 9,
                bold: columns[index].bold,
              }),
        ),
      ) + 8;
    if (canvas.y + height > PAGE.bottom) {
      ensureSpace(canvas, PAGE.bottom, continuation);
      drawHeaderRow();
    }
    let x = LEFT;
    row.forEach((cell, index) => {
      const style: TextStyle = {
        size: 9,
        bold: columns[index].bold,
        align: columns[index].align,
      };
      canvas.text(
        cell,
        x + pad,
        canvas.y + 5,
        columns[index].width - pad * 2,
        style,
        money.has(index),
      );
      x += columns[index].width;
    });
    canvas.rule(LEFT, canvas.y + height, RIGHT, THEME.rule);
    canvas.y += height;
  }
  canvas.y += 10;
};

export type AmountRow = { label: string; value: string; emphasis?: boolean };

const rowHeight = (row: AmountRow) => (row.emphasis ? 14 : 11) + 8;
const rowsHeight = (rows: ReadonlyArray<AmountRow>) =>
  rows.reduce((sum, row) => sum + rowHeight(row), 0);

// Label / amount rows in a column starting at `top`; returns nothing, the
// caller advances the cursor
const paintAmountRows = (
  canvas: PdfCanvas,
  rows: ReadonlyArray<AmountRow>,
  x: number,
  width: number,
  top: number,
): void => {
  const valueWidth = 110;
  let y = top;
  for (const row of rows) {
    const height = rowHeight(row);
    if (row.emphasis) {
      canvas.box(x, y, width, height, { fill: THEME.green });
    } else {
      canvas.rule(x, y + height, x + width, THEME.rule);
    }
    const color = row.emphasis ? THEME.white : THEME.ink;
    const size = row.emphasis ? 10 : 9;
    canvas.text(row.label, x + 8, y + 5, width - valueWidth - 16, {
      size,
      bold: row.emphasis,
      color,
    });
    canvas.text(
      row.value,
      x + width - valueWidth - 8,
      y + 5,
      valueWidth,
      { size, bold: row.emphasis, color, align: 'right' },
      true,
    );
    y += height;
  }
};

// Right-aligned label / amount rows; the last can be emphasised. The rows
// are one figure group and never split across pages. `beside` puts a second
// group (labelled) on the left, level with the first.
export const drawTotals = (
  canvas: PdfCanvas,
  rows: ReadonlyArray<AmountRow>,
  continuation: string,
  beside?: { heading: string; rows: ReadonlyArray<AmountRow> },
): void => {
  const width = 250;
  const besideHeight = beside ? rowsHeight(beside.rows) + 16 : 0;
  const height = Math.max(rowsHeight(rows), besideHeight);
  ensureSpace(canvas, height, continuation);
  paintAmountRows(canvas, rows, RIGHT - width, width, canvas.y);
  if (beside) {
    canvas.text(beside.heading, LEFT, canvas.y, width, {
      size: 8,
      bold: true,
      color: THEME.green,
    });
    paintAmountRows(canvas, beside.rows, LEFT, width, canvas.y + 14);
  }
  canvas.y += height + 10;
};

export const drawParagraph = (
  canvas: PdfCanvas,
  label: string | null,
  body: string,
  continuation: string,
  style: TextStyle = {},
  keepWithBelow = 0,
): void => {
  const bodyStyle: TextStyle = { size: 9, ...style };
  const labelHeight = label ? 12 : 0;
  const bodyHeight = canvas.measure(body, CONTENT_WIDTH, bodyStyle);
  const height = bodyHeight + labelHeight + 6;
  if (height + keepWithBelow > PAGE.bottom - PAGE.top - 20) {
    // Longer than a page: keep the label with the first lines, then let the
    // text run over as many pages as it needs
    ensureSpace(canvas, labelHeight + 40, continuation);
    if (label) {
      canvas.text(label, LEFT, canvas.y, CONTENT_WIDTH, {
        size: 8,
        bold: true,
        color: THEME.green,
      });
    }
    canvas.y += labelHeight;
    canvas.flow(
      body,
      LEFT,
      CONTENT_WIDTH,
      bodyStyle,
      () => startContinuationPage(canvas, continuation),
      // the 6pt gap below the text is part of what must fit with it
      keepWithBelow > 0 ? keepWithBelow + 6 : 0,
    );
    canvas.y += 6;
    return;
  }
  ensureSpace(canvas, height + keepWithBelow, continuation);
  if (label) {
    canvas.text(label, LEFT, canvas.y, CONTENT_WIDTH, {
      size: 8,
      bold: true,
      color: THEME.green,
    });
  }
  canvas.text(body, LEFT, canvas.y + labelHeight, CONTENT_WIDTH, bodyStyle);
  canvas.y += height;
};

const SIGNATURE_WIDTH = 240;

// Height the signature area needs; what comes before it reserves this so the
// signature is never alone on a page
export const signatureHeight = (canvas: PdfCanvas, wording: string): number =>
  canvas.measure(wording, SIGNATURE_WIDTH, { size: 9 }) + 34;

// Signature area: a rule and the signatory wording beneath it
export const drawSignatory = (
  canvas: PdfCanvas,
  wording: string,
  continuation: string,
): void => {
  const width = SIGNATURE_WIDTH;
  const height = signatureHeight(canvas, wording);
  ensureSpace(canvas, height, continuation);
  const x = RIGHT - width;
  canvas.rule(x, canvas.y + 24, RIGHT, THEME.ink, 0.6);
  canvas.text(wording, x, canvas.y + 28, width, { size: 9, align: 'right' });
  canvas.y += height;
};

// Footer and (specimen) banner on every page, drawn last because the page
// count is only known then
export const drawPageChrome = (
  canvas: PdfCanvas,
  chrome: { banner: string | null; footer: string | null; reference: string },
): void => {
  const { count } = canvas.doc.bufferedPageRange();
  for (let index = 0; index < count; index += 1) {
    canvas.doc.switchToPage(index);
    if (chrome.banner) {
      canvas.box(LEFT, 18, CONTENT_WIDTH, 24, {
        stroke: THEME.danger,
        lineWidth: 1.2,
      });
      canvas.text(chrome.banner, LEFT, 25, CONTENT_WIDTH, {
        size: 11,
        bold: true,
        color: THEME.danger,
        align: 'center',
      });
    }
    canvas.rule(LEFT, 803, RIGHT, THEME.rule);
    canvas.text(chrome.reference, LEFT, 810, CONTENT_WIDTH * 0.6, {
      size: 7.5,
      color: THEME.muted,
    });
    canvas.text(
      `Page ${index + 1} of ${count}`,
      RIGHT - 100,
      810,
      100,
      { size: 7.5, color: THEME.muted, align: 'right' },
      true,
    );
    if (chrome.footer) {
      canvas.text(chrome.footer, LEFT, 821, CONTENT_WIDTH, {
        size: 7.5,
        color: THEME.muted,
      });
    }
  }
};

export { LEFT, RIGHT };
