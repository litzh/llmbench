# SwitchRun 正式评测归档

这里保存复测时使用的文件。仓库读者可以查看，网站、任务包和开发服务不分发这些归档。

- `<提交编号>/solver.ts` 是正式复测时的冻结源码。编号与 [正式成绩](../../content/benchmarks/switchrun/runs/) 一一对应，`solver.sha256` 记录裁判核对过的摘要。
- [private/v2-1/maps/](private/v2-1/maps/) 保存当前 12 张保密图及作者通关证明。前 10 张与 v2 逐字节相同，新增单向长堤和双响竖井。正式复测可指定 `--root archive/switchrun/private/v2-1`。
- [private/v2/maps/](private/v2/maps/) 保存首轮的 10 张保密图和证明，对应[原 25 图成绩及公开回放](../../content/benchmarks/switchrun/archive/v2/)。每个版本的 `SHA256SUMS` 记录该版所有地图和证明的文件摘要。

每次新增成绩都要[归档求解器](../../packages/engine/switchrun/README.md#收录正式提交)。在仓库根目录运行 `node --test tests/switchrun-archive.test.ts` 可核对归档，检查过程不会执行归档里的程序。

独立开发时，仅向参测模型开放本次任务目录和本机开发服务，并限制其访问仓库与外网。更新评测集时另建版本目录，保留已有快照。
