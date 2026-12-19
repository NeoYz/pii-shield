import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { verifyRedactedPdf } from '../src/io/verify.js';

async function imageOnlyPdf(pages = 1) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  for (let index = 0; index < pages; index++) doc.addPage([100, 100]);
  return doc.save({ useObjectStreams: false });
}

test('a fresh image-only PDF passes verification', async () => {
  assert.equal(await verifyRedactedPdf(await imageOnlyPdf(2), 2), true);
});

test('a PDF with a text layer and fonts is rejected', async () => {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const page = doc.addPage([100, 100]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText('Rahul Sharma 9876543210', {
    x: 10,
    y: 50,
    font,
    size: 10,
  });
  const bytes = await doc.save({ useObjectStreams: false });
  assert.equal(await verifyRedactedPdf(bytes, 1), false);
});

test('a PDF with metadata is rejected', async () => {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setAuthor('Rahul Sharma');
  doc.addPage([100, 100]);
  const bytes = await doc.save({ useObjectStreams: false });
  assert.equal(await verifyRedactedPdf(bytes, 1), false);
});

test('a PDF with annotations is rejected', async () => {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const page = doc.addPage([100, 100]);
  const annotation = doc.context.obj({
    Type: 'Annot',
    Subtype: 'Text',
    Rect: [0, 0, 10, 10],
  });
  page.node.set(
    PDFName.of('Annots'),
    doc.context.obj([doc.context.register(annotation)]),
  );
  const bytes = await doc.save({ useObjectStreams: false });
  assert.equal(await verifyRedactedPdf(bytes, 1), false);
});

test('a wrong page count is rejected', async () => {
  assert.equal(await verifyRedactedPdf(await imageOnlyPdf(1), 2), false);
});
