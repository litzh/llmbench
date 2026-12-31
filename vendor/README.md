# Rotation 源码依赖

LLMBench 使用 Rotation 结构题接口。本地开发分支的提交尚未发布到远端，随仓库提供压缩源码，便于单独检出、安装和构建。归档不含 node_modules 或编译产物。npm 使用 package-lock.json 的完整性校验，安装后由 tools/build-rotation.mjs 调用包内编译器入口。

当前快照来自 Rotation 提交 `15edb0e4206962e3b20d9cbe07c58d0fd4093916`。在该仓库执行下列命令可复现。

```sh
git archive --format=tar.gz --prefix=rotation/ -o rotation-15edb0e42069.tar.gz 15edb0e4206962e3b20d9cbe07c58d0fd4093916
```

远端提供这一版后，可将根 package.json 中的 rotation 切回固定提交地址，重建锁文件，并执行 `npm run test:rotation` 和 `npm run data` 验证历史摘要一致。
