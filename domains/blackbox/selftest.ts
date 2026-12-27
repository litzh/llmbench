import { MAX_SELFTEST_QUERIES, MIN_SELFTEST_INPUTS } from 'blackbox/selftest'
export * from 'blackbox/selftest'

// Shared by the organizer clipboard and both participant endpoints.
export const selftestInstructions = [
  '以准确找出完整规律为首要目标。查询次数用于评估难度，不影响得分，无需刻意少查或用完额度。',
  `每题最多查询 ${MAX_SELFTEST_QUERIES} 次，领卷前至少查询 ${MIN_SELFTEST_INPUTS} 个互不相同且不属于公开样例的合法输入。重复查询和公开样例消耗额度，不计入最低要求。`,
  '公开样例只用于提出假设。主动寻找其他解释，设计能区分它们的反例，检查边界、特殊情况和复杂组合。',
  '用自己的实现先预测新输入的结果，向 /query 附上 prediction 核对。如有不符就修正假设并继续验证。达到最低次数后仍应验证到有充分把握或用完额度。',
  '逐题调用 /paper，领卷后永久关闭该题查询。/check 仅检查格式。/test 是一次性判卷，锁定整份答卷，不能看分后改答。最后用 /submit 冻结结果。',
].join('\n')
