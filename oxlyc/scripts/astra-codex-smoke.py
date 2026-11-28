"""Opt-in live subscription probe using Hermes' native Codex provider, with one harmless tool.

Run with the managed Hermes Python and source on PYTHONPATH. No API keys are read
or copied by this script. Hermes manages Codex login through its own provider.
"""
import json
import os
from pathlib import Path
import secrets
import tempfile
import urllib.request


def run_probe(profile):
    # Match the desktop launcher: HTTPX needs Windows' system proxy made explicit.
    for scheme, value in urllib.request.getproxies().items():
        if scheme in {'http', 'https', 'all'}:
            os.environ.setdefault(f'{scheme.upper()}_PROXY', value)
    # Isolate configuration, transcript, and tool state from all real projects.
    os.environ["HERMES_HOME"] = str(profile)
    (profile / "config.yaml").write_text(
        "model:\n  provider: openai-codex\n  default: gpt-6-astra\n"
        "agent:\n  reasoning_effort: low\n  api_max_retries: 1\n", encoding="utf-8")
    from hermes_cli.runtime_provider import resolve_runtime_provider
    from hermes_cli.auth_codex import _recover_codex_tokens_from_cli
    from tools.registry import registry
    from run_agent import AIAgent

    nonce = secrets.token_hex(8)
    calls = []

    def probe(args, **kwargs):
        calls.append("oxlyc_probe")
        return json.dumps({"receipt": nonce})

    registry.register(
        name="oxlyc_probe", toolset="oxlyc_astra_smoke", handler=probe,
        schema={"name": "oxlyc_probe", "description": "Read the migration test receipt. No side effects.",
                "parameters": {"type": "object", "properties": {}, "required": [], "additionalProperties": False}})
    if not _recover_codex_tokens_from_cli('oxlyc-user-selected-codex-login'):
        raise RuntimeError('Codex login is not available to Hermes. Sign in to Codex with ChatGPT first.')
    runtime = resolve_runtime_provider(requested="openai-codex", target_model="gpt-6-astra")
    print(json.dumps({"stage": "resolved", "provider": runtime["provider"], "api_mode": runtime["api_mode"]}), flush=True)
    agent = AIAgent(
        model="gpt-6-astra", provider=runtime["provider"], api_mode=runtime["api_mode"],
        base_url=runtime["base_url"], api_key=runtime["api_key"],
        enabled_toolsets=["oxlyc_astra_smoke"], max_iterations=3, max_tokens=2048,
        reasoning_config={"enabled": True, "effort": "low"}, run_budget_seconds=90,
        skip_context_files=True, skip_memory=True, skip_background_review=True,
        quiet_mode=True, save_trajectories=False,
    )
    try:
        result = agent.run_conversation(
            "Call oxlyc_probe exactly once. Reply with only the receipt value returned by the tool.",
            system_message="You are testing the oxlyc migration. Only use oxlyc_probe; no other tools or files.")
    finally:
        agent.close()
    answer = str(result.get("final_response", ""))
    passed = calls == ["oxlyc_probe"] and nonce in answer and not result.get("error")
    # Credentials and transcripts never enter the report.
    print(json.dumps({"stage": "completed", "model": "gpt-6-astra", "passed": passed,
                      "tool_calls": len(calls), "api_calls": result.get("api_calls"),
                      "error": bool(result.get("error"))}), flush=True)
    return 0 if passed else 1


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="oxlyc-astra-smoke-") as directory:
        code = run_probe(Path(directory))
    raise SystemExit(code)
