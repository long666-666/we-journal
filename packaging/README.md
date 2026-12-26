# Windows 便携版打包

目标：给没有 Node.js、npm、Python 的用户一个解压即用的 Windows 包。运行时不访问 npm，也不需要系统安装 Python 或 Murmur。

## 包内容

```text
WeJourney-<version>-win-x64/
  WeJourney.exe                  C 写的小型启动器，启动内置 Node 并自动打开浏览器
  WeJourney.bat / 调试启动.bat   同一条启动路径的控制台版本，便于排错
  使用说明.txt                   给最终用户的启动、取钥、备份说明
  THIRD_PARTY_NOTICES-Node.js.txt
  VERSION.txt
  app/
    dist/                        预先构建好的前端
    server/*.mjs                 独立 HTTP 服务 + 现有全部 API 中间件
    tools/wechat/*.py            只读取钥、解密、WAL 回放、导出
    docs/licenses/
    .wejourney/                  首次运行后生成：用户自己的密钥、缓存和数据
  runtime/
    node/node.exe                内置 Node.js 24
    python/                      精简的 Python 3.12 + cryptography/cffi/pycparser
```

不包含开发机的 `.wejourney`、`.git`、`node_modules`、测试数据或任何微信密钥。

## 构建

在 Windows 上，项目根目录执行：

```powershell
powershell -ExecutionPolicy Bypass -File packaging\build-windows-portable.ps1
```

默认输出：

```text
release\WeJourney-0.1.0-win-x64\
release\WeJourney-0.1.0-win-x64-portable.zip
release\WeJourney-0.1.0-win-x64-portable.zip.sha256
```

版本号取自 `package.json`。可用参数：

| 参数 | 说明 |
| --- | --- |
| `-Version 0.2.0` | 覆盖版本号 |
| `-OutputDir D:\artifacts` | 指定输出目录 |
| `-PythonHome C:\...\Python312` | 指定含 `cryptography` 的 Python 3.12 安装目录 |
| `-NodeExe C:\...\node.exe` | 指定打包用 Node 24 |
| `-SkipBuild` | 复用现有 `dist\`，跳过 `npm run build` |
| `-SkipZip` | 只生成目录，不打 ZIP |

构建脚本会自动做 TypeScript/Vite 构建，复制运行时，检查内置 Python 能否导入 `sqlite3/ctypes/cryptography`，编译启动器并校验最终目录。没有 `gcc` 时会警告并跳过 `WeJourney.exe`，仍可用 `WeJourney.bat` 启动。

## 发布到 GitHub Releases

1. 把生成的 `WeJourney-<version>-win-x64-portable.zip` 和 `.sha256` 上传到 GitHub 仓库的 **Releases**（不要提交进 Git 历史）。
2. Release 说明可以直接复制 [PORTABLE-README.txt](./PORTABLE-README.txt) 的“启动 / 直接读取本机微信 / 数据保存在哪里”三节。
3. 用户下载 ZIP 后解压，双击 `WeJourney.exe`；不需要克隆源码，不需要安装 npm 或 Python。
4. 如需可复现的哈希，告诉用户核对 `.sha256` 文件中的 SHA-256。

## 运行时说明

- `server/standalone.mjs` 仅用 Node 内置模块提供静态前端和与 Vite 相同的 API 中间件；`runtime/node/node.exe` 是 Node 24 x64。
- `runtime/python/python.exe` 以可执行文件所在目录为 `sys.prefix`，无需系统 Python。`site-packages` 只包含 `cryptography`、`cffi`、`pycparser` 及 `_cffi_backend` 扩展。
- `WeJourney.exe` 设置 `WEJOURNEY_PYTHON` 指向内置 Python；`standalone.mjs` 也会自动探测同目录布局。微信工具在子进程中运行，密钥只写入 `app/.wejourney/wechat`，不会返回前端。
- 只读提取器 `wxmem.py` 当前按微信 **4.2.1.11** 的布局适配；微信大版本更新后需更新偏移/特征码再发新包。
- 应用数据随解压目录走。升级时保留旧目录的 `app/.wejourney`，复制到新目录。浏览器本地档案（IndexedDB）仍由浏览器按 `http://127.0.0.1:<port>` 保存，清除站点数据前请先在应用内备份书稿。

## 验证便携包

```powershell
# 不应打开系统里的 node/python 依赖；可在另一台没有 Node/Python 的 Windows x64 上测试
.\WeJourney.exe
# 或在 CI/终端中不自动打开浏览器：
.\WeJourney.exe --no-open
# 访问 http://127.0.0.1:4173/api/health 应返回 {"ok":true,"app":"wejourney"}
```
