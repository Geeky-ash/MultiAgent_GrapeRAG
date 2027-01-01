"""Stateless web demo. Each query rebuilds its own stores from tab-local text."""
import asyncio
import aiohttp
import time
import logging
from collections import deque
import io
import json
import os
import re
import sys
from typing import Any, AsyncIterator, Dict, List, Optional

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fastapi import FastAPI, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from pypdf import PdfReader
from src.agents.generator import GeneratorAgent
from src.config import PromptTemplates, settings
from src.storage.graph_store import GraphStore
from src.storage.pdf_parser import generate_triples_and_chunks, parse_financial_entities
from src.storage.vector_store import VectorStore
from src.workflow.state_machine import build_graphrag_graph

app = FastAPI(title="Adaptive GraphRAG demo")
MAX_BYTES = 3_000_000
MAX_TEXT = 60_000


class Document(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=160)
    text: str = Field(min_length=1, max_length=MAX_TEXT)


class Question(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, allow_inf_nan=False)
    use_gemini: bool = False
    query: str = Field(min_length=1, max_length=500)
    documents: List[Document] = Field(min_length=1, max_length=5)
    weights: Dict[str, float] = Field(default_factory=dict, max_length=500)


def read_pdf(data: bytes) -> str:
    try:
        if not data.startswith(b"%PDF-"):
            raise ValueError()
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted or len(reader.pages) > 35:
            raise ValueError()
        text = "\n".join(page.extract_text() or "" for page in reader.pages).strip()
        if not text:
            raise ValueError()
        return text
    except Exception as exc:
        raise HTTPException(422, "Use a readable, unlocked text PDF of up to 35 pages.") from exc


@app.get("/api/health")
def health() -> Dict[str, str]:
    return {"status": "ok", "mode": "gemini" if settings.gemini_api_key else "extractive"}


@app.post("/api/upload")
async def upload(files: List[UploadFile]) -> Dict[str, Any]:
    if not 1 <= len(files) <= 5:
        raise HTTPException(422, "Choose one to five PDFs.")
    docs: List[Dict[str, str]] = []
    remaining = MAX_BYTES
    for file in files:
        name = (file.filename or "").strip()
        if len(name) > 160 or not name.lower().endswith(".pdf") or any(d["name"] == name for d in docs):
            raise HTTPException(422, "Choose PDFs with distinct, short filenames.")
        data = await file.read(remaining + 1)
        remaining -= len(data)
        if remaining < 0:
            raise HTTPException(413, "Choose files totaling at most 3 MB.")
        text = await asyncio.to_thread(read_pdf, data)
        docs.append({"name": name, "text": text})
    if sum(len(d["text"]) for d in docs) > MAX_TEXT:
        raise HTTPException(413, "Choose documents with at most 60,000 characters in total.")
    return {"uploaded_docs": [d["name"] for d in docs], "documents": docs}


class Extractor(GeneratorAgent):
    """Select source lines using question terms without calling an external model."""
    async def generate(self, query_raw: str, query_rewritten: str = "", fused_context: str = "",
                       fallback_triples: Optional[List[Dict[str, Any]]] = None) -> str:
        terms = set(re.findall(r"\w{3,}", query_raw.lower())) - {
            "the", "what", "which", "who", "where", "how", "does", "and", "are", "for", "from",
            "this", "can", "show", "about", "document", "pdf", "candidate", "list", "has",
        }
        matches = []
        label = ""
        for line in fused_context.splitlines():
            match = re.match(r"^\[([^\]]+)\]:\s*(.*)", line)
            if match:
                label, line = match.groups()
            if ")-[" in line or not line.strip():
                continue
            overlap = len(terms.intersection(re.findall(r"\w+", line.lower())))
            if overlap or not terms:
                matches.append((overlap, f"{line.strip()[:500]} [{label}]"))
        matches.sort(key=lambda pair: pair[0], reverse=True)
        return "\n\n".join(dict.fromkeys(x[1] for x in matches[:3])) or "Insufficient evidence in the uploaded PDFs."


# Per-worker burst and hourly limits. A scaled deployment can have multiple workers.
_calls: deque[float] = deque(maxlen=120)


def reserve_call() -> bool:
    now = time.monotonic()
    while _calls and _calls[0] <= now - 3600:
        _calls.popleft()
    if len(_calls) >= 120 or (len(_calls) >= 10 and _calls[-10] > now - 60):
        return False
    _calls.append(now)
    return True


