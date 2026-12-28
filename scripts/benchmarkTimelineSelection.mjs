/**
 * Measures real timeline selection latency in Chrome against the running Vite app.
 *
 * The script opens a chart JSON fixture through the public document API, seeks
 * to a music-dense beat, discovers rendered notes through the public hit-test
 * API, and drives real mouse input through CDP. It reports browser Event Timing,
 * long tasks, frame stages, and session/Inspector render timings separately.
 */
/* eslint-disable max-lines -- the benchmark keeps browser and semantic checks together. */
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CdpClient,
  reservePort,
  terminateProcess,
  waitForTarget,
} from "../src/test/cdpHarness.mjs";

const DEFAULT_FIXTURE = "D:\\temp\\rpe-fw-bench\\chart.json";
const DEFAULT_PORT = "44524";
const DEFAULT_BEAT = "668";
const DEFAULT_WAIT_MS = "900";

/** Read one `--name=value` option and fall back when omitted. */
function option(argv, name, fallback) {
  const prefix = `--${name}=`;
  return argv.find((value) => value.startsWith(prefix))?.slice(prefix.length) ?? fallback;
}

const args = process.argv.slice(2);
const fixturePath = option(args, "fixture", process.env.RPE_SELECTION_FIXTURE ?? DEFAULT_FIXTURE);
const frontendPort = Number(option(args, "port", process.env.REDUX_FRONTEND_PORT ?? DEFAULT_PORT));
const targetBeat = Number(option(args, "beat", DEFAULT_BEAT));
const waitMs = Number(option(args, "wait", DEFAULT_WAIT_MS));
const requestedClicks = Number(option(args, "clicks", "8"));
const profileSelection = args.includes("--cpu-profile");
const verifySemantics = args.includes("--verify-semantics");
if (
  !Number.isInteger(frontendPort) ||
  frontendPort < 1 ||
  frontendPort > 65535 ||
  !Number.isFinite(targetBeat) ||
  targetBeat < 0 ||
  !Number.isFinite(waitMs) ||
  waitMs < 0 ||
  !Number.isInteger(requestedClicks) ||
  requestedClicks < 2
) {
  throw new Error("Invalid benchmark options");
}

const fixture = readFileSync(fixturePath);
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** Find a Chromium executable in the usual Windows locations. */
function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      readFileSync(candidate, { flag: "r" });
      return candidate;
    } catch {
      // Try the next conventional installation location.
    }
  }
  throw new Error("Chrome was not found; set CHROME_PATH to a Chromium executable.");
}

/** Return concise quantiles for a millisecond sample set. */
function summarize(values) {
  const sorted = values.filter(Number.isFinite).sort((left, right) => left - right);
  const at = (quantile) =>
    sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * quantile))] : 0;
  const round = (value) => Math.round(value * 100) / 100;
  return {
    count: sorted.length,
    p50: round(at(0.5)),
    p95: round(at(0.95)),
    max: round(at(1)),
    average: round(sorted.reduce((sum, value) => sum + value, 0) / (sorted.length || 1)),
  };
}

/** Summarize the raw browser collection for one measured action. */
function summarizeProbe(raw, wallMs) {
  const frames = raw.frames ?? [];
  const activeFrames = frames.filter((frame) => frame.timeline || frame.preview);
  const interactiveEvents = (raw.events ?? []).filter((event) =>
    ["pointerdown", "pointerup", "click"].includes(event.name),
  );
  return {
    observationWindowMs: wallMs,
    eventTiming: summarize((raw.events ?? []).map((event) => event.duration)),
    inputEventTiming: summarize(interactiveEvents.map((event) => event.duration)),
    inputProcessingMs: summarize(
      interactiveEvents.map((event) => event.processingEnd - event.processingStart),
    ),
    longTasks: summarize((raw.longtasks ?? []).map((event) => event.duration)),
    activeFrames: activeFrames.length,
    frameTotalMs: summarize(frames.map((frame) => frame.totalMs)),
    timelineMs: summarize(frames.map((frame) => frame.timelineMs).filter((value) => value > 0)),
    previewMs: summarize(frames.map((frame) => frame.previewMs).filter((value) => value > 0)),
    sessionRenders: summarize((raw.sessions ?? []).map((sample) => sample.durationMs)),
    sessionRenderCount: (raw.sessions ?? []).length,
    sessionRenderEntries: raw.sessions ?? [],
    previewRenders: summarize((raw.previews ?? []).map((sample) => sample.totalMs)),
    previewRenderCount: (raw.previews ?? []).length,
    eventEntries: raw.events ?? [],
    longTaskEntries: raw.longtasks ?? [],
    loafEntries: raw.loaf ?? [],
    frameEntries: activeFrames.map((frame) => ({
      timelineMs: frame.timelineMs,
      previewMs: frame.previewMs,
      totalMs: frame.totalMs,
      previewSelectionChanged: frame.previewSelectionChanged,
    })),
  };
}

