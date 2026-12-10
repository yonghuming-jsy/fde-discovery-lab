"""Bounded FNOL agent harness. The caller supplies only local, allowlisted tools."""

from typing import Callable


class FnolHarness:
    """Run deterministic screening, one model call, output checks and a human gate."""

    def __init__(
        self,
        screen: Callable,
        generate: Callable,
        guardrail: Callable,
    ) -> None:
        self.screen = screen
        self.generate = generate
        self.guardrail = guardrail

    def run(self, claim: dict) -> dict:
        # Claim text and model output never enter the trace.
        trace = [{"step": "input", "status": "done"}]
        rules = self.screen(claim)
        trace.append({"step": "screen", "status": "done"})

        try:
            candidate, usage = self.generate(claim, rules)
        except (RuntimeError, ValueError):
            # A failed model cannot bypass deterministic screening.
            analysis = self.guardrail({}, claim, rules)
            usage = None
            mode = "rules"
            trace.append({"step": "model", "status": "fallback"})
        else:
            trace.append({"step": "model", "status": "done"})
            try:
                analysis = self.guardrail(candidate, claim, rules)
            except ValueError:
                analysis = self.guardrail({}, claim, rules)
                usage = None
                mode = "rules"
            else:
                mode = "ollama"

        trace.extend((
            {"step": "guardrail", "status": "done"},
            {"step": "review", "status": "pending"},
        ))
        return {"analysis": analysis, "usage": usage, "mode": mode, "trace": trace}
