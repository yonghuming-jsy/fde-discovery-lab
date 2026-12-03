  (() => {
    "use strict";
    const $ = (id) => document.getElementById(id);
    const STORAGE_KEY = "calder-insurance-fnol:v1";
    const CAN_CALL_LOCAL_API = location.protocol === "http:" && ["localhost", "127.0.0.1"].includes(location.hostname);
    const API_PREFIX = "";
    const DEMO_CLAIM = {
      claimant: "演示客户",
      policyNumber: "CALDER-DEMO-2026-001",
      lossDate: "2026-12-03",
      location: "上海市浦东新区（演示）",
      injury: "无人受伤",
      police: "未报警",
      description: "低速追尾，前车尾部和本车前保险杠有可见损伤。双方已交换联系方式，现场未拍摄全景照片，尚未联系维修点。",
      documents: ["保单资料", "行驶证信息"]
    };
    const EMPTY_CLAIM = {
      claimant: "", policyNumber: "", lossDate: "", location: "", injury: "待确认", police: "待确认", description: "", documents: []
    };
    const REQUIRED_FIELDS = [
      ["claimant", "报案人"], ["policyNumber", "保单号"], ["lossDate", "出险日期"], ["location", "事故地点"], ["description", "事故经过"]
    ];
    const REQUIRED_DOCS = ["驾驶证信息", "行驶证信息", "事故现场照片", "车辆受损照片"];
    const ALLOWED_DOCS = new Set(["保单资料", "驾驶证信息", "行驶证信息", "事故现场照片", "车辆受损照片", "维修报价单", "事故认定材料", "就医材料"]);
    const BASE_REVIEW = ["核对保单有效状态及险种", "核对事故信息与支持材料", "由理赔人员判断保障责任及后续处理"];

    function clone(value) { return JSON.parse(JSON.stringify(value)); }
    function loadState() {
      let saved = null;
      try {
        saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || localStorage.getItem(STORAGE_KEY) || "null");
      } catch (_) {}
      try { sessionStorage.removeItem(STORAGE_KEY); } catch (_) {}
      try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
      if (saved && saved.claim && typeof saved.claim === "object" && !Array.isArray(saved.claim)) {
        const claim = clone(EMPTY_CLAIM);
        for (const key of ["claimant", "policyNumber", "lossDate", "location", "description"]) {
          if (typeof saved.claim[key] === "string") claim[key] = saved.claim[key].slice(0, 4000);
        }
        if (["待确认", "无人受伤", "有人受伤"].includes(saved.claim.injury)) claim.injury = saved.claim.injury;
        if (["待确认", "未报警", "已报警"].includes(saved.claim.police)) claim.police = saved.claim.police;
        if (Array.isArray(saved.claim.documents)) claim.documents = saved.claim.documents.filter((item) => ALLOWED_DOCS.has(item));
        return { claim, analysis: null, mode: "", model: "", reviewed: false };
      }
      return { claim: clone(DEMO_CLAIM), analysis: null, mode: "", model: "", reviewed: false };
    }
    let state = loadState();
    let toastTimer;

    function saveState() {
      updateSummary();
    }
    function toast(message) {
      const el = $("toast");
      el.textContent = message;
      el.classList.add("show");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.remove("show"), 2100);
    }
    function renderForm() {
      Object.entries(state.claim).forEach(([key, value]) => {
        if (key === "documents") return;
        const input = $(key);
        if (input) input.value = value || "";
      });
      document.querySelectorAll('input[name="documents"]').forEach((input) => {
        input.checked = state.claim.documents.includes(input.value);
      });
    }
    function readForm() {
      const claim = {};
      ["claimant", "policyNumber", "lossDate", "location", "injury", "police", "description"].forEach((key) => {
        claim[key] = $(key).value.trim();
      });
      claim.documents = Array.from(document.querySelectorAll('input[name="documents"]:checked')).map((input) => input.value);
      state.claim = claim;
      saveState();
      return claim;
    }
    function updateSummary() {
      if (state.reviewed) $("caseStatus").textContent = "已记录复核";
      else if (state.analysis) $("caseStatus").textContent = "待人工复核";
      else $("caseStatus").textContent = "待分流";
    }
    function updateWorkflow() {
      const current = state.reviewed ? 3 : state.analysis ? 2 : 0;
      document.querySelectorAll("[data-flow]").forEach((node, index) => {
        node.classList.toggle("done", index < current);
        node.classList.toggle("active", index === current);
      });
    }
    function fillList(id, items, emptyText) {
      const list = $(id);
      list.replaceChildren();
      if (!items || !items.length) {
        const item = document.createElement("li");
        item.className = "empty";
        item.textContent = emptyText;
        list.append(item);
        return;
      }
      items.forEach((value) => {
        const item = document.createElement("li");
        item.textContent = value;
        list.append(item);
      });
    }
    function renderAnalysis() {
      const a = state.analysis;
      const hasAnalysis = !!a;
      $("resultEmpty").hidden = hasAnalysis;
      $("resultContent").hidden = !hasAnalysis;
      if (!hasAnalysis) {
        $("modeBadge").textContent = "等待分析";
        $("modeBadge").className = "status-pill";
        updateSummary();
        updateWorkflow();
        return;
      }
      $("modeBadge").textContent = state.mode === "ollama" ? `Ollama · ${state.model || "本地模型"}` : "规则演示";
      $("modeBadge").className = "status-pill accent";
      $("analysisSummary").textContent = a.summary || "已完成资料筛查";
      $("urgencyBadge").textContent = a.urgency || "常规";
      $("urgencyBadge").className = "status-pill" + (a.urgency === "紧急" ? " urgent" : "");
      $("routeValue").textContent = a.recommended_queue || "车险初审";
      $("routeType").textContent = a.urgency === "紧急" ? "优先人工" : a.missing_items?.length ? "待补材料" : "常规初审";
      fillList("missingList", a.missing_items, "无待补项目");
      fillList("riskList", a.risk_signals, "未发现需升级的风险信号");
      fillList("reviewList", a.human_review_items?.length ? a.human_review_items : BASE_REVIEW, "按案件资料复核");
      $("customerMessage").textContent = a.customer_message || "";
      $("reviewConfirm").checked = state.reviewed;
      $("recordReviewButton").disabled = !$("reviewConfirm").checked || state.reviewed;
      $("recordReviewButton").textContent = state.reviewed ? "已记录" : "记录复核";
      $("reviewState").textContent = state.reviewed ? "人工复核已记录" : "待理赔人员确认";
      const trace = ["资料校验", "风险规则", state.mode === "ollama" ? "Ollama 分析" : "规则演示", "人工复核"];
      $("traceList").replaceChildren();
      trace.forEach((label, index) => {
        const tag = document.createElement("span");
        tag.className = "trace-item" + (index < (state.reviewed ? 4 : 3) ? " done" : "");
        tag.textContent = label;
        $("traceList").append(tag);
      });
      updateSummary();
      updateWorkflow();
    }
    function assessRules(claim) {
      const missing = REQUIRED_FIELDS.filter(([key]) => !claim[key]).map(([, label]) => label);
      REQUIRED_DOCS.forEach((doc) => { if (!claim.documents.includes(doc)) missing.push(doc); });
      if (claim.police === "已报警" && !claim.documents.includes("事故认定材料")) missing.push("事故认定材料（如已取得）");
      if (claim.injury === "有人受伤" && !claim.documents.includes("就医材料")) missing.push("就医材料（如已取得）");
      const safetyText = claim.description.replace(/无人受伤|未受伤|没有(?:人(?:员)?|任何人)?受伤|无(?:人员)?伤亡|未造成(?:人员)?伤亡|未(?:发生)?(?:起火|火灾|爆炸|被困)|无需急救/g, "");
      const injurySignal = claim.injury === "有人受伤" || /受伤|住院|起火|火灾|爆炸|被困|急救/.test(safetyText);
      const risks = [];
      if (injurySignal) risks.push("检测到人身伤害或安全相关描述，转人工优先核查");
      if (claim.injury === "待确认") risks.push("人员伤情待确认");
      if (claim.police === "待确认") risks.push("报警情况待确认");
      const urgency = injurySignal ? "紧急" : missing.length ? "待补件" : "常规";
      const route = injurySignal ? "紧急人工复核" : missing.length ? "车险材料补充" : "车险初审";
      const summary = injurySignal
        ? "案件含需优先核查的安全信号"
        : missing.length
          ? `还有 ${missing.length} 项信息或材料待补齐`
          : "报案信息已具备初审所需字段";
      let customerMessage;
      if (injurySignal) {
        customerMessage = "您好，已收到您的报案信息。我们会优先安排理赔人员与您联系，确认人员安全和后续资料。当前分流结果不代表责任或赔付结论。";
      } else if (missing.length) {
        customerMessage = `您好，已收到您的报案。为便于继续核对，请协助补充：${missing.join("、")}。收到后理赔人员会继续处理。当前提示不代表责任或赔付结论。`;
      } else {
        customerMessage = "您好，已收到您的报案资料。理赔人员会核对保单及事故材料，并与您联系说明下一步。当前提示不代表责任或赔付结论。";
      }
      return {
        summary,
        urgency,
        recommended_queue: route,
        missing_items: [...new Set(missing)],
        risk_signals: risks,
        customer_message: customerMessage,
        human_review_items: BASE_REVIEW
      };
    }
    function mergeAnalysis(modelResult, ruleResult) {
      const mergedMissing = [...new Set([...(modelResult.missing_items || []), ...ruleResult.missing_items])];
      const mergedRisks = [...new Set([...(modelResult.risk_signals || []), ...ruleResult.risk_signals])];
      const urgent = ruleResult.urgency === "紧急" || modelResult.urgency === "紧急" || modelResult.recommended_queue === "紧急人工复核";
      const hasRequiredGaps = ruleResult.missing_items.length > 0;
      return {
        ...ruleResult,
        ...modelResult,
        urgency: urgent ? "紧急" : hasRequiredGaps ? "待补件" : (modelResult.urgency || ruleResult.urgency),
        recommended_queue: urgent ? "紧急人工复核" : hasRequiredGaps ? "车险材料补充" : (modelResult.recommended_queue || ruleResult.recommended_queue),
        missing_items: mergedMissing,
        risk_signals: mergedRisks,
        human_review_items: BASE_REVIEW
      };
    }
    async function refreshModelStatus() {
      const status = $("modelStatus");
      if (!CAN_CALL_LOCAL_API) {
        status.classList.remove("online");
        status.lastElementChild.textContent = "规则演示模式";
        return;
      }
      try {
        const response = await fetch(`${API_PREFIX}/api/health`, { headers: { "X-Calder-Request": "health", Accept: "application/json" } });
        const data = await response.json();
        if (response.ok && data.available) {
          status.classList.add("online");
          status.lastElementChild.textContent = `Ollama · ${data.model}`;
          return;
        }
      } catch (_) {}
      status.classList.remove("online");
      status.lastElementChild.textContent = "规则演示模式";
    }
    async function runAnalysis(event) {
      if (event) event.preventDefault();
      const claim = readForm();
      const ruleResult = assessRules(claim);
      const button = $("formAnalyzeButton");
      button.disabled = true;
      button.textContent = "处理中…";
      let result = ruleResult;
      state.mode = "rules";
      state.model = "";
      try {
        if (!CAN_CALL_LOCAL_API) throw new Error("Public demo runs in local rules mode");
        const response = await fetch(`${API_PREFIX}/api/triage`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Calder-Request": "triage", Accept: "application/json" },
          body: JSON.stringify({ claim })
        });
        const data = await response.json();
        if (!response.ok || !data.analysis) throw new Error(data.error || "本地模型不可用");
        result = mergeAnalysis(data.analysis, ruleResult);
        state.mode = data.mode || "ollama";
        state.model = data.model || "";
      } catch (_) {
        result = ruleResult;
        state.mode = "rules";
        state.model = "";
      }
      state.analysis = result;
      state.reviewed = false;
      saveState();
      renderAnalysis();
      button.disabled = false;
      button.textContent = "开始分流";
      toast(state.mode === "ollama" ? "分流建议已生成" : "已生成规则演示结果");
    }
    function loadSample() {
      state.claim = clone(DEMO_CLAIM);
      state.analysis = null;
      state.mode = "";
      state.model = "";
      state.reviewed = false;
      renderForm();
      saveState();
      renderAnalysis();
      toast("已载入演示案件");
    }
    function clearClaim() {
      state.claim = clone(EMPTY_CLAIM);
      state.analysis = null;
      state.mode = "";
      state.model = "";
      state.reviewed = false;
      renderForm();
      saveState();
      renderAnalysis();
    }
    function exportRecord() {
      const c = state.claim;
      const lines = [
        "# 卡尔德保险首次报案分流记录", "",
        `案件编号：CALDER-DEMO-1203`, `项目成员：季沈怡`, `处理模式：${state.mode === "ollama" ? `Ollama ${state.model}` : "规则演示"}`, "",
        "## 报案信息", `- 报案人：${c.claimant || "未填写"}`, `- 保单号：${c.policyNumber || "未填写"}`,
        `- 出险日期：${c.lossDate || "未填写"}`, `- 地点：${c.location || "未填写"}`, `- 人员伤情：${c.injury || "未填写"}`,
        `- 报警情况：${c.police || "未填写"}`, `- 事故经过：${c.description || "未填写"}`, `- 已收材料：${c.documents.join("、") || "无"}`, ""
      ];
      if (state.analysis) {
        const a = state.analysis;
        lines.push("## 分流建议", `- 摘要：${a.summary}`, `- 紧急程度：${a.urgency}`, `- 建议队列：${a.recommended_queue}`, "",
          "### 待补信息", ...(a.missing_items.length ? a.missing_items.map((x) => `- ${x}`) : ["- 无"]), "",
          "### 风险信号", ...(a.risk_signals.length ? a.risk_signals.map((x) => `- ${x}`) : ["- 无"]), "",
          "### 客户沟通草稿", a.customer_message, "", "### 人工复核", ...BASE_REVIEW.map((x) => `- ${x}`), `- 复核状态：${state.reviewed ? "已记录" : "待复核"}`, "");
      }
      lines.push("---", "演示项目；所有分流建议均需理赔人员复核，不构成保障或赔付结论。");
      const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = "calder-insurance-claim-review.md";
      link.click();
      URL.revokeObjectURL(link.href);
    }
    async function copyMessage() {
      const text = $("customerMessage").textContent;
      try {
        await navigator.clipboard.writeText(text);
      } catch (_) {
        const area = document.createElement("textarea");
        area.value = text;
        document.body.append(area);
        area.select();
        document.execCommand("copy");
        area.remove();
      }
      toast("已复制沟通草稿");
    }
    function recordReview() {
      if (!state.analysis || !$("reviewConfirm").checked) return;
      state.reviewed = true;
      saveState();
      renderAnalysis();
      toast("已记录人工复核");
    }
    function handleClaimEdit() {
      readForm();
      if (state.analysis) {
        state.analysis = null;
        state.mode = "";
        state.model = "";
        state.reviewed = false;
        saveState();
        renderAnalysis();
      }
    }

    $("claimForm").addEventListener("input", handleClaimEdit);
    $("claimForm").addEventListener("change", handleClaimEdit);
    $("claimForm").addEventListener("submit", runAnalysis);
    $("sampleButton").addEventListener("click", loadSample);
    $("clearButton").addEventListener("click", clearClaim);
    $("exportButton").addEventListener("click", exportRecord);
    $("copyButton").addEventListener("click", copyMessage);
    $("reviewConfirm").addEventListener("change", () => { $("recordReviewButton").disabled = !$("reviewConfirm").checked || state.reviewed; });
    $("recordReviewButton").addEventListener("click", recordReview);
    renderForm();
    renderAnalysis();
    refreshModelStatus();
  })();
