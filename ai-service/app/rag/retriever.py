import math
import re
from collections import Counter
from typing import Any, Dict, List, Optional


_TOKEN_RE = re.compile(r"[a-z0-9]+")
_STOPWORDS = frozenset({
    "a", "an", "and", "are", "as", "at", "be", "by", "can", "did", "do",
    "does", "for", "from", "had", "has", "have", "how", "i", "in", "is",
    "it", "its", "of", "on", "or", "that", "the", "their", "there", "these",
    "they", "this", "to", "was", "were", "what", "when", "where", "which",
    "who", "why", "will", "with",
})


def tokenize(text: str) -> List[str]:
    return [t for t in _TOKEN_RE.findall((text or "").lower()) if t not in _STOPWORDS]


def cosine_similarity(a: Optional[List[float]], b: Optional[List[float]]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return dot / (na * nb)


class BM25Scorer:
    """Okapi BM25 scorer over user-owned candidate chunks."""

    def __init__(self, chunks: List[Dict[str, Any]], k1: float = 1.5, b: float = 0.75):
        self.chunks = chunks
        self.k1 = k1
        self.b = b
        self.doc_tokens = [
            tokenize(
                f"{c.get('heading') or ''} {c.get('sheet_name') or ''} {c.get('text') or ''}"
            )
            for c in chunks
        ]
        self.doc_lens = [len(toks) for toks in self.doc_tokens]
        self.avg_dl = (sum(self.doc_lens) / len(self.doc_lens)) if self.doc_lens else 1.0
        self.term_freqs = [Counter(toks) for toks in self.doc_tokens]

        df: Counter = Counter()
        for tf in self.term_freqs:
            for term in tf.keys():
                df[term] += 1

        n_docs = len(chunks)
        self.idf: Dict[str, float] = {}
        for term, freq in df.items():
            self.idf[term] = math.log(1.0 + (n_docs - freq + 0.5) / (freq + 0.5))

    def score_query(self, query: str) -> List[float]:
        q_tokens = tokenize(query)
        if not q_tokens or not self.chunks:
            return [0.0] * len(self.chunks)

        scores: List[float] = []
        for idx, tf in enumerate(self.term_freqs):
            dl = self.doc_lens[idx] or 1
            score = 0.0
            for term in q_tokens:
                if term not in tf:
                    continue
                f = tf[term]
                idf = self.idf.get(term, 0.0)
                denom = f + self.k1 * (1.0 - self.b + self.b * (dl / self.avg_dl))
                score += idf * ((f * (self.k1 + 1.0)) / denom)
            scores.append(score)
        return scores


def hybrid_rank_and_mmr(
    *,
    query: str,
    vector_candidates: List[Dict[str, Any]],
    all_user_chunks: List[Dict[str, Any]],
    top_k: int = 5,
    alpha: float = 0.65,
    mmr_lambda: float = 0.7,
) -> List[Dict[str, Any]]:
    """
    Combine vector similarity + BM25 lexical scores, then apply MMR diversity ranking
    to reduce duplicate/overlapping context while preserving top relevance.
    """
    by_id: Dict[str, Dict[str, Any]] = {}

    for vc in vector_candidates:
        cid = vc["chunk_id"]
        by_id[cid] = {
            **vc,
            "vector_score": float(vc.get("score", 0.0)),
            "bm25_score": 0.0,
        }

    # Compute BM25 over all user-scoped chunks
    if all_user_chunks:
        bm25 = BM25Scorer(all_user_chunks)
        bm25_scores = bm25.score_query(query)
        for chunk, b_score in zip(all_user_chunks, bm25_scores):
            cid = chunk["chunk_id"]
            if b_score > 0.0 or cid in by_id:
                if cid not in by_id:
                    by_id[cid] = {
                        **chunk,
                        "vector_score": 0.0,
                        "bm25_score": float(b_score),
                    }
                else:
                    by_id[cid]["bm25_score"] = float(b_score)
                    if by_id[cid].get("vector") is None and chunk.get("vector") is not None:
                        by_id[cid]["vector"] = chunk["vector"]

    candidates = list(by_id.values())
    if not candidates:
        return []

    max_vec = max((max(0.0, c["vector_score"]) for c in candidates), default=0.0) or 1.0
    max_bm25 = max((c["bm25_score"] for c in candidates), default=0.0) or 1.0

    for c in candidates:
        vec_norm = max(0.0, c["vector_score"]) / max_vec if max_vec > 0 else 0.0
        bm25_norm = c["bm25_score"] / max_bm25 if max_bm25 > 0 else 0.0
        c["hybrid_score"] = alpha * vec_norm + (1.0 - alpha) * bm25_norm

    # Sort by hybrid score before MMR pool selection
    candidates.sort(key=lambda x: x["hybrid_score"], reverse=True)
    pool = candidates[: max(top_k * 4, 20)]

    # MMR diversity selection
    selected: List[Dict[str, Any]] = []
    remaining = list(pool)

    while remaining and len(selected) < top_k:
        best_idx = 0
        best_mmr = -float("inf")

        for idx, cand in enumerate(remaining):
            rel = cand["hybrid_score"]
            if not selected:
                mmr_score = rel
            else:
                max_sim = 0.0
                for sel in selected:
                    sim = cosine_similarity(cand.get("vector"), sel.get("vector"))
                    if sim == 0.0:
                        # Fallback lexical Jaccard overlap if vector missing
                        t1 = set(tokenize(cand.get("text", "")))
                        t2 = set(tokenize(sel.get("text", "")))
                        if t1 and t2:
                            sim = len(t1 & t2) / len(t1 | t2)
                    if sim > max_sim:
                        max_sim = sim
                mmr_score = mmr_lambda * rel - (1.0 - mmr_lambda) * max_sim

            if mmr_score > best_mmr:
                best_mmr = mmr_score
                best_idx = idx

        chosen = remaining.pop(best_idx)
        chosen["mmr_score"] = float(best_mmr)
        selected.append(chosen)

    return selected
