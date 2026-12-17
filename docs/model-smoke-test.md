# Ollama 本地模型调用记录

## 运行信息

| 项目 | 结果 |
| --- | --- |
| 日期 | 2026-12-17 |
| 调用方式 | 本机 `POST /api/triage`，服务再调用本机 Ollama `POST /api/chat` |
| 模型 | `qwen3.5:0.8b` |
| 输入 | 合成 FNOL 样例，不含真实客户资料 |
| 结果 | 已记录一次成功调用，`mode=ollama`，模型步骤 `done` |
| 输入 Token | 543 |
| 输出 Token | 416 |
| 人工复核步骤 | `pending`，等待人员确认 |

## 执行记录

```text
input      done
screen     done
retrieve   done
model      done
guardrail  done
review     pending
```

测试脚本只打印模型标识、模式、Token 数和步骤状态，不输出合成案件正文或模型原文。该记录证明本机 Ollama 路径曾成功完成一次真实模型调用。它不证明 WorkBuddy 或 GitHub Pages 公网演示调用了模型，也不代表生产环境性能或业务准确率。

## 双场景复跑状态

为满足“不同输入下观察响应变化”的要求，脚本已扩展为交替提交普通无伤情与有人受伤的合成案件，并逐次记录延迟、Token 计数、分流摘要和 Harness 步骤。可运行 `python3 scripts/smoke_test_model.py --runs 2`；稳定性检查可用 `--runs 3` 和 `--runs 5`。

本轮执行 `--runs 2` 时，预检查提示本机没有配置模型 `qwen3.5:0.8b`，请求未发出，因此没有双场景输出、变化标志或延迟统计。此前的一次成功调用仍可作为单次模型接入证据；双场景响应变化和重复运行稳定性需在安装模型并启动 Ollama 后由本人复跑并保存真实终端记录。

## 复现

```bash
ollama pull qwen3.5:0.8b
python3 server.py
```

另开一个终端运行：

```bash
python3 scripts/smoke_test_model.py --runs 2
```

需先启动 Ollama。更换本机已安装模型时，可设置 `OLLAMA_MODEL` 后再启动项目服务。
