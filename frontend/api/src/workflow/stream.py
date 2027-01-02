"""Public run telemetry. Never send raw task inputs, prompts or draft answers."""
import json
from typing import Any, AsyncIterator, Dict, Optional

from src.config import settings


def event(data: Dict[str, Any]) -> str:
    return "data: " + json.dumps(data, ensure_ascii=False, allow_nan=False) + "\n\n"


def evidence(state: Dict[str, Any], sources: Dict[str, str]) -> Dict[str, Any]:
    edges = state.get("retrieved_graph_triples", [])
    chunks = state.get("retrieved_vector_chunks", [])
    return {
        "subgraph": [
            {key: edge.get(key) for key in ("subject", "predicate", "object", "source", "triple_id", "weight")}
            for edge in edges[:30]
        ],
        "passages": [
            {"id": c["chunk_id"], "source": sources.get(c["chunk_id"]) or c.get("metadata", {}).get("source"),
             "text": c.get("text", "")[:1200], "truncated": len(c.get("text", "")) > 1200}
            for c in chunks[:6]
        ],
    }


async def stream_run(workflow: Any, initial: Dict[str, Any], sources: Optional[Dict[str, str]] = None,
                     engine: Any = None) -> AsyncIterator[str]:
    """Project actual LangGraph start and completion events into a small public schema."""
    state = dict(initial)
    attempt = 0
    evidence_data: Dict[str, Any] = {"subgraph": [], "passages": []}
    async for kind, data in workflow.astream(initial, stream_mode=["tasks", "updates"]):
        if kind == "tasks":
            if "result" not in data and "input" in data:
                node = data["name"].removesuffix("_node")
                if node == "planner":
                    attempt += 1
                yield event({"type": "start", "node": node, "attempt": attempt})
            continue
        for name, delta in data.items():
            if not delta or "execution_trace" not in delta:
                continue
            state.update(delta)
            trace = delta["execution_trace"][-1]
            node = name.removesuffix("_node")
            row = {"type": "thought", "node": node, "attempt": attempt, "agent": node.title(),
                   "duration_ms": trace["duration_ms"], "message": node.title() + " finished"}
            if node == "planner":
                row.update(strategy=delta["routing_strategy"], depth=delta["estimated_depth"])
            elif node == "retriever":
                evidence_data = evidence(delta, sources or {})
                row.update(strategy=delta["routing_strategy"], chunks=trace["chunks"], triples=trace["triples"],
                           **evidence_data)
            elif node == "generator":
                row["method"] = getattr(engine, "method", "Local generator")
            elif node == "verifier":
                row.update(score=trace["score"], passed=trace["passed"], metrics=delta["metric_breakdown"],
                           threshold=settings.verification_threshold)
            yield event(row)
    method = "Insufficient evidence" if state.get("fallback_invoked") else getattr(engine, "method", "Local generator")
    yield event({
        "type": "done", "method": method, "answer": state["generated_response"],
        "score": state["verification_score"], "metrics": state.get("metric_breakdown", {}),
        "threshold": settings.verification_threshold, "attempts": attempt,
        "fallback": bool(state.get("fallback_invoked")), **evidence_data,
    })
