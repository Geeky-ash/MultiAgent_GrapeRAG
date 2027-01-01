"""Stateless web demo. Each query rebuilds its own stores from tab-local text."""
import asyncio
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
    return {"status": "ok", "mode": "extractive"}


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


async def prepare(request: Question) -> Any:
    graph = GraphStore()
    vectors = VectorStore(memory_only=True)
    for i, doc in enumerate(request.documents, 1):
        parsed = parse_financial_entities(doc.text, doc.name)
        triples, chunks = generate_triples_and_chunks(parsed, i)
        for t in triples:
            t["w0"] = min(1.0, max(0.1, request.weights.get(t["triple_id"], t["w0"])))
        await graph.add_triples(triples[:100])
        vectors.add_documents(chunks)
    return build_graphrag_graph(graph=graph, vectors=vectors, engine=Extractor())


@app.post("/api/chat_stream")
async def chat(request: Question) -> StreamingResponse:
    if sum(len(d.text) for d in request.documents) > MAX_TEXT:
        raise HTTPException(413, "Too much text.")
    workflow = await prepare(request)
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
        result = {"type": "done", "answer": state["generated_response"],
                  "score": state["verification_score"], "subgraph": state["retrieved_graph_triples"][:30]}
        yield f"data: {json.dumps(result)}\n\n"

    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-store"})
