"use strict";
const $ = id => document.getElementById(id);
const {name: bankName, key, items} = JSON.parse($("bank").textContent);
const taskNames = {match: "心理旋转", reconstruct: "结构重建", diagnostic:"空间诊断"};
const typeNames = {
  choice: "单选", binary: "判断", multiple: "多选",
  single: "单视图", dual: "双视图", triple: "三视图", reconstruct:"重建"
};
const levelNames = {easy: "简单", medium: "中等", hard: "困难", expert: "专家"};
const kindNames = {
  correct: "相同", mirror: "镜像", endpoint: "末端", bend: "转折",
  length: "段长", branch: "分叉", similar: "近似", edit:"单块改动", mirror_edit:"改动后镜像"
};
const pct = x => (100 * x).toFixed(1) + "%";
const focusItem = () => rows[index];
let rows = [], index = 0;
$("dataset").textContent = bankName;
document.title = bankName + " · mrbench 题库预览";

// Store only flagged IDs and notes. Some browsers deny localStorage on file://.
const storageKey = "mrbench:flags:" + key;
const marks = new Map();
function temporaryOnly() {
  $("storage").textContent = "浏览器未允许本地保存，请在关闭页面前导出疑题。";
}
try {
  for (const [id, note] of JSON.parse(localStorage.getItem(storageKey) || "[]")) {
    marks.set(id, note);
  }
} catch { temporaryOnly(); }

