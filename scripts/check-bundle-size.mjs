#!/usr/bin/env node
/**
 * Bundle Size Verification Script
 * 
 * Checks that the app bundle (excluding whisper model files) stays under 30MB.
 * Run after `npm run tauri build` to verify compliance.
 * 
 * Usage: node scripts/check-bundle-size.mjs
 */

import { readdirSync, statSync } from "fs";
import { join, extname } from "path";
import { platform } from "os";

const MAX_BUNDLE_SIZE_MB = 30;
const MAX_BUNDLE_SIZE_BYTES = MAX_BUNDLE_SIZE_MB * 1024 * 1024;

// Whisper model file extensions and patterns to exclude from size calculation
const EXCLUDED_PATTERNS = [
  /\.bin$/,           // Whisper model weights (ggml-*.bin)
  /ggml-.*$/,        // Any ggml model file
  /whisper.*model/i,  // Whisper model directories
];

function shouldExclude(filePath) {
  return EXCLUDED_PATTERNS.some((pattern) => pattern.test(filePath));
}

function getDirectorySize(dirPath) {
  let totalSize = 0;
  let excludedSize = 0;
  let fileCount = 0;

  function walk(dir) {
    try {
      const entries = readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (shouldExclude(fullPath)) {
            excludedSize += getSubtreeSize(fullPath);
          } else {
            walk(fullPath);
          }
        } else if (entry.isFile()) {
          const size = statSync(fullPath).size;
          if (shouldExclude(fullPath)) {
            excludedSize += size;
          } else {
            totalSize += size;
            fileCount++;
          }
        }
      }
    } catch (e) {
      // Directory may not exist yet
    }
  }

  function getSubtreeSize(dir) {
    let size = 0;
    try {
      const entries = readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) {
          size += getSubtreeSize(fullPath);
        } else if (entry.isFile()) {
          size += statSync(fullPath).size;
        }
      }
    } catch (e) {}
    return size;
  }

  walk(dirPath);
  return { totalSize, excludedSize, fileCount };
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// Determine bundle output path based on platform
function getBundlePath() {
  const base = "src-tauri/target/release/bundle";
  const os = platform();
  if (os === "darwin") return join(base, "macos");
  if (os === "win32") return join(base, "nsis");
  return join(base, "deb"); // Linux fallback
}

// Also check the raw binary size
function getBinaryPath() {
  const os = platform();
  if (os === "darwin") return "src-tauri/target/release/meeting-assistant";
  if (os === "win32") return "src-tauri/target/release/meeting-assistant.exe";
  return "src-tauri/target/release/meeting-assistant";
}

// Check frontend dist size
function checkFrontendSize() {
  const distPath = "dist";
  const result = getDirectorySize(distPath);
  console.log(`\n📦 Frontend (dist/):`);
  console.log(`   Size: ${formatSize(result.totalSize)} (${result.fileCount} files)`);
  if (result.totalSize > 2 * 1024 * 1024) {
    console.log(`   ⚠️  Frontend is over 2MB - consider code splitting`);
  } else {
    console.log(`   ✅ Frontend size is good`);
  }
  return result.totalSize;
}

// Check binary size
function checkBinarySize() {
  const binaryPath = getBinaryPath();
  try {
    const size = statSync(binaryPath).size;
    console.log(`\n🔧 Binary (${binaryPath}):`);
    console.log(`   Size: ${formatSize(size)}`);
    if (size > 25 * 1024 * 1024) {
      console.log(`   ⚠️  Binary is over 25MB - review dependencies`);
    } else {
      console.log(`   ✅ Binary size is good`);
    }
    return size;
  } catch (e) {
    console.log(`\n🔧 Binary: not found (build first with 'npm run tauri build')`);
    return 0;
  }
}

// Check full bundle
function checkBundleSize() {
  const bundlePath = getBundlePath();
  const result = getDirectorySize(bundlePath);

  console.log(`\n📦 Bundle (${bundlePath}):`);
  console.log(`   Total size (excl. models): ${formatSize(result.totalSize)}`);
  console.log(`   Excluded model files: ${formatSize(result.excludedSize)}`);
  console.log(`   Files counted: ${result.fileCount}`);

  return result.totalSize;
}

// Main
console.log("═══════════════════════════════════════════");
console.log("  Meeting Assistant - Bundle Size Check");
console.log(`  Maximum allowed: ${MAX_BUNDLE_SIZE_MB} MB (excl. whisper model)`);
console.log("═══════════════════════════════════════════");

const frontendSize = checkFrontendSize();
const binarySize = checkBinarySize();
const bundleSize = checkBundleSize();

// Use the larger of binary+frontend or bundle as the effective size
const effectiveSize = Math.max(bundleSize, binarySize + frontendSize);

console.log("\n───────────────────────────────────────────");
console.log(`  Effective bundle size: ${formatSize(effectiveSize)}`);
console.log(`  Budget: ${formatSize(MAX_BUNDLE_SIZE_BYTES)}`);
console.log(`  Remaining: ${formatSize(MAX_BUNDLE_SIZE_BYTES - effectiveSize)}`);

if (effectiveSize > MAX_BUNDLE_SIZE_BYTES) {
  console.log(`\n  ❌ FAIL: Bundle exceeds ${MAX_BUNDLE_SIZE_MB}MB limit!`);
  console.log("  Actions to reduce size:");
  console.log("    - Check for unnecessary Cargo dependencies");
  console.log("    - Ensure opt-level='z' and lto=true in Cargo.toml");
  console.log("    - Remove unused frontend dependencies");
  console.log("    - Enable strip=true in release profile");
  console.log("───────────────────────────────────────────\n");
  process.exit(1);
} else {
  console.log(`\n  ✅ PASS: Bundle is within ${MAX_BUNDLE_SIZE_MB}MB limit`);
  console.log("───────────────────────────────────────────\n");
  process.exit(0);
}
