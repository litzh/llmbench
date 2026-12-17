"use strict";
const $ = id => document.getElementById(id);
const report = JSON.parse($("summary").textContent);
const {task, details, total, valid, usage} = report;
const timed = report.protocol === "checkpoint";
const diagnostic=task==="diagnostic", match = task === "match" || diagnostic, describe = task === "describe";
const tasks = {match:"心理旋转", reconstruct:"结构重建", describe:"空间描述", build:"语言重建", relay:"信息传递",diagnostic:"空间诊断"};
const levels = {easy:"简单", medium:"中等", hard:"困难", expert:"专家"};
const types = {choice:"单选", binary:"判断", multiple:"多选", single:"单视图", dual:"双视图", triple:"三视图", text:"文本",reconstruct:"重建"};
const states = {
  correct:"正确", incorrect:"错误", exact_match:"完全一致", structural_mismatch:"结构偏差",
  mirror_error:"镜像错误", syntax_error:"语法错误", geometry_error:"几何错误",
  ambiguous_answer:"答案有歧义", missing_response:"缺少回答", api_error:"请求失败",
  timeout:"超时", tool_call:"尝试调用工具", tool_violation:"尝试调用工具", ok:"有效", valid:"有效",
  described:"描述有效", invalid_description:"描述不合规", description_error:"描述不合规",
  empty_response:"空回答", invalid_response:"响应无效", truncated:"输出截断"
};
const kinds = {mirror:"镜像", endpoint:"末端", bend:"转折", length:"段长", branch:"分叉", similar:"近似",other:"其他数值或颜色",edit:"单块改动",mirror_edit:"改动后镜像"};
const groups = {by_ability:"按能力",by_modality:"按表征",by_variant:"按变体",by_difficulty:"按难度", by_type:"按题型", by_angle:"按旋转角", by_cube_count:"按方块数",
  by_segment_count:"按段数", by_branch_count:"按分叉数"};
const label = (names,key) => Object.hasOwn(names,key) ? names[key] : key;
const pct = value => Number.isFinite(value) ? (100 * value).toFixed(1) + "%" : "—";
const fraction = (a,b) => b ? a / b : null;
const join = values => Array.isArray(values) ? values.join("、") : values;
const count = n => Number.isFinite(n) ? n.toLocaleString("zh-CN") : "—";
const seconds = n => Number.isFinite(n) ? n.toFixed(2) + " s" : "—";
const primary = match ? "准确率" : describe ? "有效描述率" : "完全一致率";
const key = match ? "accuracy" : "exact_match_rate";
function el(tag,text,cls) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  if (cls) element.className = cls;
  return element;
}
function badge(status) {
  const tone = ["correct","exact_match","valid","ok","described"].includes(status) ? "good" :
               ["incorrect","structural_mismatch","mirror_error"].includes(status) ? "bad" : "";
  return el("span", label(states,status), "badge " + tone);
}
$("run").textContent = report.run;
$("task").textContent = tasks[task];
$("protocol").textContent = timed ? "checkpoint · 单题 "+report.timeout_seconds+" s" : "strict · 单轮无工具";
if (timed) {
  $("submission").hidden = false;
  checkpointPanel($("checkpoints"), [{stats:report.checkpoint,total}],
    task === "relay" ? "重建阶段 · 含描述耗时" : "全部所选题目",describe);
}
$("dataset").textContent = report.dataset_hash ? "题库 " + report.dataset_hash.slice(0,12) : "";
$("dataset").title = report.dataset_hash || "";
$("models").textContent = Object.values(report.models).map(alias =>
  report.model_ids[alias] ? alias+" · "+report.model_ids[alias] : alias).join(" → ");
document.title = tasks[task] + " · " + report.run + " · mrbench";

function metric(title,number,detail) {
  const box = el("div");
  box.append(el("h3",title),el("strong",number),el("small",detail));
  $("metrics").append(box);
}
if (describe) {
  metric(primary,pct(fraction(valid,total)),"仅检查描述格式");
  metric("有效描述",count(valid),"共 " + total + " 条");
} else {
  const ci = report[key+"_ci95"];
  metric((timed?"预算内":"")+primary,pct(report[key]),ci ? "95% 区间 " + ci.map(pct).join("–") : "全体题目");
  metric("有效回答",count(valid)+" / "+count(total),"有效样本得分 "+pct(report["valid_"+key]));
  if (diagnostic) metric("答对题数",count(report.correct),"重建按完全一致计分");
  else if (match) metric("答对题数",count(report.correct),"镜像误选率 "+pct(report.mirror_selection_rate));
  else metric("平均 3D IoU",pct(report.mean_3d_iou),"镜像错误率 "+pct(report.mirror_error_rate));
}
const usd = usage.cost_usd;
const price = Number.isFinite(usd) ? "$"+usd.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:6}) : "未计价";
for (const [title,value] of [
  ["实际请求",count(usage.requests)],["缓存命中",count(usage.cache_hits)],["运行耗时",seconds(usage.elapsed_seconds)],
  ["输入 token",(usage.estimated_input_tokens?"≈":"")+count(usage.input_tokens+(usage.estimated_input_tokens||0))],
  ["输出 token",(usage.estimated_output_tokens?"≈":"")+count(usage.output_tokens+(usage.estimated_output_tokens||0))],
  [usage.unpriced_requests ? "已计价部分" : "估算费用",price]
]) {
  const line = el("span",title);
  line.append(el("strong",value));
  $("usage").append(line);
}
if (usage.unpriced_requests) $("usage").append(el("p",usage.unpriced_requests + " 次请求未计价，费用统计不完整。"));
if (usage.input_tps!=null && usage.output_tps!=null) {
  const note=el("small","全程平均 · 输入 "+count(usage.input_tps)+" TPS · 输出 "+count(usage.output_tps)+" TPS"+
    (usage.unmetered_requests?" · "+usage.unmetered_requests+" 次缺少完整用量，≈ 为估算":""));
  note.style.gridColumn="1 / -1";
  $("usage").append(note);
}

