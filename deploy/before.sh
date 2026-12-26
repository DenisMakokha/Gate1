#!/bin/bash
# Gate1 System - Pre-Deployment Script
# Runs before deployment starts

set -e

echo "📦 Pre-deployment tasks starting..."

# Backup current state (optional)
if [ -f "/opt/apps/gate1/backend/.env" ]; then
    echo "📋 Backing up current .env..."
    cp /opt/apps/gate1/backend/.env /opt/apps/gate1/backend/.env.backup.$(date +%Y%m%d%H%M%S)
fi

# Save a copy of the database before anything in it is changed. If this
# fails, the deployment stops here and nothing has been touched.
BACKUP_DIR=/opt/apps/gate1/backups
mkdir -p "$BACKUP_DIR"
if docker compose ps | grep -q "gate1-db"; then
    BACKUP_FILE="$BACKUP_DIR/gate1-$(date +%Y%m%d%H%M%S).dump"
    echo "💾 Saving a copy of the database to $BACKUP_FILE..."
    docker compose exec -T db sh -c 'pg_dump -U "${POSTGRES_USER:-gate1}" -d "${POSTGRES_DB:-gate1}" -Fc' > "$BACKUP_FILE"
    test -s "$BACKUP_FILE" || { echo "❌ The database copy is empty; stopping before anything is changed."; exit 1; }
    # Keep the ten most recent copies
    ls -1t "$BACKUP_DIR"/gate1-*.dump 2>/dev/null | tail -n +11 | xargs -r rm --
    echo "✅ Database saved."
else
    echo "ℹ️  No database container yet; nothing to save."
fi

# Create required directories if they don't exist
echo "📁 Ensuring directory structure..."
mkdir -p /opt/apps/gate1/backend/storage/logs
mkdir -p /opt/apps/gate1/backend/storage/framework/cache
mkdir -p /opt/apps/gate1/backend/storage/framework/sessions
mkdir -p /opt/apps/gate1/backend/storage/framework/views
mkdir -p /opt/apps/gate1/backend/bootstrap/cache
mkdir -p /opt/apps/gate1/backend/public/dashboard

# Put application in maintenance mode (if running)
if docker compose ps | grep -q "gate1-app"; then
    echo "🔧 Entering maintenance mode..."
    docker compose exec -T app php artisan down --retry=60 || true
fi

echo "✅ Pre-deployment tasks complete"
