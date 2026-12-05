const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const FASTAPI_PORT = 8033;
const TEST_HMAC_SECRET = 'agentflow_test_hmac_secret_phase_4_3';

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

async function uploadTextDoc(token, filename, content) {
  const form = new FormData();
  form.append('file', new Blob([Buffer.from(content, 'utf-8')], { type: 'text/plain' }), filename);
  const res = await fetch(`${baseUrl}/api/v1/documents/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  return { status: res.status, data: await res.json() };
}

async function runRagIntegrationTests() {
  console.log('\n=== RUNNING PHASE 4.3 EXPRESS + FASTAPI RAG INTEGRATION TESTS ===\n');

  try {
    process.env.INTERNAL_API_SECRET = TEST_HMAC_SECRET;
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'agentflow_test_jwt_secret_4_3';

    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    console.log('✓ MongoDB test instance connected');

    tmpQdrantDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentflow_qdrant_rag_e2e_'));
    const aiServiceDir = path.join(__dirname, '../../../ai-service');
    const pythonExe = path.join(aiServiceDir, 'venv/Scripts/python.exe');

    const pyRunner = `
import hashlib, json, math, uvicorn
from types import SimpleNamespace
from unittest.mock import patch
from app.main import app
from app.config.settings import settings

settings.QDRANT_LOCAL_PATH = r"${tmpQdrantDir.replace(/\\/g, '\\\\')}"
settings.EMBEDDING_DIMENSIONS = 16
settings.GEMINI_API_KEY = "test_mocked_key_for_integration"

def det_vec(text):
    digest = hashlib.sha256(text.encode("utf-8")).digest()
    raw = [((digest[i % len(digest)] / 255.0) * 2.0 - 1.0) for i in range(16)]
    low = text.lower()
    if "uptime" in low or "sla" in low:
        raw[0] += 4.0
    if "budget" in low or "forecast" in low:
        raw[1] += 4.0
    norm = math.sqrt(sum(x * x for x in raw)) or 1.0
    return [x / norm for x in raw]

async def fake_embed_docs(texts):
    return [det_vec(t) for t in texts]

async def fake_embed_query(q):
    return det_vec(q)

class MockGeminiModels:
    def generate_content(self, model, contents, config=None):
        return SimpleNamespace(
            text=json.dumps({
                "answer": "Based on the retrieved documents, the uptime SLA is 99.95% and Q4 budget forecast is $250,000.",
                "cited_source_indices": [1, 2],
                "insufficient_evidence": False
            })
        )

with patch("app.api.documents.embedding_service.embed_documents", side_effect=fake_embed_docs), \\
     patch("app.rag.qa_service.embedding_service.embed_query", side_effect=fake_embed_query), \\
     patch("google.genai.Client", return_value=SimpleNamespace(models=MockGeminiModels())):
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
    console.log(`✓ FastAPI + local Qdrant RAG runner live at ${fastApiUrl}`);

    const app = require('../app');
    httpServer = http.createServer(app);
    await new Promise((resolve) => {
      httpServer.listen(0, () => {
        baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
        console.log(`✓ Express server live at ${baseUrl}`);
        resolve();
      });
    });

    const userA = await registerUser('Alice RAG', 'alice.rag@example.com', 'Password123!');
    const userB = await registerUser('Bob RAG', 'bob.rag@example.com', 'Password123!');

    const upA1 = await uploadTextDoc(
      userA.token,
      'sla.txt',
      '# Uptime SLA\nEnterprise uptime SLA is 99.95%.'
    );
    const upA2 = await uploadTextDoc(
      userA.token,
      'budget.txt',
      '# Q4 Budget\nThe Q4 budget forecast is $250,000.'
    );
    const upB1 = await uploadTextDoc(
      userB.token,
      'b_private.txt',
      '# Secret\nUser B private budget is $999.'
    );
    assert.strictEqual(upA1.status, 201);
    assert.strictEqual(upA2.status, 201);
    assert.strictEqual(upB1.status, 201);
    const docA1Id = upA1.data.data._id;
    const docA2Id = upA2.data.data._id;
    console.log('✓ Uploaded and indexed multi-user documents');

    // 1. Multi-document RAG question
    const ask1 = await fetch(`${baseUrl}/api/v1/documents/ask`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({
        question: 'What is the uptime SLA and Q4 budget forecast?',
        documentIds: [docA1Id, docA2Id],
        topK: 4,
      }),
    });
    const ask1Data = await ask1.json();
    assert.strictEqual(ask1.status, 200, JSON.stringify(ask1Data));
    assert.ok(ask1Data.data.chatId, 'Expected persisted chatId');
    assert.strictEqual(ask1Data.data.source, 'gemini');
    assert.ok(ask1Data.data.citations.length >= 1, 'Expected citations');
    assert.ok(
      ask1Data.data.citations.every((c) => [docA1Id, docA2Id].includes(c.document_id)),
      'Citations must belong only to User A selected documents'
    );
    const chatId = ask1Data.data.chatId;
    console.log('✓ Multi-document RAG answer + citations verified');

    // 2. Follow-up question on same chatId
    const ask2 = await fetch(`${baseUrl}/api/v1/documents/ask`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({
        question: 'Can you confirm the SLA figure?',
        documentIds: [docA1Id],
        chatId,
        topK: 3,
      }),
    });
    const ask2Data = await ask2.json();
    assert.strictEqual(ask2.status, 200);
    assert.strictEqual(ask2Data.data.messages.length, 4, 'Expected 2 user + 2 assistant turns');
    console.log('✓ Follow-up conversation history persisted');

    // 3. Cross-user ownership checks (User B cannot ask against User A docs or read/clear User A chat)
    const crossAsk = await fetch(`${baseUrl}/api/v1/documents/ask`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userB.token}`,
      },
      body: JSON.stringify({
        question: 'What is the SLA?',
        documentIds: [docA1Id],
      }),
    });
    assert.strictEqual(crossAsk.status, 404);

    const crossChat = await fetch(`${baseUrl}/api/v1/documents/chats/${chatId}`, {
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    assert.strictEqual(crossChat.status, 404);
    console.log('✓ Strict user ownership checks for RAG & chat history verified');

    // 4. List and clear chat
    const listChats = await fetch(`${baseUrl}/api/v1/documents/chats`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    const listData = await listChats.json();
    assert.strictEqual(listChats.status, 200);
    assert.strictEqual(listData.count, 1);

    const clearRes = await fetch(`${baseUrl}/api/v1/documents/chats/${chatId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    assert.strictEqual(clearRes.status, 200);
    console.log('✓ Chat listing and clearing verified');

    // 5. Rate limiting check (20 req/min limit -> 21st request returns 429)
    let hit429 = false;
    for (let i = 0; i < 22; i++) {
      const rlRes = await fetch(`${baseUrl}/api/v1/documents/ask`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userB.token}`,
        },
        body: JSON.stringify({ question: 'Check rate limit' }),
      });
      if (rlRes.status === 429) {
        hit429 = true;
        break;
      }
    }
    assert.strictEqual(hit429, true, 'Expected 429 Too Many Requests when exceeding rate limit');
    console.log('✓ Rate limiting (429 Too Many Requests) verified');

    console.log('\n=== ALL PHASE 4.3 RAG INTEGRATION TESTS PASSED ===\n');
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

runRagIntegrationTests().catch((err) => {
  console.error('RAG INTEGRATION TESTS FAILED:', err);
  process.exit(1);
});
