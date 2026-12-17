"use strict";
// Shared by the two self-contained pages. The comparison supplies aggregates only.
function checkpointPanel(host, entries, scope, describe = false) {
  host.hidden = !entries.length;
  if (host.hidden) return;
  const title = el("div",null,"row");
  const metric = describe ? "有效率" : "正确率";
  title.append(el("h2","检查点与时间预算"),el("small",scope,"push"));
  host.replaceChildren(title);
  for (const {name, stats, total} of entries) {
    const row = el("div",null,"cp-row");
    if (name) {
      const legend = el("div",null,"row cp-model");
      legend.append(name,el("small",total+" 题"));
      row.append(legend);
    }
    const values = el("div",null,"cp-values");
    const gain = stats.revision_gain;
    const revision = Number.isFinite(gain) ?
      (gain > 0 ? "+" : "") + (gain*100).toFixed(1) + " 个百分点" : "—";
    const recovery = stats.timeouts ? stats.recovered+" / "+stats.timeouts+" 道超时题" : "无超时题";
    for (const [label,value,note] of [
      ["正常提交"+metric,pct(stats.final_accuracy),"分母含超时题"],
      ["预算内"+metric,pct(stats.budget_accuracy),"含超时恢复"],
      ["超时恢复率",pct(stats.timeout_recovery),recovery],
      ["暂存覆盖率",pct(stats.checkpoint_coverage),"不含只查询时间"],
      ["首次有效答案",seconds(stats.first_answer_seconds),"中位耗时"],
      ["修订收益",revision,stats.revision_count+" 题有初答和终答"]
    ]) {
      const cell = el("div");
      cell.append(el("small",label),el("strong",value),el("small",note));
      values.append(cell);
    }
    row.append(values);
    if (stats.budget_curve.length) row.append(budgetChart(stats.budget_curve,metric));
    host.append(row);
  }
  host.append(el("small","按本次作答记录回放各时间档的得分，未重新请求模型。时间档等距展示，分母为所选全部题目。修订收益为正常终答相对首次有效暂存的得分变化。"));
}

function budgetChart(points,metric) {
  const chart = el("div",null,"cp-chart");
  const plot = el("div",null,"cp-plot");
  const key = el("div",null,"cp-labels");
  const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("viewBox","0 0 100 100");
  svg.setAttribute("aria-hidden","true");
  svg.setAttribute("preserveAspectRatio","none");
  const line = document.createElementNS(svg.namespaceURI,"polyline");
  const path = [];
  points.forEach((p,i)=>{
    const x = 100*(i+0.5)/points.length;
    const y = 100*(1-p.accuracy);
    path.push(x+","+y);
    const dot = el("i");
    dot.style.left = x+"%";
    dot.style.top = y+"%";
    plot.append(dot);
    const tick = el("div");
    tick.append(el("small",p.seconds+" s"),el("b",pct(p.accuracy)),el("small",p.answered+" 题"));
    key.append(tick);
  });
  line.setAttribute("points",path.join(" "));
  line.setAttribute("vector-effect","non-scaling-stroke");
  svg.append(line);
  plot.prepend(svg);
  chart.append(el("small","按时限回放 · "+metric+"（0–100%）与有效作答数"),plot,key);
  return chart;
}
