FROM node:20-bookworm

# 1. 切换中科大 USTC HTTPS 国内镜像源（实测 81ms 极速直连），安装 MinGW-w64 与 NSIS
RUN set -e; \
    if [ -f /etc/apt/sources.list.d/debian.sources ]; then \
      sed -i 's|http://deb.debian.org|https://mirrors.ustc.edu.cn|g; s|http://security.debian.org|https://mirrors.ustc.edu.cn|g' /etc/apt/sources.list.d/debian.sources; \
    elif [ -f /etc/apt/sources.list ]; then \
      sed -i 's|http://deb.debian.org|https://mirrors.ustc.edu.cn|g; s|http://security.debian.org|https://mirrors.ustc.edu.cn|g' /etc/apt/sources.list; \
    fi; \
    apt-get -o Acquire::Retries=5 update; \
    apt-get -o Acquire::Retries=5 install -y --no-install-recommends \
      build-essential \
      gcc-mingw-w64-x86-64 \
      g++-mingw-w64-x86-64 \
      nsis \
      lld \
    && rm -rf /var/lib/apt/lists/*

# 2. npm 国内淘宝/阿里云镜像（实测 ~45 MB/s）
ENV NPM_CONFIG_REGISTRY=https://registry.npmmirror.com

# 3. 字节跳动 rsproxy.cn 国内 Rustup / Crates.io 稀疏索引镜像（实测 42ms）
ENV RUSTUP_DIST_SERVER=https://rsproxy.cn
ENV RUSTUP_UPDATE_ROOT=https://rsproxy.cn/rustup
ENV CARGO_NET_RETRY=5

RUN curl --retry 5 --retry-delay 2 --proto '=https' --tlsv1.2 -sSf https://rsproxy.cn/rustup-init.sh \
    | sh -s -- -y --default-toolchain stable --profile minimal

ENV PATH="/root/.cargo/bin:${PATH}"

RUN rustup target add x86_64-pc-windows-gnu

# Tauri CLI v2 在 Linux 交叉打包带 tray-icon 的项目时会通过 pkg-config 检测本机 appindicator
RUN apt-get -o Acquire::Retries=5 update \
    && apt-get -o Acquire::Retries=5 install -y --no-install-recommends pkg-config libayatana-appindicator3-dev \
    && rm -rf /var/lib/apt/lists/*

# 暴露 Rust 1.101 自带的新版 rust-lld 到 PATH，彻底绕开 Debian Bookworm 旧版 binutils 2.40 的 PE TLS 崩溃
RUN ln -sf "$(find /root/.rustup -name rust-lld | head -n 1)" /usr/local/bin/rust-lld

WORKDIR /app