/** Reset the probe buckets while keeping observer callbacks attached. */
const RESET_PROBE = `(()=>{const p=window.__selectionBenchmark;
for(const key of ["events","longtasks","frames","sessions","previews","notifies","loaf"])p[key].length=0;
return true})()`;

/** Install stable global arrays and PerformanceObserver callbacks once. */
const INSTALL_PROBE = `(()=>{
const p=globalThis.__selectionBenchmark??(globalThis.__selectionBenchmark={events:[],longtasks:[],frames:[],sessions:[],previews:[],notifies:[],loaf:[]});
p.observers?.forEach((observer)=>observer.disconnect());
p.observers=[];
const observer=(key,type,extra={})=>{
  const next=new PerformanceObserver((list)=>{for(const entry of list.getEntries())p[key].push({
    name:entry.name,duration:entry.duration,startTime:entry.startTime,
    processingStart:entry.processingStart,processingEnd:entry.processingEnd,
    interactionId:entry.interactionId??null,
    attribution:entry.attribution?.map((item)=>({name:item.name,containerType:item.containerType,
      containerSrc:item.containerSrc,containerId:item.containerId})) ?? [],
    blockingDuration:entry.blockingDuration,renderStart:entry.renderStart,
    styleAndLayoutStart:entry.styleAndLayoutStart,firstUIEventTimestamp:entry.firstUIEventTimestamp,
    scripts:entry.scripts?.map((script)=>({duration:script.duration,invoker:script.invoker,
      functionName:script.sourceFunctionName,url:script.sourceURL})),
  })});
  next.observe({type,...extra});
  p.observers.push(next);
};
observer("events","event",{durationThreshold:16});
observer("longtasks","longtask");
try{observer("loaf","long-animation-frame")}catch{}
globalThis.__reduxFrameTimingProbe=(sample)=>p.frames.push(sample);
globalThis.__reduxSessionRenderTimingProbe=(sample)=>p.sessions.push(sample);
globalThis.__reduxPreviewTimingProbe=(sample)=>p.previews.push(sample);
return true})()`;

/** Read the current probe buckets while leaving observers active. */
const READ_PROBE = `(()=>{const p=globalThis.__selectionBenchmark;return {
events:p.events.slice(),longtasks:p.longtasks.slice(),frames:p.frames.slice(),
    sessions:p.sessions.slice(),previews:p.previews.slice(),notifies:p.notifies.slice(),
loaf:p.loaf.slice()}})()`;

