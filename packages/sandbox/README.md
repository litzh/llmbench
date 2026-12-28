# Docker 执行器

Node 宿主从 `@llmbench/sandbox/node` 引入执行器。容器参数由宿主构造，提交程序的入口和参数单独传递。所有挂载均为只读。宿主选择可见文件，负责通信协议、任务时限和输出上限。

| 调用方式 | 适用场景 | 清理责任 |
| --- | --- | --- |
| `withContainer` | Switch 单人求解、Poker 协议检查及对局 | 执行器创建容器、校验编号，向回调提供 `docker start` 参数。取消与回调退出共享一次强制清理。宿主等待返回后才能移除挂载目录。 |
| `disposableContainer` | Arena 同步启动选手、BlackBox 单次调用 Worker | 执行器生成带唯一名称的 `docker run --rm` 参数。宿主中止进程或进程异常退出后，调用并等待 `cleanup()`。 |

容器创建和清理各有独立的 CLI 超时及缓冲区上限。宿主仍需通过取消信号停止协议处理和附着的子进程。Docker 不可用时禁止自动降级到本机执行。

在仓库根目录运行 `node --test tests/docker-sandbox.test.ts tests/switchrun-runner.test.ts` 可用模拟 Docker CLI 检查参数、取消和清理。真实容器验证见[开发与验证](../../docs/development/README.md)。
