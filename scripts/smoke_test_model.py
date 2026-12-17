#!/usr/bin/env python3
"""Verify the local HTTP-to-Ollama path using synthetic claim data."""

import http.client
import json
import argparse
import statistics
import threading
import time
from http.server import ThreadingHTTPServer
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server


ROUTINE_CLAIM = {
    "claimant": "模型联调演示客户",
    "policyNumber": "CALDER-SMOKE-2026-001",
    "lossDate": "2026-12-17",
    "location": "上海市演示道路",
    "injury": "无人受伤",
    "police": "未报警",
    "description": "低速追尾，无人受伤。双方已交换联系方式，现场照片待补充。",
    "documents": ["保单资料", "行驶证信息"],
}
INJURY_CLAIM = {
    **ROUTINE_CLAIM,
    "policyNumber": "CALDER-SMOKE-2026-002",
    "injury": "有人受伤",
    "police": "已报警",
    "description": "路口碰撞后，一名乘客腿部疼痛，已拨打 120 并等待救护。",
}


def main() -> None:
    parser = argparse.ArgumentParser(description="Verify real local Ollama calls using synthetic FNOL cases.")
    parser.add_argument("--runs", type=int, default=2, help="Number of sequential calls, alternating synthetic scenarios (default: 2).")
    args = parser.parse_args()
    if args.runs < 2:
        parser.error("--runs must be at least 2 to compare distinct synthetic inputs")

    available, _models = server.check_ollama()
    if not available:
        raise SystemExit(
            f"Ollama model {server.OLLAMA_MODEL!r} is unavailable. "
            "Start Ollama and pull the configured model first."
        )

    httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    try:
        port = httpd.server_port
        cases = []
        signatures = []
        for index in range(args.runs):
            case_name, claim = ("routine_no_injury", ROUTINE_CLAIM) if index % 2 == 0 else ("urgent_injury", INJURY_CLAIM)
            body = json.dumps({"claim": claim}, ensure_ascii=False).encode("utf-8")
            connection = http.client.HTTPConnection("127.0.0.1", port, timeout=server.OLLAMA_TIMEOUT + 5)
            started = time.perf_counter()
            connection.request(
                "POST",
                "/api/triage",
                body=body,
                headers={
                    "Origin": f"http://127.0.0.1:{port}",
                    "Content-Type": "application/json; charset=utf-8",
                    "X-Calder-Request": "triage",
                },
            )
            response = connection.getresponse()
            payload = response.read()
            elapsed_ms = round((time.perf_counter() - started) * 1000)
            connection.close()
            if response.status != 200:
                raise SystemExit(f"Local triage endpoint returned HTTP {response.status}: {payload[:300]!r}")

            result = json.loads(payload.decode("utf-8"))
            usage = result.get("usage")
            analysis = result.get("analysis", {})
            model_step = next(
                (item for item in result.get("trace", []) if item.get("step") == "model"),
                {},
            )
            if result.get("mode") != "ollama" or model_step.get("status") != "done":
                raise SystemExit(
                    f"Model call did not complete. mode={result.get('mode')!r}, model_step={model_step!r}"
                )
            if not isinstance(usage, dict) or not all(
                isinstance(usage.get(key), int) and usage[key] >= 0
                for key in ("input_tokens", "output_tokens")
            ):
                raise SystemExit("Ollama call completed without valid token-usage evidence.")

            signatures.append((analysis.get("summary"), analysis.get("urgency"), analysis.get("recommended_queue")))
            cases.append({
                "case": case_name,
                "mode": result["mode"],
                "model_step": model_step["status"],
                "latency_ms": elapsed_ms,
                "response_preview": {
                    "summary": analysis.get("summary", "")[:180],
                    "urgency": analysis.get("urgency"),
                    "recommended_queue": analysis.get("recommended_queue"),
                },
                "token_usage": usage,
                "trace_steps": [
                    {"step": item["step"], "status": item["status"]}
                    for item in result.get("trace", [])
                ],
            })

        print(json.dumps({
            "status": "passed",
            "endpoint": "local /api/triage",
            "model": server.OLLAMA_MODEL,
            "runs": len(cases),
            "input_response_changed": len(set(signatures)) > 1,
            "latency_ms": {
                "min": min(item["latency_ms"] for item in cases),
                "median": round(statistics.median(item["latency_ms"] for item in cases)),
                "max": max(item["latency_ms"] for item in cases),
            },
            "case_data": "synthetic",
            "results": cases,
        }, ensure_ascii=False, indent=2))
    finally:
        httpd.shutdown()
        httpd.server_close()
        thread.join(timeout=2)


if __name__ == "__main__":
    main()