/** Dispatch one real left-button click and let its browser events settle. */
async function click(client, point) {
  await client.command("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: point.x,
    y: point.y,
    button: "none",
    buttons: 0,
  });
  await sleep(30);
  await client.command("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: point.x,
    y: point.y,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  await sleep(20);
  await client.command("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: point.x,
    y: point.y,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
}

/** Read one note from the public chart API by current line-local index. */
async function readNote(client, noteIndex) {
  return client.evaluate(`(async()=>{
    const note=(await window.redux.chart.lines()).value[0].notes[${noteIndex}];
    return note?{id:note.id,type:note.type,positionX:note.positionX,
      startTime:note.startTime,endTime:note.endTime}:null})()`);
}

/** Read selection count and the visible Inspector pane. */
async function readInteraction(client) {
  return client.evaluate(`(async()=>({
    selection:(await window.redux.selection.state()).value,
    pane:document.querySelector(".inspector-body > .inspector-pane:not([hidden])")?.dataset.panel??"",
    cursor:document.querySelector(".timeline-notes")?.style.cursor??"",
    history:(await window.redux.transaction.read.history()).value,
    document:(await window.redux.document.state()).value,
  }))().then((value)=>({...value,count:value.selection.notes.length+value.selection.events.length}))`);
}

/** Read the visible Inspector form values that identify the selected note. */
async function readInspectorFields(client) {
  return client.evaluate(`(()=>{
    const pane=document.querySelector(".inspector-body > .inspector-pane:not([hidden])")?.dataset.panel??"";
    const fields={};
    for(const element of document.querySelectorAll(".inspector-body > .inspector-pane:not([hidden]) [data-inspector-field]")){
      const key=element.getAttribute("data-inspector-field");
      if(!key)continue;
      const controls=[...element.querySelectorAll("input,select")];
      fields[key]=controls.length
        ? controls.map((control)=>control.value).join("|")
        : (element.textContent??"").trim();
    }
    return {pane,fields};
  })()`);
}

/** Restore the benchmark's in-memory document after a drag check. */
async function undoTo(client, fingerprint) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const current = await client.evaluate(
      "(async()=>(await window.redux.document.state()).value)()",
    );
    if (current.fingerprint === fingerprint && !current.dirty) {
      return;
    }
    const history = await client.evaluate(
      "(async()=>(await window.redux.transaction.read.history()).value)()",
    );
    if (!history?.canUndo) {
      throw new Error(`Unable to restore benchmark fixture ${fingerprint}`);
    }
    await client.evaluate("(async()=>await window.redux.transaction.write.undo())()");
  }
  throw new Error(`Benchmark fixture was not restored to ${fingerprint}`);
}

/** Assert an invariant and retain a compact record for the benchmark report. */
function check(condition, message) {
  if (!condition) {
    throw new Error(`Timeline semantics regression: ${message}`);
  }
}

const sameTuple = (left, right) => JSON.stringify(left) === JSON.stringify(right);

/** Read browser state until `predicate` accepts, or throw at the deadline. */
async function waitForValue(client, expression, predicate, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await client.evaluate(expression, { timeoutMs });
    if (predicate(last)) {
      return last;
    }
    await sleep(100);
  }
  throw new Error(`Timed out waiting for browser state: ${JSON.stringify(last)}`);
}

/** Serve the chart JSON bytes to the page so the benchmark uses openBytes. */
const chartServer = createServer((request, response) => {
  if (request.url !== "/chart.json") {
    response.writeHead(404, { "Access-Control-Allow-Origin": "*" });
    response.end();
    return;
  }
  response.writeHead(200, {
    "Access-Control-Allow-Origin": "*",
    "content-type": "application/octet-stream",
    "content-length": fixture.length,
    "cache-control": "no-store",
  });
  response.end(fixture);
});
await new Promise((resolve, reject) => {
  chartServer.once("error", reject);
  chartServer.listen(0, "127.0.0.1", resolve);
});
const chartPort = chartServer.address().port;

