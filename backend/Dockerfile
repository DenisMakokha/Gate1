# syntax=docker/dockerfile:1
# Gate1 System - the server image
#
# One image, built in three stages (docs/upgrade/06-infrastructure-security-testing.md,
# section 3.3): the dashboard, the server's dependencies, and the server itself
# with PHP, nginx, supervisor and ffmpeg. It is built from the repository root:
#
#   docker build --file backend/Dockerfile --tag gate1-app:<commit> .
#
# Built once and loaded on the server, so the server needs no internet and
# no compiler. The same image is the `app`, `worker`, `worker-media` and
# `scheduler` services of the stack.

# ---------------------------------------------------------------------------
# 1. The dashboard
# ---------------------------------------------------------------------------
FROM node:22-slim AS dashboard

WORKDIR /dashboard

COPY web-dashboard/package.json web-dashboard/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY web-dashboard/ ./

# The dashboard's look is made from design/tokens.json, which lives at the root of the repository;
# the build reads it inside its own folder when it is not one level up
COPY design/ ./design/

# The dashboard lives at /dashboard/ on the server, and its links know it
RUN npm run build -- --base=/dashboard/

# ---------------------------------------------------------------------------
# 2. The server's dependencies
# ---------------------------------------------------------------------------
FROM composer:2 AS vendor

WORKDIR /vendor

COPY backend/composer.json backend/composer.lock ./
RUN composer install --no-dev --no-scripts --no-autoloader --no-interaction --no-progress --prefer-dist

# ---------------------------------------------------------------------------
# 3. The server
# ---------------------------------------------------------------------------
FROM php:8.3-fpm-alpine

# Every package of the base image at its fixed version: the makers of the image rebuild it at
# their own pace, and the scan of the image (CI, 06 S-20) refuses a HIGH or CRITICAL that is fixed
RUN apk upgrade --no-cache

# System dependencies, with ffmpeg for the previews, and jq for a server that has none of its own
# (a Synology: the rehearsal reads the server's answers through the image's jq)
RUN apk add --no-cache \
    git \
    curl \
    libpng-dev \
    libjpeg-turbo-dev \
    freetype-dev \
    oniguruma-dev \
    libxml2-dev \
    zip \
    unzip \
    libzip-dev \
    postgresql-dev \
    icu-dev \
    supervisor \
    nginx \
    ffmpeg \
    jq

# PHP extensions
RUN docker-php-ext-configure gd --with-freetype --with-jpeg \
    && docker-php-ext-install -j$(nproc) \
    pdo \
    pdo_mysql \
    pdo_pgsql \
    mbstring \
    exif \
    pcntl \
    bcmath \
    gd \
    zip \
    intl \
    opcache

# Redis extension
RUN apk add --no-cache --virtual .build-deps $PHPIZE_DEPS \
    && pecl install redis \
    && docker-php-ext-enable redis \
    && apk del .build-deps

# Composer, for the class map of the application
COPY --from=vendor /usr/bin/composer /usr/bin/composer

WORKDIR /var/www

# The application, its dependencies, and the dashboard under public/
COPY backend/ /var/www
COPY --from=vendor /vendor/vendor/ /var/www/vendor
COPY --from=dashboard /dashboard/dist/ /var/www/public/dashboard/

# The design's tokens, which the letters the server sends read when they are written (App\Support\Design)
COPY design/tokens.json /var/www/design/tokens.json

# The class map is made here, where the application's own classes are present
RUN composer dump-autoload --optimize --no-dev --no-interaction \
    && mkdir -p /var/www/storage/logs \
                  /var/www/storage/framework/cache/data \
                  /var/www/storage/framework/sessions \
                  /var/www/storage/framework/views \
                  /var/www/storage/app/public \
                  /var/www/bootstrap/cache \
                  /run/nginx \
    && chown -R www-data:www-data /var/www \
    && chmod -R 775 /var/www/storage /var/www/bootstrap/cache

# PHP configuration
COPY backend/docker/php/php.ini /usr/local/etc/php/conf.d/custom.ini
COPY backend/docker/php/opcache.ini /usr/local/etc/php/conf.d/opcache.ini

# The pool that takes uploads, next to the default pool
COPY backend/docker/php-fpm/uploads.conf /usr/local/etc/php-fpm.d/uploads.conf

# Supervisor: nginx, PHP and one queue worker
RUN mkdir -p /var/log/supervisor
COPY backend/docker/supervisor/supervisord.conf /etc/supervisor/conf.d/supervisord.conf

# nginx
COPY backend/docker/nginx/default.conf /etc/nginx/http.d/default.conf

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
    CMD curl -fsS http://localhost/api/health > /dev/null || exit 1

# Start supervisor (manages nginx + php-fpm + one queue worker)
CMD ["/usr/bin/supervisord", "-c", "/etc/supervisor/conf.d/supervisord.conf"]
