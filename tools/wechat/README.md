# 微信数据库副本离线导出

工具把已有的数据库副本转换成 wejourney 可以导入的 JSON。工作目录和 JSON 都会生成在本机。导入时在应用里点「导入聊天 → 选择文件」。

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
