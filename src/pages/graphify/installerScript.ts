import template from "./installer-hexalink.ps1.txt?raw";
import claudeBlock from "./claude-md-block.md.txt?raw";
import hookJs from "./obsidian-stop.js.txt?raw";

export const CLAUDE_MD_BLOCK = claudeBlock.trim();
export const HOOK_JS = hookJs.trim();
export const INSTALLER_NAME = "installer-hexalink.ps1";

/**
 * The PowerShell installer, filled in with the portal's address. No secret inside: the API key is typed
 * by the person when the script asks for it. Windows line endings; the download adds a UTF-8 BOM
 * so Windows PowerShell 5.1 reads the accents.
 */
export function buildInstaller(origin: string): string {
  const fill = (s: string, token: string, value: string) => s.split(token).join(value);
  let out = fill(template, "__ORIGIN__", origin.replace(/'/g, ""));
  out = fill(out, "__CLAUDE_MD__", CLAUDE_MD_BLOCK);
  out = fill(out, "__HOOK_JS__", HOOK_JS);
  return out.replace(/\r\n/g, "\n").replace(/\n/g, "\r\n");
}

export function downloadInstaller(origin: string) {
  const blob = new Blob(["﻿" + buildInstaller(origin)], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = INSTALLER_NAME;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
