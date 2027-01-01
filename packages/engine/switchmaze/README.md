# Switch Maze 判题器

`game.ts`、`solver.ts` 和 `grade.ts` 原样取自 [switch 仓库的 src/maze](https://github.com/litzh/switch/tree/5079de5e34d8cfbd9940800da4c711e2331a36fb/src/maze)。固定源码快照让 LLMBench 可以单独检出和离线判分。模型请求只用 `question.prompt`，不需要访问游戏仓库或求解器。

## 版本与校验

[固定题库](../../../content/benchmarks/switchmaze/maps.json)取自 v3.1 试玩包。生成参数为混合难度、种子 42、每组 20 张，先普通后松发。构建过程不重新抽题。[编译入口](../../publishing/switchmaze.ts)逐题检验可解性和最短路线，拼接原测试的统一禁止工具提醒与游戏导出的完整文本。评测 ID、数据版本、题目和判分数据共同决定题库摘要。

[评分适配](score.ts)沿用原游戏验证器，保留合法前缀，定位首个不可达终点的状态。一个答案最多计入一次死局。隐蔽死局按当时是否还有合法移动统计，后续实际走了几步另记。失败计入均分分母。CLI 和浏览器从原始实验重判，不采信导入文件附加的分数。

## 收录

新 API 实验使用通用 `publish-run` 和 `experiment.json`。历史盲测采用逐题独立会话，只有最终文本，没有完整 API 请求日志。每个历史目录的 `run.yaml` 绑定模型、日期和题库摘要，`answers.json` 只记录推理档位与完整 40 份答卷。两种格式互斥。构建不会推测原始调用耗时或用量。

修改规则或题目后应建立新的题库版本，保留原来的题号、题面与成绩对应关系。运行 `node --test tests/switchmaze.test.ts` 可核验所有原题、历史答卷、计分与请求约束。
