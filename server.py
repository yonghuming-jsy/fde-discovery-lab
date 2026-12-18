"""Local API for the Calder insurance FNOL demonstration."""

from __future__ import annotations

import json
import gzip
import io
import os
import re
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import BoundedSemaphore
from typing import Optional
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

from harness import FnolHarness
from knowledge import retrieve_evidence


ROOT = Path(__file__).resolve().parent
HOST = "127.0.0.1"
PORT = int(os.environ.get("PORT", "8000"))
WORKBUDDY_ORIGIN = "https://calder-claims-desk.app.workbuddy.host"
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "qwen3.5:0.8b")
DEFAULT_OLLAMA_THINK = "false" if OLLAMA_MODEL.lower().startswith("qwen3.5:") else ""
OLLAMA_THINK = os.environ.get("OLLAMA_THINK", DEFAULT_OLLAMA_THINK).strip()
OLLAMA_TIMEOUT = float(os.environ.get("OLLAMA_TIMEOUT", "90"))
MAX_BODY_BYTES = 24 * 1024
MAX_TEXT_LENGTH = 4000
MAX_MODEL_RESPONSE_BYTES = 128 * 1024
MODEL_SLOTS = BoundedSemaphore(2)
CSP = (
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; "
    "img-src 'self' data:; base-uri 'none'; form-action 'self'; object-src 'none'; "
    "frame-ancestors 'none'"
)


