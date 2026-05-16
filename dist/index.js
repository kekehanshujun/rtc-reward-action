"use strict";

const fs = require("fs");

function input(name, fallback = "") {
  const upper = name.toUpperCase();
  const candidates = [
    `INPUT_${upper}`,
    `INPUT_${upper.replace(/-/g, "_")}`,
    `INPUT_${upper.replace(/_/g, "-")}`
  ];
  for (const key of candidates) {
    if (Object.prototype.hasOwnProperty.call(process.env, key)) {
      return (process.env[key] || "").trim();
    }
  }
  return fallback;
}

function setFailed(message) {
  console.error(`::error::${message}`);
  process.exitCode = 1;
}

function setOutput(name, value) {
  const output = process.env.GITHUB_OUTPUT;
  if (!output) return;
  fs.appendFileSync(output, `${name}=${String(value ?? "")}\n`);
}

function mask(value) {
  if (value) console.log(`::add-mask::${value}`);
}

function normalizeNodeUrl(value) {
  const raw = (value || "").trim().replace(/\/+$/, "");
  if (!raw) throw new Error("node-url is required");
  return raw;
}

function parseAmount(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("amount must be a positive number");
  }
  return amount;
}

function parseBool(value) {
  return ["1", "true", "yes", "on"].includes(String(value || "").trim().toLowerCase());
}

function readEvent() {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) throw new Error("GITHUB_EVENT_PATH is not set");
  return JSON.parse(fs.readFileSync(eventPath, "utf8"));
}

function parseWalletFromText(text) {
  if (!text) return "";
  const patterns = [
    /\b(RTC[a-fA-F0-9]{40})\b/,
    /(?:rtc\s*)?(?:wallet|miner(?:[_ -]?id)?|payout)\s*[:=]\s*`?([A-Za-z0-9_.:-]{3,96})`?/i
  ];
  for (const pattern of patterns) {
    const match = String(text).match(pattern);
    if (match && match[1]) return match[1].replace(/[),.;\]]+$/, "");
  }
  return "";
}

function githubApiBase() {
  return process.env.GITHUB_API_URL || "https://api.github.com";
}

async function githubRequest(path, token, options = {}) {
  if (!token) throw new Error("repo-token is required for GitHub API calls");
  const response = await fetch(`${githubApiBase()}${path}`, {
    ...options,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(options.headers || {})
    }
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  if (!response.ok) {
    const message = data.message || `${path} returned ${response.status}`;
    throw new Error(message);
  }
  return data;
}

async function readWalletFile({ owner, repo, ref, path, token }) {
  try {
    const data = await githubRequest(
      `/repos/${owner}/${repo}/contents/${encodeURIComponent(path)}?ref=${encodeURIComponent(ref)}`,
      token
    );
    if (!data.content) return "";
    const decoded = Buffer.from(data.content, data.encoding || "base64").toString("utf8");
    return parseWalletFromText(decoded) || decoded.trim().split(/\s+/)[0] || "";
  } catch (error) {
    console.log(`Wallet file not used: ${error.message}`);
    return "";
  }
}

async function resolveWallet({ explicitWallet, event, token, walletFile }) {
  if (explicitWallet) return explicitWallet;
  const bodyWallet = parseWalletFromText(event.pull_request?.body || "");
  if (bodyWallet) return bodyWallet;

  const repoFull = process.env.GITHUB_REPOSITORY || "";
  const [owner, repo] = repoFull.split("/");
  const ref = event.pull_request?.head?.sha || event.pull_request?.head?.ref || process.env.GITHUB_SHA;
  if (!owner || !repo || !ref) return "";
  return readWalletFile({ owner, repo, ref, path: walletFile, token });
}

async function transferRtc({ nodeUrl, adminKey, from, to, amount, reason, dryRun }) {
  if (dryRun) {
    return { ok: true, dry_run: true, tx_hash: "dry-run", pending_id: "dry-run" };
  }

  const response = await fetch(`${nodeUrl}/wallet/transfer`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Admin-Key": adminKey
    },
    body: JSON.stringify({
      from_miner: from,
      to_miner: to,
      amount_rtc: amount,
      reason
    })
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  if (!response.ok || data.ok === false) {
    throw new Error(data.error || data.reason || `RustChain transfer failed with ${response.status}`);
  }
  return data;
}

async function postPrComment({ event, token, wallet, amount, dryRun, result }) {
  const repoFull = process.env.GITHUB_REPOSITORY || "";
  const [owner, repo] = repoFull.split("/");
  const number = event.pull_request?.number;
  if (!owner || !repo || !number) return;

  const lines = [
    "## RTC reward",
    "",
    dryRun
      ? `Dry run completed. ${amount} RTC would be awarded to \`${wallet}\`.`
      : `Queued ${amount} RTC for \`${wallet}\`.`,
    "",
    `Source wallet: \`${input("wallet-from")}\``
  ];
  if (result.tx_hash) lines.push(`Transfer hash: \`${result.tx_hash}\``);
  if (result.pending_id) lines.push(`Pending transfer ID: \`${result.pending_id}\``);
  lines.push("", "_Posted by rtc-reward-action._");

  await githubRequest(`/repos/${owner}/${repo}/issues/${number}/comments`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ body: lines.join("\n") })
  });
}

async function main() {
  const event = readEvent();
  const merged = event.pull_request?.merged === true;
  if (!merged) {
    console.log("Pull request is not merged; no reward will be sent.");
    return;
  }

  const nodeUrl = normalizeNodeUrl(input("node-url"));
  const amount = parseAmount(input("amount", "5"));
  const from = input("wallet-from");
  const adminKey = input("admin-key");
  const token = input("repo-token") || process.env.GITHUB_TOKEN;
  const dryRun = parseBool(input("dry-run", "false"));
  const explicitWallet = input("wallet");
  const walletFile = input("wallet-file", ".rtc-wallet");

  mask(adminKey);
  mask(token);

  if (!from) throw new Error("wallet-from is required");
  if (!dryRun && !adminKey) throw new Error("admin-key is required unless dry-run is true");

  const wallet = await resolveWallet({ explicitWallet, event, token, walletFile });
  if (!wallet) {
    throw new Error("No recipient wallet found in input, PR body, or .rtc-wallet");
  }

  const prNumber = event.pull_request?.number || "unknown";
  const reason = `github_pr_reward:${process.env.GITHUB_REPOSITORY || "unknown"}#${prNumber}`;
  const result = await transferRtc({ nodeUrl, adminKey, from, to: wallet, amount, reason, dryRun });

  await postPrComment({ event, token, wallet, amount, dryRun, result });
  setOutput("wallet", wallet);
  setOutput("amount", amount);
  setOutput("dry-run", dryRun);
  setOutput("tx-hash", result.tx_hash || "");
  setOutput("pending-id", result.pending_id || "");
  console.log(`RTC reward action completed for ${wallet}.`);
}

main().catch((error) => {
  setFailed(error.message);
});
