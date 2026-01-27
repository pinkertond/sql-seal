#!/bin/bash

echo "🔄 Fetching updates from upstream..."
git fetch upstream

echo "🔀 Merging upstream changes..."
git merge upstream/main -m "Merge upstream updates"

if [ $? -ne 0 ]; then
    echo "❌ Merge conflicts detected. Please resolve them manually."
    exit 1
fi

echo "✓ Upstream updates merged successfully"
echo ""
echo "📦 Building and deploying..."
./scripts/deploy.sh
