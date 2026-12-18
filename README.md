# 卡尔德保险首次报案材料分流与服务沟通

**项目成员：季沈怡**

面向车险首次报案（FNOL）的轻量理赔协作原型。系统整理报案信息、识别缺项与安全信号、建议内部材料队列，并起草客户沟通文本；理赔人员复核后记录交接状态。

## 演示

- 公网页面：[卡尔德保险理赔服务台](https://yonghuming-jsy.github.io/fde-discovery-lab/)
- 演示数据为虚构样例。公网页面使用规则演示模式；本地 Ollama 模型需在本机启动项目服务。
- 页面下方“项目报价与 ROI”可调整 Token、业务量、算力、实施、运维和收益参数，并导出三档报价 CSV。测算口径见 [docs/quote-method.md](docs/quote-method.md)。

## 本地运行

需要 Python 3.9+ 和 [Ollama](https://ollama.com/download)。项目 API 只使用 Python 标准库，不需要安装 Python 依赖。

```bash
ollama pull qwen3.5:0.8b
python3 server.py
```

运行 `ollama pull` 前先打开 Ollama 应用；若服务没有启动，可在另一个终端运行 `ollama serve`。
浏览器打开 `http://127.0.0.1:8000`。如需使用其他模型，可设置 `OLLAMA_MODEL`；思考设置和服务超时可分别通过 `OLLAMA_THINK`、`OLLAMA_TIMEOUT` 配置。Qwen3.5 默认使用 `think=false`，本地实测记录见 [五次模型调用证据](docs/model-smoke-test.md)。`OLLAMA_BASE_URL` 仅接受本机 HTTP 地址及端口。

当前本机 8000 端口已有旧版服务占用时，可为 WorkBuddy 直连另启一个端口：

```bash
PORT=8001 python3 server.py
```

使用包含本机直连功能的 WorkBuddy 前端时，访问者电脑需运行此服务和 Ollama。此处的 `8001` 与前端白名单配置相对应。
本机服务会对 JS、CSS 和图标资源启用 gzip 与一小时可重新验证缓存。公网部署的压缩和缓存行为由托管平台决定。

## 处理流程

1. **报案录入**：整理报案人、保单号、出险时间地点、人员伤情、事故经过和已收材料。
2. **规则筛查**：检查必填信息和常见材料缺项；伤情、火灾、爆炸、被困或急救信号优先转人工。
3. **RAG 检索**：Harness 按报案描述、材料和规则信号，从合成知识库选择最多 3 条带版本的片段；当前使用本地关键词匹配。
4. **Harness 执行**：把有限知识片段提供给本地 Ollama，最多调用一次；输出护栏合并规则结果。模型故障时返回规则结果，并在执行记录中标记回退。
5. **人工复核**：核验保单、事故资料和建议后，理赔人员手动记录复核状态；此前执行记录保持“待处理”。
6. **企业报价**：按本地部署或外部 API 的假设计算 Token 用量、模型费、首年与续年报价、超量单价及 ROI。本地模型返回实测 Token 时可一键带入。

业务假设、参与角色和验收指标见 [docs/business-scenario.md](docs/business-scenario.md)；系统结构和接口见 [docs/architecture.md](docs/architecture.md)。

## 课程三任务交付物

- [业务挖掘报告](docs/01-业务挖掘报告.md)，列明业务问题、角色、MVP、价值假设和调研缺口。
- [现场调研与原型测试报告](docs/02-现场调研报告.md)，整理 2026-12-10 同学互测结果和迭代处理，并说明尚未开展保险一线访谈。
- [智能体系统技术方案](docs/03-智能体系统技术方案.md)，说明本地模型、Harness、RAG、规则护栏、人工复核和部署边界。
- [Ollama 本地模型调用记录](docs/model-smoke-test.md)，保留五次双场景实测、Token 计数、响应差异和延迟数据。
- [自测执行清单](docs/self-test-execution-plan.md)，列出 S1-1 至 S8-2 的操作步骤和截图要求，供本人真实测试后填写报告。

自测执行清单不是自测报告。课程要求的自测 Word 报告、每项原始截图、实际结果和签名，以及互测报告中缺少的截图和被测人确认，仍需按真实操作补齐。

2026-12-17 评价报告记录本项目当时只查到 1 项交付物且未见模型接入证据。当前仓库已补齐三份任务文档和本地模型调用记录，仍需教师按最新仓库复核；不预先推定最终判定。现场互测不能替代保险岗位调研，真实业务访谈和脱敏样本验证仍待完成。

## 数据与处理边界

- 网页记录只保存在当前页面内存，刷新或关闭页面后不再保留；旧版本的浏览器存储记录会在首次打开时读入当前页面并删除。导出记录为 Markdown，请自行保管导出文件。
- 本地模型模式下，浏览器把案件字段发给运行在 `127.0.0.1:8000` 的项目服务，服务再调用本机 Ollama `127.0.0.1:11434`。服务不保存案件内容，也不记录请求正文。
- WorkBuddy 更新后的分享页可在同一台电脑的浏览器中连接本机服务。服务仍只监听 `127.0.0.1`，仅允许本项目的 WorkBuddy 来源发起跨域请求，案件请求从浏览器直接发到本机，不经过 WorkBuddy 主机。其他来源会被拒绝。
- Harness 每单最多调用一次模型，执行记录仅含步骤标识与状态，不记录报案文本或模型原文；模型不可用时不会自动作出保险责任决定。
- 本地接口校验 `Host`、`Origin`、Fetch Metadata 和请求类型，只接受本机同源或精确 WorkBuddy 来源的 JSON 请求；本地服务提供内容安全策略和安全响应头，模型请求禁用代理与重定向。
- GitHub Pages 继续使用规则演示模式。WorkBuddy 分享页需同步更新后的 HTML 与 JavaScript，且访问者本人电脑正在运行本地服务和 Ollama，才会使用该访问者自己的模型。没有本地连接时页面回退到规则演示。
- 仅用于课堂演示；没有登录、权限控制或生产级审计，不连接保险公司系统，不验证保单，不判断承保范围、事故责任、欺诈或赔付金额。所有建议须由理赔人员复核。
- 不要在公网页面输入真实客户信息、保单号、电话或事故材料。

## 人工检查场景

- 使用默认样例：应列出缺失的事故照片和车辆受损照片，建议进入材料补充队列。
- 将人员伤情设为“有人受伤”：应优先路由到紧急人工复核。
- 补齐材料并清除风险信息：应进入车险初审队列。
- 点击 FNOL-1202：当前案件编号、报案字段和伤情应切换到有人受伤的合成案例。
- 清空报案表单后开始分流：应提示并标记缺失字段，不生成分流建议，也不调用模型。
- 切换到报案受理员：仍可录入和运行分流，但不能记录人工复核。切换到理赔复核员后，字段只读，满足复核条件时可记录复核。
- RAG 搜索无关词：应提示无匹配资料。安全信号的否定描述（例如“无人受伤”）不应命中人伤知识片段。
- WorkBuddy 页面连接本地模型：先在本机运行 `PORT=8001 python3 server.py` 和 Ollama，再打开已同步的 WorkBuddy 分享页；模型状态应显示本机 `qwen3.5:0.8b`。案件请求应发往当前设备的本机服务。
- 角色限制只用于页面演示。浏览器端的禁用状态不能替代登录鉴权、后端授权或租户隔离。

运行自动化测试：

```bash
node tests/pricing.test.js
python3 -m unittest discover -s tests -v
python3 scripts/smoke_test_model.py --runs 2
```

本地模型烟雾测试要求 Ollama 正在运行且配置模型已下载。它交替使用两个合成案件并记录摘要、模型状态和耗时。自动化逻辑测试不依赖 Ollama。课程自测报告仍须由本人实际操作、截图并签字。

## 目录

```text
index.html             单页工作台与内容安全策略
app.css                页面样式
app.js                 规则演示与本地模型界面
pricing.js             企业报价与 ROI 计算
harness.py             有界 Harness 执行、模型回退与步骤记录
knowledge.py           合成 RAG 知识库与受限关键词检索
server.py              本机 HTTP 服务、规则筛查、Ollama 调用与输出校验
tests/test_security.py 本地接口安全边界测试
tests/test_harness.py  Harness 安全回退与人工闸门测试
tests/test_knowledge.py 合成知识检索与无关内容测试
tests/pricing.test.js  报价公式和情景测试
scripts/smoke_test_model.py 本地 Ollama 真实调用烟雾测试
docs/self-test-execution-plan.md 本人自测步骤和证据截图清单
docs/architecture.md   系统结构、数据流和边界
docs/business-scenario.md 业务范围、角色、待验证假设和指标
docs/quote-method.md    报价公式与默认假设
docs/01-业务挖掘报告.md  课程任务一，业务问题、角色与价值假设
docs/02-现场调研报告.md  课程任务二，同学互测证据与调研限制
docs/03-智能体系统技术方案.md 课程任务三，架构、模型和安全边界
docs/model-smoke-test.md 本地 Ollama 真实调用记录
LICENSE                MIT License
```

## 技术依据

- [Ollama Chat API](https://docs.ollama.com/api/chat)：本地聊天接口与 JSON Schema 结构化输出。
- [Ollama qwen3.5 模型库](https://ollama.com/library/qwen3.5)：`qwen3.5:0.8b` 模型。
