# MRBench 结构题管理

[题库页面](http://127.0.0.1:4321/llmbench/benchmarks/mrbench/)按全局 Q 号浏览。一个 Q 号对应一份真实结构。题目难度、标签、问题和输入形式都不分配新题号。通用题库的 MRBench 分类使用同一份来源。

## 选题和作答

1. 按标签、难度、关键词或状态筛选。没有勾选时，顶部按钮使用当前筛选结果。勾选后只测已选题，跨筛选保留。点击「查看已选」能一次核对全部题号，点击「清空」重新选题。
2. 右侧切换问题和输入。示例链接 [Q0109 综合三问](http://127.0.0.1:4321/llmbench/benchmarks/mrbench/?case=Q0109) 和 [Q0109 纯文本重建](http://127.0.0.1:4321/llmbench/benchmarks/mrbench/?case=Q0109&task=reconstruct&input=dsl) 使用同一个结构。点击「测试本题」只发这一道。综合三问使用双视图时，还可点击「到题库配置」，把当前选题带到 Web Harness 测试方案。其他问法或输入形式沿用专项评测。
3. 从首页「新建试验」进入时，可在「测试范围」切换标签，展开「手动勾选题目」跨标签选题。弹窗中的勾选优先，清空后恢复下拉框所示范围。切换标签会保留问题与输入形式。
4. 「模型测试」可以按输入形式重复测试，分别保存成绩。每道综合题一次提交方块数 count、直角拐点数 bends 及辨识选项 match。每问独立显示正误，三问全对计整题通过。提交重建程序时单独计算重建正确性和最佳旋转对齐的 IoU。
5. 「成绩与比较」按同一问题和共同题号配对。切换输入不改变相机、颜色、选项形状或顺序。用协议、时限相同的成绩作对照。历史题的结果留在归档报告里。

## 在本地题目工坊管理结构

[Q0109](../../../content/questions/Q0109/structure.json) 是完整样例。目录名为唯一题号。文件保存版本、标题、标签、难度、方块坐标、相机、种子和四份操作列表。方块名仅在本结构中有效。每份操作都从母结构开始，镜像、移块、删块、添块可以顺序组合。空操作为正确选项。字母、展示姿态、干扰类型和答案由 Rotation 生成。题面和评分键不用手动同步。

在 LLMBench 根目录执行 `npm run bench:serve`，打开终端显示的本机控制台。若需要在专项控制台发题，首次启动前执行 `npm run data`。

1. 在「题目工坊」选择「新建结构题」。可以直接搭建、导入现有结构 JSON，或筛选已发布题目并点击「编辑」。编辑时沿用全局编号，草稿版本自动递增。复制为新题会分配新编号，发布前需要改变目标结构。
2. 在编辑器里调整标签、难度、方块、视角和干扰项。按「考生预览」检查实际题图，按「应用到草稿」返回工坊。可以在「编辑立体结构」里继续改题。检查与发布都将从结构文件重新生成题面和评分材料。
3. 用「验证并检查变更」检查几何、评分和用例，核对差异后再发布。发布会备份、写入单个 `structure.json`、锁定版本并重建静态数据。已经打开的专项页刷新后可选新题。发布不会改写旧答卷或提交 Git。

## 独立 Rotation 工坊和命令行

在 Rotation 工坊选择「制作结构题组」，新建或导入 JSON。拖动视野同步检查目标与选项，设置两张视图。点击「考生预览」检查题图，再「导出结构题」。也可以从 LLMBench 的综合三问或辨识题提交练习，在解析区下载结构文件。结构文件含有真值，仅供作者与复盘使用。

若通过文件管理，首次收录时执行以下命令。导入会校验几何并自动分配下一个全局题号，已有结构的平移或旋转副本会被拒绝。新题会自动进入专项题库与 Harness 分类。

```sh
npm run bench -- questions import-structure /path/to/structure.json
npm run bench -- questions check
npm run bench -- questions lock
npm run data
```

更新已有题，先在工坊递增版本，再显式指定原题号。导入会替换该题的结构文件。核对差异、校验和登记版本后，一并提交源文件与版本记录。

```sh
npm run bench -- questions import-structure /path/to/updated.json --id Q0109
npm run bench -- questions test Q0109
npm run bench -- questions lock
npm run data
```

## 测试接口

`mrbench` 与 `mrbench-structures` 在新建实验和查看题目时指向同一题库。`--case` 接受逗号分隔的全局题号，和 `--tag` 同时传入时取交集。`--dry-run` 会打印最终题号，不调用模型。之前的测试文件继续按自身记录的项目和题号复算。

`--suite` 由问题和输入组合。问题包括 combined、count、topology、discrimination、reconstruct、color、distance、adjacency、direction、rotation、chirality。输入为 original（着色双视图）、png（投影线稿）、dsl（投影坐标）或 both（线稿和坐标）。个别结构无法生成特定单问时，以编译出的题目列表为准。

```sh
npm run bench -- inspect mrbench-structures --suite combined-original
npm run bench -- run mrbench-structures --model example --tag 短结构 --dry-run
npm run bench -- run mrbench-structures --model example --case Q0109,Q0113 --suite count-dsl --dry-run
```

去掉 `--dry-run` 会向服务商发出模型请求。本地控制台支持按标签筛选并手动勾选。发给 Agent 的 `/kit` 只包含所选公开材料、规则及空白答卷。综合题在 answers.json 内按全局 Q 号填写 JSON 对象，单项答案为字符串。

## 编译、验证和归档

- [编译器](../../../packages/publishing/structures.ts)从结构文件生成公开视图、按问题裁剪的提示词、评分键和复盘数据。内部发题 ID 用来区分调用和输入。Harness 将综合题编译为带三个评分项的静态题目。模型请求只取提示词和所需图像。公开静态站仍可读取本地判分材料，不适合保密考试。
- 几何查重遍历 24 种保向旋转并消除平移。检查每个方块的可见性、选项唯一性和重复投影。可见性不等于解的唯一性，复杂题需要人工检查遮挡。评级为作者标注，不表示实测通过率。
- 实验保留全库摘要与选中结构的材料摘要。只新增其他题或调整检索标签后，仍可验证未变动的结构。摘要包括每个问题的提示词、图像哈希与评分键。旧数据集继续使用各自的完整摘要。
- 公开实验保留本次实际测试的题号清单，要求全部选中题目均作答完毕。以后题库扩充，历史实验的题数不变。模型测试和命令行对比按共同题号配对，要求问题、协议和时限一致。本地 Agent 会话同样检查所选题目的材料，增加其他题不影响已创建的试卷。
- [归档索引](../../../content/benchmarks/mrbench-structures/archive.json)保存 64 个旧 Q 号、144 个投影条目与结构的关系。4 个可重建结构各合并 12 条旧题，另有 5 个可重建结构。缺坐标的 11 题保留原题图和作答规则，target 为空。以前的预设保存在 [历史题组](../../../archive/mrbench-question-sets/)。
- [Rotation 源码包](../../../vendor/README.md)随依赖锁定，不需要相邻仓库。生成数据后可用以下命令重放旧生成器并交叉检查迁移。审计输出中的 `distribution` 按结构统计选项位置、干扰类型、颜色和判断题答案，四种输入只算一次。

```sh
node docs/architecture/mrbench/audit.mjs
node --test tests/structures.test.ts tests/content-banks.test.ts
```

历史讨论和离线原型见[初期设计](design.md)。
