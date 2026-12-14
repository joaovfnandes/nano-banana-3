#!/usr/bin/env node
/**
 * nb3.mjs — Automation CLI for Google AI Studio "Nano Banana 3" (gemini-nano-banana-3)
 * via Brave CDP (background tab, Thinking Level = High, native full-res blob extraction).
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const USAGE = `Usage:
  nb3.mjs --prompt "..." --out ./out.png [options]
  nb3.mjs --batch jobs.json [--concurrency 2] [options]

Options:
  --prompt <text>         Prompt text (or use --prompt-file <path>)
  --prompt-file <path>    Read prompt text from file
  --ref <path>            Reference image path (repeatable)
  --out <path>            Output file path (.jpg, .png, .webp)
  --aspect <ratio>        Auto (default), 1:1, 16:9, 9:16, 4:3, 3:4, 3:2, 2:3, etc.
  --res <size>            Auto, 1K, 2K (default), 4K, 8K
  --bg <mode>             Auto (default), Opaque, Transparent
  --format <mode>         images (default: Images only) | both (Images & text)
  --grounding             Keep Google Search & Image Search enabled (default: OFF)
  --resize <WxH!>         Optional resize via /usr/bin/magick (e.g. 1920x1080!)
  --quality <1-100>       Optional output quality for .webp/.jpg (default: 92)
  --user <0|1|auto>       Google AI Studio /u/<N>/ account (default: auto)
  --cdp <url>             CDP endpoint (default: http://127.0.0.1:9222)
  --timeout <sec>         Max wait per generation in seconds (default: 180)
  --batch <jobs.json>     JSON array of job objects { prompt, ref, out, ... }
  --concurrency <N>       Parallel background tabs in --batch mode (default: 1)
  -h, --help              Show this help
`;

function parseArgs(argv) {
  const opts = {
    refs: [],
    aspect: "Auto",
    res: "2K",
    bg: "Auto",
    format: "images",
    grounding: false,
    quality: 92,
    user: "auto",
    cdp: "http://127.0.0.1:9222",
    timeout: 180,
    concurrency: 1,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${a}`);
      return argv[++i];
    };
    if (a === "-h" || a === "--help") {
      console.log(USAGE);
      process.exit(0);
    } else if (a === "--prompt") opts.prompt = next();
    else if (a === "--prompt-file") opts.promptFile = next();
    else if (a === "--ref") opts.refs.push(next());
    else if (a === "--out") opts.out = next();
    else if (a === "--aspect") opts.aspect = next();
    else if (a === "--res") opts.res = next();
    else if (a === "--bg") opts.bg = next();
    else if (a === "--format") opts.format = next();
    else if (a === "--grounding") opts.grounding = true;
    else if (a === "--resize") opts.resize = next();
    else if (a === "--quality") opts.quality = Number(next());
    else if (a === "--user") opts.user = next();
    else if (a === "--cdp") opts.cdp = next();
    else if (a === "--timeout") opts.timeout = Number(next());
    else if (a === "--batch") opts.batch = next();
    else if (a === "--concurrency") opts.concurrency = Math.max(1, Number(next()) || 1);
    else throw new Error(`Unknown flag: ${a}`);
  }
  if (opts.promptFile && !opts.prompt) {
    opts.prompt = fs.readFileSync(path.resolve(opts.promptFile), "utf8").trim();
  }
  return opts;
}

class CDPClient {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.code}: ${msg.error.message}`));
        else resolve(msg.result);
      }
    });
  }
  call(method, params = {}, sessionId) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  close() {
    this.ws.close();
  }
}

async function connectCDP(cdpBase) {
  const version = await fetch(`${cdpBase.replace(/\/$/, "")}/json/version`).then((r) => {
    if (!r.ok) throw new Error(`CDP HTTP ${r.status}`);
    return r.json();
  });
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true });
    ws.addEventListener("error", (e) => rej(new Error("CDP WebSocket connection failed")), { once: true });
  });
  return new CDPClient(ws);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function evalJS(cdp, sessionId, expression, awaitPromise = false) {
  const res = await cdp.call("Runtime.evaluate", {
    expression,
    awaitPromise,
    returnByValue: true,
  }, sessionId);
  if (res.exceptionDetails) {
    const text = res.exceptionDetails.exception?.description || res.exceptionDetails.text || "JS exception";
    throw new Error(text);
  }
  return res.result?.value;
}

async function openReadySession(cdp, userOpt) {
  const candidates = userOpt === "auto" ? ["0", "1"] : [String(userOpt)];
  let lastErr;
  for (const u of candidates) {
    const url = `https://aistudio.google.com/u/${u}/prompts/new_chat?model=gemini-nano-banana-3`;
    const { targetId } = await cdp.call("Target.createTarget", { url, background: true });
    const { sessionId } = await cdp.call("Target.attachToTarget", { targetId, flatten: true });
    try {
      await cdp.call("Runtime.enable", {}, sessionId);
      await cdp.call("DOM.enable", {}, sessionId);
      await cdp.call("Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId);
      await cdp.call("Emulation.setDeviceMetricsOverride", {
        width: 1440, height: 900, deviceScaleFactor: 1, mobile: false,
      }, sessionId);

      for (let i = 0; i < 35; i++) {
        const ready = await evalJS(
          cdp,
          sessionId,
          `Boolean(document.querySelector('textarea[aria-label="Enter a prompt"]') && document.querySelector('mat-select[aria-label="Thinking Level"]'))`
        );
        if (ready) {
          return { targetId, sessionId, user: u };
        }
        await sleep(350);
      }
      lastErr = new Error(`AI Studio /u/${u}/ did not become ready (login or viewport issue)`);
    } catch (err) {
      lastErr = err;
    }
    await cdp.call("Emulation.clearDeviceMetricsOverride", {}, sessionId).catch(() => {});
    await cdp.call("Target.closeTarget", { targetId }).catch(() => {});
  }
  throw lastErr || new Error("Failed to open AI Studio Playground");
}

async function selectMatOption(cdp, sessionId, ariaLabel, targetValue) {
  const res = await evalJS(cdp, sessionId, `(async () => {
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    const sel = document.querySelector('mat-select[aria-label=${JSON.stringify(ariaLabel)}]');
    if (!sel) return { error: "Select not found" };
    const wanted = ${JSON.stringify(targetValue.toLowerCase())};
    const read = () => (sel.textContent || "").trim();
    if (read().toLowerCase() === wanted) return { selected: read() };

    sel.scrollIntoView({ block: "center" });
    sel.focus();
    for (let i = 0; i < 20; i++) {
      const before = read();
      if (before.toLowerCase() === wanted) return { selected: before };
      sel.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", code: "ArrowUp", keyCode: 38, bubbles: true }));
      await wait(35);
      if (read() === before) break;
    }
    for (let i = 0; i < 25; i++) {
      const cur = read();
      if (cur.toLowerCase() === wanted) return { selected: cur };
      sel.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", code: "ArrowDown", keyCode: 40, bubbles: true }));
      await wait(35);
      if (read() === cur) break;
    }
    return { error: "Option not found (ended at " + read() + ")" };
  })()`, true);

  if (res?.error) throw new Error(`${ariaLabel}: ${res.error}`);
  if (!res?.selected || res.selected.toLowerCase() !== targetValue.toLowerCase()) {
    throw new Error(`Failed setting ${ariaLabel} -> ${targetValue} (got "${res?.selected}")`);
  }
  return res.selected;
}

async function runSingleJob(cdp, job) {
  const tStart = Date.now();
  const refPaths = (job.refs || []).map((p) => {
    const abs = path.resolve(p);
    if (!fs.existsSync(abs)) throw new Error(`Reference file not found: ${abs}`);
    return abs;
  });
  if (!job.prompt) throw new Error("Missing --prompt");
  if (!job.out) throw new Error("Missing --out");

  const { targetId, sessionId, user } = await openReadySession(cdp, job.user || "auto");
  try {
    // 1. Ensure Nano Banana 3 settings & MANDATORY Thinking Level = High
    await selectMatOption(cdp, sessionId, "Thinking Level", "High");
    if (job.aspect && job.aspect !== "Auto") {
      await selectMatOption(cdp, sessionId, "Aspect ratio", job.aspect);
    } else {
      await selectMatOption(cdp, sessionId, "Aspect ratio", "Auto");
    }
    if (job.res) {
      await selectMatOption(cdp, sessionId, "Resolution", job.res);
    }

    const wantFormat = (job.format === "both") ? "Images & text" : "Images only";
    const wantBg = job.bg || "Auto";
    const wantGrounding = Boolean(job.grounding);

    await evalJS(cdp, sessionId, `(async () => {
      const wait = (ms) => new Promise(r => setTimeout(r, ms));
      const clickRadio = (label) => {
        const l = label.toLowerCase();
        const btn = [...document.querySelectorAll('button[role="radio"]')].find(b =>
          (b.textContent || "").trim().toLowerCase().endsWith(l)
        );
        if (btn && btn.getAttribute("aria-checked") !== "true") btn.click();
      };
      clickRadio(${JSON.stringify(wantFormat)});
      clickRadio(${JSON.stringify(wantBg)});

      for (const name of ["Grounding with Google Search", "Image search"]) {
        const sw = document.querySelector('[role="switch"][aria-label="' + name + '"]');
        if (sw) {
          const isOn = sw.getAttribute("aria-checked") === "true";
          if (isOn !== ${wantGrounding}) sw.click();
        }
      }
      await wait(120);
    })()`, true);

    // 2. Upload reference images cleanly via CDP DOM.setFileInputFiles
    if (refPaths.length > 0) {
      let fileNodeId = 0;
      const doc = await cdp.call("DOM.getDocument", { depth: -1 }, sessionId);
      const q = await cdp.call("DOM.querySelector", {
        nodeId: doc.root.nodeId,
        selector: 'input[type="file"]',
      }, sessionId);
      fileNodeId = q.nodeId;
      if (!fileNodeId) throw new Error('input[type="file"] not found in AI Studio');

      await cdp.call("DOM.setFileInputFiles", { nodeId: fileNodeId, files: refPaths }, sessionId);
      // Wait for attachments to register & upload
      await evalJS(cdp, sessionId, `(async () => {
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        for (let i = 0; i < 40; i++) {
          await wait(300);
          const composer = document.querySelector("footer, [role=contentinfo]") || document.body;
          const previews = composer.querySelectorAll("img, ms-image-chunk, .attachment, .media-chip, [aria-label*='Remove']").length;
          const spinners = document.querySelectorAll("mat-progress-bar, mat-spinner").length;
          if (previews > 0 && spinners === 0 && i >= 3) return true;
        }
        return false;
      })()`, true);
    }

    // 3. Snapshot existing model-turn blobs, enter prompt, click Run
    const beforeBlobs = await evalJS(
      cdp,
      sessionId,
      `[...document.querySelectorAll('.model-prompt-container img[src^="blob:"], [data-turn-role="Model"] img[src^="blob:"], ms-image-chunk img[src^="blob:"]')].map(i => i.src)`
    );
    const beforeSet = new Set(beforeBlobs || []);

    const submitted = await evalJS(cdp, sessionId, `(async () => {
      const wait = (ms) => new Promise(r => setTimeout(r, ms));
      const ta = document.querySelector('textarea[aria-label="Enter a prompt"]');
      if (!ta) throw new Error("Prompt textarea missing");
      ta.focus();
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
      setter.call(ta, ${JSON.stringify(job.prompt)});
      ta.dispatchEvent(new InputEvent("input", { bubbles: true, data: " ", inputType: "insertText" }));
      ta.dispatchEvent(new Event("change", { bubbles: true }));

      for (let i = 0; i < 30; i++) {
        await wait(120);
        const btn = [...document.querySelectorAll("button")].find(b => /^Run\\b/i.test((b.textContent || "").trim()));
        if (btn && !btn.disabled && btn.getAttribute("aria-disabled") !== "true") {
          btn.click();
          return true;
        }
      }
      throw new Error("Run button remained disabled");
    })()`, true);
    if (!submitted) throw new Error("Failed to submit prompt");

    // 4. Poll until new full-resolution blob image renders inside a Model turn & generation completes
    const timeoutMs = (job.timeout || 180) * 1000;
    const deadline = Date.now() + timeoutMs;
    let foundSrc = null;

    while (Date.now() < deadline) {
      await sleep(600);
      const status = await evalJS(cdp, sessionId, `(() => {
        const before = new Set(${JSON.stringify([...beforeSet])});
        const turns = [...document.querySelectorAll('ms-chat-turn')];
        for (const t of turns) {
          const mc = t.querySelector('.model-prompt-container, [data-turn-role="Model"]');
          if (mc) mc.scrollIntoView({ block: 'center' });
        }
        const imgs = [...document.querySelectorAll('.model-prompt-container img[src^="blob:"], [data-turn-role="Model"] img[src^="blob:"]')]
          .filter(img => !before.has(img.src))
          .filter(img => img.complete && img.naturalWidth >= 256 && img.naturalHeight >= 256);
        const stopBtn = [...document.querySelectorAll("button")].find(b => /^Stop\\b/i.test((b.textContent || "").trim()));
        const errEl = document.querySelector(".error-message, ms-error-chunk");
        return {
          src: imgs.length ? imgs[imgs.length - 1].src : null,
          w: imgs.length ? imgs[imgs.length - 1].naturalWidth : 0,
          h: imgs.length ? imgs[imgs.length - 1].naturalHeight : 0,
          running: Boolean(stopBtn),
          error: errEl ? (errEl.textContent || "").trim().slice(0, 200) : null,
        };
      })()`);

      if (status?.error) throw new Error(`AI Studio error: ${status.error}`);
      if (status?.src && !status.running) {
        foundSrc = status.src;
        break;
      }
    }
    if (!foundSrc) throw new Error(`Timed out after ${job.timeout || 180}s waiting for generated image`);

    // 5. Extract raw blob bytes from browser context
    await sleep(300);
    const extracted = await evalJS(cdp, sessionId, `(async () => {
      const targetUrl = ${JSON.stringify(foundSrc)};
      const img = [...document.querySelectorAll("img")].find(i => i.src === targetUrl);
      const resp = await fetch(targetUrl);
      const blob = await resp.blob();
      const buf = new Uint8Array(await blob.arrayBuffer());
      let bin = "";
      const CHUNK = 32768;
      for (let i = 0; i < buf.length; i += CHUNK) {
        bin += String.fromCharCode.apply(null, buf.subarray(i, i + CHUNK));
      }
      return {
        b64: btoa(bin),
        mime: blob.type || "image/png",
        bytes: buf.length,
        width: img ? img.naturalWidth : 0,
        height: img ? img.naturalHeight : 0,
      };
    })()`, true);

    const rawBuf = Buffer.from(extracted.b64, "base64");
    const outPath = path.resolve(job.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });

    const outExt = path.extname(outPath).toLowerCase();
    const rawExt = extracted.mime.includes("png") ? ".png" : extracted.mime.includes("webp") ? ".webp" : ".jpg";
    const needMagick = Boolean(job.resize) || (outExt !== rawExt && (outExt === ".webp" || outExt === ".png" || outExt === ".jpg" || outExt === ".jpeg"));

    if (needMagick && fs.existsSync("/usr/bin/magick")) {
      const tmpPath = `${outPath}.raw${rawExt}`;
      fs.writeFileSync(tmpPath, rawBuf);
      const magickArgs = [tmpPath];
      if (job.resize) magickArgs.push("-resize", job.resize);
      if (outExt === ".webp" || outExt === ".jpg" || outExt === ".jpeg") {
        magickArgs.push("-quality", String(job.quality ?? 92));
      }
      magickArgs.push(outPath);
      execFileSync("/usr/bin/magick", magickArgs);
      fs.unlinkSync(tmpPath);
    } else {
      fs.writeFileSync(outPath, rawBuf);
    }

    const elapsedSec = Number(((Date.now() - tStart) / 1000).toFixed(1));
    return {
      ok: true,
      out: outPath,
      width: extracted.width,
      height: extracted.height,
      bytes: fs.statSync(outPath).size,
      rawBytes: extracted.bytes,
      mime: extracted.mime,
      thinkingLevel: "High",
      user: `/u/${user}/`,
      elapsedSec,
    };
  } finally {
    await cdp.call("Emulation.setFocusEmulationEnabled", { enabled: false }, sessionId).catch(() => {});
    await cdp.call("Emulation.clearDeviceMetricsOverride", {}, sessionId).catch(() => {});
    await cdp.call("Target.closeTarget", { targetId }).catch(() => {});
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cdp = await connectCDP(opts.cdp);
  try {
    if (opts.batch) {
      const rawJobs = JSON.parse(fs.readFileSync(path.resolve(opts.batch), "utf8"));
      if (!Array.isArray(rawJobs)) throw new Error("--batch file must be a JSON array");
      const jobs = rawJobs.map((j) => ({
        ...opts,
        ...j,
        refs: j.refs ? j.refs : (j.ref ? (Array.isArray(j.ref) ? j.ref : [j.ref]) : opts.refs),
      }));
      const results = new Array(jobs.length);
      let cursor = 0;
      const workers = Array.from({ length: Math.min(opts.concurrency, jobs.length) }, async () => {
        while (cursor < jobs.length) {
          const idx = cursor++;
          results[idx] = await runSingleJob(cdp, jobs[idx]);
        }
      });
      await Promise.all(workers);
      console.log(JSON.stringify({ ok: true, count: results.length, results }, null, 2));
    } else {
      const res = await runSingleJob(cdp, opts);
      console.log(JSON.stringify(res, null, 2));
    }
  } finally {
    cdp.close();
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err?.message || String(err) }));
  process.exit(1);
});
