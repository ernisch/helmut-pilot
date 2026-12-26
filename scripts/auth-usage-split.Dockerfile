ARG W15_POSTGRES_REF
FROM ${W15_POSTGRES_REF}
# Build context: the actual Node24.19.0 executable and the repository-pinned
# PostgREST12.2.3 executable (archive SHA256 is recorded in .github/workflows/ci.yml).
# No downloads, package installs or credentials inside the resulting image.
COPY --chmod=755 node /usr/local/bin/node
COPY --chmod=755 postgrest /usr/local/bin/postgrest
