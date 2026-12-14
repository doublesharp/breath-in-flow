FROM node:22-alpine AS build
WORKDIR /build
COPY scripts/build-site.mjs scripts/
COPY site/index.html site/site.css site/site.js site/
COPY packages/web/package.json packages/web/
COPY packages/web/assets/icon.svg packages/web/assets/
COPY packages/web/public/favicon.svg packages/web/public/og-image.png packages/web/public/privacy.html packages/web/public/
COPY packages/web/src/assets/*.webp packages/web/src/assets/
RUN node scripts/build-site.mjs

FROM nginx:stable-alpine
COPY site/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /build/dist/site/ /srv/site/
EXPOSE 80
