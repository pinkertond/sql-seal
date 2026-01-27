#!/bin/bash

# Build the project
pnpm build

# Generate timestamped manifest for deployment (do not modify source manifest)
node ./scripts/manifest_timestamp.mjs manifest.build.json

# Target directory
TARGET_DIR="/Users/David/Library/Mobile Documents/iCloud~md~obsidian/Documents/BSL GPT <26/.obsidian/plugins/sql-seal"

# Create target directory if it doesn't exist
mkdir -p "$TARGET_DIR"

# Copy relevant files
cp main.js "$TARGET_DIR/"
cp styles.css "$TARGET_DIR/"
cp manifest.build.json "$TARGET_DIR/manifest.json"

# Cleanup temporary manifest
rm -f manifest.build.json

echo "✓ Plugin built and deployed to: $TARGET_DIR"
