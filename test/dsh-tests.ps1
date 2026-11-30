# 用 DSH 自带的 Electron 运行时跑工具层测试（真实 defineTool + JSON Schema 校验）。
# 用法：powershell -File test/dsh-tests.ps1   （需要 DSH_INSTALL_DIR 与 DSH_NODE_EXECUTABLE，DSH 会话内已内置）
$ErrorActionPreference = 'Stop'
$env:ELECTRON_RUN_AS_NODE = '1'
$node = $env:DSH_NODE_EXECUTABLE
if (-not $node) { throw 'DSH_NODE_EXECUTABLE is not set' }
& $node --import ./test/dsh-setup.mjs --test --test-isolation=none --test-force-exit test/tools.test.js
exit $LASTEXITCODE
