import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { describe, expect, it } from "vitest";
import { buildInstaller } from "../src/pages/graphify/installerScript";

describe("HexaLink installer script", () => {
  it("is filled in, holds no secret and keeps its here-strings", () => {
    const s = buildInstaller("https://portail.example.ca");
    expect(s).toContain("$Origin = 'https://portail.example.ca'");
    expect(s).not.toContain("__ORIGIN__");
    expect(s).not.toContain("__HOOK_JS__");
    expect(s).not.toContain("__CLAUDE_MD__");
    expect(s).not.toMatch(/akab_[A-Za-z0-9]{10}/);
    expect(s).toContain("Stop hook: before a session finishes");
    expect(s).toContain("## Toujours noter les connaissances dans le coffre Obsidian");
    expect(s.split("\r\n@'\r\n").length).toBe(1);
    expect((s.match(/^'@/gm) ?? []).length).toBe(2);
    if (process.env.INSTALLER_OUT) {
      mkdirSync(dirname(process.env.INSTALLER_OUT), { recursive: true });
      writeFileSync(process.env.INSTALLER_OUT, "\uFEFF" + s, "utf8");
    }
  });
});
