ARG UI_SOURCE=ui
ARG PYTHON_IMAGE=python:3.12-alpine3.23@sha256:9a7b46da82fe49a9118e0aa7e35ac3b831aa53ad4f4ebf3e16654732bc958a62
ARG NODE_IMAGE=node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e

FROM scratch AS ui-files
COPY scripts/build.mjs /src/scripts/build.mjs
COPY extension/ /src/extension/
COPY skills/pereplet/references/project.schema.json /src/skills/pereplet/references/project.schema.json
COPY examples/*.json examples/*.png examples/pole-cover.jpg /src/examples/

FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS ui
WORKDIR /app
COPY package*.json ./
RUN --mount=type=secret,id=proxy_ca,mode=0444 \
    if [ -f /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    npm ci --no-fund --no-audit
COPY --from=ui-files /src/ /app/
RUN npm run build

# The ready-to-run archive ships the same UI bytes. Its first run needs no Node image.
FROM scratch AS prebuilt
COPY prebuilt/ /app/dist/
FROM ${UI_SOURCE} AS distribution

# Alpine Git 2.56.1, multi-platform index. Only Git's built-in local commands
# are used, with --template= and no network transports or hooks.
FROM alpine/git@sha256:6b1d697616ee661cada7b2eb3e46202087ccb6aa14cdee2b316b3cf0f2930d06 AS git-cli

# Only pure UI assets and wheels are staged on the build host. The interpreter,
# native modules and Git use the target architecture (including Apple Silicon).
FROM ${PYTHON_IMAGE} AS python-os
FROM --platform=$BUILDPLATFORM ${PYTHON_IMAGE} AS python-deps
ARG TARGETARCH
WORKDIR /app
COPY requirements.txt ./
RUN --mount=type=secret,id=proxy_ca,mode=0444 \
    if [ -f /run/secrets/proxy_ca ]; then export PIP_CERT=/run/secrets/proxy_ca SSL_CERT_FILE=/run/secrets/proxy_ca; fi; \
    case "$TARGETARCH" in arm64) arch=aarch64 ;; amd64) arch=x86_64 ;; *) exit 2 ;; esac && \
    pip install --target=/deps --platform="musllinux_1_2_$arch" --platform="musllinux_1_1_$arch" \
        --no-compile --no-cache-dir --disable-pip-version-check --only-binary=:all: -r requirements.txt && \
    if [ "$(uname -m)" = "$arch" ]; then PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=/deps pip check; fi

FROM scratch AS python-base
COPY --from=python-os --exclude=usr/local/include --exclude=usr/local/lib/python*/ensurepip \
     --exclude=usr/local/lib/python*/site-packages/pip* --exclude=usr/local/bin/pip* \
     --exclude=usr/local/lib/python*/idlelib --exclude=**/__pycache__ / /
COPY --from=python-deps --exclude=bin /deps/ /usr/local/lib/python3.12/site-packages/
COPY --from=git-cli /usr/bin/git /usr/bin/git
COPY --from=git-cli /usr/lib/libpcre2-8.so.0 /usr/lib/libpcre2-8.so.0
ENV PATH=/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin LANG=C.UTF-8 PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app

FROM scratch AS app-files
COPY pereplet/ /app/pereplet/
COPY third_party/*.txt /app/third_party/
COPY skills/ /app/skills/
COPY examples/*.json examples/*.png examples/pole-cover.jpg /app/examples/
COPY scripts/ /app/scripts/
COPY --from=distribution /app/dist /app/dist

FROM python-base AS runtime
# Stage the code on scratch. On VFS each layer would otherwise copy all dependencies.
COPY --from=app-files --chmod=0755 /app/ /app/
ENV PEREPLET_DATA=/data PEREPLET_CONFIG=/config
CMD ["python", "-m", "uvicorn", "pereplet.api:create_app", "--factory", "--host","0.0.0.0","--port","8765","--no-proxy-headers","--no-access-log","--ws","none"]

# Both opt-in modes use the same Playwright library, without Python's Node driver.
FROM --platform=$BUILDPLATFORM ${PYTHON_IMAGE} AS worker-deps
WORKDIR /work
COPY browser/package-lock.json browser/prepare.py ./
RUN --mount=type=secret,id=proxy_ca,mode=0444 python prepare.py libraries

FROM worker-deps AS host-deps
ARG HOST_NODE=installed
COPY browser/runtime/package-lock.json runtime/package-lock.json
RUN --mount=type=secret,id=proxy_ca,mode=0444 python prepare.py "$HOST_NODE"

FROM scratch AS worker-sources
COPY --chmod=0644 browser/*.mjs /
COPY --from=distribution --chmod=0644 /app/dist/renderer/preview.js /

# Export with --output type=local. This target never downloads a browser.
FROM scratch AS native-worker
COPY --from=host-deps /client/ /
COPY --from=worker-sources / /

FROM scratch AS isolated-worker
COPY --from=worker-deps /client/ /
COPY --from=worker-sources / /

# Only selected when the user explicitly enables the isolated browser.
FROM ${NODE_IMAGE} AS browser-build
RUN --mount=type=bind,source=browser/container.sh,target=/tmp/assemble \
    --mount=type=secret,id=proxy_ca,mode=0444 sh /tmp/assemble

FROM scratch AS browser-engine
COPY --from=browser-build /runtime/ /
ENV PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 HOME=/tmp PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1
WORKDIR /app
RUN ["/usr/local/bin/node","--version"]
RUN ["/usr/lib/chromium/chromium-headless-shell","--version"]

FROM browser-engine AS browser
COPY --from=isolated-worker / /app/
CMD ["/usr/local/bin/node","/app/worker.mjs"]

FROM runtime AS app
ARG PEREPLET_BUILD_ID=development
LABEL pereplet_build=$PEREPLET_BUILD_ID org.opencontainers.image.title="Pereplet" org.opencontainers.image.version=0.1.1