for (const [k,name] of Object.entries(groups)) {
  if (report[k]) $("group").add(new Option(name,k));
}
function showGroup() {
  const dimension = $("group").value;
  $("measure").textContent = primary + "分布";
  const bucket = report[dimension] || {"总体":report};
  $("group").hidden = !dimension;
  const keys = Object.keys(bucket);
  if (dimension === "by_difficulty") {
    const order = Object.keys(levels);
    keys.sort((a,b)=>order.indexOf(a)-order.indexOf(b));
  }
  $("bars").replaceChildren();
  for (const k of keys) {
    const stats = bucket[k];
    const value = describe ? fraction(stats.valid,stats.total) : stats[key];
    const names = {by_ability:abilities,by_modality:modalities,by_variant:variants}[dimension];
    const name = names ? label(names,k) : dimension === "by_difficulty" ? label(levels,k) :
                 dimension === "by_type" ? label(types,k) : k + (dimension === "by_angle" ? "°" : "");
    const row=el("div",null,"bar"), track=el("div"), fill=el("i");
    fill.style.width = pct(value || 0);
    track.append(fill);
    row.append(el("span",name),track,el("strong",pct(value)),el("small",count(stats.total)+" 题"));
    $("bars").append(row);
  }
}
$("group").onchange = showGroup;
showGroup();

function block(title,text,code=false) {
  const b = el("div");
  b.append(el("h3",title),el(code?"pre":"p",text || "—",code?"":"note"));
  return b;
}
function picture(title,src) {
  const b=el("div"), button=el("button",null,"picture"), img=el("img");
  img.alt=title;
  img.onerror=()=>button.replaceWith(el("p","图片不可用，请确认文件相对路径。","notice"));
  img.src=src;
  button.append(img);
  button.title="放大"+title;
  button.onclick=()=>{
    $("caption").textContent=title;
    $("full").alt=title;
    $("full").src=src;
    $("zoom").showModal();
    $("zoom").scrollTop=0;
  };
  b.append(el("h3",title+" · 点击放大"),button);
  return b;
}
$("close").onclick=()=>$("zoom").close();

function submission(item) {
  if (item.timed_out) return item.recovered ? "recovered" : "expired";
  return ["correct","incorrect","exact_match","mirror_error","structural_mismatch","described"].includes(item.status)
    ? "final" : "invalid";
}
function showTrace(item) {
  const trace = el("div",null,"trace");
  const names = {normal:"正常", reminder:"提醒", warning:"警告", urgent:"紧急"};
  const n = item.checkpoints.length;
  const saved = item.recovered ? item.checkpoints.filter(e=>e.valid).at(-1) : null;
  trace.append(el("h3",(task==="relay"?"重建阶段":"")+"检查点 · "+n+" 次 · 首次有效答案 "+seconds(item.first_answer_seconds)));
  for (const e of item.checkpoints) {
    const status = e.answer == null ? "查询时间" :
      !e.valid ? "暂存无效" : describe ? "格式有效" : e.correct ? "暂存正确" : "暂存错误";
    const event = el("div");
    const title = [seconds(e.elapsed_seconds),label(names,e.status),status];
    if (e === saved) title.push("已采用");
    event.append(el("small",title.join(" · ")));
    if (e.answer != null) event.append(el("pre",e.answer));
    trace.append(event);
  }
  return trace;
}