def local_ollama_url(raw: str) -> str:
    parsed = urlsplit(raw)
    try:
        port = parsed.port
    except ValueError as exc:
        raise ValueError("OLLAMA_BASE_URL 端口无效") from exc
    if (
        parsed.scheme != "http"
        or parsed.hostname not in {"127.0.0.1", "localhost"}
        or parsed.username is not None
        or parsed.password is not None
        or port is None
        or parsed.path not in {"", "/"}
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("OLLAMA_BASE_URL 必须是本机 HTTP 地址及端口")
    return f"http://{parsed.hostname}:{port}"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        return None


OLLAMA_BASE_URL = local_ollama_url(os.environ.get("OLLAMA_BASE_URL", "http://127.0.0.1:11434"))
OLLAMA_OPENER = build_opener(ProxyHandler({}), NoRedirect)

ALLOWED_DOCUMENTS = {
    "保单资料", "驾驶证信息", "行驶证信息", "事故现场照片", "车辆受损照片", "维修报价单", "事故认定材料", "就医材料"
}
REQUIRED_FIELDS = [
    ("claimant", "报案人"),
    ("policyNumber", "保单号"),
    ("lossDate", "出险日期"),
    ("location", "事故地点"),
    ("description", "事故经过"),
]
REQUIRED_DOCUMENTS = ["驾驶证信息", "行驶证信息", "事故现场照片", "车辆受损照片"]
HUMAN_REVIEW_ITEMS = [
    "核对保单有效状态及险种",
    "核对事故信息与支持材料",
    "由理赔人员判断保障责任及后续处理",
]

TRIAGE_SCHEMA = {
    "type": "object",
    "properties": {
        "summary": {"type": "string"},
        "urgency": {"type": "string", "enum": ["紧急", "待补件", "常规"]},
        "recommended_queue": {"type": "string", "enum": ["紧急人工复核", "车险材料补充", "车险初审"]},
        "missing_items": {"type": "array", "items": {"type": "string"}},
        "risk_signals": {"type": "array", "items": {"type": "string"}},
        "customer_message": {"type": "string"},
    },
    "required": ["summary", "urgency", "recommended_queue", "missing_items", "risk_signals", "customer_message"],
    "additionalProperties": False,
}


def normalize_claim(raw: object) -> dict:
    if not isinstance(raw, dict):
        raise ValueError("claim 必须为对象")
    result = {}
    for key, _label in REQUIRED_FIELDS:
        value = raw.get(key, "")
        if not isinstance(value, str):
            raise ValueError(f"{key} 必须为文本")
        value = value.strip()
        if len(value) > MAX_TEXT_LENGTH:
            raise ValueError(f"{key} 超过长度限制")
        result[key] = value

    for key, allowed in (
        ("injury", {"待确认", "无人受伤", "有人受伤"}),
        ("police", {"待确认", "未报警", "已报警"}),
    ):
        value = raw.get(key, "待确认")
        if not isinstance(value, str) or value not in allowed:
            raise ValueError(f"{key} 选项无效")
        result[key] = value

    documents = raw.get("documents", [])
    if not isinstance(documents, list) or any(not isinstance(item, str) for item in documents):
        raise ValueError("documents 必须为文本列表")
    result["documents"] = list(dict.fromkeys(item for item in documents if item in ALLOWED_DOCUMENTS))
    return result


def rule_screen(claim: dict) -> dict:
    missing = [label for key, label in REQUIRED_FIELDS if not claim[key]]
    missing.extend(doc for doc in REQUIRED_DOCUMENTS if doc not in claim["documents"])
    if claim["police"] == "已报警" and "事故认定材料" not in claim["documents"]:
        missing.append("事故认定材料（如已取得）")
    if claim["injury"] == "有人受伤" and "就医材料" not in claim["documents"]:
        missing.append("就医材料（如已取得）")

    safety_text = re.sub(
        r"无人受伤|未受伤|没有(?:人(?:员)?|任何人)?受伤|无(?:人员)?伤亡|未造成(?:人员)?伤亡|未(?:发生)?(?:起火|火灾|爆炸|被困)|无需急救",
        "",
        claim["description"],
    )
    injury_signal = claim["injury"] == "有人受伤" or bool(
        re.search(r"受伤|住院|起火|火灾|爆炸|被困|急救", safety_text)
    )
    risks = []
    if injury_signal:
        risks.append("检测到人身伤害或安全相关描述，转人工优先核查")
    if claim["injury"] == "待确认":
        risks.append("人员伤情待确认")
    if claim["police"] == "待确认":
        risks.append("报警情况待确认")

    if injury_signal:
        urgency, queue = "紧急", "紧急人工复核"
        summary = "案件含需优先核查的安全信号"
    elif missing:
        urgency, queue = "待补件", "车险材料补充"
        summary = f"还有 {len(missing)} 项信息或材料待补齐"
    else:
        urgency, queue = "常规", "车险初审"
        summary = "报案信息已具备初审所需字段"

    return {
        "summary": summary,
        "urgency": urgency,
        "recommended_queue": queue,
        "missing_items": list(dict.fromkeys(missing)),
        "risk_signals": risks,
        "urgent": injury_signal,
    }


def _bounded_text(value: object, limit: int, fallback: str = "") -> str:
    if not isinstance(value, str):
        return fallback
    return value.strip()[:limit] or fallback


def _string_list(value: object, limit: int = 10) -> list[str]:
    if not isinstance(value, list):
        return []
    items = []
    for item in value:
        if isinstance(item, str) and item.strip():
            clean = item.strip()[:240]
            if clean not in items:
                items.append(clean)
        if len(items) >= limit:
            break
    return items


def _customer_message(claim: dict, missing: list[str], urgency: str) -> str:
    if urgency == "紧急":
        return "您好，已收到您的报案信息。我们会优先安排理赔人员与您联系，确认人员安全和后续资料。当前分流结果不代表责任或赔付结论。"
    if missing:
        items = "、".join(missing[:8])
        return f"您好，已收到您的报案。为便于继续核对，请协助补充：{items}。收到后理赔人员会继续处理。当前提示不代表责任或赔付结论。"
    return "您好，已收到您的报案资料。理赔人员会核对保单及事故材料，并与您联系说明下一步。当前提示不代表责任或赔付结论。"


def _contains_claim_decision(text: str) -> bool:
    return bool(re.search(r"(?:已|将|已经)(?:赔付|理赔|通过|批准|拒赔|拒绝)|(?:赔付|赔偿)(?:金额|\d)|(?:属于|不属于).{0,8}(?:保障|承保)", text))


def call_ollama(claim: dict, rules: dict, evidence: Optional[list[dict]] = None) -> tuple[dict, Optional[dict]]:
    system = (
        "你是卡尔德保险首次报案（FNOL）材料整理助手。仅负责提炼客户已提供的信息、识别缺项和安全信号、建议内部材料队列、起草中性沟通文本。"
        "不得判断保单是否有效、保障责任、事故责任比例、欺诈、赔付金额或是否通过/拒赔；不得补造事实。"
        "rule_screen 中的 urgency 和 recommended_queue 是唯一分流依据，必须逐字照用，不得自行升级或降级。"
        "summary 必须概括本案已知事故情况或待补材料，不得复述助手名称或任务名称。"
        "有必填信息或材料缺失时，建议补齐材料；已知事实与推断必须分开。只可使用提供的知识片段作为流程参考，不得将演示片段说成真实保险条款。沟通文本不得承诺责任认定或赔付。只返回符合 JSON Schema 的中文字段。"
    )
    user_payload = {
        "claim": claim,
        "rule_screen": {
            "required_missing": rules["missing_items"],
            "risk_signals": rules["risk_signals"],
            "urgent": rules["urgent"],
        },
        "knowledge_evidence": [
            {key: item[key] for key in ("source_id", "title", "version", "section", "excerpt")}
            for item in (evidence or [])[:3]
        ],
    }
    ollama_payload = {
        "model": OLLAMA_MODEL,
        "stream": False,
        "format": TRIAGE_SCHEMA,
        "options": {"temperature": 0, "num_predict": 600},
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": json.dumps(user_payload, ensure_ascii=False)},
        ],
    }
    if OLLAMA_THINK:
        # Ollama expects JSON booleans for its built-in true/false settings.
        think_setting = OLLAMA_THINK.lower()
        ollama_payload["think"] = (
            think_setting == "true" if think_setting in {"true", "false"} else OLLAMA_THINK
        )
    body = json.dumps(ollama_payload, ensure_ascii=False).encode("utf-8")
    request = Request(
        f"{OLLAMA_BASE_URL}/api/chat",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with OLLAMA_OPENER.open(request, timeout=OLLAMA_TIMEOUT) as response:
            data = response.read(MAX_MODEL_RESPONSE_BYTES + 1)
            if len(data) > MAX_MODEL_RESPONSE_BYTES:
                raise RuntimeError("本地模型响应过长")
            payload = json.loads(data.decode("utf-8"))
    except (HTTPError, URLError, TimeoutError, OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise RuntimeError("本地 Ollama 暂不可用") from exc

    if not isinstance(payload, dict) or not isinstance(payload.get("message"), dict):
        raise RuntimeError("本地模型响应格式无效")
    content = payload["message"].get("content", "")
    try:
        result = json.loads(content)
    except (TypeError, json.JSONDecodeError) as exc:
        raise RuntimeError("本地模型未返回有效 JSON") from exc
    if not isinstance(result, dict):
        raise RuntimeError("本地模型结果格式无效")

    input_tokens = payload.get("prompt_eval_count")
    output_tokens = payload.get("eval_count")
    usage = None
    if all(type(value) is int and 0 <= value <= 10000000 for value in (input_tokens, output_tokens)):
        usage = {"input_tokens": input_tokens, "output_tokens": output_tokens}
    return result, usage


def guardrail_analysis(result: dict, claim: dict, rules: dict) -> dict:
    """Allowlist model fields and keep deterministic safety decisions authoritative."""
    if not isinstance(result, dict):
        raise ValueError("model result must be an object")
    urgency_values = {"紧急", "待补件", "常规"}
    queue_values = {"紧急人工复核", "车险材料补充", "车险初审"}
    # Routing labels come from the deterministic screen. The model cannot escalate
    # a routine report or downgrade a signal that requires urgent human review.
    urgency = rules["urgency"] if rules["urgency"] in urgency_values else "待补件"
    queue = rules["recommended_queue"] if rules["recommended_queue"] in queue_values else "车险材料补充"
    missing = list(dict.fromkeys(_string_list(result.get("missing_items")) + rules["missing_items"]))
    risks = list(dict.fromkeys(_string_list(result.get("risk_signals")) + rules["risk_signals"]))

    summary = _bounded_text(result.get("summary"), 500, rules["summary"])
    if "助手" in summary or "任务名称" in summary:
        summary = rules["summary"]
    customer_message = _bounded_text(result.get("customer_message"), 1600, _customer_message(claim, missing, urgency))
    if _contains_claim_decision(summary) or _contains_claim_decision(customer_message):
        summary = rules["summary"]
        customer_message = _customer_message(claim, missing, urgency)

    return {
        "summary": summary,
        "urgency": urgency,
        "recommended_queue": queue,
        "missing_items": missing,
        "risk_signals": risks,
        "customer_message": customer_message,
        "human_review_items": HUMAN_REVIEW_ITEMS,
    }


def check_ollama() -> tuple[bool, list[str]]:
    request = Request(f"{OLLAMA_BASE_URL}/api/tags", headers={"Accept": "application/json"})
    try:
        with OLLAMA_OPENER.open(request, timeout=3) as response:
            data = response.read(MAX_MODEL_RESPONSE_BYTES + 1)
            if len(data) > MAX_MODEL_RESPONSE_BYTES:
                return False, []
            payload = json.loads(data.decode("utf-8"))
        if not isinstance(payload, dict) or not isinstance(payload.get("models"), list):
            return False, []
        models = payload["models"]
        names = [item.get("name", item.get("model", "")) for item in models if isinstance(item, dict)]
        return any(name == OLLAMA_MODEL for name in names), names
    except (HTTPError, URLError, TimeoutError, OSError, UnicodeDecodeError, json.JSONDecodeError):
        return False, []


class Handler(SimpleHTTPRequestHandler):
    server_version = "CalderFNOL/1.0"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, _format: str, *_args) -> None:
        # Claim contents and query strings are deliberately not written to logs.
        return

    def send_head(self):
        route = urlsplit(self.path).path
        compressible = {"/app.css", "/app.js", "/pricing.js", "/favicon.svg"}
        accepts_gzip = "gzip" in self.headers.get("Accept-Encoding", "").lower()
        if route not in compressible or not accepts_gzip:
            return super().send_head()

        path = self.translate_path(self.path)
        if not os.path.isfile(path):
            return super().send_head()
        with open(path, "rb") as source:
            compressed = gzip.compress(source.read(), mtime=0)
        self.send_response(200)
        self.send_header("Content-Type", self.guess_type(path))
        self.send_header("Content-Encoding", "gzip")
        self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(compressed)))
        self.send_header("Last-Modified", self.date_time_string(os.path.getmtime(path)))
        self.end_headers()
        return io.BytesIO(compressed)

    def end_headers(self) -> None:
        route = urlsplit(self.path).path
        if route in {"/app.css", "/app.js", "/pricing.js", "/favicon.svg"}:
            self.send_header("Cache-Control", "public, max-age=3600, must-revalidate")
        else:
            self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        super().end_headers()

    def valid_host(self) -> bool:
        hosts = self.headers.get_all("Host", [])
        port = self.server.server_port
        return len(hosts) == 1 and hosts[0].lower() in {
            f"127.0.0.1:{port}", f"localhost:{port}"
        }

    def valid_origin(self) -> bool:
        origins = self.headers.get_all("Origin", [])
        if len(origins) != 1:
            return False
        fetch_site = self.headers.get("Sec-Fetch-Site", "")
        if origins[0] == WORKBUDDY_ORIGIN:
            return fetch_site == "cross-site"
        local_origin = f"http://{self.headers['Host']}"
        return origins[0] == local_origin and fetch_site in {"", "same-origin", "none"}

    def valid_api_request(self) -> bool:
        origins = self.headers.get_all("Origin", [])
        if origins:
            return self.valid_origin()
        return self.headers.get("Sec-Fetch-Site") in {"same-origin", "none"}

    def add_workbuddy_cors_headers(self) -> None:
        if self.headers.get("Origin") == WORKBUDDY_ORIGIN and self.valid_origin():
            self.send_header("Access-Control-Allow-Origin", WORKBUDDY_ORIGIN)
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Vary", "Origin")

    def send_json(self, status: int, payload: dict) -> None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.add_workbuddy_cors_headers()
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self) -> None:
        if not self.valid_host() or not self.valid_origin():
            self.send_json(403, {"error": "request origin is not allowed"})
            return
        route = urlsplit(self.path).path
        method = self.headers.get("Access-Control-Request-Method", "").upper()
        requested_headers = {
            item.strip().lower()
            for item in self.headers.get("Access-Control-Request-Headers", "").split(",")
            if item.strip()
        }
        if route not in {"/api/health", "/api/triage"} or method not in {"GET", "POST"}:
            self.send_json(403, {"error": "preflight request is not allowed"})
            return
        if not requested_headers.issubset({"accept", "content-type", "x-calder-request"}):
            self.send_json(403, {"error": "preflight headers are not allowed"})
            return
        if self.headers.get("Origin") == WORKBUDDY_ORIGIN and self.headers.get("Sec-Fetch-Site") != "cross-site":
            self.send_json(403, {"error": "request origin is not allowed"})
            return
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", self.headers["Origin"])
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Accept, Content-Type, X-Calder-Request")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Access-Control-Max-Age", "600")
        self.send_header("Vary", "Origin")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:
        if not self.valid_host():
            self.send_json(403, {"error": "invalid host"})
            return
        route = urlsplit(self.path).path
        if route == "/api/health":
            if self.headers.get("X-Calder-Request") != "health" or not self.valid_api_request():
                self.send_json(403, {"error": "request origin is not allowed"})
                return
            available, _models = check_ollama()
            self.send_json(200, {"service": "ready", "available": available, "model": OLLAMA_MODEL, "mode": "ollama" if available else "rules"})
            return
        if route in {"/", "/index.html", "/app.css", "/app.js", "/pricing.js", "/favicon.svg"}:
            self.path = "/index.html" if route == "/" else route
            super().do_GET()
            return
        self.send_json(404, {"error": "not found"})

    def do_HEAD(self) -> None:
        if not self.valid_host():
            self.send_response(403)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        route = urlsplit(self.path).path
        if route in {"/", "/index.html", "/app.css", "/app.js", "/pricing.js", "/favicon.svg"}:
            self.path = "/index.html" if route == "/" else route
            super().do_HEAD()
            return
        self.send_response(404)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self) -> None:
        if not self.valid_host() or not self.valid_api_request() or self.headers.get("X-Calder-Request") != "triage":
            self.send_json(403, {"error": "request origin is not allowed"})
            return
        if urlsplit(self.path).path != "/api/triage":
            self.send_json(404, {"error": "not found"})
            return
        if self.headers.get_content_type() != "application/json" or self.headers.get_content_charset("utf-8").lower() != "utf-8":
            self.send_json(415, {"error": "application/json; charset=utf-8 is required"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_json(400, {"error": "invalid content length"})
            return
        if length <= 0 or length > MAX_BODY_BYTES:
            self.send_json(413 if length > MAX_BODY_BYTES else 400, {"error": "request size is invalid"})
            return
        try:
            raw = json.loads(self.rfile.read(length).decode("utf-8"))
            claim = normalize_claim(raw.get("claim") if isinstance(raw, dict) else None)
        except (UnicodeDecodeError, json.JSONDecodeError, ValueError) as exc:
            self.send_json(400, {"error": str(exc)[:160]})
            return

        missing_required = [label for key, label in REQUIRED_FIELDS if not claim[key]]
        if missing_required:
            self.send_json(400, {"error": "required fields are missing", "fields": missing_required})
            return

        if not MODEL_SLOTS.acquire(blocking=False):
            self.send_json(429, {"error": "model is busy"})
            return
        try:
            run = FnolHarness(rule_screen, call_ollama, guardrail_analysis, retrieve_evidence).run(claim)
        finally:
            MODEL_SLOTS.release()
        self.send_json(200, {"model": OLLAMA_MODEL if run["mode"] == "ollama" else "", **run})


if __name__ == "__main__":
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Calder FNOL demo running at http://{HOST}:{PORT}")
    print(f"Ollama model: {OLLAMA_MODEL}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("Stopping Calder FNOL demo")
    finally:
        server.server_close()
