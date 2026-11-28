# Runner de GitHub Actions propio para SmartProp (ver README.md).
# Imagen oficial fijada + las librerias de sistema de Chromium, para que `playwright install --with-deps`
# no tenga que bajarlas de apt en cada corrida. Nada mas: Node, pnpm y el resto los instalan los workflows.
ARG RUNNER_VERSION=2.338.2
FROM ghcr.io/actions/actions-runner:${RUNNER_VERSION}

USER root
RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    libasound2t64 libatk-bridge2.0-0t64 libatk1.0-0t64 libatspi2.0-0t64 libcairo2 libcups2t64 libdbus-1-3 libdrm2 \
    libgbm1 libglib2.0-0t64 libnspr4 libnss3 libpango-1.0-0 libx11-6 libxcb1 libxcomposite1 libxdamage1 \
    libxext6 libxfixes3 libxkbcommon0 libxrandr2 fonts-liberation fonts-noto-color-emoji xvfb \
  && rm -rf /var/lib/apt/lists/* \
  # El workdir y el cache de herramientas son volumenes: deben existir con el dueño correcto.
  && mkdir -p /home/runner/_work /home/runner/.cache \
  && chown -R runner:runner /home/runner/_work /home/runner/.cache

COPY --chown=runner:runner entrypoint.sh /home/runner/entrypoint.sh
RUN chmod +x /home/runner/entrypoint.sh

USER runner
ENTRYPOINT ["/home/runner/entrypoint.sh"]
