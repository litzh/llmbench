# Strudel Ear 评测接入

[独立游戏](https://github.com/litzh/strudel-ear)提供表达式解析、渲染和声学评分。主仓维护[正式曲库](../../content/benchmarks/strudel-ear/)和榜单统计。

- [`@llmbench/strudel-ear/catalog`](catalog.ts) 提供公开曲目元数据。曲目顺序决定自选组合的榜单编号。
- [`@llmbench/strudel-ear/results`](results.ts) 校验选曲，按曲库顺序生成题组，汇总各曲的分数和渲染用量。网站和控制台前端从这里读取榜单规则。
- [`@llmbench/strudel-ear/tracks`](tracks.ts) 含正式曲参考程序，仅供[生成与发布](../../packages/publishing/strudel-ear.ts)、[本地评测](../../packages/local/strudel.ts)和测试使用。发送题面和发布数据时，只有示范曲可附参考程序。

旧入口 `@llmbench/engine/strudel/results`、`@llmbench/engine/strudel/tracks` 继续转发。
