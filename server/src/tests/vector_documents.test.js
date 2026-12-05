const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const FASTAPI_PORT = 8032;
const TEST_HMAC_SECRET = 'agentflow_test_hmac_secret_phase_4_2';

let httpServer;
let mongod;
let fastApiProcess;
let baseUrl;
let tmpQdrantDir;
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
  throw new Error('FastAPI test runner did not start in time');
}

async function registerUser(name, email, password) {
  const res = await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  });
  const data = await res.json();
  assert.strictEqual(res.status, 201);
  const token = data.data?.token;
  const userId = data.data?.user?._id || data.data?.user?.id;
  if (userId) createdUserIds.push(userId);
  return { token, userId };
}

async function uploadMultipart(token, filename, mimeType, buffer) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mimeType }), filename);
  const res = await fetch(`${baseUrl}/api/v1/documents/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  return { status: res.status, data: await res.json() };
}

async function runVectorTests() {
  console.log('\n=== RUNNING PHASE 4.2 EXPRESS + QDRANT VECTOR INTEGRATION TESTS ===\n');

  try {
    process.env.INTERNAL_API_SECRET = TEST_HMAC_SECRET;
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'agentflow_test_jwt_secret_4_2';

    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    console.log('✓ MongoDB test instance connected');

    tmpQdrantDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentflow_qdrant_e2e_'));
    const aiServiceDir = path.join(__dirname, '../../../ai-service');
    const pythonExe = path.join(aiServiceDir, 'venv/Scripts/python.exe');

    // Run real FastAPI app with local persistent Qdrant + deterministic embeddings
    const pyRunner = `
import hashlib, math, uvicorn
from unittest.mock import patch
from app.main import app
from app.config.settings import settings

settings.QDRANT_LOCAL_PATH = r"${tmpQdrantDir.replace(/\\/g, '\\\\')}"
settings.EMBEDDING_DIMENSIONS = 16

def det_vec(text):
    digest = hashlib.sha256(text.encode("utf-8")).digest()
    raw = [((digest[i % len(digest)] / 255.0) * 2.0 - 1.0) for i in range(16)]
    low = text.lower()
    if "telemetry" in low or "latency" in low:
        raw[0] += 4.0
    if "billing" in low or "invoice" in low:
        raw[1] += 4.0
    norm = math.sqrt(sum(x * x for x in raw)) or 1.0
    return [x / norm for x in raw]

async def fake_embed_docs(texts):
    return [det_vec(t) for t in texts]

async def fake_embed_query(q):
    return det_vec(q)

with patch("app.api.documents.embedding_service.embed_documents", side_effect=fake_embed_docs), \\
     patch("app.api.documents.embedding_service.embed_query", side_effect=fake_embed_query):
    uvicorn.run(app, host="127.0.0.1", port=${FASTAPI_PORT}, log_level="warning")
`;

    fastApiProcess = spawn(pythonExe, ['-c', pyRunner], {
      cwd: aiServiceDir,
      env: {
        ...process.env,
        PYTHONPATH: aiServiceDir,
        INTERNAL_API_SECRET: TEST_HMAC_SECRET,
      },
    });

    const fastApiUrl = `http://127.0.0.1:${FASTAPI_PORT}`;
    await waitForFastApi(fastApiUrl);
    process.env.AI_SERVICE_URL = fastApiUrl;
    console.log(`✓ FastAPI + local Qdrant engine live at ${fastApiUrl}`);

    const app = require('../app');
    httpServer = http.createServer(app);
    await new Promise((resolve) => {
      httpServer.listen(0, () => {
        baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
        console.log(`✓ Express server live at ${baseUrl}`);
        resolve();
      });
    });

    const userA = await registerUser('Alice Vector', 'alice.vec@example.com', 'Password123!');
    const userB = await registerUser('Bob Vector', 'bob.vec@example.com', 'Password123!');

    // 1. Upload & auto-index document for User A
    const docContent = Buffer.from(
      '# System Telemetry\nAPI gateway latency spiked to 450ms during peak load.',
      'utf-8'
    );
    const upA = await uploadMultipart(userA.token, 'telemetry.txt', 'text/plain', docContent);
    assert.strictEqual(upA.status, 201, JSON.stringify(upA.data));
    assert.strictEqual(upA.data.data.status, 'completed');
    assert.strictEqual(upA.data.data.indexingStatus, 'indexed');
    assert.strictEqual(upA.data.data.vectorDimensions, 16);
    assert.ok(upA.data.data.chunkCount >= 1);
    const docAId = upA.data.data._id;
    console.log('✓ Upload + automatic chunking & Qdrant indexing verified');

    // 2. Duplicate upload handling
    const dupA = await uploadMultipart(userA.token, 'telemetry.txt', 'text/plain', docContent);
    assert.strictEqual(dupA.status, 200);
    assert.strictEqual(dupA.data.duplicate, true);
    assert.strictEqual(dupA.data.data._id, docAId);
    console.log('✓ Duplicate upload reused existing indexed document without duplicate vectors');

    // 3. Upload distinct document for User B
    const docBContent = Buffer.from(
      '# Billing Policy\nMonthly invoice reconciliation completes on day 5.',
      'utf-8'
    );
    const upB = await uploadMultipart(userB.token, 'billing.txt', 'text/plain', docBContent);
    assert.strictEqual(upB.status, 201);
    assert.strictEqual(upB.data.data.indexingStatus, 'indexed');

    // 4. Semantic search for User A returns User A's chunk with metadata
    const searchA = await fetch(`${baseUrl}/api/v1/documents/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({ query: 'telemetry latency', topK: 5 }),
    });
    const searchAData = await searchA.json();
    assert.strictEqual(searchA.status, 200);
    assert.strictEqual(searchAData.data.count, 1);
    assert.strictEqual(searchAData.data.results[0].document_id, docAId);
    assert.strictEqual(searchAData.data.results[0].heading, 'System Telemetry');
    console.log('✓ Vector similarity search returned User A chunk with heading metadata');

    // 5. User isolation: User B cannot search User A's documentId or retrieve User A's chunks
    const crossSearch = await fetch(`${baseUrl}/api/v1/documents/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userB.token}`,
      },
      body: JSON.stringify({ query: 'telemetry latency', topK: 5 }),
    });
    const crossData = await crossSearch.json();
    assert.strictEqual(crossSearch.status, 200);
    assert.ok(
      crossData.data.results.every((r) => r.document_id !== docAId),
      'User B must never receive User A vectors'
    );

    const crossScoped = await fetch(`${baseUrl}/api/v1/documents/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userB.token}`,
      },
      body: JSON.stringify({ query: 'telemetry', documentId: docAId }),
    });
    assert.strictEqual(crossScoped.status, 404);
    console.log('✓ Strict per-user vector isolation verified');

    // 6. Re-indexing endpoint
    const reindexRes = await fetch(`${baseUrl}/api/v1/documents/${docAId}/reindex`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    const reindexData = await reindexRes.json();
    assert.strictEqual(reindexRes.status, 200);
    assert.strictEqual(reindexData.data.indexingStatus, 'indexed');
    console.log('✓ Document re-indexing verified');

    // 7. Deletion synchronization removes Qdrant vectors
    const delRes = await fetch(`${baseUrl}/api/v1/documents/${docAId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    assert.strictEqual(delRes.status, 200);

    const searchAfterDel = await fetch(`${baseUrl}/api/v1/documents/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({ query: 'telemetry latency', topK: 5 }),
    });
    const afterDelData = await searchAfterDel.json();
    assert.strictEqual(afterDelData.data.count, 0, 'Deleted document vectors must be removed from Qdrant');
    console.log('✓ Document deletion synchronized with Qdrant vector store');

    console.log('\n=== ALL PHASE 4.2 VECTOR INTEGRATION TESTS PASSED ===\n');
  } finally {
    const uploadsRoot = path.join(__dirname, '../../uploads/documents');
    for (const uid of createdUserIds) {
      const dir = path.join(uploadsRoot, String(uid));
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    }
    if (httpServer) httpServer.close();
    if (fastApiProcess) fastApiProcess.kill();
    await mongoose.disconnect();
    if (mongod) await mongod.stop();
    if (tmpQdrantDir && fs.existsSync(tmpQdrantDir)) {
      fs.rmSync(tmpQdrantDir, { recursive: true, force: true });
    }
  }
}

runVectorTests().catch((err) => {
  console.error('VECTOR INTEGRATION TESTS FAILED:', err);
  process.exit(1);
});
