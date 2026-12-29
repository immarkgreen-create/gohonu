// Render every page of the guide PDF to JPEGs for the /guide/ flipbook.
//   node scripts/make-flipbook.mjs   (run AFTER scripts/make-ebook.mjs)
// Output: assets/img/flipbook/page-NNN.jpg (+ data/flipbook.json with count).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUTDIR = path.join(ROOT, "assets", "img", "flipbook");
fs.rmSync(OUTDIR, { recursive: true, force: true });
fs.mkdirSync(OUTDIR, { recursive: true });

// JXA + PDFKit renders pages; sips converts to sized JPEGs.
const jxa = `
ObjC.import('Quartz'); ObjC.import('AppKit');
const pdf = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath('${path.join(ROOT, "assets/downloads/gohonu-hawaii-guide.pdf")}'));
const n = pdf.pageCount;
for (let i = 0; i < n; i++) {
  const page = pdf.pageAtIndex(i);
  const img = $.NSImage.alloc.initWithData(page.dataRepresentation);
  // rasterize at 2x for crisp text
  const size = img.size;
  const w = Math.round(size.width * 2), h = Math.round(size.height * 2);
  const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, w, h, 8, 4, true, false, $.NSCalibratedRGBColorSpace, 0, 0);
  $.NSGraphicsContext.saveGraphicsState;
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
  $.NSColor.whiteColor.set; $.NSBezierPath.fillRect($.NSMakeRect(0,0,w,h));
  img.drawInRectFromRectOperationFraction($.NSMakeRect(0,0,w,h), $.NSZeroRect, $.NSCompositingOperationSourceOver, 1.0);
  $.NSGraphicsContext.restoreGraphicsState;
  const jpg = rep.representationUsingTypeProperties($.NSBitmapImageFileTypeJPEG, $({NSImageCompressionFactor: 0.72}));
  jpg.writeToFileAtomically('${OUTDIR}/page-' + String(i+1).padStart(3,'0') + '.jpg', true);
}
'rendered ' + n;
`;
const out = execFileSync("osascript", ["-l", "JavaScript", "-e", jxa]).toString().trim();
const files = fs.readdirSync(OUTDIR).filter((f) => f.endsWith(".jpg"));
const bytes = files.reduce((a, f) => a + fs.statSync(path.join(OUTDIR, f)).size, 0);
fs.writeFileSync(path.join(ROOT, "data", "flipbook.json"), JSON.stringify({ pages: files.length, generated: new Date().toISOString().slice(0, 10) }));
console.log(`${out} -> ${files.length} JPEGs, ${(bytes / 1048576).toFixed(1)} MB total`);
