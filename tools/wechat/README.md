# 微信数据库读取与导出

工具可以把已有的数据库副本转换成 wejourney 可以导入的 JSON，也可以在 Windows 上直接从已登录的微信进程提取密钥、读取本机微信 4.x 的聊天记录。微信 4.2.1.11 使用工具自带的只读提取器，不依赖 Murmur 或 `wx_key.dll`。工作目录、密钥和 JSON 都只生成在本机。

## 准备

需要 Python 3.9 或更新版本。读取加密副本时，还需要对应的数据库密钥和 `cryptography`。

```sh
python -m pip install -r tools/wechat/requirements.txt
npm run wechat:selftest
```

如果终端找错了 Python，可以把 `WEJOURNEY_PYTHON` 设为解释器的完整路径。PowerShell 示例：

```powershell
$env:WEJOURNEY_PYTHON = '<python.exe 的完整路径>'
& $env:WEJOURNEY_PYTHON -m pip install -r tools/wechat/requirements.txt
npm run wechat:selftest
```

## 直接读取本机微信（Windows / 微信 4.x）

这条路线只读取本机当前用户自己的账号。解密和整理复用本项目已有的 `decrypt.py`、`export.py`。

### 首选：只读内存提取（微信 4.2.1.11）

工具自带的 `wxmem.py` 以只读方式打开已登录的 `Weixin.exe`，用 `ReadProcessMemory` 读取 `Weixin.dll` 的密钥配置对象（`global_config` / cfg），用 DLL 里编码的 XOR 材料还原 32 字节主密钥，再用数据库第一页 HMAC 验证。它不安装 Hook、不注入代码、不修改微信内存，**不需要安装或启动 Murmur**。

1. **正常登录** Windows 微信 4.x 并保持运行。如果刚启动，先打开几个聊天，让密钥配置完成初始化。
2. 运行：

   ```powershell
   npm run wechat:status
   npm run wechat:capture
   ```

   成功时会看到 `"source":"memory-cfg"`。工具会立即用候选密钥校验本机数据库，校验通过才保存到 `.wejourney/wechat/keys.json`。密钥不会打印到终端，也不会返回浏览器。
3. 抓取成功后读取并导出（只有一个已保存密钥的账号时可省略 `--account`）：

   ```powershell
   npm run wechat:sync -- --account wxid_你的账号
   ```

   默认导出到 `.wejourney/wechat/exports/<账号>.json`，明文数据库副本在 `.wejourney/wechat/decrypted/<账号>/`。输出结构与 `export.py` 的离线导出相同：`{"contacts":[...],"messages":[...]}`。

   如果返回 `NO_LOCAL_MESSAGES`，说明密钥和数据库解密都成功了，但该账号在这台电脑上的 `message_0.db` 里只有 `TimeStamp` 初始化表、没有任何消息记录（常见于刚登录的新设备或尚未同步聊天）。先在电脑微信里打开几个聊天，等消息同步/加载完成后再同步即可，不是密钥或解密错误。

也可以直接使用应用界面：打开 **设置 → 本机微信**，保持微信正常登录，点「抓取密钥」，再点「读取聊天记录」。读取结果会走与文件导入相同的 `parseArchive` / `mergeStoredArchive` 校验和去重链路，进入浏览器本地档案。

### 兼容路径

- 如果当前微信版本的内存布局没有匹配到（例如尚未适配的新版本或升级后的旧版工具），抓取会先复用本项目已保存且仍通过校验的密钥；也会迁移 `~/.murmur/config.json` 里 Murmur 已保存的有效密钥。
- 对旧版微信，仍保留可选的 `wx_key.dll` 登录 Hook 回退：需要在微信登录时截获，步骤是先退出到登录页但不要关闭程序，再运行抓取并在微信完成登录。它是旧版兼容方案，不是 4.2.1.11 的默认路径。`wx_key.dll` 可从已安装的 Murmur 自动查找，也可用 `WEJOURNEY_WX_KEY_DLL` 指定。
- 只读提取依赖具体微信版本的偏移和特征码。微信升级后如果本机还没有可用密钥，需要先适配新版本；旧版 `wx_key.dll` 的“模式匹配失败”不代表只读提取失败，请以 `source` 字段和日志为准。

可用环境变量：

