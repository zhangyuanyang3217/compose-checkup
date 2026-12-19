# 🩺 compose-checkup

[![npm version](https://img.shields.io/npm/v/compose-checkup.svg)](https://www.npmjs.com/package/compose-checkup)
[![CI](https://github.com/zhangyuanyang3217/compose-checkup/actions/workflows/ci.yml/badge.svg)](https://github.com/zhangyuanyang3217/compose-checkup/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**给你的 Docker Compose 文件做个体检。** 它读取 `compose.yaml` + `.env`，
用人话告诉你哪里会出问题、怎么修——在你运行 `docker compose up` 之前。

[English README](README.md)

为自托管 / NAS / homelab 场景而做：这类场景最常见的翻车不是安全审计问题，
而是「为什么起不来」和「我的数据去哪了」。

- **只读。** 绝不修改你的文件，不连接 Docker，不联网。
- **双语。** 中英文报告（`--lang zh`），自动跟随系统语言。
- **适合 CI。** `--json` 输出 + 明确的退出码。
- **零配置。** 一条命令，不需要配置文件。
- **可复制的修复片段。** `--fix-suggestions` 在报告末尾附上可直接粘贴的 YAML/shell 片段（依然只读）。

## 快速开始

```bash
# 在放 compose.yaml 的目录里
npx compose-checkup

# 或者指定路径
npx compose-checkup ~/homelab/immich
npx compose-checkup docker-compose.yml --lang zh
```

需要 Node.js 18+。检查前会解析 `include:` 和 `extends:`，继承来的服务也会一起检查。

## 输出长这样

```text
🩺 compose-checkup — Docker Compose 体检
正在检查 examples/bad/compose.yaml

✖ 错误  Compose 文件里用了变量 ${DB_PASSWORD}，但 .env 里没定义、也没有默认值——它会悄悄变成空字符串。
   修复: 在 .env 里加上 DB_PASSWORD，或给默认值，如 ${DB_PASSWORD:-fallback}。

✖ 错误  宿主机端口 8080/tcp 同时被 "web" 和 "api" 占用——后启动的会报 "port is already allocated" 而起不来。
   修复: 改掉其中一个，比如把 "8080:3000" 改成 "8081:3000"。

✖ 错误  服务 "web" 挂载了 "./missing-data"，但这台机器上不存在这个路径。Docker 会悄悄把它建成一个 root 拥有的空文件夹——应用会以无数据状态启动，还可能因权限报错。
   修复: 先建好文件夹（mkdir -p ./missing-data），或者检查路径是不是写错了/从别的机器拷过来的。

⚠ 警告  服务 "api" 把 "/data" 挂成了匿名卷。数据在一个随机名字的 Docker 卷里，容易找不到、难备份。
   修复: 给它起个名字：在顶层 "volumes:" 里声明，挂载 "名字:/data"；或绑定挂载一个你自己管的文件夹。

共 4 个服务：5 个错误，12 个警告，1 条提示
```

可以拿自带示例试：`npx compose-checkup examples/bad --lang zh` 和
`npx compose-checkup examples/good --lang zh`。

## 检查什么

| 级别 | 检查项 |
| --- | --- |
| ✖ 错误 | YAML 语法错误（带行列号）、宿主端口冲突（含端口范围）、挂载路径不存在、env_file 缺失、`${VAR}` 用了但 .env 没定义、必填 `${VAR:?...}` 缺失/为空、depends_on 不存在的服务、等 healthy 但对方没有能工作的 healthcheck、container_name 重复、服务没有 image/build、include/extends 目标缺失或循环、未声明的 secrets/configs/networks、secret/config 文件不存在、本地 build 目录不存在 |
| ⚠ 警告 | latest 或无标签镜像、没有重启策略（重启后回不来）、匿名卷、.env 空值、透传变量未定义、privileged 特权、挂载 Docker socket、挂载根目录 /、SYS_ADMIN/ALL 能力、network_mode: host、healthcheck 没有 test、healthcheck 时长写法不合法、healthcheck timeout 不比 interval 短 |
| ℹ 提示 | 被依赖的服务没有 healthcheck、命名卷未在顶层声明、数据绑定挂载记得纳入备份、只在某个 profile 下运行的服务 |

## 选项

```text
用法：compose-checkup [路径] [选项]

  路径              Compose 文件，或包含它的目录（默认：当前目录）

选项：
  --json            输出机器可读的 JSON（适合 CI）
  --lang <en|zh>    报告语言（默认：跟随系统语言）
  --env-file <路径> 要读取的 .env 文件（默认：Compose 文件旁边的 .env）
  --no-fs-check     不检查挂载路径在这台机器上是否存在（适合 CI）
  --strict          有警告也返回非零退出码
  --fix-suggestions 在报告末尾附上可复制的修复片段
  --no-color        关闭彩色输出
  -h, --help        显示帮助
  -v, --version     显示版本
```

退出码：`0` 无错误 · `1` 有错误（--strict 时含警告）· `2` 无法运行。

### 在 CI 里用（GitHub Actions）

```yaml
- uses: actions/setup-node@v4
  with:
    node-version: 22
- run: npx compose-checkup --no-fs-check --json
```

CI 里记得加 `--no-fs-check`：runner 上没有你 NAS 的 `/volume1/docker/...`
路径，路径存在性检查在那里只会误报。在 NAS 本机上跑时则不要加，那里路径是真的。

## 为什么不用 `docker compose config` 就够了？

`docker compose config` 校验 schema、解析变量替换——它依然值得跑。
compose-checkup 查的是它上面那一层：YAML 合法、Compose 合法，但凌晨两点
会坑你的东西（端口被占、密码是空的、数据在匿名卷里、重启后容器不回来……）。

## 参与贡献

见 [CONTRIBUTING.md](CONTRIBUTING.md)。欢迎 issue 和 PR，尤其是：

- **新规则**：你亲身踩过的坑（附一个能触发的最小 Compose 片段）。
- **误报**：如果某个检查对实际没问题的配置报错了，那就是 bug，请附片段反馈。
- **翻译**：文案都在 `src/i18n.js`，加一种语言就是加一份目录。

本地开发：

```bash
npm install
npm test
node bin/compose-checkup.js examples/bad --lang zh
```

## 许可证

[MIT](LICENSE)
