#!/usr/bin/env bash
set -euo pipefail

echo "==> [1/3] 使用国内 npmmirror 镜像安装前端依赖..."
npm install --no-audit --no-fund --registry=https://registry.npmmirror.com

echo "==> [2/3] 使用 rust-lld + rsproxy 镜像交叉编译 Windows Tauri 2.0 桌宠..."
RUST_LLD="$(find /root/.rustup -name rust-lld 2>/dev/null | head -n 1 || true)"
if [ -n "$RUST_LLD" ] && [ ! -e /usr/local/bin/rust-lld ]; then
  ln -sf "$RUST_LLD" /usr/local/bin/rust-lld
fi
npx tauri build --target x86_64-pc-windows-gnu --no-bundle

echo "==> [3/3] 导出绿色免安装 Windows .exe 与 WebView2Loader.dll 到 dist-windows/ ..."
mkdir -p /app/dist-windows

RELEASE_DIR="/app/src-tauri/target/x86_64-pc-windows-gnu/release"
cp -f "$RELEASE_DIR/gemini-desk-pet.exe" /app/dist-windows/gemini-desk-pet.exe

# GNU 目标下 webview2-com-sys 动态链接 WebView2Loader.dll，需一并复制到同目录
if [ -f "$RELEASE_DIR/WebView2Loader.dll" ]; then
  cp -f "$RELEASE_DIR/WebView2Loader.dll" /app/dist-windows/WebView2Loader.dll
  echo "  ✔ 已导出 WebView2Loader.dll"
else
  LOADER_DLL=$(find /app/src-tauri/target -path "*/x64/WebView2Loader.dll" 2>/dev/null | head -n 1 || true)
  if [ -n "$LOADER_DLL" ] && [ -f "$LOADER_DLL" ]; then
    cp -f "$LOADER_DLL" /app/dist-windows/WebView2Loader.dll
    echo "  ✔ 已导出 WebView2Loader.dll"
  fi
fi

ls -lh /app/dist-windows/
echo "✅ Windows 编译全部完成！"