function updateFlags() {
  $("download").disabled = !marks.size;
  $("totalMarks").textContent = marks.size;
  const id = focusItem()?.id;
  const flagged = marks.has(id);
  $("mark").setAttribute("aria-pressed", flagged);
  $("mark").querySelector("span").textContent = flagged ? "已标记" : "标记疑题";
  $("note").hidden = !flagged;
  $("note").value = marks.get(id) || "";
}
function persist() {
  try { localStorage.setItem(storageKey, JSON.stringify([...marks])); }
  catch { temporaryOnly(); }
}
$("mark").onclick = () => {
  const id = focusItem().id;
  if (marks.has(id)) marks.delete(id);
  else marks.set(id, "");
  persist();
  if ($("flagged").checked) filter(index);
  else updateFlags();
};
$("note").oninput = () => {
  marks.set(focusItem().id, $("note").value);
  persist();
};
$("download").onclick = () => {
  const flagged = items.filter(item => marks.has(item.id)).map(({id, shape_id, task, type}) =>
    JSON.stringify({dataset: bankName, id, shape_id, task, type, note: marks.get(id)}));
  const url = URL.createObjectURL(new Blob([flagged.join("\n") + "\n"], {type: "application/x-ndjson"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = bankName + "-flags.jsonl";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

function fillSelect(id, field, names) {
  for (const [value, label] of Object.entries(names)) {
    if (items.some(item => item[field] === value)) $(id).add(new Option(label, value));
  }
}
fillSelect("task", "task", taskNames);
fillSelect("kind", "type", typeNames);
fillSelect("difficulty", "difficulty", levelNames);
if (items[0].task === "diagnostic") {
  $("task").hidden=true;
  for (const [id,field,names] of diagFilters) {
    $(id).hidden=false;
    fillSelect(id,field,names);
  }
}
for (const n of [...new Set(items.map(row => row.cube_count))].sort((a, b) => a - b)) {
  $("cubes").add(new Option(n + " 块", n));
}
function filter(position = 0) {
  const query = $("query").value.toLowerCase().trim();
  rows = items.filter(item =>
    diagFilters.every(([id,field]) => !$(id).value || item[field] === $(id).value) &&
    (!$("task").value || item.task === $("task").value) &&
    (!$("kind").value || item.type === $("kind").value) &&
    (!$("difficulty").value || item.difficulty === $("difficulty").value) &&
    (!$("cubes").value || item.cube_count === Number($("cubes").value)) &&
    (!$("flagged").checked || marks.has(item.id)) &&
    (item.id + " " + item.shape_id).toLowerCase().includes(query));
  $("count").textContent = "筛选 " + rows.length + " / " + items.length + " 题";
  $("empty").hidden = !!rows.length;
  $("viewer").hidden = !rows.length;
  show(Math.max(0, Math.min(position, rows.length - 1)));
}
$("filters").onsubmit = event => event.preventDefault();
$("filters").oninput = () => filter();
$("clear").onclick = () => { $("filters").reset(); filter(); };
$("back").onclick = () => show(index - 1);
$("forward").onclick = () => show(index + 1);
$("random").onclick = () => show((index + 1 + Math.floor(Math.random() * (rows.length - 1))) % rows.length);
window.addEventListener("keydown", event => {
  if ($("enlarged").open || !rows.length || event.altKey || event.ctrlKey || event.metaKey ||
      event.target.matches("input, textarea, select, canvas")) return;
  if (event.key === "ArrowLeft") $("back").click();
  if (event.key === "ArrowRight") $("forward").click();
});

function show(n) {
  index = n;
  updateFlags();
  const item = focusItem();
  if (!item) return;
  reveal(false);
  $("heading").textContent = taskNames[item.task] + " · " + typeNames[item.type];
  if (item.task==="diagnostic") {
    $("heading").textContent=abilities[item.ability]+" · "+variants[item.variant];
    const strip=$("versions");
    strip.hidden=false;
    strip.replaceChildren();
    for(const peer of items.filter(r=>r.group_id===item.group_id && r.variant===item.variant)) {
      const b=document.createElement("button");
      b.textContent=modalities[peer.modality];
      b.setAttribute("aria-pressed",peer===item);
      b.onclick=()=>{
        if (!rows.includes(peer)) {
          $("modality").value=peer.modality;
          $("query").value="";
          $("flagged").checked=false;
          filter();
        }
        show(rows.indexOf(peer));
      };
      strip.append(b);
    }
    const note=document.createElement("small");
    note.textContent=item.modality==="png" ? "模型接收题图和提示词" : "模型仅接收文本，题图供审阅";
    strip.append(note);
    $("prompt").classList.toggle("source",item.modality!=="png");
  }
  $("level").textContent = levelNames[item.difficulty] || item.difficulty;
  $("position").textContent = (index + 1) + " / " + rows.length;
  $("back").disabled = index === 0;
  $("forward").disabled = index === rows.length - 1;
  $("random").disabled = rows.length < 2;
  for (const [id, value] of [["itemId", item.id], ["shapeId", item.shape_id]]) {
    $(id).textContent = value;
    $(id).title = value;
  }
  $("prompt").textContent = item.prompt;
  $("prompt").scrollTop = 0;
  showPicture();
}
const wideScreen = window.matchMedia("(min-width: 660px)");
let sideBySide = wideScreen.matches;
function originalPicture(item) {
  const image = new Image();
  image.alt = "题图 " + item.id;
  image.src = item.images[0];
  return image;
}
function showPicture() {
  const item = focusItem();
  if (!item) return;
  const dual = item.ability==="discrimination";
  $("layout").hidden = !item.panels && !dual;
  $("layout").textContent = sideBySide ? "查看原图" : "并排查看";
  if (dual && sideBySide) {
    const grid=document.createElement("div");
    grid.className="dual-grid";
    for (const [i,title] of ["TARGET","A","B","C","D"].entries()) {
      const image=originalPicture(item);
      image.alt=title;
      image.style.objectPosition="50% "+i*25+"%";
      image.onload=()=>{image.style.aspectRatio=image.naturalWidth+" / "+image.naturalHeight/5;};
      grid.append(image);
    }
    $("picture").replaceChildren(grid);
    return;
  }
  if (!item.panels || !sideBySide) {
    $("picture").replaceChildren(originalPicture(item));
    return;
  }
  const group = document.createElement("div");
  group.className = "comparison";
  for (const [label, width, x, y] of item.panels) {
    const tile = document.createElement("div");
    const crop = document.createElement("div");
    const caption = document.createElement("span");
    tile.className = "tile";
    crop.className = "crop";
    caption.textContent = label;
    const image = originalPicture(item);
    image.alt = label;
    image.style.width = width * 100 + "%";
    image.style.left = -x * 100 + "%";
    image.style.top = -y * 100 + "%";
    crop.append(image);
    tile.append(crop, caption);
    group.append(tile);
  }
  $("picture").replaceChildren(group);
}
$("layout").onclick = () => { sideBySide = !sideBySide; showPicture(); };
wideScreen.onchange = e => { sideBySide = e.matches; showPicture(); };
$("picture").onclick = () => $("zoom").click();
$("zoom").onclick = () => {
  $("full").replaceChildren(originalPicture(focusItem()));
  $("enlarged").showModal();
  $("enlarged").scrollTop = 0;
};
$("closeZoom").onclick = () => $("enlarged").close();
$("enlarged").onclick = event => {
  if (event.target === $("enlarged")) $("enlarged").close();
};

function showMeasurements(item) {
  const table = document.createElement("table");
  const add = (values, correct = false) => {
    const row = table.insertRow();
    if (correct) row.className = "correct";
    for (const value of values) row.insertCell().textContent = value;
  };
  const caption = document.createElement("p");
  let columns;
  if (item.task === "diagnostic") {
    caption.textContent = "基准结构的旋转相似度 "+pct(item.symmetry)+" · 镜像相似度 "+pct(item.mirror_similarity)+" · 单块编辑 IoU "+pct(item.edit_iou);
    if (item.ability!=="discrimination") {
      $("measurements").replaceChildren(caption);
      return;
    }
    columns=["选项","与当前目标的关系"];
    item.options.forEach(op => add([op.label,kindNames[op.kind]],op.kind==="correct"));
  } else if (item.task === "match") {
    columns = ["选项", "类型", "实际角度", "IoU", "最低可见率"];
    item.options.forEach((op, i) => add([
      op.label, kindNames[op.kind] || op.kind, op.actual_angle.toFixed(1) + "°",
      pct(op.iou), pct(item.visibility[i + 1])
    ], op.kind === "correct"));
    caption.textContent = "设定角度 " + item.angle + "° · 目标最低可见率 " + pct(item.visibility[0]);
  } else {
    columns = ["视图", "最低可见率"];
    item.visibility.forEach((visibility, i) => add(["视图 " + (i + 1), pct(visibility)]));
    caption.textContent = "联合覆盖率 " + pct(item.coverage) + "，按每块在各视图中的最高可见率取最小值。";
  }
  const head = table.createTHead().insertRow();
  for (const label of columns) {
    const th = document.createElement("th");
    th.textContent = label;
    head.append(th);
  }
  $("measurements").replaceChildren(table, caption);
}
function reveal(visible) {
  const item = focusItem();
  $("solution").hidden = !visible;
  $("reveal").setAttribute("aria-expanded", visible);
  $("reveal").querySelector("span").textContent = visible ? "隐藏答案" : "显示答案";
  $("instruction").open = !visible;
  if (!visible) return;
  $("answer").textContent = item.answer?.length ? "正确答案  " + item.answer.join("、") : "参考答案";
  $("features").textContent = [item.cube_count + " 块", item.segment_count + " 段", item.branch_count + " 个分叉"].join(" · ");
  $("reference").open = item.task === "reconstruct" || item.type==="reconstruct";
  $("dsl").textContent = item.dsl;
  showMeasurements(item);
  resetPose();
}
$("reveal").onclick = () => reveal($("solution").hidden);

// The first frame matches the primary view. Rotate the full 3D basis in screen
// space and re-project each visible cube face on every drag, without WebGL.
const canvas = $("model");
const ctx = canvas.getContext("2d");
let basis, drag;
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
function draw() {
  if ($("solution").hidden || $("viewer").hidden || !basis) return;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  ctx.setTransform(ratio, 0, 0, ratio, width / 2, height / 2);
  const points = focusItem().points;
  const center = [0, 1, 2].map(i => points.reduce((s, p) => s + p[i], 0) / points.length);
  const cubes = points.map(p => p.map((v, i) => v - center[i]));
  const radius = Math.max(...cubes.map(p => Math.hypot(...p))) + .9;
  const halfFov = 14 * Math.PI / 180;
  const distance = radius * 1.18 / Math.sin(halfFov);
  const focal = Math.min(width, height) / (2 * Math.tan(halfFov));
  const camera = basis[2].map(v => v * distance);
  const order = p => p.reduce((s, x, i) => s + Math.abs(x - camera[i]), 0);
  cubes.sort((a, b) => order(b) - order(a));
  ctx.strokeStyle = "#124840";
  ctx.lineJoin = "round";
  for (const p of cubes) {
    for (let axis = 0; axis < 3; axis++) {
      const delta = camera[axis] - p[axis];
      if (Math.abs(delta) < .5) continue;
      const sign = Math.sign(delta);
      const light = sign * (.25 * basis[0][axis] + .65 * basis[1][axis] + .45 * basis[2][axis]);
      ctx.fillStyle = "hsl(167 42% " + (60 + 28 * light) + "%)";
      ctx.beginPath();
      for (const [a, b] of [[-1,-1], [-1,1], [1,1], [1,-1]]) {
        const v = p.slice();
        v[axis] += .495 * sign;
        v[(axis + 1) % 3] += .495 * a;
        v[(axis + 2) % 3] += .495 * b;
        const scale = focal / (distance - dot(basis[2], v));
        ctx.lineTo(dot(basis[0], v) * scale, -dot(basis[1], v) * scale);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }
}
function resetPose() {
  basis = focusItem().frame.map(row => row.slice());
  draw();
}
function rotate(dx, dy) {
  for (const [axis, angle] of [[0, dx / 100], [1, -dy / 100]]) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const x = basis[axis], z = basis[2];
    basis[axis] = x.map((v, i) => c * v + s * z[i]);
    basis[2] = z.map((v, i) => c * v - s * x[i]);
  }
  draw();
}
$("resetPose").onclick = resetPose;
new ResizeObserver(draw).observe(canvas);
canvas.onpointerdown = e => {
  canvas.setPointerCapture(e.pointerId);
  drag = e;
};
canvas.onlostpointercapture = () => { drag = null; };
canvas.onpointermove = e => {
  if (!drag || drag.pointerId !== e.pointerId) return;
  rotate(e.clientX - drag.clientX, e.clientY - drag.clientY);
  drag = e;
};
canvas.onkeydown = e => {
  const step = {ArrowUp: [0, -15], ArrowDown: [0, 15], ArrowLeft: [-15, 0], ArrowRight: [15, 0]}[e.key];
  if (step) { e.preventDefault(); rotate(...step); }
};
filter();
