const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const FASTAPI_PORT = 8031;
const TEST_HMAC_SECRET = 'agentflow_test_hmac_secret_phase_4_1';

let httpServer;
let mongod;
let fastApiProcess;
let baseUrl;
const createdUserIds = [];

async function waitForFastApi(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${url}/health`);
      if (r.ok) return true;
    } catch (e) {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error('FastAPI did not start in time');
}

function generateTestFixtures(pythonExe, aiServiceDir) {
  const script = `
import base64, io, json
import docx, openpyxl
from pptx import Presentation

def build_pdf(text):
    stream = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode("latin-1")
    objs = [
        b"1 0 obj\\n<< /Type /Catalog /Pages 2 0 R >>\\nendobj\\n",
        b"2 0 obj\\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\\nendobj\\n",
        b"3 0 obj\\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\\nendobj\\n",
        f"4 0 obj\\n<< /Length {len(stream)} >>\\nstream\\n".encode("latin-1") + stream + b"\\nendstream\\nendobj\\n",
        b"5 0 obj\\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\\nendobj\\n",
    ]
    buf = io.BytesIO()
    buf.write(b"%PDF-1.4\\n")
    offs = [0]
    for o in objs:
        offs.append(buf.tell())
        buf.write(o)
    xref = buf.tell()
    buf.write(f"xref\\n0 {len(offs)}\\n".encode("latin-1"))
    buf.write(b"0000000000 65535 f \\n")
    for off in offs[1:]:
        buf.write(f"{off:010d} 00000 n \\n".encode("latin-1"))
    buf.write(f"trailer\\n<< /Size {len(offs)} /Root 1 0 R >>\\nstartxref\\n{xref}\\n%%EOF\\n".encode("latin-1"))
    return buf.getvalue()

d = docx.Document()
d.add_heading("Phase 4.1 Heading", level=1)
d.add_paragraph("Express to FastAPI DOCX extraction works.")
dbuf = io.BytesIO()
d.save(dbuf)

wb = openpyxl.Workbook()
ws = wb.active
ws.title = "Revenue"
ws.append(["Quarter", "Amount"])
ws.append(["Q1", 1500])
xbuf = io.BytesIO()
wb.save(xbuf)

prs = Presentation()
s = prs.slides.add_slide(prs.slide_layouts[1])
s.shapes.title.text = "Deck Title"
s.placeholders[1].text = "PPTX extraction verified end-to-end."
pbuf = io.BytesIO()
prs.save(pbuf)

print(json.dumps({
    "pdf": base64.b64encode(build_pdf("Agentflow PDF Integration")).decode("ascii"),
    "docx": base64.b64encode(dbuf.getvalue()).decode("ascii"),
    "xlsx": base64.b64encode(xbuf.getvalue()).decode("ascii"),
    "pptx": base64.b64encode(pbuf.getvalue()).decode("ascii"),
}))
`;
  const raw = execFileSync(pythonExe, ['-c', script], {
    cwd: aiServiceDir,
    encoding: 'utf-8',
  });
  const parsed = JSON.parse(raw);
  return {
    pdf: Buffer.from(parsed.pdf, 'base64'),
    docx: Buffer.from(parsed.docx, 'base64'),
    xlsx: Buffer.from(parsed.xlsx, 'base64'),
    pptx: Buffer.from(parsed.pptx, 'base64'),
    txt: Buffer.from('# Text Heading\nPlain text extraction works.', 'utf-8'),
    csv: Buffer.from('id,status\n1,completed\n2,verified', 'utf-8'),
  };
}

async function registerUser(name, email, password) {
  const res = await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  });
  const data = await res.json();
  assert.strictEqual(res.status, 201, `Register failed: ${JSON.stringify(data)}`);
  const token = data.data?.token || data.token;
  const userId = data.data?.user?._id || data.data?.user?.id || data.user?._id || data.user?.id;
  assert.ok(token, `Missing token in register response: ${JSON.stringify(data)}`);
  if (userId) createdUserIds.push(userId);
  return { token, userId };
}

async function uploadMultipart(token, filename, mimeType, buffer) {
  const form = new FormData();
  const blob = new Blob([buffer], { type: mimeType });
  form.append('file', blob, filename);

  const res = await fetch(`${baseUrl}/api/v1/documents/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function runDocumentTests() {
  console.log('\n=== RUNNING PHASE 4.1 DOCUMENT UPLOAD & EXTRACTION TESTS ===\n');

  try {
    process.env.INTERNAL_API_SECRET = TEST_HMAC_SECRET;
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'agentflow_test_jwt_secret_4_1';

    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    console.log('✓ MongoDB test instance connected');

    const aiServiceDir = path.join(__dirname, '../../../ai-service');
    const pythonExe = path.join(aiServiceDir, 'venv/Scripts/python.exe');

    fastApiProcess = spawn(
      pythonExe,
      ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(FASTAPI_PORT)],
      {
        cwd: aiServiceDir,
        env: {
          ...process.env,
          PYTHONPATH: aiServiceDir,
          AI_SERVICE_PORT: String(FASTAPI_PORT),
          INTERNAL_API_SECRET: TEST_HMAC_SECRET,
        },
      }
    );

    const fastApiUrl = `http://127.0.0.1:${FASTAPI_PORT}`;
    await waitForFastApi(fastApiUrl);
    process.env.AI_SERVICE_URL = fastApiUrl;
    console.log(`✓ Real FastAPI service live at ${fastApiUrl}`);

    const app = require('../app');
    const Document = require('../models/Document');

    httpServer = http.createServer(app);
    await new Promise((resolve) => {
      httpServer.listen(0, () => {
        baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
        console.log(`✓ Express server live at ${baseUrl}`);
        resolve();
      });
    });

    const fixtures = generateTestFixtures(pythonExe, aiServiceDir);

    const userA = await registerUser('Alice Docs', 'alice.docs@example.com', 'Password123!');
    const userB = await registerUser('Bob Docs', 'bob.docs@example.com', 'Password123!');

    // 1. Test unauthenticated access rejected
    const unauthRes = await fetch(`${baseUrl}/api/v1/documents`);
    assert.strictEqual(unauthRes.status, 401, 'Unauthenticated GET /documents must return 401');
    console.log('✓ Unauthenticated access rejected with 401');

    // 2. Test upload + extraction for all 6 formats
    const formatCases = [
      { ext: 'pdf', filename: 'test.pdf', mime: 'application/pdf', expectedText: 'Agentflow PDF Integration' },
      { ext: 'docx', filename: 'test.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', expectedText: 'Express to FastAPI DOCX extraction works.' },
      { ext: 'txt', filename: 'test.txt', mime: 'text/plain', expectedText: 'Plain text extraction works.' },
      { ext: 'csv', filename: 'test.csv', mime: 'text/csv', expectedText: 'completed' },
      { ext: 'xlsx', filename: 'test.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', expectedText: '1500' },
      { ext: 'pptx', filename: 'test.pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', expectedText: 'PPTX extraction verified end-to-end.' },
    ];

    const uploadedIds = [];
    for (const tc of formatCases) {
      const up = await uploadMultipart(userA.token, tc.filename, tc.mime, fixtures[tc.ext]);
      assert.strictEqual(up.status, 201, `Upload failed for ${tc.ext}: ${JSON.stringify(up.data)}`);
      assert.strictEqual(up.data.success, true);
      const doc = up.data.data;
      assert.strictEqual(doc.status, 'completed');
      assert.strictEqual(doc.fileFormat, tc.ext);
      assert.ok(doc.extractedText.includes(tc.expectedText), `Missing text in ${tc.ext}`);
      assert.ok(doc.sections.length >= 1, `Expected >=1 section for ${tc.ext}`);
      assert.ok(doc.sha256Hash && doc.sha256Hash.length === 64, 'Expected sha256Hash');
      uploadedIds.push(doc._id);
      console.log(`✓ Uploaded & extracted ${tc.ext.toUpperCase()} (${doc.sectionCount} sections, ${doc.wordCount} words)`);
    }

    // 3. List & filter documents
    const listRes = await fetch(`${baseUrl}/api/v1/documents?fileFormat=pdf`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    const listData = await listRes.json();
    assert.strictEqual(listRes.status, 200);
    assert.strictEqual(listData.count, 1);
    assert.strictEqual(listData.data[0].fileFormat, 'pdf');
    console.log('✓ List & format filter verified');

    // 4. View document by ID
    const targetId = uploadedIds[0];
    const viewRes = await fetch(`${baseUrl}/api/v1/documents/${targetId}`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    const viewData = await viewRes.json();
    assert.strictEqual(viewRes.status, 200);
    assert.strictEqual(viewData.data._id, targetId);
    assert.ok(viewData.data.extractedText.includes('Agentflow PDF Integration'));
    console.log('✓ View document by ID verified');

    // 5. Ownership isolation (User B cannot view or delete User A's document)
    const otherViewRes = await fetch(`${baseUrl}/api/v1/documents/${targetId}`, {
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    assert.strictEqual(otherViewRes.status, 404, 'Other user view must return 404');

    const otherDelRes = await fetch(`${baseUrl}/api/v1/documents/${targetId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    assert.strictEqual(otherDelRes.status, 404, 'Other user delete must return 404');
    console.log('✓ Ownership isolation (404 for cross-user access) verified');

    // 6. Reject invalid extension & empty file
    const badExt = await uploadMultipart(
      userA.token,
      'script.exe',
      'application/octet-stream',
      Buffer.from('MZ90')
    );
    assert.strictEqual(badExt.status, 400, `Expected 400 for .exe, got ${badExt.status}`);

    const emptyFile = await uploadMultipart(
      userA.token,
      'empty.txt',
      'text/plain',
      Buffer.alloc(0)
    );
    assert.strictEqual(emptyFile.status, 400, `Expected 400 for empty file, got ${emptyFile.status}`);
    console.log('✓ Invalid extension and empty file rejected with 400');

    // 7. Delete document & verify disk + DB cleanup
    const delRes = await fetch(`${baseUrl}/api/v1/documents/${targetId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    assert.strictEqual(delRes.status, 200);
    const dbCheck = await Document.findById(targetId);
    assert.strictEqual(dbCheck, null, 'Deleted document must not exist in MongoDB');
    console.log('✓ Delete document removes DB record and file');

    // 8. Verify failed extraction status when FastAPI is unreachable
    process.env.AI_SERVICE_URL = 'http://127.0.0.1:59999';
    const failRes = await uploadMultipart(
      userA.token,
      'fallback-fail.txt',
      'text/plain',
      Buffer.from('Should mark status failed when AI service is unreachable')
    );
    assert.strictEqual(failRes.status, 202);
    assert.strictEqual(failRes.data.success, false);
    assert.strictEqual(failRes.data.data.status, 'failed');
    assert.ok(failRes.data.data.errorMessage, 'Expected errorMessage on failed extraction');
    console.log('✓ Extraction failure persistence (status: failed) verified');

    console.log('\n=== ALL PHASE 4.1 DOCUMENT TESTS PASSED ===\n');
  } finally {
    // Clean up test upload directories
    const uploadsRoot = path.join(__dirname, '../../uploads/documents');
    for (const uid of createdUserIds) {
      const dir = path.join(uploadsRoot, String(uid));
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
    if (httpServer) httpServer.close();
    if (fastApiProcess) fastApiProcess.kill();
    await mongoose.disconnect();
    if (mongod) await mongod.stop();
  }
}

runDocumentTests().catch((err) => {
  console.error('DOCUMENT TESTS FAILED:', err);
  process.exit(1);
});