| 变量 | 用途 |
| --- | --- |
| `WEJOURNEY_WX_KEY_DLL` | 旧版 Hook 回退使用的 `wx_key.dll` 完整路径（4.2.1.11 的只读提取不需要） |
| `MURMUR_HOME` | 指定 Murmur 安装目录（仅供旧版 Hook 回退查找组件） |
| `WEJOURNEY_WECHAT_ROOT` | 指定 `xwechat_files` 或账号目录（默认查 `文档\xwechat_files`） |
| `WEJOURNEY_WECHAT_STATE` | 改写本项目默认的 `.wejourney/wechat` 状态目录（测试/多账号隔离） |
| `WEJOURNEY_PYTHON` | 指定 Python 解释器 |

数据目录会自动检查 Windows 的已知“文档”目录（包括被重定向到 OneDrive 或其他盘的情况）、微信 `config/*.ini` 中记录过的保存路径，以及固定磁盘根目录下常见的 `xwechat_files` 位置。如果界面仍提示“未找到微信数据库”，在文件资源管理器找到实际的 `xwechat_files`（或在微信设置里查看文件保存位置），然后**在启动 `npm run dev` 的那个终端里**设置 `WEJOURNEY_WECHAT_ROOT` 为它所在的目录、`xwechat_files` 本身或某个账号目录，再重启服务。

说明：只读提取要求微信处于已登录状态，并且通常是同一用户权限；如果只显示登录页，内存里可能还没有可用的账号配置，此时会回退使用已保存的密钥。`.wejourney` 已被 `.gitignore` 忽略，但里面包含密钥和明文聊天记录，仍应留在受控的本机目录。只读提取的 4.2.1.11 偏移与候选恢复算法参考了社区逆向项目 `wechatauto-replica`（Apache-2.0）。

如果旧版 Hook 安装失败，先确认杀毒软件没有隔离 `wx_key.dll`，并让 Murmur/本工具与微信使用相同的权限级别。如果校验失败，确认抓取时登录的是数据库对应的微信账号。

## 导出

已持有数据库密钥时，建议用 `--key-file`，以免把密钥明文留在终端命令历史中。若手里的密钥已是 32 字节 AES 密钥，则加 `--pre-derived`。

```sh
npm run wechat:export -- --src "<db_storage 副本目录>" --key-file "<本地密钥文件>" --pre-derived
```

已经有可读的 SQLite 数据库副本时，使用以下命令。这个模式只需要 Python 标准库。

```sh
npm run wechat:export -- --reuse --work "<SQLite 副本目录>"
```

默认输出为 `.wejourney/wechat/wejourney-import.json`。加密副本的明文工作文件默认写到 `.wejourney/wechat/decrypted`。两者都包含聊天数据，应保存在受控的本地目录。不同账号的明文建议放到各自的工作目录，便于日后用 `--reuse` 区分。

| 参数 | 用途 |
| --- | --- |
| `--src` | 数据库副本目录，或含 `db_storage` 的上一级目录 |
| `--key-file` 或 `--key` | UTF-8 文本文件或命令行传入的 64 位十六进制密钥 |
| `--pre-derived` | 按已派生的 AES 密钥使用提供的值 |
| `--work` | 加密副本的明文工作目录，或 `--reuse` 读取的 SQLite 目录 |
| `--out` | 自定义输出 JSON 路径 |
| `--reuse` | 从现有的可读 SQLite 数据库生成 JSON |
| `--self` | 当前账号的用户名。缺少发言方向列的会话表需要它来区分自己和对方 |
| `--days N` | 导出最近 N 天，传 0 时导出全部 |
| `--keep-system` | 保留支持的系统消息 |

## 数据和排查

- SQLCipher v4 文件使用已提供的密钥解读。工具校验数据库页和 WAL 帧，按已提交事务回放到单独副本。其加密参数和表结构都有适用范围，具体版本的兼容性取决于手里的文件。
- 导出保留好友、群聊、发言人、北京时间和文本。图片与语音等附件以占位文本表示。消息 ID 用于重复导入去重。
- 遇到表结构差异，可以运行结构检查。它显示表名、列名和行数。

```sh
npm run wechat:probe -- --reuse --work "<SQLite 副本目录>"
```

发生页面校验错误时，检查密钥是否对应这组数据库，并确认是否应使用 `--pre-derived`。工具一次使用一组已提供的密钥。自检使用临时合成数据库和测试密钥。
