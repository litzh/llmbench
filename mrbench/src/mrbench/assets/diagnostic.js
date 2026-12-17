"use strict";
const modalities = {png:"PNG",svg:"SVG 源码",voxlang:"VoxLang",coordinates:"三维坐标"};
const abilities = {
  color:"颜色识别",count:"方块计数",adjacency:"面邻接",distance:"最短路径",topology:"拐点计数",
  direction:"方向关系",rotation:"旋转判断",chirality:"镜像辨别",discrimination:"近似辨别",reconstruct:"结构重建"
};
const variants = {base:"基准",permute1:"换序 1",permute2:"换序 2",permute3:"换序 3",
  mirror:"镜像目标",edit:"单块改动",mirror_edit:"改动后镜像",view:"新视角",path:"绝对路径",relative:"相对路径"};
const diagFilters = [["modality","modality",modalities],["ability","ability",abilities],["variant","variant",variants]];
