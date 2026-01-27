#!/bin/bash

# Build the project
pnpm build

# Target directory
TARGET_DIR="/Users/David/Library/Mobile Documents/iCloud~md~obsidian/Documents/BSL GPT <26/.obsidian/plugins/sql-seal"

# Create target directory if it doesn't exist
mkdir -p "$TARGET_DIR"

# Copy relevant files
cp main.js "$TARGET_DIR/"
cp styles.css "$TARGET_DIR/"
cp manifest.json "$TARGET_DIR/"

echo "✓ Plugin built and deployed to: $TARGET_DIR"
