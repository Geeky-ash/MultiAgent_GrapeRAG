"""Offline checks for hosted answer selection and request limits."""
import json
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from hosted import HostedGenerator, _calls, reserve_call, settings

CONTEXT = "[Doc_demo_1_1]: Skills include Python and Neo4j."


@pytest.mark.asyncio
@pytest.mark.parametrize("enabled,key", [(True, ""), (False, "dummy")])
async def test_excerpts_without_provider(enabled: bool, key: str, monkeypatch: Any) -> None:
    monkeypatch.setattr(settings, "gemini_api_key", key)
    agent = HostedGenerator(enabled)
    with patch.object(agent, "synthesize", new_callable=AsyncMock) as generate:
        answer = await agent.generate("Which skills?", fused_context=CONTEXT)
        generate.assert_not_called()
    assert "Python" in answer and agent.method == "PDF excerpts"


@pytest.mark.asyncio
async def test_retry_does_not_bill_twice(monkeypatch: Any) -> None:
    monkeypatch.setattr(settings, "gemini_api_key", "dummy")
    agent = HostedGenerator(True)
    with patch("hosted.reserve_call", return_value=True), patch.object(
        agent, "synthesize", return_value="Python [Doc_demo_1_1]"
    ) as generate:
        await agent.generate("Which skills?", fused_context=CONTEXT)
        assert agent.method.startswith("Gemini")
        await agent.generate("Which skills?", fused_context=CONTEXT)
        assert "failed verification" in agent.method
        generate.assert_awaited_once()


@pytest.mark.asyncio
@pytest.mark.parametrize("answer,valid", [("Python [Doc_demo_1_1]", True),
                                           ("Python [Unknown]", False), ("Python", False)])
async def test_check_source_labels(answer: str, valid: bool, monkeypatch: Any) -> None:
    monkeypatch.setattr(settings, "gemini_api_key", "dummy")
    with patch("hosted.aiohttp.ClientSession") as session:
        response = session.return_value.__aenter__.return_value
        from unittest.mock import MagicMock
        response.post = MagicMock()
        result = response.post.return_value.__aenter__.return_value
        result.status = 200
        result.json = AsyncMock(return_value={"candidates": [{
            "finishReason": "STOP", "content": {"parts": [{"text": json.dumps({
                "answer": "Python", "sources": [answer.split("[")[1][:-1]] if "[" in answer else []
            })}]}
        }]})
        assert bool(await HostedGenerator(True).synthesize("Which skills?", CONTEXT)) is valid


def test_burst_limit() -> None:
    _calls.clear()
    try:
        assert all(reserve_call() for _ in range(10))
        assert not reserve_call()
    finally:
        _calls.clear()
