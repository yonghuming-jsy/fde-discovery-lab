  (() => {
    "use strict";
    const $ = (id) => document.getElementById(id);
    const STORAGE_KEY = "calder-insurance-fnol:v1";
    const IS_LOCAL_ORIGIN = location.protocol === "http:" && ["localhost", "127.0.0.1"].includes(location.hostname);
    const IS_TRUSTED_WORKBUDDY = location.origin === "https://calder-claims-desk.app.workbuddy.host";
    const CAN_CALL_LOCAL_API = IS_LOCAL_ORIGIN || IS_TRUSTED_WORKBUDDY;
    const API_PREFIX = IS_LOCAL_ORIGIN ? "" : "http://127.0.0.1:8001";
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
    const DEMO_CASES = {
      "FNOL-1203": { title: "CALDER-DEMO-1203 · 机动车辆保险", status: "待补材料", claim: DEMO_CLAIM },
      "FNOL-1202": {
        title: "CALDER-DEMO-1202 · 机动车辆保险", status: "优先人工核查",
        claim: {
          claimant: "演示客户乙", policyNumber: "CALDER-DEMO-2026-002", lossDate: "2026-12-03",
          location: "上海市浦东新区（演示）", injury: "有人受伤", police: "已报警",
          description: "路口碰撞后，乘客表示腿部疼痛，已拨打 120 并等待救护。",
          documents: ["保单资料", "行驶证信息"]
        }
      },
      "FNOL-1201": {
        title: "CALDER-DEMO-1201 · 机动车辆保险", status: "待统一记录",
        claim: {
          claimant: "演示客户丙", policyNumber: "CALDER-DEMO-2026-003", lossDate: "2026-12-03",
          location: "上海市徐汇区（演示）", injury: "无人受伤", police: "已报警",
          description: "夜间道路剐蹭，双方已报警，事故照片与现场情况待核对。",
          documents: ["保单资料", "驾驶证信息", "行驶证信息"]
        }
      },
      "FNOL-1198": {
        title: "CALDER-DEMO-1198 · 机动车辆保险", status: "待交接",
        claim: {
          claimant: "演示客户丁", policyNumber: "CALDER-DEMO-2026-004", lossDate: "2026-12-02",
          location: "上海市闵行区（演示）", injury: "无人受伤", police: "未报警",
          description: "停车场内低速刮擦，双方已交换联系方式，车辆受损情况待核实。",
          documents: ["保单资料", "驾驶证信息", "行驶证信息", "事故现场照片", "车辆受损照片"]
        }
      }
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
    const HARNESS_STEPS = [
      ["input", "输入校验"], ["screen", "规则工具"], ["retrieve", "RAG 检索"], ["model", "Ollama"],
      ["guardrail", "结果护栏"], ["review", "人工复核"]
    ];
    const EVIDENCE_ITEMS = [
      { source_id: "FNOL-OPS-01", title: "车险首次报案材料清单", version: "DEMO-1.2", section: "第 3 节", excerpt: "初次受理时核对驾驶证、行驶证、事故现场和车辆受损材料。材料未齐时列出待补项，由经办人员联系报案人补充。", keywords: ["驾驶证", "行驶证", "现场照片", "车辆受损", "事故照片", "材料", "待补", "事故认定", "就医材料"] },
      { source_id: "FNOL-SAFE-02", title: "安全信号优先处置", version: "DEMO-1.0", section: "第 2 节", excerpt: "出现人员受伤、火灾、爆炸、被困或急救描述时，优先转人工确认安全与后续联络，不由系统判定责任或赔付。", keywords: ["受伤", "人伤", "火灾", "起火", "爆炸", "被困", "急救", "安全信号", "优先人工"] },
      { source_id: "FNOL-COMMS-03", title: "首次联系沟通口径", version: "DEMO-0.9", section: "第 1 节", excerpt: "只说明已收到资料、需补充项目和预计后续联系，不承诺责任认定、理赔通过或赔付金额。", keywords: ["客户", "沟通", "联系", "补充", "话术", "承诺", "赔付", "责任认定"] }
    ];
    const VIEW_META = {
      dashboard: ["MISSION CONTROL / FNOL", "车险首次报案工作台", "从资料收集到人工交接，保留证据、执行步骤和复核责任。"],
      rag: ["RAG / GROUNDED SEARCH", "报案知识库", "按关键词检索演示片段，并查看版本与来源。"],
      graph: ["WIKI / KNOWLEDGE GRAPH", "理赔知识图谱", "查看报案、材料、风险、队列和来源之间的关联。"],
      harness: ["AGENT RUNTIME / BOUNDED HARNESS", "Harness 运行记录", "检查本次分流的工具步骤、知识依据与人工闸门。"],
      review: ["HUMAN REVIEW / DECISION GATE", "人工复核队列", "分流建议进入人工确认后，才记录复核状态。"],
      rbac: ["SAAS / ROLE MATRIX", "组织与角色权限", "演示组织、角色与功能边界。"],
      quote: ["COMMERCIAL ESTIMATE", "项目报价与 ROI", "测算 Token 用量、项目报价、运维成本与回本周期。"],
      notes: ["ENGINEERING NOTES / PROJECT SCOPE", "系统架构与边界", "项目组件、数据范围与运行环境。"]
    };
    const TOPOLOGY_DETAILS = [
      ["01 · 报案录入", "经办人员录入基本信息、事故经过和已收材料。"],
      ["02 · 规则筛查", "本地规则标记缺项与安全信号；不查询保单或判断责任。"],
      ["03 · 证据检索", "从合成知识库选择最多 3 条相关片段，并携带来源版本。"],
      ["04 · Harness", "限制工具范围与模型调用次数，输出经过护栏检查。"],
      ["05 · 人工复核", "理赔人员核对保单与事故资料，系统不能跳过此节点。"],
      ["06 · 客户沟通", "生成中性草稿供人员编辑；不会自动发送。"]
    ];
    const GRAPH_ENTITIES = {
      claim: ["报案事件 · FNOL Case", "案件主记录关联保单、材料、风险信号、建议队列与人工复核。演示环境不查询真实保单。", "CASE-DEMO-1203"],
      policy: ["保单信息 · Policy", "由授权人员核对保单有效状态与险种；此演示不会连接保单系统。", "CALDER-DEMO-2026-001"],
      docs: ["案件材料 · Documents", "记录已收材料与待补项。材料完整与否由经办人员确认。", "FNOL-OPS-01 / §3"],
      risk: ["安全信号 · Risk flags", "人伤、火灾、爆炸、被困或急救描述会进入优先人工核查。", "FNOL-SAFE-02 / §2"],
      queue: ["处理队列 · Routing", "队列建议只用于分流，不构成责任认定或赔付结论。", "FNOL-DEMO-QUEUE"],
      review: ["复核记录 · Human review", "复核由理赔人员确认；当前仅在页面内显示演示状态。", "HUMAN-GATE / REQUIRED"],
      source: ["知识来源 · Evidence", "检索结果展示合成片段、版本号与章节，可从知识库查看完整内容。", "FNOL-OPS-01 / DEMO"]
    };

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
        return { claim, analysis: null, mode: "", model: "", trace: null, evidence: [], reviewed: false };
      }
      return { claim: clone(DEMO_CLAIM), analysis: null, mode: "", model: "", trace: null, evidence: [], reviewed: false };
    }
    let state = { ...loadState(), activeCaseId: "FNOL-1203", isCleared: false };
    let toastTimer;
    let lastMeasured = null;
    const QUOTE_FIELDS = {
      mode: "qMode", cases: "qCases", steps: "qSteps", retry: "qRetry",
      inputTokens: "qInput", outputTokens: "qOutput", inputRate: "qInputRate",
      outputRate: "qOutputRate", days: "qDays", dayCost: "qDayCost",
      infra: "qInfra", support: "qSupport", unitCost: "qUnitCost",
      buffer: "qBuffer", markup: "qMarkup", minutes: "qMinutes",
      hourly: "qHourly", conversion: "qConversion"
    };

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
    function setView(view, push = true) {
      if (!VIEW_META[view]) view = "dashboard";
      document.querySelectorAll(".view-panel").forEach((panel) => { panel.hidden = panel.id !== `view-${view}`; });
      document.querySelectorAll(".nav-button[data-view]").forEach((button) => {
        const active = button.dataset.view === view;
        button.classList.toggle("active", active);
        if (active) button.setAttribute("aria-current", "page");
        else button.removeAttribute("aria-current");
      });
      const [kicker, title, subtitle] = VIEW_META[view];
      $("pageKicker").textContent = kicker;
      $("pageTitle").textContent = title;
      $("pageSubtitle").textContent = subtitle;
      if (location.hash !== `#${view}`) {
        const method = push ? "pushState" : "replaceState";
        history[method](null, "", `#${view}`);
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
    function renderRagSearch() {
      const query = $("evidenceQuery").value.trim().toLocaleLowerCase();
      let visible = 0;
      document.querySelectorAll(".evidence-card").forEach((card) => {
        const haystack = `${card.dataset.evidence || ""} ${card.textContent}`.toLocaleLowerCase();
        const evidence = EVIDENCE_ITEMS.find((item) => item.source_id === card.dataset.source);
        const keywordMatch = evidence?.keywords.some((keyword) => query.includes(keyword.toLocaleLowerCase()));
        const matches = !query || haystack.includes(query) || keywordMatch;
        card.hidden = !matches;
        if (matches) visible += 1;
      });
      $("emptyEvidence").hidden = visible > 0;
      $("knowledgeCount").textContent = `${visible} 条资料`;
    }
    function retrieveDemoEvidence(claim, rules) {
      const description = claim.description.replace(/无人受伤|未受伤|没有(?:人(?:员)?|任何人)?受伤|无(?:人员)?伤亡|未造成(?:人员)?伤亡|未(?:发生)?(?:起火|火灾|爆炸|被困)|无需急救/g, "");
      const injury = claim.injury === "无人受伤" ? "" : claim.injury;
      const police = claim.police === "未报警" ? "" : claim.police;
      const searchable = [description, injury, police, ...(claim.documents || []), ...(rules.missing_items || []), ...(rules.risk_signals || [])].join(" ");
      return EVIDENCE_ITEMS.map((item, index) => ({
        item,
        score: item.keywords.reduce((total, keyword) => total + (searchable.includes(keyword) ? 1 : 0), 0),
        order: index
      }))
        .sort((a, b) => b.score - a.score || a.order - b.order)
        .filter((entry) => entry.score > 0)
        .slice(0, 3)
        .map(({ item }) => ({ source_id: item.source_id, title: item.title, version: item.version, section: item.section, excerpt: item.excerpt }));
    }
    function cleanEvidence(items) {
      if (!Array.isArray(items)) return [];
      const allowed = new Set(EVIDENCE_ITEMS.map((item) => item.source_id));
      return items.slice(0, 3).filter((item) => item && allowed.has(item.source_id)).map((item) => {
        const source = EVIDENCE_ITEMS.find((entry) => entry.source_id === item.source_id);
        return { source_id: source.source_id, title: source.title, version: source.version, section: source.section, excerpt: source.excerpt };
      });
    }
    function renderEvidenceReferences(containerId, evidence) {
      const container = $(containerId);
      container.replaceChildren();
      (evidence || []).forEach((item) => {
        const card = document.createElement("article");
        card.className = "source-reference";
        const meta = document.createElement("div");
        meta.className = "source-reference-meta";
        const source = document.createElement("code");
        source.textContent = item.source_id;
        const version = document.createElement("span");
        version.textContent = `${item.version} · ${item.section}`;
        const title = document.createElement("strong");
        title.textContent = item.title;
        const excerpt = document.createElement("p");
        excerpt.textContent = item.excerpt;
        meta.append(source, version);
        card.append(meta, title, excerpt);
        container.append(card);
      });
      const analysisBlock = $("analysisEvidenceBlock");
      if (analysisBlock) analysisBlock.hidden = !evidence || !evidence.length;
      if (containerId === "runtimeEvidence") $("runtimeEvidence").closest(".runtime-evidence").hidden = !evidence || !evidence.length;
    }
    function renderReviewQueue() {
      const pending = state.reviewed ? 0 : 1;
      const caseNumber = state.activeCaseId.slice("FNOL-".length);
      $("reviewQueueCaseId").textContent = `CALDER-DEMO-${caseNumber}`;
      $("reviewCount").textContent = String(pending);
      $("metricReview").textContent = `${String(pending).padStart(2, "0")} 件`;
      $("reviewQueueStatus").textContent = pending ? "1 项待处理" : "已完成复核";
      $("reviewQueueStatus").className = pending ? "status-pill accent" : "status-pill";
      $("reviewQueueState").textContent = state.reviewed ? "已记录复核" : state.analysis ? "待人工复核" : "待分流";
      $("reviewQueueSummary").textContent = state.reviewed
        ? "复核状态已记录在当前页面；刷新后不会保留。"
        : state.analysis
          ? `${state.analysis.recommended_queue || "待处理"} · ${state.analysis.summary || "等待理赔人员核对。"}`
          : "运行 Harness 后，分流建议将显示在这里，等待理赔人员核对。";
    }
    function renderHarnessPanel() {
      const hasRun = Array.isArray(state.trace);
      $("runtimeCaseId").textContent = `CALDER-DEMO-${state.activeCaseId.slice("FNOL-".length)}`;
      $("runtimeMode").textContent = !hasRun ? "等待执行" : state.mode === "ollama" ? "Ollama 已运行" : "规则演示";
      $("runtimeModel").textContent = state.mode === "ollama" ? (state.model || "本地模型") : hasRun ? "未调用 · 规则模式" : "尚未调用";
      $("runtimeInputTokens").textContent = lastMeasured ? number(lastMeasured.input_tokens) : "—";
      $("runtimeOutputTokens").textContent = lastMeasured ? number(lastMeasured.output_tokens) : "—";
      $("runtimeEmpty").hidden = hasRun;
      const statuses = new Map((state.trace || []).filter((item) => item && typeof item.step === "string").map((item) => [item.step, item.status]));
      const host = $("runtimeSteps");
      host.replaceChildren();
      HARNESS_STEPS.forEach(([step, label], index) => {
        const status = step === "review" && state.reviewed ? "done" : statuses.get(step) || "pending";
        const row = document.createElement("div");
        row.className = `runtime-stage ${status}`;
        const numberBadge = document.createElement("span");
        numberBadge.className = "runtime-stage-number";
        numberBadge.textContent = String(index + 1).padStart(2, "0");
        const name = document.createElement("strong");
        name.textContent = label;
        const stateLabel = document.createElement("span");
        stateLabel.className = "runtime-stage-status";
        stateLabel.textContent = { done: "完成", skipped: "未运行", fallback: "规则回退", pending: "待处理" }[status] || "待处理";
        row.append(numberBadge, name, stateLabel);
        host.append(row);
      });
      renderEvidenceReferences("runtimeEvidence", state.evidence || []);
    }
    function renderGraphEntity(entity) {
      const details = GRAPH_ENTITIES[entity] || GRAPH_ENTITIES.claim;
      $("entityTitle").textContent = details[0];
      $("entityDescription").textContent = details[1];
      $("entitySource").textContent = details[2];
      document.querySelectorAll(".graph-node").forEach((node) => node.classList.toggle("selected", node.dataset.entity === entity));
    }
    function openReviewCase() {
      setView("dashboard");
      const target = state.analysis ? $("resultContent") : $("claimForm");
      window.setTimeout(() => target.scrollIntoView({ behavior: "smooth", block: "center" }), 80);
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
    function clearRequiredFeedback() {
      $("formFeedback").hidden = true;
      $("formFeedback").textContent = "";
      REQUIRED_FIELDS.forEach(([key]) => $(key).removeAttribute("aria-invalid"));
    }
    function validateRequiredFields(claim, focusError = true) {
      const missing = REQUIRED_FIELDS.filter(([key]) => !claim[key]);
      REQUIRED_FIELDS.forEach(([key]) => $(key).removeAttribute("aria-invalid"));
      if (!missing.length) {
        clearRequiredFeedback();
        return true;
      }
      missing.forEach(([key]) => $(key).setAttribute("aria-invalid", "true"));
      $("formFeedback").textContent = `请先补齐必填信息：${missing.map(([, label]) => label).join("、")}`;
      $("formFeedback").hidden = false;
      if (focusError) {
        $(missing[0][0]).focus();
        toast("必填信息未完成，暂不能开始分流");
      }
      return false;
    }
    function selectedRole() { return $("roleSelect").value; }
    function roleCapabilities() {
      const role = selectedRole();
      return {
        canEdit: role !== "理赔复核员",
        canRun: role !== "理赔复核员",
        canReview: role !== "报案受理员"
      };
    }
    function applyRolePermissions() {
      const capabilities = roleCapabilities();
      document.querySelectorAll("#claimForm input, #claimForm select, #claimForm textarea").forEach((control) => {
        control.disabled = !capabilities.canEdit;
      });
      $("sampleButton").disabled = !capabilities.canEdit;
      $("clearButton").disabled = !capabilities.canEdit;
      $("formAnalyzeButton").disabled = !capabilities.canRun || $("formAnalyzeButton").dataset.running === "true";
      document.querySelectorAll("[data-run-harness]").forEach((button) => { button.disabled = !capabilities.canRun; });
      $("reviewConfirm").disabled = !capabilities.canReview || !state.analysis || state.reviewed;
      $("recordReviewButton").disabled = !capabilities.canReview || !state.analysis || !$("reviewConfirm").checked || state.reviewed;
      const roleLabel = $("roleSelect").selectedOptions[0].textContent;
      $("activeRoleSummary").textContent = `${roleLabel}（演示身份）`;
      $("roleCapabilitySummary").textContent = capabilities.canEdit && capabilities.canReview
        ? "可录入、运行分流并确认演示复核。"
        : capabilities.canEdit
          ? "可录入和运行分流；不能确认演示复核。"
          : "可查看案件和确认演示复核；报案字段为只读。";
    }
    function renderCurrentCase() {
      const item = DEMO_CASES[state.activeCaseId] || DEMO_CASES["FNOL-1203"];
      $("currentCaseId").textContent = state.activeCaseId;
      $("currentCaseTitle").textContent = item.title;
      document.querySelectorAll("[data-case-id]").forEach((button) => {
        const active = button.dataset.caseId === state.activeCaseId;
        button.classList.toggle("selected", active);
        if (active) button.setAttribute("aria-current", "true");
        else button.removeAttribute("aria-current");
      });
    }
    function loadWatchCase(caseId) {
      const item = DEMO_CASES[caseId];
      if (!item) return;
      state.activeCaseId = caseId;
      state.isCleared = false;
      state.claim = clone(item.claim);
      state.analysis = null;
      state.mode = "";
      state.model = "";
      state.trace = null;
      state.evidence = [];
      state.reviewed = false;
      lastMeasured = null;
      renderMeasured();
      renderCurrentCase();
      renderForm();
      clearRequiredFeedback();
      saveState();
      renderAnalysis();
      setView("dashboard");
      window.setTimeout(() => $("claimForm").scrollIntoView({ behavior: "smooth", block: "center" }), 80);
      toast(`已打开演示案件 ${caseId}`);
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
      else if (state.isCleared) $("caseStatus").textContent = "待填写必填信息";
      else $("caseStatus").textContent = (DEMO_CASES[state.activeCaseId] || DEMO_CASES["FNOL-1203"]).status;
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
        renderEvidenceReferences("analysisEvidence", []);
        updateSummary();
        updateWorkflow();
        renderReviewQueue();
        renderHarnessPanel();
        applyRolePermissions();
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
      const statuses = new Map((Array.isArray(state.trace) ? state.trace : []).filter((item) =>
        item && typeof item.step === "string" && ["done", "skipped", "fallback", "pending"].includes(item.status)
      ).map((item) => [item.step, item.status]));
      $("traceList").replaceChildren();
      HARNESS_STEPS.forEach(([step, label]) => {
        const status = step === "review" && state.reviewed ? "done" : statuses.get(step) || "pending";
        const tag = document.createElement("span");
        tag.className = `trace-item ${status}`;
        tag.textContent = `${label} · ${{ done: "完成", skipped: "未运行", fallback: "回退规则", pending: "待处理" }[status]}`;
        $("traceList").append(tag);
      });
      updateSummary();
      updateWorkflow();
      renderReviewQueue();
      renderHarnessPanel();
      renderEvidenceReferences("analysisEvidence", state.evidence || []);
      applyRolePermissions();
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
    function ruleTrace() {
      return [
        { step: "input", status: "done" }, { step: "screen", status: "done" },
        { step: "retrieve", status: "done" }, { step: "model", status: "skipped" }, { step: "guardrail", status: "done" },
        { step: "review", status: "pending" }
      ];
    }
    async function refreshModelStatus() {
      const status = $("modelStatus");
      const deploymentMode = $("deploymentMode");
      const runtimeNotice = $("runtimeNotice");
      const setRuntimeNotice = (label, message, online = false) => {
        deploymentMode.textContent = label;
        deploymentMode.classList.toggle("online", online);
        runtimeNotice.textContent = message;
      };
      if (!CAN_CALL_LOCAL_API) {
        status.classList.remove("online");
        status.lastElementChild.textContent = "规则演示模式";
        setRuntimeNotice("静态规则演示", "当前页面不连接本机模型或理赔系统");
        return;
      }
      try {
        const response = await fetch(`${API_PREFIX}/api/health`, { headers: { "X-Calder-Request": "health", Accept: "application/json" } });
        const data = await response.json();
        if (response.ok && data.available) {
          status.classList.add("online");
          status.lastElementChild.textContent = `Ollama · ${data.model}`;
          setRuntimeNotice("本机 Ollama 已连接", `本机模型 ${data.model} 可用；案件仅在本机处理`, true);
          return;
        }
      } catch (_) {}
      status.classList.remove("online");
      status.lastElementChild.textContent = "规则演示模式";
      setRuntimeNotice("本地规则回退", "Ollama 不可用，分流会使用规则结果");
    }
    async function runAnalysis(event) {
      if (event) event.preventDefault();
      if (!roleCapabilities().canRun) {
        toast("当前演示身份只能查看案件和处理人工复核");
        return false;
      }
      const claim = readForm();
      if (!validateRequiredFields(claim)) return false;
      const ruleResult = assessRules(claim);
      state.evidence = retrieveDemoEvidence(claim, ruleResult);
      const button = $("formAnalyzeButton");
      button.dataset.running = "true";
      button.disabled = true;
      button.textContent = "处理中…";
      let result = ruleResult;
      state.mode = "rules";
      state.model = "";
      state.trace = ruleTrace();
      lastMeasured = null;
      renderMeasured();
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
        state.trace = Array.isArray(data.trace) ? data.trace : ruleTrace();
        state.evidence = cleanEvidence(data.evidence) || state.evidence;
        if (data.usage && Number.isSafeInteger(data.usage.input_tokens) && Number.isSafeInteger(data.usage.output_tokens)) {
          lastMeasured = data.usage;
          renderMeasured();
        }
      } catch (_) {
        result = ruleResult;
        state.mode = "rules";
        state.model = "";
        state.trace = ruleTrace();
      }
      state.analysis = result;
      state.reviewed = false;
      saveState();
      renderAnalysis();
      button.textContent = "开始分流";
      button.dataset.running = "false";
      applyRolePermissions();
      toast(state.mode === "ollama" ? "分流建议已生成" : "已生成规则演示结果");
      return true;
    }
    function loadSample() {
      state.activeCaseId = "FNOL-1203";
      state.isCleared = false;
      state.claim = clone(DEMO_CLAIM);
      state.analysis = null;
      state.mode = "";
      state.model = "";
      state.trace = null;
      state.evidence = [];
      state.reviewed = false;
      lastMeasured = null;
      renderMeasured();
      renderCurrentCase();
      renderForm();
      clearRequiredFeedback();
      saveState();
      renderAnalysis();
      toast("已载入演示案件");
    }
    function clearClaim() {
      state.isCleared = true;
      state.claim = clone(EMPTY_CLAIM);
      state.analysis = null;
      state.mode = "";
      state.model = "";
      state.trace = null;
      state.evidence = [];
      state.reviewed = false;
      lastMeasured = null;
      renderMeasured();
      clearRequiredFeedback();
      renderForm();
      saveState();
      renderAnalysis();
      toast("表单已清空，请补齐必填信息后再开始分流");
    }
    function exportRecord() {
      const c = state.claim;
      const lines = [
        "# 卡尔德保险首次报案分流记录", "",
        `案件编号：CALDER-DEMO-${state.activeCaseId.slice("FNOL-".length)}`, `项目成员：季沈怡`, `处理模式：${state.mode === "ollama" ? `Ollama ${state.model}` : "规则演示"}`, "",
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
        const statuses = new Map((Array.isArray(state.trace) ? state.trace : [])
          .filter((item) => item && typeof item.step === "string")
          .map((item) => [item.step, item.status]));
        lines.push("### Harness 执行", ...HARNESS_STEPS.map(([step, label]) =>
          `- ${label}：${step === "review" && state.reviewed ? "完成" : { done: "完成", skipped: "未运行", fallback: "回退规则", pending: "待处理" }[statuses.get(step)] || "待处理"}`
        ), "");
        lines.push("### 知识引用", ...(state.evidence.length ? state.evidence.map((item) => `- ${item.source_id} · ${item.title} · ${item.version} · ${item.section}`) : ["- 无"]), "");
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
      if (!roleCapabilities().canReview || !state.analysis || !$("reviewConfirm").checked) return;
      state.reviewed = true;
      saveState();
      renderAnalysis();
      toast("已记录人工复核");
    }
    function handleClaimEdit() {
      const claim = readForm();
      if (REQUIRED_FIELDS.every(([key]) => claim[key])) {
        state.isCleared = false;
        updateSummary();
      }
      if (!$("formFeedback").hidden) validateRequiredFields(state.claim, false);
      if (state.analysis) {
        state.analysis = null;
        state.mode = "";
        state.model = "";
        state.trace = null;
        state.evidence = [];
        state.reviewed = false;
        lastMeasured = null;
        renderMeasured();
        saveState();
        renderAnalysis();
      }
    }

    const money = (value, digits = 0) => `¥${value.toLocaleString("zh-CN", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
    const number = (value) => Math.round(value).toLocaleString("zh-CN");
    const percent = (value) => value === null ? "—" : `${value.toFixed(1)}%`;

    function readQuote() {
      const values = {};
      for (const [key, id] of Object.entries(QUOTE_FIELDS)) values[key] = $(id).value;
      return CalderPricing.normalize(values);
    }
    function renderMeasured() {
      $("measuredRow").hidden = !lastMeasured;
      if (lastMeasured) $("measuredText").textContent = `最近一次 Ollama 实测：输入 ${number(lastMeasured.input_tokens)} / 输出 ${number(lastMeasured.output_tokens)} Token`;
    }
    function renderQuote() {
      const inputs = readQuote();
      const result = CalderPricing.calculate(inputs);
      $("apiRates").hidden = inputs.mode !== "api";
      $("qModeNote").textContent = inputs.mode === "local"
        ? "本地 Ollama 无按 Token 收取的 API 费；算力、部署与运维单独计入。"
        : "API 单价是课件示例参数，可按签约时价格修改；当前演示并未接入外部 API。";
      $("qFirstYear").textContent = money(result.firstYear);
      $("qImplementation").textContent = money(result.implementation);
      $("qAnnual").textContent = `${money(result.annualService)} / 年`;
      $("qRenewal").textContent = `${money(result.renewal)} / 年`;
      $("qOverage").textContent = `${money(result.overage, 2)} / 单`;
      $("qInputVolume").textContent = number(result.inputVolume);
      $("qOutputVolume").textContent = number(result.outputVolume);
      $("qModelMonthly").textContent = money(result.modelMonthly, 2);
      $("qInfraMonthly").textContent = money(inputs.infra);
      $("qBenefit").textContent = money(result.annualBenefit);
      $("qRoi").textContent = percent(result.roi);
      $("qPayback").textContent = result.payback === null ? "未回本" : `${result.payback.toFixed(1)} 个月`;
      const rows = [
        ["保守", 0.7], ["基准", 1], ["高峰", 1.6]
      ];
      $("scenarioRows").replaceChildren();
      for (const [name, multiplier] of rows) {
        const item = CalderPricing.calculate(inputs, multiplier);
        const tr = document.createElement("tr");
        for (const cell of [name, number(item.cases), number(item.inputVolume + item.outputVolume), money(item.modelMonthly, 2), money(item.firstYear), percent(item.roi)]) {
          const td = document.createElement("td");
          td.textContent = cell;
          tr.append(td);
        }
        $("scenarioRows").append(tr);
      }
    }
    function exportQuote() {
      const input = readQuote();
      const fields = [
        ["模型方案", input.mode === "local" ? "本地 Ollama" : "外部 API 测算"],
        ["月报案量", input.cases], ["调用次数/单", input.steps], ["重试率%", input.retry],
        ["输入 Token/次", input.inputTokens], ["输出 Token/次", input.outputTokens],
        ["输入价 元/百万 Token", input.mode === "api" ? input.inputRate : 0],
        ["输出价 元/百万 Token", input.mode === "api" ? input.outputRate : 0],
        ["实施人天", input.days], ["成本 元/人天", input.dayCost],
        ["算力部署 元/月", input.infra], ["运维支持 元/月", input.support],
        ["其他处理成本 元/单", input.unitCost], ["用量预留%", input.buffer],
        ["报价加成%", input.markup], ["节省分钟/单", input.minutes],
        ["综合人力成本 元/小时", input.hourly], ["收益转化系数%", input.conversion]
      ];
      const lines = ["卡尔德保险 FNOL 项目报价测算", "参数,数值", ...fields.map((row) => row.join(",")), "", "情景,月报案量,月输入 Token,月输出 Token,月模型费 元,一次性实施费 元,年服务费 元,首年报价 元,超量单价 元/单,年有效收益 元,首年 ROI %,回本月数"];
      for (const [name, multiplier] of [["保守", 0.7], ["基准", 1], ["高峰", 1.6]]) {
        const r = CalderPricing.calculate(input, multiplier);
        lines.push([name, r.cases, r.inputVolume, r.outputVolume, r.modelMonthly.toFixed(2), r.implementation.toFixed(2), r.annualService.toFixed(2), r.firstYear.toFixed(2), r.overage.toFixed(2), r.annualBenefit.toFixed(2), r.roi === null ? "" : r.roi.toFixed(2), r.payback === null ? "" : r.payback.toFixed(2)].join(","));
      }
      lines.push("", "说明,教学测算；实际报价须按客户数据及签约价格复核");
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
      link.download = "calder-fnol-quote.csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }

    $("claimForm").addEventListener("input", handleClaimEdit);
    $("claimForm").addEventListener("change", handleClaimEdit);
    $("claimForm").addEventListener("submit", runAnalysis);
    document.querySelectorAll(".nav-button[data-view]").forEach((button) => button.addEventListener("click", () => setView(button.dataset.view)));
    document.querySelectorAll("[data-go-view]").forEach((button) => button.addEventListener("click", () => setView(button.dataset.goView)));
    document.querySelectorAll("[data-topology]").forEach((button) => button.addEventListener("click", () => {
      document.querySelectorAll("[data-topology]").forEach((node) => node.classList.toggle("selected", node === button));
      const detail = TOPOLOGY_DETAILS[Number(button.dataset.topology)];
      if (detail) { $("topologyDetailTitle").textContent = detail[0]; $("topologyDetailText").textContent = detail[1]; }
    }));
    document.querySelectorAll(".graph-node[data-entity]").forEach((button) => button.addEventListener("click", () => renderGraphEntity(button.dataset.entity)));
    $("roleSelect").addEventListener("change", () => {
      applyRolePermissions();
      toast("已切换演示身份");
    });
    $("searchEvidence").addEventListener("click", renderRagSearch);
    $("evidenceQuery").addEventListener("keydown", (event) => { if (event.key === "Enter") renderRagSearch(); });
    $("evidenceQuery").addEventListener("input", renderRagSearch);
    document.querySelectorAll(".filter-chip").forEach((chip) => chip.addEventListener("click", () => {
      document.querySelectorAll(".filter-chip").forEach((item) => item.classList.toggle("active", item === chip));
      const queries = { "车险首次报案": "", "受理流程": "材料", "客户沟通": "沟通" };
      $("evidenceQuery").value = queries[chip.textContent.trim()] ?? "";
      renderRagSearch();
    }));
    document.querySelectorAll("[data-case-id]").forEach((button) => button.addEventListener("click", () => loadWatchCase(button.dataset.caseId)));
    $("openReviewCase").addEventListener("click", openReviewCase);
    document.querySelectorAll("[data-run-harness]").forEach((button) => button.addEventListener("click", async () => {
      if (await runAnalysis()) setView("harness");
    }));
    $("sampleButton").addEventListener("click", loadSample);
    $("clearButton").addEventListener("click", clearClaim);
    $("exportButton").addEventListener("click", exportRecord);
    $("copyButton").addEventListener("click", copyMessage);
    $("reviewConfirm").addEventListener("change", applyRolePermissions);
    $("recordReviewButton").addEventListener("click", recordReview);
    for (const id of Object.values(QUOTE_FIELDS)) {
      $(id).addEventListener("input", renderQuote);
      $(id).addEventListener("change", renderQuote);
    }
    $("applyMeasured").addEventListener("click", () => {
      if (!lastMeasured) return;
      $("qInput").value = lastMeasured.input_tokens;
      $("qOutput").value = lastMeasured.output_tokens;
      renderQuote();
      toast("已带入实测 Token");
    });
    $("exportQuote").addEventListener("click", exportQuote);
    window.addEventListener("popstate", () => setView(location.hash.slice(1), false));
    window.addEventListener("hashchange", () => setView(location.hash.slice(1), false));
    renderForm();
    renderCurrentCase();
    renderAnalysis();
    renderQuote();
    renderRagSearch();
    renderGraphEntity("claim");
    applyRolePermissions();
    setView(location.hash.replace(/^#/, "") === "quote" ? "quote" : location.hash.replace(/^#/, "") || "dashboard", false);
    refreshModelStatus();
  })();
