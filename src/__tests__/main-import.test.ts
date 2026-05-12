import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";

describe("main.tsx regression guard", () => {
  it("imports App from ./App", () => {
    const content = readFileSync(resolve(__dirname, "../main.tsx"), "utf-8");
    expect(content).toContain('import App from "./App"');
  });

  it("wraps in React.StrictMode", () => {
    const content = readFileSync(resolve(__dirname, "../main.tsx"), "utf-8");
    expect(content).toContain("React.StrictMode");
  });

  it("imports index.css", () => {
    const content = readFileSync(resolve(__dirname, "../main.tsx"), "utf-8");
    expect(content).toContain('./index.css');
  });
});
