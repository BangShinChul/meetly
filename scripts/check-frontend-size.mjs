#!/usr/bin/env node
/**
 * Quick frontend-only size check.
 * Run after `npm run build` to verify frontend stays lean.
 * Does not require a full Tauri build.
 */

import { readdirSync, statSync } from "fs";
import { join } from "path";

const MAX_FRONTEND_MB = 2;

function getDirSize(dir) {
  let size = 0;
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      size += entry.isDirectory() ? getDirSize(p) : statSync(p).size;
    }
  } catch {}
  return size;
}

const size = getDirSize("dist");
const mb = (size / (1024 * 1024)).toFixed(2);
const ok = size < MAX_FRONTEND_MB * 1024 * 1024;

console.log(`Frontend dist: ${mb} MB ${ok ? "✅" : "❌ OVER " + MAX_FRONTEND_MB + "MB"}`);
process.exit(ok ? 0 : 1);
