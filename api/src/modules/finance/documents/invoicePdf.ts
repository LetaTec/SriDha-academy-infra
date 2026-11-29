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
import type { InvoiceDocumentModel } from './documentModel.js';
import { formatIstDate, formatIstDateTime } from './dates.js';
import { formatRupees } from './money.js';
import { CONTENT_WIDTH, PdfCanvas } from './pdfCanvas.js';
import type { RenderedDocument, RenderOptions } from './renderTypes.js';
import { TEMPLATE_VERSION } from './templateVersion.js';

// Draws the tax invoice. Reads only the model (stored rows) and the legal
// configuration; never the database, the clock or the tax configuration.
export const renderInvoicePdf = async (
  model: InvoiceDocumentModel,
  options: RenderOptions,
): Promise<RenderedDocument> => {
  const legal = legalResolver(options.legal, options.mode);
  const specimen = options.mode === 'SPECIMEN';
  const title = legal('invoiceTitle') ?? 'Invoice';
  const canvas = new PdfCanvas({
    title: specimen
      ? `Specimen invoice ${model.invoiceNumber}`
      : `${title} ${model.invoiceNumber}`,
    author: model.supplier.legalName,
    subject: `Invoice ${model.invoiceNumber}`,
    keywords: `invoice, ${model.invoiceNumber}, ${TEMPLATE_VERSION}`,
    issuedAt: new Date(model.issuedAt),
  });
  const continuation = `${SUPPLIER_CONFIG.displayBrand}: invoice ${model.invoiceNumber} (continued)`;

  drawHeader(canvas, {
    brand: SUPPLIER_CONFIG.displayBrand,
    legalName: model.supplier.legalName,
    title,
    reference: model.invoiceNumber,
  });

  const facts: Array<[string, string]> = [
    ['Invoice number', model.invoiceNumber],
    ['Invoice date', formatIstDate(model.issuedAt)],
    ['Time of supply', formatIstDateTime(model.timeOfSupply)],
    ['Financial year', model.fiscalYear],
    [
      'Place of supply',
      `${model.placeOfSupplyStateName ?? ''} (${model.placeOfSupplyStateCode})`,
    ],
    ['Supply type', formatSupplyType(model.supplyType)],
    ['Payment reference', model.payment.providerPaymentId ?? NOT_RECORDED],
  ];
  const reverseCharge = legal('reverseChargeStatement');
  if (reverseCharge !== null) facts.push(['Reverse charge', reverseCharge]);
  drawFacts(canvas, facts, continuation);

  drawParties(
    canvas,
    supplierBlock(model, legal),
    recipientBlock(model.recipient),
    continuation,
  );

  const quantity = model.item.quantity.toString();
  drawTable(
    canvas,
    [
      { header: 'Description of service', width: CONTENT_WIDTH - 330 },
      { header: 'SAC', width: 60, align: 'left' },
      { header: 'Qty', width: 40, align: 'right' },
      { header: 'Unit price', width: 100, align: 'right' },
      { header: 'Taxable value', width: 130, align: 'right' },
    ],
    [
      [
        model.item.description ?? NOT_RECORDED,
        model.sacCode,
        quantity,
        model.item.unitPricePaise === null
          ? NOT_RECORDED
          : formatRupees(model.item.unitPricePaise),
        formatRupees(model.amounts.taxable),
      ],
    ],
    continuation,
    { moneyColumns: new Set([1, 2, 3, 4]) },
  );
  const sacDescription = legal('sacDescription');
  if (sacDescription !== null) {
    drawParagraph(
      canvas,
      null,
      `Service classification (SAC ${model.sacCode}): ${sacDescription}`,
      continuation,
      { color: '#55564f', size: 8 },
    );
  }

  drawTable(
    canvas,
    [
      { header: 'Tax', width: CONTENT_WIDTH - 330 },
      { header: 'Rate', width: 100, align: 'right' },
      { header: 'On taxable value', width: 130, align: 'right' },
      { header: 'Tax amount', width: 100, align: 'right' },
    ],
    taxRows(model).map(row => [
      row.name,
      row.rate,
      formatRupees(model.amounts.taxable),
      row.amount,
    ]),
    continuation,
    { moneyColumns: new Set([1, 2, 3]) },
  );

  drawTotals(
    canvas,
    [
      { label: 'Taxable value', value: formatRupees(model.amounts.taxable) },
      { label: 'Total GST', value: formatRupees(model.amounts.totalGst) },
      {
        label: 'Invoice total',
        value: formatRupees(model.amounts.total),
        emphasis: true,
      },
    ],
    continuation,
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
    banner: specimen ? SPECIMEN_BANNER.INVOICE : null,
    footer: footer === null ? null : withNumber(footer, model.invoiceNumber),
    reference: `${SUPPLIER_CONFIG.displayBrand} | ${model.invoiceNumber} | ${formatIstDate(model.issuedAt)}`,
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
