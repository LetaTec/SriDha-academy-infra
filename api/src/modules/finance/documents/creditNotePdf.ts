import { SUPPLIER_CONFIG } from '../gst/gst.config.js';
import { amountInWords } from './amountInWords.js';
import {
  formatSupplyType,
  legalResolver,
  NOT_RECORDED,
  recipientBlock,
  SPECIMEN_BANNER,
  supplierBlock,
  taxRows,
  withNumber,
} from './documentContent.js';
import {
  drawFacts,
  drawHeader,
  drawPageChrome,
  drawParagraph,
  drawParties,
  drawSignatory,
  signatureHeight,
  drawTable,
  drawTotals,
} from './documentLayout.js';
import type { CreditNoteDocumentModel } from './documentModel.js';
import { formatIstDate } from './dates.js';
import { formatBasisPoints, formatRupees } from './money.js';
import { CONTENT_WIDTH, PdfCanvas } from './pdfCanvas.js';
import type { RenderedDocument, RenderOptions } from './renderTypes.js';
import { TEMPLATE_VERSION } from './templateVersion.js';

// Draws the credit note. Everything comes from the stored credit note, its
// invoice's snapshot, the processed refund and the credit notes up to this
// one; nothing is recomputed.
export const renderCreditNotePdf = async (
  model: CreditNoteDocumentModel,
  options: RenderOptions,
): Promise<RenderedDocument> => {
  const invoice = model.invoice;
  const legal = legalResolver(options.legal, options.mode);
  const specimen = options.mode === 'SPECIMEN';
  const title = legal('creditNoteTitle') ?? 'Credit note';
  const canvas = new PdfCanvas({
    title: specimen
      ? `Specimen credit note ${model.creditNoteNumber}`
      : `${title} ${model.creditNoteNumber}`,
    author: invoice.supplier.legalName,
    subject: `Credit note ${model.creditNoteNumber} against invoice ${invoice.invoiceNumber}`,
    keywords: `credit note, ${model.creditNoteNumber}, ${TEMPLATE_VERSION}`,
    issuedAt: new Date(model.issuedAt),
  });
  const continuation = `${SUPPLIER_CONFIG.displayBrand}: credit note ${model.creditNoteNumber} (continued)`;

  drawHeader(canvas, {
    brand: SUPPLIER_CONFIG.displayBrand,
    legalName: invoice.supplier.legalName,
    title,
    reference: model.creditNoteNumber,
  });

  const refund = model.refund!;
  const facts: Array<[string, string]> = [
    ['Credit note number', model.creditNoteNumber],
    ['Credit note date', formatIstDate(model.issuedAt)],
    ['Financial year', model.fiscalYear],
    ['Original invoice', invoice.invoiceNumber],
    ['Invoice date', formatIstDate(invoice.issuedAt)],
    ['Invoice financial year', invoice.fiscalYear],
    ['Refund reference', refund.providerRefundId ?? NOT_RECORDED],
    ['Refund receipt', refund.receipt ?? NOT_RECORDED],
    [
      'Refund processed',
      refund.processedAt ? formatIstDate(refund.processedAt) : NOT_RECORDED,
    ],
    [
      'Place of supply',
      `${invoice.placeOfSupplyStateName ?? ''} (${invoice.placeOfSupplyStateCode})`,
    ],
    ['Supply type', formatSupplyType(invoice.supplyType)],
    ['Payment reference', invoice.payment.providerPaymentId ?? NOT_RECORDED],
  ];
  const reason = legal('creditNoteReasonLabel');
  if (reason !== null) facts.push(['Reason', reason]);
  drawFacts(canvas, facts, continuation);

  drawParties(
    canvas,
    supplierBlock(invoice, legal),
    recipientBlock(invoice.recipient),
    continuation,
  );

  drawTable(
    canvas,
    [
      { header: 'Description of service', width: CONTENT_WIDTH - 250 },
      { header: 'SAC', width: 60 },
      { header: 'Taxable value credited', width: 190, align: 'right' },
    ],
    [
      [
        invoice.item.description ?? NOT_RECORDED,
        invoice.sacCode,
        formatRupees(model.amounts.taxable),
      ],
    ],
    continuation,
    { moneyColumns: new Set([1, 2]) },
  );
  const sacDescription = legal('sacDescription');
  if (sacDescription !== null) {
    drawParagraph(
      canvas,
      null,
      `Service classification (SAC ${invoice.sacCode}): ${sacDescription}`,
      continuation,
      { color: '#55564f', size: 8 },
    );
  }

  const rateOf = (name: string) =>
    name === 'CGST'
      ? model.rates.cgstBasisPoints
      : name === 'SGST'
        ? model.rates.sgstBasisPoints
        : model.rates.igstBasisPoints;
  const amountOf = (name: string) =>
    name === 'CGST'
      ? model.amounts.cgst
      : name === 'SGST'
        ? model.amounts.sgst
        : model.amounts.igst;
  drawTable(
    canvas,
    [
      { header: 'Tax adjustment', width: CONTENT_WIDTH - 220 },
      { header: 'Rate', width: 100, align: 'right' },
      { header: 'Tax credited', width: 120, align: 'right' },
    ],
    taxRows(invoice).map(row => [
      row.name,
      formatBasisPoints(rateOf(row.name)),
      formatRupees(amountOf(row.name)),
    ]),
    continuation,
    { moneyColumns: new Set([1, 2]) },
  );

  drawTotals(
    canvas,
    [
      {
        label: 'Taxable value credited',
        value: formatRupees(model.amounts.taxable),
      },
      { label: 'GST credited', value: formatRupees(model.amounts.totalGst) },
      {
        label: 'Total credited',
        value: formatRupees(model.amounts.total),
        emphasis: true,
      },
    ],
    continuation,
    {
      heading: 'INVOICE POSITION',
      rows: [
        {
          label: 'Original invoice total',
          value: formatRupees(invoice.amounts.total),
        },
        {
          label: 'Credited by this note',
          value: formatRupees(model.amounts.total),
        },
        {
          label: 'Credited to date',
          value: formatRupees(model.cumulative.total),
        },
        {
          label: 'Remaining invoice balance',
          value: formatRupees(model.remainingPaise),
        },
      ],
    },
  );

  // The signature stays on the page of the text above it
  const signatory = legal('authorisedSignatory');
  const keepWithSignature =
    signatory === null ? 0 : signatureHeight(canvas, signatory);
  const terms = legal('termsText');
  drawParagraph(
    canvas,
    'AMOUNT IN WORDS',
    amountInWords(model.amounts.total),
    continuation,
    { bold: true },
    terms === null ? keepWithSignature : 0,
  );

  if (terms !== null) {
    drawParagraph(canvas, 'TERMS', terms, continuation, {}, keepWithSignature);
  }
  if (signatory !== null) drawSignatory(canvas, signatory, continuation);

  const footer = legal('systemGeneratedFooter');
  drawPageChrome(canvas, {
    banner: specimen ? SPECIMEN_BANNER.CREDIT_NOTE : null,
    footer: footer === null ? null : withNumber(footer, model.creditNoteNumber),
    reference: `${SUPPLIER_CONFIG.displayBrand} | ${model.creditNoteNumber} | ${formatIstDate(model.issuedAt)}`,
  });

  const pageCount = canvas.pageCount();
  const bytes = await canvas.finish();
  return {
    bytes,
    mode: options.mode,
    texts: canvas.drawn,
    pageCount,
  };
};