let rows=[], index=0;
function show(n) {
  if (!rows[n]) return;
  index=n;
  const item=rows[n], body=$("body");
  const active=$("items").children[n];
  $("items").querySelector("[aria-current]")?.removeAttribute("aria-current");
  active.setAttribute("aria-current","true");
  const list=$("items");
  if (active.offsetTop < list.scrollTop || active.offsetTop+active.offsetHeight>list.scrollTop+list.clientHeight) {
    list.scrollTop=active.offsetTop-list.clientHeight/2;
  }
  $("prev").disabled = n === 0;
  $("next").disabled = n === rows.length-1;
  $("id").textContent = item.id;
  $("id").title = item.id;
  $("meta").replaceChildren(badge(item.status));
  if (timed) {
    const option = [...$("submission").options].find(o=>o.value===submission(item));
    $("meta").append(el("span",option.textContent,item.recovered?"badge":""));
  }
  const parts = [label(levels,item.difficulty),label(types,item.type),item.model];
  if(diagnostic) parts.unshift(abilities[item.ability],modalities[item.modality],variants[item.variant]);
  for (const [key,suffix] of [["angle","°"],["cube_count"," 块"],["segment_count"," 段"],["branch_count"," 个分叉"]]) {
    if (item[key]!=null) parts.push(item[key]+suffix);
  }
  if (item.latency_seconds!=null) parts.push(seconds(item.latency_seconds));
  if (item.shape_id) parts.push("结构 "+item.shape_id);
  for (const s of parts.filter(Boolean)) $("meta").append(el("span",s));
  body.replaceChildren();
  if (item.error) body.append(el("p",item.error,"notice"));
  const text=[];
  if (match && item.type!=="reconstruct") {
    text.push("模型选择 "+(join(item.predicted)||"—"),"参考答案 "+(join(item.answer)||"—"));
    if (item.selected_distractors?.length) text.push("误选 "+join(item.selected_distractors.map(k=>label(kinds,k))));
  } else if (item.iou!=null) {
    text.push("3D IoU "+pct(item.iou),"镜像 IoU "+pct(item.mirror_iou));
    if (item.missing_cubes!=null) text.push("缺失 "+item.missing_cubes+" 块","多余 "+item.extra_cubes+" 块");
  }
  if (text.length) body.append(el("strong",text.join("　·　")));
  const images=el("div",null,"blocks");
  if (item.image) images.append(picture("题图",item.image));
  if (item.diff_image) images.append(picture("对齐差异",item.diff_image));
  if (images.childElementCount) body.append(images);
  if (diagnostic && item.prompt) body.append(block("实际输入文本",item.prompt,true));
  if (item.description && !describe) body.append(block(task==="build"?"标准描述":"第一阶段描述",item.description));
  if (timed) body.append(showTrace(item));
  const answers=el("div",null,"blocks");
  const title=item.recovered?"超时恢复答案":task==="relay"?"第二阶段回答":describe?"模型描述":"模型回答";
  answers.append(block(title,item.response || (describe && item.description),!describe && !match));
  if (item.reference_dsl) answers.append(block("参考 VoxLang",item.reference_dsl,true));
  body.append(answers);
}
$("prev").onclick=()=>show(index-1);
$("next").onclick=()=>show(index+1);
$("metric").textContent=diagnostic?"选择或 IoU":match?"选择 / 答案":describe?"耗时":"3D IoU";
for (const [id,field,names] of [...diagFilters,["level","difficulty",levels],["type","type",types],["status","status",states]]) {
  const counts=new Map();
  for (const row of details) if (row[field]) counts.set(row[field],(counts.get(row[field])||0)+1);
  for (const [key,num] of counts) $(id).add(new Option(label(names,key)+" · "+num,key));
  $(id).hidden=counts.size<2 && id!=="status";
}
function filter() {
  const query=$("search").value.trim().toLowerCase();
  rows=details.filter(row=> diagFilters.every(([id,field])=>!$(id).value || row[field]===$(id).value) &&
    (!$("level").value || row.difficulty===$("level").value) &&
    (!$("status").value || row.status===$("status").value) &&
    (!$("submission").value || submission(row)===$("submission").value) &&
    (!$("type").value || row.type===$("type").value) &&
    (!query || [row.id,row.shape_id,row.response,row.description].join(" ").toLowerCase().includes(query)));
  $("count").textContent=rows.length+" / "+total+" 题";
  $("empty").hidden=!!rows.length;
  $("review").hidden=!rows.length;
  const fragment=document.createDocumentFragment();
  rows.forEach((row,i)=>{
    const button=el("button",null,"columns");
    const value=match && row.type!=="reconstruct"?(join(row.predicted)||"—")+" / "+(join(row.answer)||"—"):
      describe?seconds(row.latency_seconds):pct(row.iou);
    const status = badge(row.status);
    if (row.recovered) status.append(" · 恢复");
    button.append(el("code",row.id),el("span",label(levels,row.difficulty)||"—"),status,el("span",value));
    button.onclick=()=>show(i);
    fragment.append(button);
  });
  $("items").replaceChildren(fragment);
  $("items").scrollTop=0;
  show(0);
}
const controls=["level","type","status","search","ability","modality","variant","submission"];
for (const id of controls) $(id).oninput=filter;
$("clear").onclick=()=>{
  for (const id of controls) $(id).value="";
  filter();
};
filter();
