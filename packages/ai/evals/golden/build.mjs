// Regenerates the golden documents from their Markdown sources so each upload format is covered:
// two Markdown files are copied as-is, one becomes DOCX and two become PDF (with a running footer
// and page numbers, which the PDF parser must strip).
//
// Usage (from packages/ai): node evals/golden/build.mjs
// Needs Playwright with Chromium for the PDFs (resolved from NODE_PATH or the global install).
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Document, HeadingLevel, Packer, Paragraph } from "docx";

const here = path.dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.join(here, "manifest.json"), "utf8"));
const outDir = path.join(here, "documents");
fs.mkdirSync(outDir, { recursive: true });

/** Minimal Markdown reader for these sources: "#"/"##" headings and blank-line paragraphs. */
function blocks(markdown) {
  return markdown
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean)
    .map((b) => {
      const m = b.match(/^(#{1,3})\s+(.*)$/);
      return m ? { heading: m[1].length, text: m[2] } : { text: b.replace(/\s*\n\s*/g, " ") };
    });
}

const escape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  try {
    return require("playwright");
  } catch {
    const root = execSync("npm root -g").toString().trim();
    return createRequire(path.join(root, "noop.js"))("playwright");
  }
}

let browser;
for (const doc of manifest.documents) {
  const source = fs.readFileSync(path.join(here, "sources", `${doc.id}.md`), "utf8");
  const target = path.join(outDir, doc.file);
  if (doc.format === "markdown") {
    fs.writeFileSync(target, source);
  } else if (doc.format === "docx") {
    const children = blocks(source).map((b) =>
      b.heading
        ? new Paragraph({ text: b.text, heading: b.heading === 1 ? HeadingLevel.HEADING_1 : HeadingLevel.HEADING_2 })
        : new Paragraph({ text: b.text }),
    );
    fs.writeFileSync(target, await Packer.toBuffer(new Document({ sections: [{ children }] })));
  } else if (doc.format === "pdf") {
    browser ??= await loadPlaywright().chromium.launch();
    const page = await browser.newPage();
    const body = blocks(source)
      .map((b) => (b.heading ? `<h${b.heading}>${escape(b.text)}</h${b.heading}>` : `<p>${escape(b.text)}</p>`))
      .join("\n");
    await page.setContent(`<html><head><style>
      body{font-family:serif;font-size:11pt;line-height:1.45;margin:0}
      h1{font-size:22pt;margin:0 0 12pt} h2{font-size:15pt;margin:16pt 0 6pt}
      p{margin:0 0 8pt;text-align:justify}
    </style></head><body lang="en">${body}</body></html>`);
    await page.pdf({
      path: target,
      format: "A4",
      displayHeaderFooter: true,
      headerTemplate: `<div style="font-size:7pt;width:100%;text-align:right;padding-right:1.5cm">${escape(doc.title)}</div>`,
      footerTemplate: '<div style="font-size:8pt;width:100%;text-align:center">Page <span class="pageNumber"></span></div>',
      margin: { top: "2cm", bottom: "2cm", left: "2cm", right: "2cm" },
    });
    await page.close();
  } else {
    throw new Error(`Unknown format ${doc.format}`);
  }
  console.log(`${doc.file}`);
}
await browser?.close();
