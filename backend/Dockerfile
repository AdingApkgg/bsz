# syntax=docker/dockerfile:1

FROM rust:1-bookworm AS builder
WORKDIR /app

# Pre-build dependencies with a stub crate; the expensive part is skipped when
# only src/ changes. Cargo caches live in BuildKit cache mounts so the image
# layers only ever contain the final binary.
COPY Cargo.toml Cargo.lock ./
RUN --mount=type=cache,id=bsz-cargo-registry,sharing=locked,target=/usr/local/cargo/registry \
    --mount=type=cache,id=bsz-cargo-target,target=/app/target \
    mkdir -p src migrations \
    && printf 'pub fn _stub() {}\n' > src/lib.rs \
    && printf 'fn main() {}\n' > src/main.rs \
    && cargo build --release --locked --bin busuanzi-rs \
    && rm -rf src

COPY migrations ./migrations
COPY src ./src
RUN --mount=type=cache,id=bsz-cargo-registry,sharing=locked,target=/usr/local/cargo/registry \
    --mount=type=cache,id=bsz-cargo-target,target=/app/target \
    touch src/main.rs src/lib.rs \
    && cargo build --release --locked --bin busuanzi-rs \
    && cp target/release/busuanzi-rs /usr/local/bin/busuanzi-rs

FROM debian:bookworm-slim AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --no-create-home --shell /usr/sbin/nologin bsz

COPY --from=builder /usr/local/bin/busuanzi-rs /usr/local/bin/busuanzi-rs

USER bsz
EXPOSE 12700
ENV BIND=0.0.0.0:12700

HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
    CMD ["/usr/local/bin/busuanzi-rs", "healthcheck"]

ENTRYPOINT ["/usr/local/bin/busuanzi-rs"]
