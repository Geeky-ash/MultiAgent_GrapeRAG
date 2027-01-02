"""Exercise the hosted LangGraph event stream without provider calls."""
import json
from unittest.mock import patch

from fastapi.testclient import TestClient

from hosted import app, settings
from src.schema import MetricBreakdown, VerificationOutput
from src.storage.pdf_parser import generate_triples_and_chunks, parse_financial_entities
from src.workflow.state_machine import verifier


def events():
    with TestClient(app) as client:
        response = client.post("/api/chat_stream", json={
            "query": "What skills does the candidate have?",
            "documents": [{"name": "CV.pdf", "text": "Alex Test\nSkills: Python, Neo4j, Docker, LangGraph, GraphRAG, PyTorch"}],
            "use_gemini": False,
        })
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    rows = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]
    assert all(not {"input", "fused_context", "generated_response", "memory_logs"} & row.keys() for row in rows)
    assert all("answer" not in row for row in rows[:-1])
    assert rows[-1]["type"] == "done"
    return rows


def test_stream_preserves_steps_and_evidence():
    rows = events()
    starts = [row["node"] for row in rows if row["type"] == "start"]
    finished = [row for row in rows if row["type"] == "thought"]
    assert starts == ["planner", "retriever", "generator", "verifier"]
    assert starts == [row["node"] for row in finished]
    assert all(row["duration_ms"] >= 0 and row["attempt"] == 1 for row in finished)
    result = rows[-1]
    assert result["passages"] == finished[1]["passages"]
    assert result["passages"][0]["source"] == "CV.pdf"
    assert result["subgraph"] == finished[1]["subgraph"]
    assert any(edge["object"] == "Python" for edge in result["subgraph"])
    assert result["metrics"] == finished[3]["metrics"]
    assert result["score"] >= result["threshold"] and not result["fallback"]


def test_stream_keeps_retries_separate_and_hides_failed_drafts():
    rejection = VerificationOutput(
        score_total=0.25, is_verified=False, critique="private verifier feedback",
        metric_breakdown=MetricBreakdown(faithfulness=0.1, answer_relevance=0.2,
                                         temporal_validity=0.7, composite_score=0.25),
    )
    with patch.object(verifier, "verify", return_value=rejection):
        rows = events()
    checks = [r for r in rows if r.get("node") == "verifier" and r["type"] == "thought"]
    assert [r["attempt"] for r in checks] == list(range(1, settings.max_retry_count + 1))
    assert all(r["passed"] is False for r in checks)
    assert rows[-2]["node"] == "fallback"
    assert rows[-1]["fallback"] and rows[-1]["attempts"] == len(checks)
    assert "private verifier feedback" not in json.dumps(rows)


def test_keyword_mentions_do_not_imply_technology_use():
    text = "Show handbook\nBlue Crew provides stage lighting.\nAdaptive GraphRAG / Fictional demo"
    parsed = parse_financial_entities(text, "Handbook.pdf")
    triples, _ = generate_triples_and_chunks(parsed, 1)
    assert [t["predicate"] for t in triples if t["object"] == "GraphRAG"] == ["MENTIONS"]
    assert any(t["predicate"] == "PROVIDES" and t["object"] == "stage lighting" for t in triples)
