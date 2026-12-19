// Message catalog. Every finding carries a rule id + params; the text lives
// here so the same analysis can be rendered in English or Chinese.

export const messages = {
  en: {
    // report chrome
    title: "compose-checkup — Docker Compose health check",
    checking: "Checking {file}",
    summary: "{errors} error(s), {warnings} warning(s), {infos} tip(s) across {services} service(s)",
    allGood: "No problems found. This stack looks healthy. 🎉",
    fixLabel: "Fix",
    fixSuggestionsTitle: "Copy-paste fix snippets (review before applying — nothing was changed):",
    severity: { error: "ERROR", warning: "WARN", info: "TIP" },
    fileNotFound:
      "No Compose file found in {dir}. Looked for compose.yaml, compose.yml, docker-compose.yaml, docker-compose.yml.",
    usage: `Usage: compose-checkup [path] [options]

  path              Compose file, or a directory containing one (default: current directory)

Options:
  --json            Machine-readable JSON output (for CI)
  --lang <en|zh>    Report language (default: system language)
  --env-file <path> .env file to read (default: .env next to the Compose file)
  --no-fs-check     Skip checking whether bind-mount paths exist on this machine
                    (useful in CI, where your NAS paths don't exist)
  --strict          Exit non-zero on warnings too, not just errors
  --fix-suggestions Append copy-paste fix snippets for findings that have one
  --no-color        Disable colored output
  -h, --help        Show this help
  -v, --version     Show version

Exit codes: 0 = no errors, 1 = errors found (or warnings with --strict), 2 = could not run.
Read-only: compose-checkup never modifies your files.`,

    // findings: [title, fix]
    rules: {
      "yaml-error": [
        "YAML syntax error at line {line}, column {column}: {detail}",
        "Fix the indentation/structure at that spot. YAML is picky about spaces — never use tabs.",
      ],
      "no-services": [
        "No services defined. A Compose file needs a top-level \"services:\" section.",
        "Add at least one service under \"services:\".",
      ],
      "service-not-map": [
        "Service \"{service}\" is not a mapping of options.",
        "Write it as \"{service}:\" followed by indented keys like image:, ports:, volumes:.",
      ],
      "no-image-or-build": [
        "Service \"{service}\" has neither \"image:\" nor \"build:\", so Compose doesn't know what to run.",
        "Add an image (e.g. image: nginx:1.27) or a build: section.",
      ],
      "port-conflict": [
        "Host port {portLabel}/{protocol} is published by both \"{service}\" and \"{other}\" — the second one will fail to start with \"port is already allocated\".",
        "Change one of them, e.g. \"{suggestion}:{containerPort}\" instead of \"{port}:{containerPort}\".",
      ],
      "port-invalid": [
        "Service \"{service}\" has a port mapping I can't understand: \"{value}\".",
        "Use the form \"HOST:CONTAINER\", e.g. \"8080:80\", optionally with /udp.",
      ],
      "bind-mount-missing": [
        "Service \"{service}\" mounts \"{path}\", which does not exist on this machine. Docker will silently create it as an empty folder owned by root — your app then starts with no data and may fail on permissions.",
        "Create the folder first (mkdir -p {path}), or fix the path if it's a typo / leftover from another machine.",
      ],
      "env-file-missing": [
        "Service \"{service}\" loads env_file \"{path}\", which does not exist — Compose will refuse to start.",
        "Create the file, or remove the env_file entry. Tip: commit a .env.example so future-you knows what belongs in it.",
      ],
      "env-undefined": [
        "Variable ${{name}} is used in the Compose file but is not defined in .env and has no default — it will silently become an empty string.",
        "Add {name} to your .env, or give it a default like {example}.",
      ],
      "env-required-missing": [
        "Variable ${{name}} is marked required ({example}) but is missing or empty in .env — Compose will abort with an error.",
        "Set {name} in your .env file.",
      ],
      "env-empty": [
        "Variable {name} is defined in .env but empty. Apps often crash or fall back to insecure defaults with an empty value.",
        "Give {name} a real value in .env, or remove it if it isn't needed.",
      ],
      "env-passthrough-undefined": [
        "Service \"{service}\" passes through environment variable {name} (no value in the Compose file), but {name} is not in .env — the container will get it unset/empty.",
        "Add {name} to .env, or write the value directly in the Compose file.",
      ],
      "image-latest": [
        "Service \"{service}\" uses \"{image}\" — the \"latest\" tag. An update can change the app under you overnight, and rolling back is guesswork.",
        "Pin a version, e.g. {example}. You can still upgrade deliberately when you choose.",
      ],
      "image-no-tag": [
        "Service \"{service}\" uses image \"{image}\" with no tag, which means \"latest\" — updates arrive unannounced and can't be rolled back reliably.",
        "Pin a version, e.g. {example}.",
      ],
      "anonymous-volume": [
        "Service \"{service}\" mounts \"{target}\" as an anonymous volume. Its data lives in a random-named Docker volume that's easy to lose track of and hard to back up.",
        "Give it a name: add a top-level \"volumes:\" entry and mount \"name:{target}\", or bind-mount a folder you control.",
      ],
      "volume-not-declared": [
        "Service \"{service}\" uses named volume \"{name}\", which is not declared in the top-level \"volumes:\" section. Compose will create it, but declaring it makes backups and cleanup much clearer.",
        "Add \"{name}:\" under the top-level \"volumes:\" key.",
      ],
      "bind-mount-backup": [
        "Service \"{service}\" stores data in the bind mount \"{path}\". That's fine — just make sure this folder is included in your backups, because Docker won't back it up for you.",
        "Add {path} to your backup job (restic, borg, NAS snapshot, …) and test a restore once.",
      ],
      "no-restart": [
        "Service \"{service}\" has no restart policy, so it won't come back after a reboot or a crash.",
        "Add \"restart: unless-stopped\" (the usual homelab choice).",
      ],
      "restart-no": [
        "Service \"{service}\" has restart: \"no\", so it won't come back after a reboot or a crash.",
        "Use \"restart: unless-stopped\" unless this is a one-shot job.",
      ],
      "privileged": [
        "Service \"{service}\" runs privileged — it effectively has root access to the whole host. Most apps don't need this.",
        "Remove \"privileged: true\" and add only the specific cap_add / devices the app actually needs.",
      ],
      "docker-sock": [
        "Service \"{service}\" mounts the Docker socket ({path}). Anything that can talk to that socket can control every container on the host — treat it as root access.",
        "Keep it only if the app truly manages containers (Portainer, Watchtower…), and consider a socket proxy with limited permissions.",
      ],
      "root-mount": [
        "Service \"{service}\" mounts the host root filesystem \"/\" into the container. A bug or compromise in this app can read or change anything on the machine.",
        "Mount only the specific folders the app needs.",
      ],
      "dangerous-cap": [
        "Service \"{service}\" adds capability {cap}, which largely removes container isolation.",
        "Drop it unless the app's docs explicitly require it.",
      ],
      "host-network": [
        "Service \"{service}\" uses network_mode: host — it shares the host's network, so published ports are ignored and it can reach everything on your LAN/localhost.",
        "Use the default bridge network and publish only the ports you need, unless the app requires host networking (e.g. some discovery/mDNS apps).",
      ],
      "healthcheck-missing": [
        "Service \"{service}\" has no healthcheck, but other services depend on it — they may start before it's actually ready and crash-loop.",
        "Add a healthcheck (test/interval/timeout/retries) and use depends_on with condition: service_healthy.",
      ],
      "depends-healthy-no-healthcheck": [
        "Service \"{service}\" waits for \"{other}\" to be healthy (condition: service_healthy), but \"{other}\" defines no healthcheck — \"{service}\" will never start.",
        "Add a healthcheck to \"{other}\", or change the condition to service_started.",
      ],
      "depends-missing": [
        "Service \"{service}\" depends_on \"{other}\", but there is no service named \"{other}\" — Compose will refuse to start.",
        "Fix the name, or add the missing service.",
      ],
      "container-name-duplicate": [
        "Services \"{service}\" and \"{other}\" both set container_name: \"{name}\" — the second one will fail to start.",
        "Give each service a unique container_name, or drop container_name and let Compose name them.",
      ],

      "include-file-missing": [
        "The Compose file includes \"{path}\", which could not be read — services defined there are invisible to Compose (and to this check).",
        "Check the include path is correct relative to this file, or remove the include.",
      ],
      "include-not-loaded": [
        "The Compose file includes \"{path}\", which was not loaded for this check, so services from it were not checked.",
        "Run compose-checkup from a checkout that contains the included file.",
      ],
      "include-cycle": [
        "The include of \"{path}\" forms a cycle — Compose will refuse to load it.",
        "Remove the circular include.",
      ],
      "extends-missing": [
        "Service \"{service}\" extends \"{other}\", but no such service exists — Compose will refuse to start.",
        "Fix the extends service name/file, or define the base service.",
      ],
      "extends-cycle": [
        "Service \"{service}\" extends \"{other}\" in a cycle — Compose will refuse to load it.",
        "Break the extends cycle.",
      ],
      "secret-undefined": [
        "Service \"{service}\" uses secret \"{name}\", which is not declared in the top-level \"secrets:\" section — Compose will refuse to start.",
        "Declare \"{name}\" under top-level \"secrets:\" (with a file: or external: true).",
        "secrets:\n  {name}:\n    file: ./secrets/{name}.txt",
      ],
      "config-undefined": [
        "Service \"{service}\" uses config \"{name}\", which is not declared in the top-level \"configs:\" section — Compose will refuse to start.",
        "Declare \"{name}\" under top-level \"configs:\" (with a file: or external: true).",
        "configs:\n  {name}:\n    file: ./configs/{name}",
      ],
      "secret-file-missing": [
        "Secret \"{name}\" points at file \"{path}\", which does not exist — Compose will refuse to start.",
        "Create the secret file (and keep it out of git), or fix the path.",
      ],
      "config-file-missing": [
        "Config \"{name}\" points at file \"{path}\", which does not exist — Compose will refuse to start.",
        "Create the config file, or fix the path.",
      ],
      "network-undefined": [
        "Service \"{service}\" joins network \"{name}\", which is not declared in the top-level \"networks:\" section — Compose will refuse to start.",
        "Declare \"{name}\" under top-level \"networks:\", or remove it from the service.",
        "networks:\n  {name}:",
      ],
      "build-context-missing": [
        "Service \"{service}\" builds from \"{path}\", which does not exist on this machine — the build will fail before it starts.",
        "Create the build context folder (with its Dockerfile), or fix the path.",
      ],
      "healthcheck-no-test": [
        "Service \"{service}\" defines a healthcheck with no test command, so it can never report healthy — anything waiting on service_healthy will hang.",
        "Add a test, e.g. test: [\"CMD\", \"wget\", \"-qO-\", \"http://localhost/\"], or remove the healthcheck.",
        "    healthcheck:\n      test: [\"CMD\", \"wget\", \"-qO-\", \"http://localhost/\"]\n      interval: 30s\n      timeout: 5s\n      retries: 3",
      ],
      "healthcheck-bad-duration": [
        "Service \"{service}\" healthcheck {field} is \"{value}\", which is not a valid duration — Compose will reject it.",
        "Use a duration like 30s, 1m30s or 500ms.",
      ],
      "healthcheck-timeout-ge-interval": [
        "Service \"{service}\" healthcheck timeout ({timeout}) is not shorter than its interval ({interval}) — checks will pile up and the service may flap between healthy and unhealthy.",
        "Make timeout comfortably shorter than interval, e.g. interval: 30s with timeout: 5s.",
      ],
      "profile-only": [
        "Service \"{service}\" only runs with profile(s) {profiles} — a plain \"docker compose up\" will not start it.",
        "Start it with: docker compose --profile {profiles} up, or remove profiles: if it should always run.",
        "docker compose --profile {profiles} up -d {service}",
      ],
    },
  },

  zh: {
    title: "compose-checkup — Docker Compose 体检",
    checking: "正在检查 {file}",
    summary: "共 {services} 个服务：{errors} 个错误，{warnings} 个警告，{infos} 条提示",
    allGood: "没发现问题，这套配置看起来很健康。🎉",
    fixLabel: "修复",
    fixSuggestionsTitle: "可复制的修复片段（应用前请检查——工具没有改动任何文件）：",
    severity: { error: "错误", warning: "警告", info: "提示" },
    fileNotFound:
      "在 {dir} 里没找到 Compose 文件（找了 compose.yaml、compose.yml、docker-compose.yaml、docker-compose.yml）。",
    usage: `用法：compose-checkup [路径] [选项]

  路径              Compose 文件，或包含它的目录（默认：当前目录）

选项：
  --json            输出机器可读的 JSON（适合 CI）
  --lang <en|zh>    报告语言（默认：跟随系统语言）
  --env-file <路径> 要读取的 .env 文件（默认：Compose 文件旁边的 .env）
  --no-fs-check     不检查挂载路径在这台机器上是否存在
                    （适合 CI，那里没有你 NAS 上的路径）
  --strict          有警告也返回非零退出码（默认只有错误才非零）
  --fix-suggestions 在报告末尾附上可复制的修复片段
  --no-color        关闭彩色输出
  -h, --help        显示帮助
  -v, --version     显示版本

退出码：0 = 无错误，1 = 有错误（--strict 时含警告），2 = 无法运行。
只读工具：compose-checkup 绝不修改你的文件。`,

    rules: {
      "yaml-error": [
        "YAML 语法错误：第 {line} 行第 {column} 列：{detail}",
        "修正该处的缩进/结构。YAML 对空格很挑剔，千万别用 Tab。",
      ],
      "no-services": [
        "没有定义任何服务。Compose 文件需要顶层的 \"services:\" 部分。",
        "在 \"services:\" 下面至少加一个服务。",
      ],
      "service-not-map": [
        "服务 \"{service}\" 不是一组配置项。",
        "写成 \"{service}:\"，下面缩进写 image:、ports:、volumes: 等键。",
      ],
      "no-image-or-build": [
        "服务 \"{service}\" 既没有 \"image:\" 也没有 \"build:\"，Compose 不知道该运行什么。",
        "加一个镜像（如 image: nginx:1.27）或 build: 部分。",
      ],
      "port-conflict": [
        "宿主机端口 {portLabel}/{protocol} 同时被 \"{service}\" 和 \"{other}\" 占用——后启动的会报 \"port is already allocated\" 而起不来。",
        "改掉其中一个，比如把 \"{port}:{containerPort}\" 改成 \"{suggestion}:{containerPort}\"。",
      ],
      "port-invalid": [
        "服务 \"{service}\" 有一个看不懂的端口映射：\"{value}\"。",
        "用 \"宿主端口:容器端口\" 的形式，如 \"8080:80\"，可加 /udp。",
      ],
      "bind-mount-missing": [
        "服务 \"{service}\" 挂载了 \"{path}\"，但这台机器上不存在这个路径。Docker 会悄悄把它建成一个 root 拥有的空文件夹——应用会以无数据状态启动，还可能因权限报错。",
        "先建好文件夹（mkdir -p {path}），或者检查路径是不是写错了/从别的机器拷过来的。",
      ],
      "env-file-missing": [
        "服务 \"{service}\" 要加载 env_file \"{path}\"，但文件不存在——Compose 会拒绝启动。",
        "创建该文件，或删掉 env_file。建议提交一份 .env.example，方便以后知道里面该填什么。",
      ],
      "env-undefined": [
        "Compose 文件里用了变量 ${{name}}，但 .env 里没定义、也没有默认值——它会悄悄变成空字符串。",
        "在 .env 里加上 {name}，或给默认值，如 {example}。",
      ],
      "env-required-missing": [
        "变量 ${{name}} 被标为必填（{example}），但 .env 里缺失或为空——Compose 会直接报错中止。",
        "在 .env 里设置 {name}。",
      ],
      "env-empty": [
        "变量 {name} 在 .env 里定义了但值为空。空值常常让应用崩溃，或回退到不安全的默认配置。",
        "给 {name} 一个真实值，不需要就删掉。",
      ],
      "env-passthrough-undefined": [
        "服务 \"{service}\" 透传环境变量 {name}（Compose 文件里没写值），但 .env 里没有 {name}——容器里它会是未设置/空。",
        "在 .env 里加上 {name}，或直接把值写进 Compose 文件。",
      ],
      "image-latest": [
        "服务 \"{service}\" 使用 \"{image}\"——latest 标签。某次更新可能一夜之间把应用换掉，出问题也很难回滚。",
        "锁定版本号，如 {example}。升级时由你主动决定。",
      ],
      "image-no-tag": [
        "服务 \"{service}\" 的镜像 \"{image}\" 没写标签，等于 latest——更新会不打招呼地来，也难以可靠回滚。",
        "锁定版本号，如 {example}。",
      ],
      "anonymous-volume": [
        "服务 \"{service}\" 把 \"{target}\" 挂成了匿名卷。数据在一个随机名字的 Docker 卷里，容易找不到、难备份。",
        "给它起个名字：在顶层 \"volumes:\" 里声明，挂载 \"名字:{target}\"；或绑定挂载一个你自己管的文件夹。",
      ],
      "volume-not-declared": [
        "服务 \"{service}\" 使用了命名卷 \"{name}\"，但顶层 \"volumes:\" 里没声明。Compose 会自动创建，但声明出来对备份和清理都更清楚。",
        "在顶层 \"volumes:\" 下面加上 \"{name}:\"。",
      ],
      "bind-mount-backup": [
        "服务 \"{service}\" 的数据存在绑定挂载 \"{path}\" 里。这没问题——但要确保这个文件夹在你的备份范围内，Docker 不会替你备份它。",
        "把 {path} 加进备份任务（restic、borg、NAS 快照等），并实际恢复一次验证。",
      ],
      "no-restart": [
        "服务 \"{service}\" 没有重启策略，机器重启或容器崩溃后它不会自己回来。",
        "加上 \"restart: unless-stopped\"（自托管最常用的选择）。",
      ],
      "restart-no": [
        "服务 \"{service}\" 的 restart 是 \"no\"，机器重启或崩溃后它不会自己回来。",
        "除非是一次性任务，否则改成 \"restart: unless-stopped\"。",
      ],
      "privileged": [
        "服务 \"{service}\" 以 privileged 特权模式运行——等于拿到整台宿主机的 root 权限。大多数应用并不需要。",
        "删掉 \"privileged: true\"，只加应用真正需要的 cap_add / devices。",
      ],
      "docker-sock": [
        "服务 \"{service}\" 挂载了 Docker socket（{path}）。能访问这个 socket 的东西就能控制宿主机上所有容器——等同于 root 权限。",
        "只在应用确实需要管理容器时保留（Portainer、Watchtower 等），并考虑用权限受限的 socket 代理。",
      ],
      "root-mount": [
        "服务 \"{service}\" 把宿主机根目录 \"/\" 挂进了容器。这个应用一旦出 bug 或被攻破，就能读写整台机器。",
        "只挂载应用真正需要的具体文件夹。",
      ],
      "dangerous-cap": [
        "服务 \"{service}\" 添加了能力 {cap}，这基本移除了容器的隔离。",
        "除非应用文档明确要求，否则删掉它。",
      ],
      "host-network": [
        "服务 \"{service}\" 使用 network_mode: host——与宿主机共用网络，ports 映射会被忽略，且能访问局域网/localhost 上的一切。",
        "除非应用必须用 host 网络（如某些设备发现/mDNS 应用），否则用默认 bridge 网络、只发布需要的端口。",
      ],
      "healthcheck-missing": [
        "服务 \"{service}\" 没有 healthcheck，但有其他服务依赖它——依赖方可能在它真正就绪前就启动，然后反复崩溃重启。",
        "给它加 healthcheck（test/interval/timeout/retries），依赖方用 depends_on 的 condition: service_healthy。",
      ],
      "depends-healthy-no-healthcheck": [
        "服务 \"{service}\" 等待 \"{other}\" 变为健康（condition: service_healthy），但 \"{other}\" 没定义 healthcheck——\"{service}\" 永远不会启动。",
        "给 \"{other}\" 加 healthcheck，或把 condition 改成 service_started。",
      ],
      "depends-missing": [
        "服务 \"{service}\" depends_on 了 \"{other}\"，但没有名为 \"{other}\" 的服务——Compose 会拒绝启动。",
        "修正名字，或补上缺失的服务。",
      ],
      "container-name-duplicate": [
        "服务 \"{service}\" 和 \"{other}\" 都设置了 container_name: \"{name}\"——后启动的会失败。",
        "给每个服务唯一的 container_name，或删掉它让 Compose 自动命名。",
      ],

      "include-file-missing": [
        "Compose 文件 include 了 \"{path}\"，但读不到这个文件——里面定义的服务对 Compose（和本次检查）都不可见。",
        "检查 include 路径相对本文件是否正确，或删掉该 include。",
      ],
      "include-not-loaded": [
        "Compose 文件 include 了 \"{path}\"，本次检查没有加载它，里面的服务没有被检查。",
        "在包含该文件的目录里运行 compose-checkup。",
      ],
      "include-cycle": [
        "include \"{path}\" 形成了循环——Compose 会拒绝加载。",
        "去掉循环的 include。",
      ],
      "extends-missing": [
        "服务 \"{service}\" extends 了 \"{other}\"，但不存在这个服务——Compose 会拒绝启动。",
        "修正 extends 的服务名/文件，或补上基础服务定义。",
      ],
      "extends-cycle": [
        "服务 \"{service}\" extends \"{other}\" 形成了循环——Compose 会拒绝加载。",
        "打破 extends 循环。",
      ],
      "secret-undefined": [
        "服务 \"{service}\" 使用了 secret \"{name}\"，但顶层 \"secrets:\" 里没声明——Compose 会拒绝启动。",
        "在顶层 \"secrets:\" 下声明 \"{name}\"（写 file: 或 external: true）。",
        "secrets:\n  {name}:\n    file: ./secrets/{name}.txt",
      ],
      "config-undefined": [
        "服务 \"{service}\" 使用了 config \"{name}\"，但顶层 \"configs:\" 里没声明——Compose 会拒绝启动。",
        "在顶层 \"configs:\" 下声明 \"{name}\"（写 file: 或 external: true）。",
        "configs:\n  {name}:\n    file: ./configs/{name}",
      ],
      "secret-file-missing": [
        "Secret \"{name}\" 指向文件 \"{path}\"，但文件不存在——Compose 会拒绝启动。",
        "创建 secret 文件（注意不要提交进 git），或修正路径。",
      ],
      "config-file-missing": [
        "Config \"{name}\" 指向文件 \"{path}\"，但文件不存在——Compose 会拒绝启动。",
        "创建 config 文件，或修正路径。",
      ],
      "network-undefined": [
        "服务 \"{service}\" 加入了网络 \"{name}\"，但顶层 \"networks:\" 里没声明——Compose 会拒绝启动。",
        "在顶层 \"networks:\" 下声明 \"{name}\"，或从服务里去掉它。",
        "networks:\n  {name}:",
      ],
      "build-context-missing": [
        "服务 \"{service}\" 从 \"{path}\" 构建，但这台机器上不存在这个路径——构建还没开始就会失败。",
        "创建构建目录（连同 Dockerfile），或修正路径。",
      ],
      "healthcheck-no-test": [
        "服务 \"{service}\" 定义了 healthcheck 却没有 test 命令，永远报告不了健康——等 service_healthy 的服务会一直挂着。",
        "加上 test，如 test: [\"CMD\", \"wget\", \"-qO-\", \"http://localhost/\"]；不需要就删掉 healthcheck。",
        "    healthcheck:\n      test: [\"CMD\", \"wget\", \"-qO-\", \"http://localhost/\"]\n      interval: 30s\n      timeout: 5s\n      retries: 3",
      ],
      "healthcheck-bad-duration": [
        "服务 \"{service}\" 的 healthcheck {field} 是 \"{value}\"，不是合法的时长写法——Compose 会拒绝。",
        "用 30s、1m30s、500ms 这样的时长写法。",
      ],
      "healthcheck-timeout-ge-interval": [
        "服务 \"{service}\" 的 healthcheck timeout（{timeout}）不比 interval（{interval}）短——检查会堆积，服务可能在健康/不健康之间反复横跳。",
        "让 timeout 明显短于 interval，如 interval: 30s 配 timeout: 5s。",
      ],
      "profile-only": [
        "服务 \"{service}\" 只在 profile {profiles} 下运行——直接 \"docker compose up\" 不会启动它。",
        "用 docker compose --profile {profiles} up 启动；如果它应该常驻，就删掉 profiles:。",
        "docker compose --profile {profiles} up -d {service}",
      ],
    },
  },
};

