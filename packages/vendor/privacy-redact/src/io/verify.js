/**
 * Structural verification of a redacted PDF export.
 *
 * The exporter rebuilds documents from rasterized pixels, so the output must
 * contain: no metadata, no annotations, no embedded files, no font resources
 * (a text layer needs a font) and exactly the expected number of pages. This
 * check turns those invariants into an executable assertion instead of a
 * comment.
 */
import { PDFDocument, PDFName } from 'pdf-lib';

export async function verifyRedactedPdf(bytes, expectedPages) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });

  const metadataEmpty = ![
    doc.getAuthor(),
    doc.getTitle(),
    doc.getCreator(),
    doc.getProducer(),
    doc.getSubject(),
    doc.getKeywords(),
    doc.getCreationDate(),
    doc.getModificationDate(),
  ].some((value) => value !== undefined && value !== null && value !== '');

  const pageCountOk = doc.getPageCount() === expectedPages;
  const noAnnotations = doc
    .getPages()
    .every((page) => (page.node.Annots()?.size() ?? 0) === 0);
  // A fresh document should never have a /Names tree (embedded files, etc.).
  const noNamedObjects = doc.catalog.lookup(PDFName.of('Names')) === undefined;
  // Text requires a font resource; image-only pages have none.
  const noFonts = doc
    .getPages()
    .every(
      (page) =>
        page.node.Resources()?.lookup(PDFName.of('Font')) === undefined,
    );

  return metadataEmpty && pageCountOk && noAnnotations && noNamedObjects && noFonts;
}