let chromeProcess;
let client;
let profileDirectory;
try {
  profileDirectory = mkdtempSync(join(tmpdir(), "rpe-redux-selection-benchmark-"));
  const debuggingPort = await reservePort();
  chromeProcess = spawn(
    findChrome(),
    [
      "--headless=new",
      "--no-first-run",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-default-apps",
      "--disable-extensions",
      "--disable-sync",
      "--disable-features=Translate,BackForwardCache",
      "--enable-gpu",
      "--mute-audio",
      "--force-device-scale-factor=1",
      `--remote-debugging-port=${debuggingPort}`,
      `--user-data-dir=${profileDirectory}`,
      "--window-size=1600,1000",
      "about:blank",
    ],
    { stdio: "ignore", windowsHide: true },
  );
  const target = await waitForTarget(debuggingPort, Date.now() + 30_000, chromeProcess);
  client = new CdpClient(target.webSocketDebuggerUrl);
  await client.command("Page.enable");
  await client.command("Runtime.enable");
  await client.command("Page.addScriptToEvaluateOnNewDocument", {
    source: "globalThis.__REDUX_TEST_API__=true;",
  });
  await client.command("Page.navigate", {
    url: `http://127.0.0.1:${frontendPort}/#/editor`,
  });
  await waitForValue(client, "typeof window.redux", (value) => value === "object");
  await waitForValue(
    client,
    "window.redux.document.state()",
    (value) => typeof value?.value?.status === "string",
  );
  const opened = await client.callFunction(
    `async function(port){
      const response=await fetch("http://127.0.0.1:"+port+"/chart.json");
      const bytes=new Uint8Array(await response.arrayBuffer());
      return await window.redux.document.openBytes(bytes,{name:"Frost Walker.json",replace:"discard"});
    }`,
    [chartPort],
    { timeoutMs: 120_000 },
  );
  if (!opened?.ok) {
    throw new Error(`Unable to open benchmark fixture: ${JSON.stringify({ opened })}`);
  }
  await waitForValue(
    client,
    "window.redux.document.state()",
    (value) => value?.value?.status === "open",
    60_000,
  );
  await sleep(1200);
  await client.evaluate(
    `(async()=>{await window.redux.playback.play({beat:${targetBeat}});
      await new Promise((resolve)=>setTimeout(resolve,120));window.redux.playback.pause();
      return true})()`,
    { timeoutMs: 120_000 },
  );
  let previousBeat = Number.NaN;
  for (let sample = 0; sample < 30; sample += 1) {
    await sleep(250);
    const beat = await client.evaluate(
      "(async()=>(await window.redux.playback.state()).value.beat)()",
    );
    if (Math.abs(beat - previousBeat) < 0.0001) {
      break;
    }
    previousBeat = beat;
  }
  await sleep(500);
  await client.evaluate("(async()=>{await window.redux.selection.clear('all');return true})()");
  await sleep(1200);
  await client.evaluate(INSTALL_PROBE);
  const readPoints = `(()=>{
    const canvas=document.querySelector(".timeline-notes");
    const rect=canvas.getBoundingClientRect();
    const byIndex=new Map();
    for(let x=0;x<rect.width;x+=6){
      for(let y=0;y<rect.height;y+=6){
        const px=Math.round(rect.x+x);
        const py=Math.round(rect.y+y);
        const result=window.redux.hitTest.pick({surface:"timeline",area:"notes",point:{x,y},mode:"all",tolerance:5});
        const hit=result.value?.find((entry)=>entry.kind==="note");
        if(!hit||byIndex.has(hit.noteIndex)||document.elementFromPoint(px,py)!==canvas)continue;
        byIndex.set(hit.noteIndex,{x:px,y:py});
      }
    }
    return [...byIndex.entries()].map(([noteIndex,point])=>({noteIndex,...point}));
  })()`;
  const initialPoints = await client.evaluate(readPoints, { timeoutMs: 60_000 });
  if (initialPoints.length < 2) {
    throw new Error(
      `Expected at least two rendered notes near beat ${targetBeat}, got ${initialPoints.length}`,
    );
  }
  const chart = await client.evaluate(`(async()=>{
    const lines=(await window.redux.chart.lines()).value;
    const state=(await window.redux.document.state()).value;
    return {fingerprint:state.fingerprint,dirty:state.dirty,lines:lines.length,
      notes:lines.reduce((sum,line)=>sum+(line.notes?.length??0),0)};
  })()`);

  /** Measure one named action after resetting every probe bucket. */
  async function measure(name, action, extra) {
    await sleep(120);
    await client.evaluate(RESET_PROBE);
    const started = Date.now();
    await action();
    await sleep(waitMs);
    const raw = await client.evaluate(READ_PROBE);
    const interaction = await readInteraction(client);
    const activePane = await client.evaluate(
      `document.querySelector(".inspector-body > .inspector-pane:not([hidden])")?.dataset.panel ?? ""`,
    );
    const inspector = await readInspectorFields(client);
    return [
      name,
      {
        ...summarizeProbe(raw, Date.now() - started),
        interaction,
        activePane,
        inspector,
        ...extra,
      },
    ];
  }

  const measurements = [];
  let previousIndex = -1;
  let firstPoint;
  /** Resolve a currently rendered note after the previous click has settled. */
  async function nextPoint(skipPrevious) {
    const points = await client.evaluate(readPoints, { timeoutMs: 60_000 });
    if (!points.length) {
      throw new Error("No rendered note remained after the previous interaction");
    }
    const chosen =
      (skipPrevious ? points.find((point) => point.noteIndex !== previousIndex) : undefined) ??
      points[0];
    previousIndex = chosen.noteIndex;
    return chosen;
  }
  /** Resolve a rendered timeline point that contains no note hit. */
  async function blankPoint() {
    return client.evaluate(`(()=>{
      const canvas=document.querySelector(".timeline-notes");
      if(!canvas)return null;
      const rect=canvas.getBoundingClientRect();
      for(let y=24;y<rect.height-24;y+=8){
        for(let x=24;x<rect.width-24;x+=8){
          const px=Math.round(rect.x+x),py=Math.round(rect.y+y);
          if(document.elementFromPoint(px,py)!==canvas)continue;
          const result=window.redux.hitTest.pick({surface:"timeline",area:"notes",
            point:{x,y},mode:"all",tolerance:5});
          if(!result.value?.some((entry)=>entry.kind==="note"))return{x:px,y:py};
        }
      }
      return null;
    })()`);
  }
  firstPoint = await nextPoint(false);
  measurements.push(
    await measure("select-note-after-empty", () => click(client, firstPoint), firstPoint),
  );
  const blank = await blankPoint();
  if (!blank) {
    throw new Error("No empty timeline point was found for Inspector clearing");
  }
  measurements.push(await measure("clear-by-blank-click", () => click(client, blank), blank));
  for (let index = 1; index < requestedClicks; index += 1) {
    const point = await nextPoint(true);
    measurements.push(
      await measure(`select-next-note-${index}`, () => click(client, point), point),
    );
  }
  measurements.push(
    await measure("clear-selection", async () => {
      await client.evaluate("(async()=>{await window.redux.selection.clear('all');return true})()");
    }),
  );
  firstPoint = await nextPoint(false);
  measurements.push(
    await measure("reselect-note-after-clear", () => click(client, firstPoint), firstPoint),
  );
  const results = Object.fromEntries(measurements);
  let sourceProfile = null;
  if (profileSelection) {
    await client.evaluate("(async()=>{await window.redux.selection.clear('all');return true})()");
    await sleep(1200);
    const point = await nextPoint(false);
    await client.command("Profiler.enable");
    await client.command("Profiler.setSamplingInterval", { interval: 100 });
    await client.evaluate(RESET_PROBE);
    await client.command("Profiler.start");
    await click(client, point);
    await sleep(700);
    const { profile } = await client.command("Profiler.stop");
    const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
    const parents = new Map();
    for (const node of profile.nodes) {
      for (const child of node.children ?? []) {
        parents.set(child, node.id);
      }
    }
    const attributed = new Map();
    const samples = profile.samples ?? [];
    const deltas = profile.timeDeltas ?? [];
    for (let index = 0; index < samples.length; index += 1) {
      const milliseconds = (deltas[index] ?? 0) / 1000;
      let nodeId = samples[index];
      while (nodeId !== undefined) {
        const frame = nodes.get(nodeId)?.callFrame;
        if (frame?.url?.includes("/src/")) {
          const label = `${frame.functionName || "(anonymous)"} @ ${frame.url.replace(/^http:\/\/127\.0\.0\.1:\d+\//, "")}:${frame.lineNumber + 1}`;
          attributed.set(label, (attributed.get(label) ?? 0) + milliseconds);
          break;
        }
        nodeId = parents.get(nodeId);
      }
    }
    sourceProfile = [...attributed]
      .sort((left, right) => right[1] - left[1])
      .slice(0, 30)
      .map(([frame, milliseconds]) => [frame, Math.round(milliseconds * 10) / 10]);
  }
  let semantics = null;
  if (verifySemantics) {
    await client.evaluate("(async()=>{await window.redux.selection.clear('all');return true})()");
    await sleep(1200);
    const semanticPoints = await client.evaluate(readPoints, { timeoutMs: 60_000 });
    let target;
    let before;
    let selected;
    for (const candidate of [...semanticPoints].sort((left, right) => left.y - right.y)) {
      await client.evaluate("(async()=>{await window.redux.selection.clear('all');return true})()");
      await sleep(180);
      const candidateBefore = await readNote(client, candidate.noteIndex);
      await click(client, candidate);
      await sleep(waitMs);
      const candidateSelection = await readInteraction(client);
      if (candidateSelection.count === 1 && candidateSelection.pane === "notes") {
        target = candidate;
        before = candidateBefore;
        selected = candidateSelection;
        break;
      }
    }
    check(target !== undefined, "a rendered note must be selectable by pointer");
    const afterClick = await readNote(client, target.noteIndex);
    const selectedInspector = await readInspectorFields(client);
    check(selected.count === 1, "a click must select the hit note");
    check(selected.pane === "notes", "a note selection must open the note Inspector pane");
    check(
      selectedInspector.fields.startTime === before.startTime.join("|"),
      "the note Inspector start time must match the selected note",
    );
    check(
      afterClick.positionX === before.positionX &&
        sameTuple(afterClick.startTime, before.startTime) &&
        sameTuple(afterClick.endTime, before.endTime),
      "a click without movement must not edit the note",
    );

    const blank = await blankPoint();
    check(blank !== null, "an empty timeline point is required to verify clearing");
    await click(client, blank);
    await sleep(waitMs);
    const cleared = await readInteraction(client);
    const clearedInspector = await readInspectorFields(client);
    check(cleared.count === 0, "an empty timeline click must clear the note selection");
    check(cleared.pane === "empty", "clearing selection must close the note Inspector pane");
    check(
      Object.keys(clearedInspector.fields).length === 0,
      "clearing selection must remove stale note Inspector fields",
    );

    await client.command("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: target.x + 140,
      y: target.y,
      button: "none",
      buttons: 0,
    });
    await sleep(250);
    const hovered = await readNote(client, target.noteIndex);
    check(
      hovered.positionX === before.positionX &&
        sameTuple(hovered.startTime, before.startTime) &&
        sameTuple(hovered.endTime, before.endTime),
      "hover after release must not drag the selected note",
    );

    await client.command("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: target.x,
      y: target.y,
      button: "none",
      buttons: 0,
    });
    await sleep(100);
    await client.command("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: target.x,
      y: target.y,
      button: "left",
      buttons: 1,
      clickCount: 1,
    });
    await sleep(30);
    for (const offset of [12, 24, 48]) {
      await client.command("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: target.x + offset,
        y: target.y,
        button: "left",
        buttons: 1,
      });
    }
    await sleep(120);
    const dragging = await readInteraction(client);
    await client.command("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: target.x + 48,
      y: target.y,
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
    await sleep(350);
    const dragged = await readNote(client, target.noteIndex);
    const dragInteraction = await readInteraction(client);
    check(dragging.cursor === "move", "a held drag must show the dragging cursor");
    check(
      dragged.positionX !== before.positionX,
      "holding and moving a selected note must move it",
    );
    check(dragInteraction.history.undoLabel === "移动音符", "the move must be recorded in history");
    await undoTo(client, chart.fingerprint);
    await client.evaluate("(async()=>{await window.redux.selection.clear('all');return true})()");
    await sleep(1200);

    const hold = await client.evaluate(`(async()=>{
      const notes=(await window.redux.chart.lines()).value[0].notes;
      const canvas=document.querySelector(".timeline-notes");
      const rect=canvas.getBoundingClientRect();
      for(let y=220;y<760;y+=4)for(let x=36;x<rect.right-12;x+=4){
        if(document.elementFromPoint(x,y)!==canvas)continue;
        const result=window.redux.hitTest.pick({surface:"timeline",area:"notes",
          point:{x:x-rect.left,y:y-rect.top},mode:"all",tolerance:5});
        const hit=result.value?.find((entry)=>entry.kind==="note");
        if(hit&&notes[hit.noteIndex]?.type===2)return{x,y,noteIndex:hit.noteIndex};
      }
      return null;
    })()`);
    check(hold !== null, "a rendered Hold is required for the edge-drag check");
    const holdBefore = await readNote(client, hold.noteIndex);
    await client.command("Input.dispatchKeyEvent", {
      type: "rawKeyDown",
      key: "Control",
      code: "ControlLeft",
      windowsVirtualKeyCode: 17,
      modifiers: 2,
    });
    await client.command("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: hold.x,
      y: hold.y,
      button: "none",
      buttons: 0,
      modifiers: 2,
    });
    await client.command("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: hold.x,
      y: hold.y,
      button: "right",
      buttons: 2,
      clickCount: 1,
      modifiers: 2,
    });
    await sleep(30);
    for (const offset of [24, 48, 80]) {
      await client.command("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: hold.x,
        y: hold.y - offset,
        button: "none",
        buttons: 2,
        modifiers: 2,
      });
    }
    await sleep(140);
    const holdDragging = await readNote(client, hold.noteIndex);
    await client.command("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: hold.x,
      y: hold.y - 80,
      button: "right",
      buttons: 0,
      clickCount: 1,
      modifiers: 2,
    });
    await client.command("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Control",
      code: "ControlLeft",
      windowsVirtualKeyCode: 17,
      modifiers: 0,
    });
    await sleep(400);
    const holdAfter = await readNote(client, hold.noteIndex);
    check(
      !sameTuple(holdDragging.endTime, holdBefore.endTime) ||
        !sameTuple(holdAfter.endTime, holdBefore.endTime),
      "Ctrl+right drag on a Hold must update its tail",
    );
    await undoTo(client, chart.fingerprint);
    await client.evaluate("(async()=>{await window.redux.selection.clear('all');return true})()");
    await sleep(300);
    let exportReadyMs = null;
    const [, exportMeasurement] = await measure("open-export-pane", async () => {
      const started = Date.now();
      await client.evaluate(`(()=>{
        const button=document.querySelector(".redux-rail-item[aria-label='导出谱面']")
          ??document.querySelector("button[aria-label='导出谱面']");
        if(!button)throw new Error("Export rail button was not found");
        button.click();
        return true;
      })()`);
      while (Date.now() - started < 10_000) {
        const state = await client.evaluate(`(()=>{
          const panel=document.querySelector(".redux-export-panel");
          return panel?{visible:true,busy:panel.getAttribute("aria-busy")==="true"}:null;
        })()`);
        if (state?.visible && !state.busy) {
          exportReadyMs = Date.now() - started;
          break;
        }
        await sleep(25);
      }
    });
    const exportPanel = await client.evaluate(`(()=>{
      const panel=document.querySelector(".redux-export-panel");
      return {
        visible:Boolean(panel),
        busy:panel?.getAttribute("aria-busy")==="true",
        warningCount:document.querySelectorAll(".redux-export-warning").length,
      };
    })()`);
    check(exportReadyMs !== null, "async export warnings must settle");
    check(
      exportPanel.visible && !exportPanel.busy,
      "Export pane must finish asynchronously without blocking",
    );
    semantics = {
      click: {
        selectedCount: selected.count,
        pane: selected.pane,
        noteUnchanged: true,
      },
      hoverAfterClick: {
        selectedCount: selected.count,
        noteUnchanged: true,
      },
      drag: {
        cursor: dragging.cursor,
        beforePositionX: before.positionX,
        afterPositionX: dragged.positionX,
        undoLabel: dragInteraction.history.undoLabel,
      },
      holdEdgeDrag: {
        noteIndex: hold.noteIndex,
        beforeEndTime: holdBefore.endTime,
        duringEndTime: holdDragging.endTime,
        afterEndTime: holdAfter.endTime,
      },
      exportPanel: {
        ...exportPanel,
        readyMs: exportReadyMs,
        longTasks: exportMeasurement.longTasks,
        longTaskEntries: exportMeasurement.longTaskEntries,
      },
    };
  }
  const actualBeat = await client.evaluate(
    "(async()=>((await window.redux.playback.state()).value.beat))()",
  );
  const report = {
    benchmark: "timeline-selection",
    fixture: fixturePath,
    frontendPort,
    targetBeat,
    actualBeat,
    waitMs,
    chart,
    visibleNotes: initialPoints.length,
    measuredClicks: requestedClicks,
    sourceProfile,
    semantics,
    results,
  };
  console.log(JSON.stringify(report, null, 2));
} finally {
  try {
    await client?.evaluate("window.__selectionBenchmark?.observers?.forEach((o)=>o.disconnect())");
  } catch {
    // The browser may already be closing after a failed setup.
  }
  client?.close();
  await terminateProcess(chromeProcess);
  await new Promise((resolve) => chartServer.close(resolve));
  if (profileDirectory) {
    try {
      rmSync(profileDirectory, { recursive: true, force: true });
    } catch {
      // Chrome can briefly retain profile files on Windows after process exit.
    }
  }
}