class HostedGenerator(Extractor):
    """Use at most one Gemini request per question, including reflection steps."""
    def __init__(self, enabled: bool) -> None:
        self.enabled = enabled and bool(settings.gemini_api_key)
        self.attempted = False
        self.method = "PDF excerpts"
        self.reason = "request limit reached"

    async def synthesize(self, query: str, evidence: str) -> str:
        url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent"
        labels = list(dict.fromkeys(re.findall(r"^\[([^\]\n]+)\]:", evidence, re.MULTILINE)))
        if not labels:
            self.reason = "missing source labels"
            return ""
        schema = {"type": "OBJECT", "properties": {
            "answer": {"type": "STRING"},
            "sources": {"type": "ARRAY", "items": {"type": "STRING", "enum": labels}},
        }, "required": ["answer", "sources"]}
        body = {
            "systemInstruction": {"parts": [{"text": PromptTemplates.HOSTED_SYSTEM_PROMPT}]},
            "contents": [{"role": "user", "parts": [{"text": json.dumps({
                "question": query, "evidence": evidence
            }, ensure_ascii=False)}]}],
            "generationConfig": {"maxOutputTokens": 1024, "temperature": 0.1,
                                 "responseMimeType": "application/json", "responseSchema": schema},
        }
        timeout = aiohttp.ClientTimeout(total=20)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.post(url, json=body, allow_redirects=False,
                                    headers={"x-goog-api-key": settings.gemini_api_key}) as response:
                if response.status != 200:
                    self.reason = f"Gemini error {response.status}"
                    if response.status in (400, 401, 403, 404, 429):
                        # Match known categories only. Provider text may contain sensitive data.
                        error = (await response.text()).lower()
                        for marker, label in (
                            ("reported as leaked", "key blocked by Google"),
                            ("api_key_invalid", "invalid key"),
                            ("api key not valid", "invalid key"),
                            ("not supported for generatecontent", "unsupported model"),
                            ("is not found", "model unavailable"),
                            ("billing", "billing or quota restriction"),
                            ("quota", "quota exceeded"),
                            ("permission", "access denied"),
                            ("location", "region unavailable"),
                        ):
                            if marker in error:
                                self.reason += f" ({label})"
                                break
                    logging.warning("Gemini request failed with status %d", response.status)
                    return ""
                result = await response.json()
        candidate = result["candidates"][0]
        if candidate.get("finishReason") != "STOP":
            self.reason = "incomplete model response"
            return ""
        answer = "".join(p.get("text", "") for p in candidate["content"]["parts"]
                         if not p.get("thought")).strip()
        payload = json.loads(answer)
        refs = payload["sources"]
        sentence = payload["answer"]
        if (isinstance(sentence, str) and sentence.strip() and "[" not in sentence
                and isinstance(refs, list) and refs and all(r in labels for r in refs)):
            return sentence.strip() + " " + " ".join(f"[{r}]" for r in dict.fromkeys(refs))
        self.reason = "unverified citations"
        return ""

    async def generate(self, query_raw: str, query_rewritten: str = "", fused_context: str = "",
                       fallback_triples: Optional[List[Dict[str, Any]]] = None) -> str:
        if self.enabled and not self.attempted and fused_context.strip():
            self.attempted = True
            if reserve_call():
                try:
                    answer = await self.synthesize(query_raw, fused_context[:12000])
                    if answer:
                        self.reason = "answer failed verification"
                        self.method = "Gemini 3.5 Flash-Lite"
                        return answer
                except (aiohttp.ClientError, asyncio.TimeoutError, ValueError, LookupError, TypeError):
                    self.reason = "Gemini unavailable or invalid response"
                    logging.warning(self.reason)
        self.method = f"PDF excerpts · {self.reason}" if self.enabled else "PDF excerpts"
        return await super().generate(query_raw, query_rewritten, fused_context, fallback_triples)


async def prepare(request: Question, engine: HostedGenerator) -> Any:
    graph = GraphStore()
    vectors = VectorStore(memory_only=True)
    for i, doc in enumerate(request.documents, 1):
        parsed = parse_financial_entities(doc.text, doc.name)
        triples, chunks = generate_triples_and_chunks(parsed, i)
        for t in triples:
            t["w0"] = min(1.0, max(0.1, request.weights.get(t["triple_id"], t["w0"])))
        await graph.add_triples(triples[:100])
        vectors.add_documents(chunks)
    return build_graphrag_graph(graph=graph, vectors=vectors, engine=engine)


@app.post("/api/chat_stream")
async def chat(request: Question) -> StreamingResponse:
    if sum(len(d.text) for d in request.documents) > MAX_TEXT:
        raise HTTPException(413, "Too much text.")
    engine = HostedGenerator(request.use_gemini)
    workflow = await prepare(request, engine)
    state: Dict[str, Any] = {
        "query_raw": request.query, "query_rewritten": request.query,
        "uploaded_documents": [d.name for d in request.documents],
        "retry_count": 0, "execution_trace": [], "memory_logs": [],
    }

    async def events() -> AsyncIterator[str]:
        async for step in workflow.astream(state):
            for node, update in step.items():
                state.update(update)
                event = {"type": "thought", "agent": node.split("_")[0].title(),
                         "message": "Processing document evidence"}
                yield f"data: {json.dumps(event)}\n\n"
        method = "Insufficient evidence" if state.get("fallback_invoked") else engine.method
        result = {"type": "done", "method": method, "answer": state["generated_response"],
                  "score": state["verification_score"], "subgraph": state["retrieved_graph_triples"][:30]}
        yield f"data: {json.dumps(result)}\n\n"

    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-store"})