export function pickLang(explicit) {
  if (explicit === "zh" || explicit === "en") return explicit;
  const env = process.env.LC_ALL || process.env.LANG || "";
  return /^zh/i.test(env) ? "zh" : "en";
}

export function format(template, params = {}) {
  return template.replace(/\{(\w+)\}/g, (_, key) =>
    params[key] === undefined ? `{${key}}` : String(params[key]),
  );
}

// Copy-paste fix snippets (language-neutral YAML/shell), keyed by rule id.
// Rules may also carry a snippet as the third catalog entry; that wins.
export const snippets = {
  "no-restart": "    restart: unless-stopped",
  "restart-no": "    restart: unless-stopped",
  "image-latest": "    image: {example}",
  "image-no-tag": "    image: {example}",
  "env-undefined": "# add to .env\n{name}=",
  "env-required-missing": "# add to .env\n{name}=",
  "env-passthrough-undefined": "# add to .env\n{name}=",
  "bind-mount-missing": "mkdir -p {path}",
  "env-file-missing": "touch {path}",
  "anonymous-volume": "volumes:\n  {service}-data:\n# and in service \"{service}\":\n#   volumes:\n#     - {service}-data:{target}",
  "volume-not-declared": "volumes:\n  {name}:",
  "healthcheck-missing":
    "    healthcheck:\n      test: [\"CMD\", \"wget\", \"-qO-\", \"http://localhost/\"]\n      interval: 30s\n      timeout: 5s\n      retries: 3",
  "depends-healthy-no-healthcheck":
    "# add to service \"{other}\":\n    healthcheck:\n      test: [\"CMD\", \"wget\", \"-qO-\", \"http://localhost/\"]\n      interval: 30s\n      timeout: 5s\n      retries: 3",
  "port-conflict": "# in service \"{other}\", change the published port:\n    ports:\n      - \"{suggestion}:{containerPort}\"",
  "build-context-missing": "mkdir -p {path}",
};
