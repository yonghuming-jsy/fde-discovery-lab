# 卡尔德保险首次报案材料分流与服务沟通

**项目成员：季沈怡**

面向车险首次报案（FNOL）的轻量理赔协作原型。系统整理报案信息、识别缺项与安全信号、建议内部材料队列，并起草客户沟通文本；理赔人员复核后记录交接状态。

## 演示

- 公网页面：[卡尔德保险理赔服务台](https://yonghuming-jsy.github.io/fde-discovery-lab/)
- 演示数据为虚构样例。GitHub Pages 使用规则演示模式；本地 Ollama 模型需在本机启动项目服务。
- 页面下方“项目报价与 ROI”可调整 Token、业务量、算力、实施、运维和收益参数，并导出三档报价 CSV。测算口径见 [docs/quote-method.md](docs/quote-method.md)。

## 本地运行

需要 Python 3.9+ 和 [Ollama](https://ollama.com/download)。项目 API 只使用 Python 标准库，不需要安装 Python 依赖。

```bash
ollama pull qwen3.5:0.8b
python3 server.py
```

运行 `ollama pull` 前先打开 Ollama 应用；若服务没有启动，可在另一个终端运行 `ollama serve`。
浏览器打开 `http://127.0.0.1:8000`。如需使用其他模型，可设置 `OLLAMA_MODEL`；服务地址和超时可分别通过 `OLLAMA_BASE_URL`、`OLLAMA_TIMEOUT` 配置。`OLLAMA_BASE_URL` 仅接受本机 HTTP 地址及端口。

## 处理流程

1. **报案录入**：整理报案人、保单号、出险时间地点、人员伤情、事故经过和已收材料。
2. **规则筛查**：检查必填信息和常见材料缺项；伤情、火灾、爆炸、被困或急救信号优先转人工。
3. **RAG 检索**：Harness 按报案描述、材料和规则信号，从合成知识库选择最多 3 条带版本的片段；当前使用本地关键词匹配。
4. **Harness 执行**：把有限知识片段提供给本地 Ollama，最多调用一次；输出护栏合并规则结果。模型故障时返回规则结果，并在执行记录中标记回退。
5. **人工复核**：核验保单、事故资料和建议后，理赔人员手动记录复核状态；此前执行记录保持“待处理”。
6. **企业报价**：按本地部署或外部 API 的假设计算 Token 用量、模型费、首年与续年报价、超量单价及 ROI。本地模型返回实测 Token 时可一键带入。

业务假设、参与角色和验收指标见 [docs/business-scenario.md](docs/business-scenario.md)；系统结构和接口见 [docs/architecture.md](docs/architecture.md)。

## 数据与处理边界

- 网页记录只保存在当前页面内存，刷新或关闭页面后不再保留；旧版本的浏览器存储记录会在首次打开时读入当前页面并删除。导出记录为 Markdown，请自行保管导出文件。
- 本地模型模式下，浏览器把案件字段发给运行在 `127.0.0.1:8000` 的项目服务，服务再调用本机 Ollama `127.0.0.1:11434`。服务不保存案件内容，也不记录请求正文。
- Harness 每单最多调用一次模型，执行记录仅含步骤标识与状态，不记录报案文本或模型原文；模型不可用时不会自动作出保险责任决定。
- 本地接口校验 `Host`、`Origin` 和请求类型，只接受同源 JSON 请求；本地服务提供内容安全策略和安全响应头，模型请求禁用代理与重定向。
- 公网页面不会连接到用户电脑上的 Ollama。规则演示结果会标记为“规则演示”。
- 仅用于课堂演示；没有登录、权限控制或生产级审计，不连接保险公司系统，不验证保单，不判断承保范围、事故责任、欺诈或赔付金额。所有建议须由理赔人员复核。
- 不要在公网页面输入真实客户信息、保单号、电话或事故材料。

## 人工检查场景

- 使用默认样例：应列出缺失的事故照片和车辆受损照片，建议进入材料补充队列。
- 将人员伤情设为“有人受伤”：应优先路由到紧急人工复核。
- 补齐材料并清除风险信息：应进入车险初审队列。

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
tests/pricing.test.js  报价公式和情景测试
docs/architecture.md   系统结构、数据流和边界
docs/business-scenario.md 业务范围、角色、待验证假设和指标
docs/quote-method.md    报价公式与默认假设
LICENSE                MIT License
```

## 技术依据

- [Ollama Chat API](https://docs.ollama.com/api/chat)：本地聊天接口与 JSON Schema 结构化输出。
- [Ollama qwen3.5 模型库](https://ollama.com/library/qwen3.5)：`qwen3.5:0.8b` 模型。
