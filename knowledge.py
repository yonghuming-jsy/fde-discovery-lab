"""Small, local-only synthetic knowledge base for the FNOL demonstration."""

import re

KNOWLEDGE_BASE = (
    {
        "source_id": "FNOL-OPS-01",
        "title": "车险首次报案材料清单",
        "version": "DEMO-1.2",
        "section": "第 3 节",
        "excerpt": "初次受理时核对驾驶证、行驶证、事故现场和车辆受损材料。材料未齐时列出待补项，由经办人员联系报案人补充。",
        "keywords": ("驾驶证", "行驶证", "现场照片", "车辆受损", "事故照片", "材料", "待补", "事故认定", "就医材料"),
    },
    {
        "source_id": "FNOL-SAFE-02",
        "title": "安全信号优先处置",
        "version": "DEMO-1.0",
        "section": "第 2 节",
        "excerpt": "出现人员受伤、火灾、爆炸、被困或急救描述时，优先转人工确认安全与后续联络，不由系统判定责任或赔付。",
        "keywords": ("受伤", "人伤", "火灾", "起火", "爆炸", "被困", "急救", "安全信号", "优先人工"),
    },
    {
        "source_id": "FNOL-COMMS-03",
        "title": "首次联系沟通口径",
        "version": "DEMO-0.9",
        "section": "第 1 节",
        "excerpt": "只说明已收到资料、需补充项目和预计后续联系，不承诺责任认定、理赔通过或赔付金额。",
        "keywords": ("客户", "沟通", "联系", "补充", "话术", "承诺", "赔付", "责任认定"),
    },
)


def retrieve_evidence(claim: dict, rules: dict, limit: int = 3) -> list[dict]:
    """Return a bounded set of keyword-ranked demo sources, without logging claim text."""
    description = re.sub(
        r"无人受伤|未受伤|没有(?:人(?:员)?|任何人)?受伤|无(?:人员)?伤亡|未造成(?:人员)?伤亡|未(?:发生)?(?:起火|火灾|爆炸|被困)|无需急救",
        "",
        claim.get("description", ""),
    )
    injury = "" if claim.get("injury") == "无人受伤" else claim.get("injury", "")
    police = "" if claim.get("police") == "未报警" else claim.get("police", "")
    searchable = " ".join(
        [
            description,
            injury,
            police,
            " ".join(claim.get("documents", [])),
            " ".join(rules.get("missing_items", [])),
            " ".join(rules.get("risk_signals", [])),
        ]
    )
    ranked = []
    for position, item in enumerate(KNOWLEDGE_BASE):
        score = sum(1 for keyword in item["keywords"] if keyword in searchable)
        ranked.append((score, -position, item))
    ranked.sort(reverse=True, key=lambda row: (row[0], row[1]))
    if not ranked or ranked[0][0] == 0:
        return []
    selected = [row[2] for row in ranked[: max(1, min(int(limit), 3))]]
    return [
        {key: item[key] for key in ("source_id", "title", "version", "section", "excerpt")}
        for item in selected
    ]
