// P4 S1 (docs/p4-contract.md): development-only test response for "does Chromium's PDF viewer open our PDF?"
// GET /api/dev/pdf-test?mode=sandbox|alt (mock server, and web/server.mjs only against the development Zulip).
//   sandbox: the headers file downloads use today (CSP "sandbox; default-src 'none'").
//   alt:     the fallback from p4-plan S1: no sandbox, but Content-Type fixed to application/pdf, nosniff and
//            default-src 'none' kept (the server would also check the file starts with "%PDF-").
// Both are inline and same-origin, so a page of ours can show them in an <iframe> or open them in the window.

// A one-page PDF with one line of text (ASCII only: no font embedding needed).
export function testPdf(mode) {
  const text = `SangsangTalk PDF test - mode: ${mode}`;
  const stream = `BT /F1 24 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets = [];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(body));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

export const PDF_TEST_MODES = ["sandbox", "alt"];

export function pdfTestHeaders(mode, length) {
  return {
    "content-type": "application/pdf",
    "content-length": length,
    "content-disposition": `inline; filename="pdf-test-${mode}.pdf"`,
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
    "content-security-policy": mode === "sandbox" ? "sandbox; default-src 'none'" : "default-src 'none'",
  };
}

// Sends the test PDF, or 400 for an unknown mode. Returns true when it answered.
export function sendPdfTest(response, mode) {
  if (!PDF_TEST_MODES.includes(mode)) {
    response.writeHead(400, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    response.end(JSON.stringify({ error: "mode는 sandbox나 alt입니다." }));
    return true;
  }
  const pdf = testPdf(mode);
  response.writeHead(200, pdfTestHeaders(mode, pdf.length));
  response.end(pdf);
  return true;
}
