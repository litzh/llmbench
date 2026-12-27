// One source for the downloadable rubric, JSON template and server-side validators.
// Increment the affected version when the instructions or the scale change.
const rubrics = {
  switchrun: {
    version: 'switchrun-v1',
    title: 'Switch · Run 通用求解器',
    criteria: {
      算法设计: '依据 solver.ts 和规则说明模拟、搜索、启发式和剪枝，用公开关卡举证。',
      泛化能力:
        '对照 metrics.json 的公开与保密图通关数、速度分、超时和失败分布，检查是否针对特定地图硬编码。',
      代码质量: '审查状态表示、边界条件、预算控制和可维护性，引用具体函数或公开图回放。',
    },
  },
  'poker-rogue': {
    version: 'poker-rogue-v1',
    title: 'Poker Rogue 自动玩家',
    criteria: {
      策略深度: '结合 sources.txt 和回放分析出牌、弃牌与配合。写明典型种子和决策。',
      稳定性: '对照 metrics.json 中两条基线，分析通关率、各阶段到达率、异常局和种子依赖。',
      经济运营: '结合商店、消耗牌与小丑牌的取舍，说明资源分配如何影响后续表现。',
    },
  },
  html: {
    version: 'html-v1',
    title: 'HTML 交互作品',
    criteria: {
      外观还原: '对照 prompt.md 和已提供的参考图、截图或源码，说明视觉呈现与题意的符合程度。',
      结构正确性: '按题面核查关键结构、功能与约束，引用具体实现和可验证的偏差。',
      交互体验:
        '检查交互反馈、边界处理、演示和重置。结合可用的运行报告，明确区分静态推断与实际观察。',
      代码实现: '审查代码组织、算法与数值稳定性、离线可用性和异常处理。',
    },
  },
  generic: {
    version: 'generic-v1',
    title: '通用评测',
    criteria: {
      综合表现: '结合题目、提交和客观指标，分析完成度、典型案例与局限。',
    },
  },
}
export function rubricFor(project: string) {
  return Object.hasOwn(rubrics, project)
    ? rubrics[project as keyof typeof rubrics]
    : rubrics.generic
}
export function validScores(project: string, scores: Record<string, number>) {
  const keys = Object.keys(rubricFor(project).criteria)
  return (
    keys.length === Object.keys(scores).length && keys.every((key) => Object.hasOwn(scores, key))
  )
}

export function rubricMarkdown(project: string) {
  const { version, title, criteria } = rubricFor(project)
  const example = {
    summary: '一句话结论，最多 120 字',
    review: '中文 Markdown 评语，结合具体证据逐项说明评分理由、风险与局限，至少 20 字。',
    ...(project === 'poker-rogue' && {
      strategy: '中文 Markdown，客观说明策略机制及取舍，至少 20 字。',
    }),
    scores: Object.fromEntries(Object.keys(criteria).map((k) => [k, null])),
    flags: [],
  }
  return (
    [
      '# ' + title + ' · 盲评细则 ' + version,
      '只评匿名参测者 Candidate。以题面、规则、源码与已提供的运行记录为证据。缺少证据时说明限制，不编造观察，不推断作者身份。客观成绩单独统计。',
      '## 评分维度',
      ...Object.entries(criteria).map(([key, text]) => '- **' + key + '**　' + text),
      '## 统一评分标准',
      '每项独立给出 0 至 100 的整数。0 表示未实现或完全无效，1–39 表示核心要求大多未达到，40–59 表示部分完成但存在明显缺陷，60–79 表示主要要求达标且仍有局限，80–89 表示完整可靠、仅有小问题，90–100 表示在有充分证据的情况下表现优秀，100 需全部要求得到验证。',
      '## 交付 verdict.json',
      '下列字段及所有维度均为必填。把 null 换成实际分数。在 flags 中列出作弊、过拟合、异常或其他合规风险，无发现时填 []。不得包含凭据、本机路径、脚本、外部图片或身份信息。',
      '```json',
      JSON.stringify(example, null, 2),
      '```',
    ].join('\n\n') + '\n'
  )
}
