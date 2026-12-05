import React, { useState, useEffect, useRef } from 'react';
import {
  Container,
  Row,
  Col,
  Card,
  Button,
  Form,
  Table,
  Badge,
  Modal,
  Spinner,
  Alert,
  ProgressBar,
  Tabs,
  Tab,
} from 'react-bootstrap';
import documentService from '../services/documentService';

const ALLOWED_EXTENSIONS = ['pdf', 'docx', 'txt', 'csv', 'xlsx', 'pptx'];
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;

const STATUS_BADGE_VARIANTS = {
  uploaded: 'secondary',
  processing: 'info',
  completed: 'success',
  failed: 'danger',
};

const INDEXING_BADGE_VARIANTS = {
  pending: 'secondary',
  processing: 'info',
  indexed: 'success',
  failed: 'danger',
};

const FORMAT_BADGE_VARIANTS = {
  pdf: 'danger',
  docx: 'primary',
  txt: 'secondary',
  csv: 'success',
  xlsx: 'success',
  pptx: 'warning',
};

function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(dateStr) {
  if (!dateStr) return '-';
  return new Date(dateStr).toLocaleString();
}

export default function DocumentIntelligence() {
  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [statusFilter, setStatusFilter] = useState('');
  const [formatFilter, setFormatFilter] = useState('');
  const [indexingFilter, setIndexingFilter] = useState('');

  const [selectedFile, setSelectedFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const fileInputRef = useRef(null);

  const [reindexingId, setReindexingId] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [searchDocId, setSearchDocId] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [searchPerformed, setSearchPerformed] = useState(false);

  const [selectedRagDocIds, setSelectedRagDocIds] = useState([]);
  const [ragTopK, setRagTopK] = useState(5);
  const [ragQuestion, setRagQuestion] = useState('');
  const [ragAsking, setRagAsking] = useState(false);
  const [ragChatId, setRagChatId] = useState(null);
  const [ragMessages, setRagMessages] = useState([]);
  const [highlightedSectionIndex, setHighlightedSectionIndex] = useState(null);

  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [activeDoc, setActiveDoc] = useState(null);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const fetchDocuments = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await documentService.getDocuments({
        status: statusFilter,
        fileFormat: formatFilter,
        indexingStatus: indexingFilter,
      });
      setDocuments(res.data || []);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load documents.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDocuments();
  }, [statusFilter, formatFilter, indexingFilter]);

  const handleFileChange = (e) => {
    setError('');
    setSuccessMsg('');
    const file = e.target.files?.[0];
    if (!file) {
      setSelectedFile(null);
      return;
    }

    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!ALLOWED_EXTENSIONS.includes(ext)) {
      setError(
        `Unsupported file format ".${ext}". Allowed: ${ALLOWED_EXTENSIONS.join(', ').toUpperCase()}.`
      );
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    if (file.size === 0) {
      setError('Selected file is empty.');
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      setError('File exceeds the 10 MB size limit.');
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setSelectedFile(file);
  };

  const handleUpload = async (e) => {
    e.preventDefault();
    if (!selectedFile) return;

    setUploading(true);
    setUploadProgress(0);
    setError('');
    setSuccessMsg('');

    try {
      const res = await documentService.uploadDocument(selectedFile, (progressEvent) => {
        if (progressEvent.total) {
          setUploadProgress(Math.round((progressEvent.loaded * 100) / progressEvent.total));
        }
      });

      if (res.success) {
        setSuccessMsg(`Uploaded and extracted "${selectedFile.name}" successfully.`);
      } else {
        setError(res.message || 'Document uploaded, but text extraction failed.');
      }

      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await fetchDocuments();
    } catch (err) {
      const msg =
        err.response?.data?.message ||
        err.message ||
        'Document upload failed.';
      setError(msg);
      await fetchDocuments();
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  };

  const handleViewDocument = async (docId, sectionIndex = null) => {
    setViewerOpen(true);
    setViewerLoading(true);
    setActiveDoc(null);
    setHighlightedSectionIndex(sectionIndex);
    try {
      const res = await documentService.getDocumentById(docId);
      setActiveDoc(res.data);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load document details.');
      setViewerOpen(false);
    } finally {
      setViewerLoading(false);
    }
  };

  const handleReindex = async (docId) => {
    setReindexingId(docId);
    setError('');
    setSuccessMsg('');
    try {
      const res = await documentService.reindexDocument(docId);
      if (res.success) {
        setSuccessMsg('Document re-indexed into Qdrant successfully.');
      } else {
        setError(res.message || 'Document indexing failed.');
      }
      await fetchDocuments();
    } catch (err) {
      setError(err.response?.data?.message || 'Document re-indexing failed.');
      await fetchDocuments();
    } finally {
      setReindexingId('');
    }
  };

  const handleVectorSearch = async (e) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    setError('');
    setSearchPerformed(true);
    try {
      const res = await documentService.searchDocuments({
        query: searchQuery.trim(),
        topK: 5,
        documentId: searchDocId,
      });
      setSearchResults(res.data?.results || []);
    } catch (err) {
      setError(err.response?.data?.message || 'Vector similarity search failed.');
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  };

  const toggleRagDoc = (docId) => {
    setSelectedRagDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  };

  const handleAskDocuments = async (e) => {
    e.preventDefault();
    if (!ragQuestion.trim()) return;
    setRagAsking(true);
    setError('');
    try {
      const res = await documentService.askDocuments({
        question: ragQuestion.trim(),
        documentIds: selectedRagDocIds,
        chatId: ragChatId,
        topK: ragTopK,
      });
      const payload = res.data;
      setRagChatId(payload.chatId);
      setRagMessages(payload.messages || []);
      setRagQuestion('');
    } catch (err) {
      setError(err.response?.data?.message || 'Document Q&A request failed.');
    } finally {
      setRagAsking(false);
    }
  };

  const handleClearChat = async () => {
    setError('');
    if (ragChatId) {
      try {
        await documentService.clearChat(ragChatId);
      } catch {
        // Ignore if already deleted
      }
    }
    setRagChatId(null);
    setRagMessages([]);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError('');
    setSuccessMsg('');
    try {
      await documentService.deleteDocument(deleteTarget._id);
      setSuccessMsg(`Deleted "${deleteTarget.originalName}".`);
      setDeleteTarget(null);
      if (activeDoc?._id === deleteTarget._id) {
        setViewerOpen(false);
        setActiveDoc(null);
      }
      await fetchDocuments();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to delete document.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Container fluid className="py-4">
      <Row className="mb-4 align-items-center">
        <Col>
          <h2 className="mb-1 fw-bold">Document Intelligence</h2>
          <p className="text-muted mb-0">
            Upload PDF, DOCX, TXT, CSV, XLSX, or PPTX files for structured text extraction and inspection.
          </p>
        </Col>
      </Row>

      {error && (
        <Alert variant="danger" dismissible onClose={() => setError('')}>
          {error}
        </Alert>
      )}
      {successMsg && (
        <Alert variant="success" dismissible onClose={() => setSuccessMsg('')}>
          {successMsg}
        </Alert>
      )}

      {/* Upload Card */}
      <Card className="mb-4 shadow-sm">
        <Card.Body>
          <Card.Title className="h5 mb-3">Upload Document</Card.Title>
          <Form onSubmit={handleUpload}>
            <Row className="g-3 align-items-end">
              <Col md={8}>
                <Form.Group controlId="documentFileUpload">
                  <Form.Label className="small text-muted">
                    Supported formats: PDF, DOCX, TXT, CSV, XLSX, PPTX (Max 10 MB)
                  </Form.Label>
                  <Form.Control
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.docx,.txt,.csv,.xlsx,.pptx"
                    onChange={handleFileChange}
                    disabled={uploading}
                  />
                </Form.Group>
              </Col>
              <Col md={4} className="d-grid">
                <Button
                  type="submit"
                  variant="primary"
                  disabled={!selectedFile || uploading}
                >
                  {uploading ? (
                    <>
                      <Spinner size="sm" animation="border" className="me-2" />
                      Extracting...
                    </>
                  ) : (
                    'Upload & Extract'
                  )}
                </Button>
              </Col>
            </Row>
            {uploading && (
              <div className="mt-3">
                <ProgressBar
                  now={uploadProgress}
                  label={`${uploadProgress}%`}
                  animated
                />
              </div>
            )}
          </Form>
        </Card.Body>
      </Card>

      {/* Document Q&A Chat (RAG) Card */}
      <Card className="mb-4 shadow-sm">
        <Card.Header className="d-flex justify-content-between align-items-center py-3">
          <div>
            <h5 className="mb-0">Document Q&amp;A Assistant (RAG)</h5>
            <small className="text-muted">
              Ask grounded questions across one or more indexed documents with page-level citations.
            </small>
          </div>
          {ragMessages.length > 0 && (
            <Button variant="outline-secondary" size="sm" onClick={handleClearChat}>
              Clear Conversation
            </Button>
          )}
        </Card.Header>
        <Card.Body>
          <div className="mb-3">
            <small className="text-muted d-block mb-2">
              Document Scope (leave all unchecked to search across all indexed documents):
            </small>
            {documents.filter((d) => d.indexingStatus === 'indexed').length === 0 ? (
              <Alert variant="info" className="py-2 mb-0 small">
                No indexed documents available yet. Upload and index a document to ask questions.
              </Alert>
            ) : (
              <div className="d-flex flex-wrap gap-2">
                {documents
                  .filter((d) => d.indexingStatus === 'indexed')
                  .map((d) => {
                    const active = selectedRagDocIds.includes(d._id);
                    return (
                      <Button
                        key={d._id}
                        size="sm"
                        variant={active ? 'primary' : 'outline-secondary'}
                        onClick={() => toggleRagDoc(d._id)}
                      >
                        {active ? '✓ ' : ''}
                        {d.originalName}
                      </Button>
                    );
                  })}
              </div>
            )}
          </div>

          {ragMessages.length > 0 && (
            <div
              className="border rounded p-3 mb-3 d-flex flex-column gap-3"
              style={{ maxHeight: '420px', overflowY: 'auto' }}
            >
              {ragMessages.map((msg, idx) => (
                <div
                  key={idx}
                  className={`p-3 rounded border ${
                    msg.role === 'user' ? 'ms-auto bg-primary bg-opacity-10' : 'me-auto'
                  }`}
                  style={{ maxWidth: '92%' }}
                >
                  <div className="d-flex justify-content-between align-items-center mb-2 gap-2">
                    <strong className="small text-uppercase">
                      {msg.role === 'user' ? 'You' : 'Agentflow RAG'}
                    </strong>
                    {msg.role === 'assistant' && (
                      <div className="d-flex flex-wrap gap-1">
                        <Badge
                          bg={
                            msg.source === 'gemini'
                              ? 'success'
                              : msg.source === 'insufficient_evidence'
                              ? 'warning'
                              : 'secondary'
                          }
                          text={msg.source === 'insufficient_evidence' ? 'dark' : undefined}
                        >
                          {msg.source === 'gemini'
                            ? 'Live Gemini'
                            : msg.source === 'insufficient_evidence'
                            ? 'Insufficient Evidence'
                            : 'Deterministic Fallback'}
                        </Badge>
                        {msg.retrievalStats?.selected_chunks !== undefined && (
                          <Badge bg="info">
                            {msg.retrievalStats.selected_chunks} chunks (Hybrid + MMR)
                          </Badge>
                        )}
                      </div>
                    )}
                  </div>

                  <div style={{ whiteSpace: 'pre-wrap' }}>{msg.content}</div>

                  {msg.role === 'assistant' && msg.llmStatus && (
                    <div className="mt-2">
                      <small className="text-muted">{msg.llmStatus}</small>
                    </div>
                  )}

                  {msg.role === 'assistant' && msg.citations && msg.citations.length > 0 && (
                    <div className="mt-3 pt-2 border-top">
                      <small className="fw-semibold d-block mb-2">
                        Source Citations (click to open cited section):
                      </small>
                      <div className="d-flex flex-column gap-2">
                        {msg.citations.map((cit, cIdx) => (
                          <Card
                            key={cIdx}
                            className="border"
                            role="button"
                            style={{ cursor: 'pointer' }}
                            onClick={() =>
                              handleViewDocument(cit.document_id, cit.section_index)
                            }
                          >
                            <Card.Body className="py-2 px-3">
                              <div className="d-flex justify-content-between align-items-center flex-wrap gap-1 mb-1">
                                <span className="fw-semibold small text-primary">
                                  [{cit.citation_index}] {cit.original_filename}
                                  {cit.heading ? ` — ${cit.heading}` : ''}
                                </span>
                                <div className="d-flex gap-1">
                                  {cit.page_number && (
                                    <Badge bg="info">Page {cit.page_number}</Badge>
                                  )}
                                  {cit.slide_number && (
                                    <Badge bg="warning" text="dark">
                                      Slide {cit.slide_number}
                                    </Badge>
                                  )}
                                  {cit.sheet_name && (
                                    <Badge bg="secondary">Sheet: {cit.sheet_name}</Badge>
                                  )}
                                  <Badge bg="success">
                                    Hybrid {(cit.score * 100).toFixed(0)}%
                                  </Badge>
                                </div>
                              </div>
                              <small className="text-muted d-block">{cit.snippet}</small>
                            </Card.Body>
                          </Card>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          <Form onSubmit={handleAskDocuments}>
            <Row className="g-2 align-items-end">
              <Col md={8}>
                <Form.Control
                  type="text"
                  placeholder="Ask a question or follow-up about your indexed documents..."
                  value={ragQuestion}
                  onChange={(e) => setRagQuestion(e.target.value)}
                  disabled={
                    ragAsking ||
                    documents.filter((d) => d.indexingStatus === 'indexed').length === 0
                  }
                />
              </Col>
              <Col md={2}>
                <Form.Select
                  value={ragTopK}
                  onChange={(e) => setRagTopK(Number(e.target.value))}
                  disabled={ragAsking}
                  aria-label="Top K chunks"
                >
                  <option value={3}>Top 3</option>
                  <option value={5}>Top 5</option>
                  <option value={8}>Top 8</option>
                </Form.Select>
              </Col>
              <Col md={2} className="d-grid">
                <Button
                  type="submit"
                  variant="primary"
                  disabled={
                    !ragQuestion.trim() ||
                    ragAsking ||
                    documents.filter((d) => d.indexingStatus === 'indexed').length === 0
                  }
                >
                  {ragAsking ? (
                    <>
                      <Spinner size="sm" animation="border" className="me-2" />
                      Thinking...
                    </>
                  ) : (
                    'Ask AI'
                  )}
                </Button>
              </Col>
            </Row>
          </Form>
        </Card.Body>
      </Card>

      {/* Semantic Vector Search Card */}
      <Card className="mb-4 shadow-sm">
        <Card.Body>
          <Card.Title className="h5 mb-3">Semantic Vector Search</Card.Title>
          <Form onSubmit={handleVectorSearch}>
            <Row className="g-3 align-items-end">
              <Col md={6}>
                <Form.Group controlId="vectorSearchQuery">
                  <Form.Label className="small text-muted">
                    Search across your indexed document chunks in Qdrant
                  </Form.Label>
                  <Form.Control
                    type="text"
                    placeholder="Enter a concept, metric, or topic..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    disabled={searching}
                  />
                </Form.Group>
              </Col>
              <Col md={4}>
                <Form.Group controlId="vectorSearchDocFilter">
                  <Form.Label className="small text-muted">Document Scope</Form.Label>
                  <Form.Select
                    value={searchDocId}
                    onChange={(e) => setSearchDocId(e.target.value)}
                    disabled={searching}
                  >
                    <option value="">All My Indexed Documents</option>
                    {documents
                      .filter((d) => d.indexingStatus === 'indexed')
                      .map((d) => (
                        <option key={d._id} value={d._id}>
                          {d.originalName}
                        </option>
                      ))}
                  </Form.Select>
                </Form.Group>
              </Col>
              <Col md={2} className="d-grid">
                <Button
                  type="submit"
                  variant="outline-primary"
                  disabled={!searchQuery.trim() || searching}
                >
                  {searching ? (
                    <>
                      <Spinner size="sm" animation="border" className="me-2" />
                      Searching...
                    </>
                  ) : (
                    'Search'
                  )}
                </Button>
              </Col>
            </Row>
          </Form>

          {searchPerformed && !searching && (
            <div className="mt-3">
              {searchResults.length === 0 ? (
                <p className="text-muted mb-0 small">
                  No matching chunks found in your indexed documents.
                </p>
              ) : (
                <div className="d-flex flex-column gap-2">
                  {searchResults.map((res, idx) => (
                    <Card key={res.chunk_id || idx} className="border">
                      <Card.Header className="d-flex justify-content-between align-items-center py-2">
                        <span className="fw-semibold">
                          {res.original_filename}
                          {res.heading ? ` — ${res.heading}` : ''}
                        </span>
                        <div className="d-flex gap-2">
                          {res.page_number && <Badge bg="info">Page {res.page_number}</Badge>}
                          {res.slide_number && (
                            <Badge bg="warning" text="dark">
                              Slide {res.slide_number}
                            </Badge>
                          )}
                          {res.sheet_name && <Badge bg="secondary">Sheet: {res.sheet_name}</Badge>}
                          <Badge bg="success">
                            Score {(res.score * 100).toFixed(1)}%
                          </Badge>
                        </div>
                      </Card.Header>
                      <Card.Body className="py-2">
                        <small style={{ whiteSpace: 'pre-wrap' }}>{res.text}</small>
                      </Card.Body>
                    </Card>
                  ))}
                </div>
              )}
            </div>
          )}
        </Card.Body>
      </Card>

      {/* Filters & Document Table */}
      <Card className="shadow-sm">
        <Card.Header className="py-3">
          <Row className="g-2 align-items-center">
            <Col md={3}>
              <h5 className="mb-0">Your Documents ({documents.length})</h5>
            </Col>
            <Col md={2}>
              <Form.Select
                size="sm"
                value={formatFilter}
                onChange={(e) => setFormatFilter(e.target.value)}
                aria-label="Filter by format"
              >
                <option value="">All Formats</option>
                {ALLOWED_EXTENSIONS.map((ext) => (
                  <option key={ext} value={ext}>
                    {ext.toUpperCase()}
                  </option>
                ))}
              </Form.Select>
            </Col>
            <Col md={2}>
              <Form.Select
                size="sm"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter by extraction status"
              >
                <option value="">All Extraction</option>
                <option value="completed">Completed</option>
                <option value="processing">Processing</option>
                <option value="uploaded">Uploaded</option>
                <option value="failed">Failed</option>
              </Form.Select>
            </Col>
            <Col md={3}>
              <Form.Select
                size="sm"
                value={indexingFilter}
                onChange={(e) => setIndexingFilter(e.target.value)}
                aria-label="Filter by indexing status"
              >
                <option value="">All Indexing Statuses</option>
                <option value="indexed">Indexed</option>
                <option value="processing">Indexing</option>
                <option value="pending">Pending</option>
                <option value="failed">Failed</option>
              </Form.Select>
            </Col>
            <Col md={2} className="d-grid">
              <Button
                variant="outline-secondary"
                size="sm"
                onClick={fetchDocuments}
                disabled={loading}
              >
                Refresh
              </Button>
            </Col>
          </Row>
        </Card.Header>
        <Card.Body className="p-0">
          {loading ? (
            <div className="text-center py-5">
              <Spinner animation="border" />
              <p className="text-muted mt-2 mb-0">Loading documents...</p>
            </div>
          ) : documents.length === 0 ? (
            <div className="text-center py-5 text-muted">
              <p className="mb-1 fw-semibold">No documents found</p>
              <small>Upload a supported document above to extract structured text and metadata.</small>
            </div>
          ) : (
            <div className="table-responsive">
              <Table hover className="mb-0 align-middle">
                <thead>
                  <tr>
                    <th>Document</th>
                    <th>Format</th>
                    <th>Size</th>
                    <th>Extraction</th>
                    <th>Indexing</th>
                    <th>Chunks</th>
                    <th>Pages / Sections</th>
                    <th>Uploaded</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {documents.map((doc) => (
                    <tr key={doc._id}>
                      <td>
                        <div className="fw-semibold">{doc.originalName}</div>
                        {doc.errorMessage && (
                          <small className="text-danger d-block">{doc.errorMessage}</small>
                        )}
                        {doc.indexingError && (
                          <small className="text-warning d-block">{doc.indexingError}</small>
                        )}
                      </td>
                      <td>
                        <Badge bg={FORMAT_BADGE_VARIANTS[doc.fileFormat] || 'secondary'}>
                          {doc.fileFormat?.toUpperCase()}
                        </Badge>
                      </td>
                      <td>{formatBytes(doc.sizeBytes)}</td>
                      <td>
                        <Badge bg={STATUS_BADGE_VARIANTS[doc.status] || 'secondary'}>
                          {doc.status}
                        </Badge>
                      </td>
                      <td>
                        <Badge bg={INDEXING_BADGE_VARIANTS[doc.indexingStatus] || 'secondary'}>
                          {doc.indexingStatus || 'pending'}
                        </Badge>
                      </td>
                      <td>{doc.chunkCount ?? 0}</td>
                      <td>
                        {doc.pageCount ?? 0} / {doc.sectionCount ?? 0}
                      </td>
                      <td>
                        <small className="text-muted">{formatDate(doc.createdAt)}</small>
                      </td>
                      <td className="text-end text-nowrap">
                        {doc.status === 'completed' && (
                          <Button
                            variant="outline-success"
                            size="sm"
                            className="me-2"
                            disabled={reindexingId === doc._id}
                            onClick={() => handleReindex(doc._id)}
                          >
                            {reindexingId === doc._id ? 'Indexing...' : 'Re-index'}
                          </Button>
                        )}
                        <Button
                          variant="outline-primary"
                          size="sm"
                          className="me-2"
                          onClick={() => handleViewDocument(doc._id)}
                        >
                          View
                        </Button>
                        <Button
                          variant="outline-danger"
                          size="sm"
                          onClick={() => setDeleteTarget(doc)}
                        >
                          Delete
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
        </Card.Body>
      </Card>

      {/* Extracted Document Viewer Modal */}
      <Modal
        show={viewerOpen}
        onHide={() => setViewerOpen(false)}
        size="xl"
        scrollable
      >
        <Modal.Header closeButton>
          <Modal.Title>
            {activeDoc ? activeDoc.originalName : 'Document Details'}
          </Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {viewerLoading ? (
            <div className="text-center py-5">
              <Spinner animation="border" />
            </div>
          ) : activeDoc ? (
            <>
              <Row className="g-3 mb-3">
                <Col md={3}>
                  <small className="text-muted d-block">Extraction / Indexing</small>
                  <Badge bg={STATUS_BADGE_VARIANTS[activeDoc.status] || 'secondary'} className="me-1">
                    {activeDoc.status}
                  </Badge>
                  <Badge bg={INDEXING_BADGE_VARIANTS[activeDoc.indexingStatus] || 'secondary'}>
                    {activeDoc.indexingStatus || 'pending'}
                  </Badge>
                </Col>
                <Col md={3}>
                  <small className="text-muted d-block">Format / Size</small>
                  <span>
                    {activeDoc.fileFormat?.toUpperCase()} ({formatBytes(activeDoc.sizeBytes)})
                  </span>
                </Col>
                <Col md={3}>
                  <small className="text-muted d-block">Pages / Sections / Chunks</small>
                  <span>
                    {activeDoc.pageCount ?? 0} / {activeDoc.sectionCount ?? 0} / {activeDoc.chunkCount ?? 0}
                  </span>
                </Col>
                <Col md={3}>
                  <small className="text-muted d-block">Words / Vector Dim</small>
                  <span>
                    {activeDoc.wordCount ?? 0} / {activeDoc.vectorDimensions ?? '-'}
                  </span>
                </Col>
              </Row>

              {activeDoc.errorMessage && (
                <Alert variant="danger">
                  <strong>Extraction Error:</strong> {activeDoc.errorMessage}
                </Alert>
              )}
              {activeDoc.indexingError && (
                <Alert variant="warning">
                  <strong>Indexing Error:</strong> {activeDoc.indexingError}
                </Alert>
              )}

              <Tabs defaultActiveKey="sections" className="mb-3">
                <Tab
                  eventKey="sections"
                  title={`Sections (${activeDoc.sections?.length || 0})`}
                >
                  {activeDoc.sections && activeDoc.sections.length > 0 ? (
                    <div className="d-flex flex-column gap-3">
                      {activeDoc.sections.map((sec, idx) => {
                        const isCited =
                          highlightedSectionIndex !== null &&
                          sec.sectionIndex === highlightedSectionIndex;
                        return (
                        <Card
                          key={idx}
                          className={isCited ? 'border border-primary border-2' : 'border'}
                        >
                          <Card.Header className="d-flex justify-content-between align-items-center py-2">
                            <span className="fw-semibold">
                              {sec.heading || sec.sheetName || `Section ${sec.sectionIndex ?? idx + 1}`}
                            </span>
                            <div className="d-flex gap-2">
                              {isCited && <Badge bg="primary">Cited Source</Badge>}
                              {sec.sheetName && (
                                <Badge bg="secondary">Sheet: {sec.sheetName}</Badge>
                              )}
                              {sec.slideNumber && (
                                <Badge bg="warning" text="dark">Slide {sec.slideNumber}</Badge>
                              )}
                              {sec.pageNumber && (
                                <Badge bg="info">Page {sec.pageNumber}</Badge>
                              )}
                            </div>
                          </Card.Header>
                          <Card.Body>
                            <pre
                              className="mb-0"
                              style={{
                                whiteSpace: 'pre-wrap',
                                wordBreak: 'break-word',
                                fontFamily: 'inherit',
                                fontSize: '0.92rem',
                              }}
                            >
                              {sec.text}
                            </pre>
                          </Card.Body>
                        </Card>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-muted">No structured sections extracted.</p>
                  )}
                </Tab>

                <Tab eventKey="raw" title="Full Extracted Text">
                  <pre
                    className="p-3 border rounded"
                    style={{
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                      maxHeight: '50vh',
                      overflowY: 'auto',
                      fontSize: '0.9rem',
                    }}
                  >
                    {activeDoc.extractedText || 'No extracted text available.'}
                  </pre>
                </Tab>

                <Tab eventKey="metadata" title="Source Metadata">
                  <pre className="p-3 border rounded mb-0" style={{ fontSize: '0.85rem' }}>
                    {JSON.stringify(
                      {
                        documentId: activeDoc._id,
                        sha256Hash: activeDoc.sha256Hash,
                        mimeType: activeDoc.mimeType,
                        createdAt: activeDoc.createdAt,
                        sourceMetadata: activeDoc.sourceMetadata,
                      },
                      null,
                      2
                    )}
                  </pre>
                </Tab>
              </Tabs>
            </>
          ) : null}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setViewerOpen(false)}>
            Close
          </Button>
        </Modal.Footer>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal show={!!deleteTarget} onHide={() => setDeleteTarget(null)} centered>
        <Modal.Header closeButton>
          <Modal.Title>Delete Document</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          Are you sure you want to permanently delete{' '}
          <strong>{deleteTarget?.originalName}</strong>? This removes both the stored file and extracted metadata.
        </Modal.Body>
        <Modal.Footer>
          <Button
            variant="secondary"
            onClick={() => setDeleteTarget(null)}
            disabled={deleting}
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={handleConfirmDelete}
            disabled={deleting}
          >
            {deleting ? 'Deleting...' : 'Delete'}
          </Button>
        </Modal.Footer>
      </Modal>
    </Container>
  );
}
