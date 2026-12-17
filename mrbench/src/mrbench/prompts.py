"""These prompts are the complete model-facing instructions for each panel type."""

MATCH = {
    "choice": "上方是参考物体 TARGET。下方 A、B、C、D 中恰有一个与它完全相同，只做了三维旋转。镜像翻转不算相同。请在最后一行用 ANSWER: X 作答，X 为一个选项字母。",
    "multiple": "上方是参考物体 TARGET。请在 A、B、C、D 中找出所有仅经三维旋转后与它完全相同的物体，镜像翻转不算相同。答案可能有一个或多个。请在最后一行给出所有选项字母，以英文逗号分隔，格式如 ANSWER: A,C。",
    "binary": "左图 A 与右图 B 的积木能否仅通过三维旋转完全重合？镜像翻转不算相同。请在最后一行用 ANSWER: YES 或 ANSWER: NO 作答。",
}

VIEW = {
    "single": "图中是一件三维积木。",
    "dual": "两图是同一件积木。第二个相机在第一个相机的右侧，两者相差 90°，画面上方一致。",
    "triple": "三图是同一件积木。第二个相机在第一个相机的右侧，第三个在其上方，分别相差 90°。",
}
RECONSTRUCT = """请用 VoxLang 重建所有单位方块的三维位置。整体平移和旋转不限，必须保持手性，镜像不等价。
仅输出一个完整程序，纯文本或单个 voxlang 代码块。每行一条指令。
第一行 START 在原点放置一块。使用固定的右手坐标系，R/L 表示右/左（±X），U/D 表示上/下（±Y），F/B 表示前/后（±Z，前为朝向观察者）。
方向后写空格和正整数，表示依次新加的方块数，不重复计算拐角，不能重叠。MARK p1 标记当前位置，GOTO p1 回到已标记位置，不增加方块。
例如总共四块的折线可以写成
START
R 2
U 1"""


def prompt(task, kind):
    return MATCH[kind] if task == "match" else VIEW[kind] + RECONSTRUCT
