"use strict";
const $ = id => document.getElementById(id);
const data = JSON.parse($("comparison").textContent);
const runs = data.runs;
const timed = data.protocol === "checkpoint";
const single = runs.length === 1;
const labels = {
  by_ability: {color:"颜色识别", count:"方块计数", adjacency:"面邻接", distance:"最短路径",
    topology:"拐点计数", direction:"方向关系", rotation:"旋转判断", chirality:"镜像辨别",
    discrimination:"近似结构辨别", reconstruct:"结构重建"},
  by_modality: {png:"PNG", svg:"SVG 源码", voxlang:"VoxLang", coordinates:"三维坐标"},
  by_difficulty: {easy:"简单", medium:"中等", hard:"困难", expert:"专家"},
  by_variant: {base:"基础题", permute1:"换序 1", permute2:"换序 2", permute3:"换序 3",
    mirror:"镜像反事实", edit:"局部编辑", mirror_edit:"改动后镜像",view:"新视角", path:"绝对路径", relative:"相对路径"},
  by_symmetry:{},by_mirror_similarity:{},by_edit_iou:{},
  by_type: {binary:"判断", choice:"单选", reconstruct:"重建"}
};
const verdicts = {pass:"通过", fail:"未通过", uncertain:"待定"};
const label = (dim,k) => Object.hasOwn(labels[dim],k) ? labels[dim][k] : k;
const pct = x => Number.isFinite(x) ? (100*x).toFixed(1)+"%" : "—";
const num = n => Number.isFinite(n) ? n.toLocaleString("zh-CN") : "—";
const seconds = n => Number.isFinite(n) ? n.toFixed(2)+" s" : "—";
const profile = run => run[$("scope").value];
function el(tag,text,cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function model(i,full=false) {
  const r = runs[i], box = el("div",null,"name");
  box.append(el("span",String(i+1).padStart(2,"0"),"index"), r.model || r.run);
  const meta = [r.model_id, r.model && r.run].filter(Boolean).join(" · ");
  if (full && meta) box.append(el("small",meta));
  box.title = meta;
  return box;
}
function table(id,headers,rows,empty="当前范围没有完整题组。") {
  if (!rows.length) return $(id).replaceChildren(el("p",empty,"empty"));
  const t = el("table");
  function add(section,values,head=false) {
    const row = section.insertRow();
    values.forEach((v,i)=>{
      const cell = el(head || !i ? "th" : "td");
      if (head || !i) cell.scope = head ? "col" : "row";
      if (!head && id==="overview" && i) cell.dataset.label = headers[i];
      cell.append(v ?? "—");
      row.append(cell);
    });
  }
  add(t.createTHead(),headers,true);
  const body = t.createTBody();
  for (const row of rows) add(body,row);
  $(id).replaceChildren(t);
}
function summary(title,detail) {
  const box = el("div",title);
  if (detail) box.append(el("small",detail));
  return box;
}
function score(s) {
  if (!s) return "—";
  const box = el("div",null,"numeric"), bar = el("div",null,"bar"), fill = el("i");
  fill.style.width = pct(s.accuracy);
  bar.append(fill);
  box.append(el("b",pct(s.accuracy)),el("span",s.correct+" / "+s.total),bar);
  return box;
}
function keys(dim,profiles) {
  const present = new Set(profiles.flatMap(p=>Object.keys(p[dim])));
  return [...new Set([...Object.keys(labels[dim]),...present])].filter(k=>present.has(k));
}

$("hash").textContent = "题库 "+data.dataset_hash.slice(0,12);
$("hash").title = data.dataset_hash;
if (single) {
  $("title").textContent = "空间能力诊断";
  document.title = "mrbench · 空间能力诊断";
}
const sample = single ? ["已选 "+num(data.union_total)+" 题"] :
  [runs.length+" 份实验","共同 "+num(data.common_total)+" 题","合计去重 "+num(data.union_total)+" 题"];
if (data.dataset_total) sample.push("题库 "+num(data.dataset_total)+" 题");
sample.push(timed ? "checkpoint · 单题 "+data.timeout_seconds+" s" : "strict · 单轮无工具");
for (const field of sample) $("sample").append(el("span",field));
const partial = data.common_total !== data.union_total;
$("scope").hidden = !partial || !data.common_total;
if (!data.common_total) $("scope").value = "profile";
function overview() {
  const paired = runs.length > 1 && $("scope").value === "common";
  $("warning").hidden = !partial || paired;
  $("warning").textContent = data.common_total ?
    "各实验选题不同，不能直接比较正确率。切换到共同题目可在相同题号上复核差异。" :
    "实验间没有共同题号，仅展示各自结果，不能直接比较正确率。";
  const headers = ["实验",timed?"预算内正确率":"原始正确率","有效回答","题号覆盖","门槛判定"];
  if (paired) headers.push("相对 01 的得失");
  table("overview",headers,runs.map((run,i)=>{
    const s=profile(run), count=k=>s.thresholds.filter(t=>t.verdict===k).length;
    const row = [model(i,true),
      score(s),summary(pct(s.valid/s.total),s.valid+" / "+s.total),
      summary(run.profile.total+" 题"+(single ? "" : " · 并集 "+pct(run.coverage)),data.dataset_total && "题库 "+pct(run.dataset_coverage)),
      s.thresholds.length ? summary("通过 "+count("pass")+" · 未通过 "+count("fail"),"待定 "+count("uncertain")) : "—"
    ];
    if (paired) row.push(i ? "得 "+run.vs_first.gained+" · 失 "+run.vs_first.lost : "参照");
    return row;
  }));
  $("overview-note").textContent = (single ? "" : "覆盖率按每份实验的全部题号计算。")+"门槛按能力、表征、难度组合计数。"+
    (timed ? "分项和门槛统计包含超时后恢复的答案。" : "")+
    (paired ? "“得”指本实验答对而 01 未答对的共同题数，“失”则相反。" : "");
  if (timed) checkpointPanel($("checkpoints"), runs.map((r,i)=>({
    name:model(i), stats:profile(r).checkpoint, total:profile(r).total
  })), paired ? "共同题目" : single ? "全部所选题目" : "各自题目");
}

function thresholdCell(t) {
  if (!t) return "—";
  const box = el("div",null,"cell "+t.verdict);
  box.append(el("b",pct(t.adjusted)),verdicts[t.verdict],
    el("small",t.ci95.map(pct).join(" 至 ")),
    el("small",t.correct+" / "+t.total+" 题 · 猜测 "+pct(t.chance)));
  return box;
}
function thresholds() {
  const rows = [], selected = runs.map(profile);
  const filter = id => keys("by_"+id,selected).filter(k=>!$(id).value || $(id).value===k);
  const levels = keys("by_difficulty",selected);
  for (const a of filter("ability")) for (const m of filter("modality")) {
    selected.forEach((p,i)=>{
      const group = p.thresholds.filter(t=>t.ability===a && t.modality===m);
      if (group.length) rows.push([summary(label("by_ability",a),label("by_modality",m)),model(i),
        ...levels.map(k=>thresholdCell(group.find(t=>t.difficulty===k)))]);
    });
  }
  table("thresholds",["能力与表征","实验",...levels.map(k=>label("by_difficulty",k))],rows,
    "当前筛选范围没有基础题，无法估计门槛。");
}

function breakdown() {
  const dim = $("dimension").value;
  const rows = keys(dim,runs.map(profile)).map(k=>[label(dim,k),...runs.map(r=>score(profile(r)[dim][k]))]);
  table("breakdown",["分组",...runs.map((r,i)=>model(i))],rows);
}

function pairs() {
  const mode = $("pair-mode").value;
  const ability = $("pair-ability").value;
  const groups = runs.map(profile).map(p=>ability ? p.paired_by_ability[ability] : p);
  if (mode==="all_permutations" || mode==="all_targets") {
    const change = mode==="all_targets";
    $("pair-note").textContent = change ? "同一组选项分别对应原目标、镜像、单块改动、改动后镜像。四次都选不同结构也可能全部选错。":"仅统计基础题和三次换序均已纳入的组。四次都选同一结构可能包括稳定选错。";
    return table("pairs",["实验","完整题组","四次全对率",change?"四次选择互异率":"四次选择一致率"],groups.map((g,i)=>{
      const s = g?.[mode];
      return [model(i),num(s?.total),pct(s?.all_correct_rate),pct(s?.consistency)];
    }));
  }
  const transfer = mode==="transfer";
  $("pair-note").textContent = (transfer ?
    "只配对同一题组的两种基础表征。变化为右侧减左侧的正确率。" :
    "只配对同一题组、同一表征的基础题与变体。变化为变体减基础题的正确率。")+
    "符合预期要求两次回答均有效，镜像反事实和局部编辑应改变选择，其他条件应保持一致。";
  const rows = [];
  const keys = new Set(groups.flatMap(g=>Object.keys(g?.[mode] || {})));
  for (const k of keys) groups.forEach((g,i)=>{
    const s = g?.[mode]?.[k];
    if (!s) return;
    const name = transfer ? k.split("→").map(m=>label("by_modality",m)).join(" → ") : label("by_variant",k);
    const delta = (s.delta>0 ? "+" : "")+(s.delta*100).toFixed(1)+" 个百分点";
    rows.push([name,model(i),num(s.total),pct(s.both_correct_rate),pct(s.consistency),
      el("b",delta,s.delta>0?"plus":s.delta<0?"minus":"")]);
  });
  table("pairs",[transfer ? "表征" : "变体","实验","配对数","两次全对率","符合预期比例","正确率变化"],rows);
}

$("costs").hidden = runs.every(r=>!Object.keys(r.usage).length && r.median_latency_seconds==null);
table("usage",["实验","请求","输入 token","输出 token","单题时延中位数","总耗时","估算费用"],runs.map((r,i)=>{
  const u = r.usage;
  const price = u.cost_usd==null ? "—" : "$"+u.cost_usd.toLocaleString("en-US",{maximumFractionDigits:8});
  return [model(i),summary(num(u.requests),u.unmetered_requests && u.unmetered_requests+" 次缺用量"),
    summary((u.estimated_input_tokens?"≈":"")+num(u.input_tokens+(u.estimated_input_tokens||0)),u.input_tps!=null ? num(u.input_tps)+" TPS":""),
    summary((u.estimated_output_tokens?"≈":"")+num(u.output_tokens+(u.estimated_output_tokens||0)),u.output_tps!=null ? num(u.output_tps)+" TPS":""),
    seconds(r.median_latency_seconds),seconds(u.elapsed_seconds),
    summary(price,u.unpriced_requests && u.unpriced_requests+" 次未计价")];
}));

function refresh() {
  for (const id of ["ability","modality","pair-ability"]) {
    const select = $(id), dim = id==="modality" ? "by_modality" : "by_ability", before = select.value;
    select.length = 1;
    const values = keys(dim,runs.map(profile));
    for (const k of values) select.add(new Option(label(dim,k),k));
    if (values.includes(before)) select.value = before;
  }
  overview();
  thresholds();
  breakdown();
  pairs();
}
$("scope").onchange = refresh;
$("dimension").onchange = breakdown;
$("ability").onchange = $("modality").onchange = thresholds;
$("pair-mode").onchange = $("pair-ability").onchange = pairs;
refresh();
