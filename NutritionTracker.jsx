import { useState, useEffect, useRef } from "react";

// ─── Palette ───────────────────────────────────────────────────────────────
const C = {
  protein:   "#185FA5",
  proteinBg: "#E6F1FB",
  sugar:     "#993C1D",
  sugarBg:   "#FAECE7",
  satfat:    "#3B6D11",
  satfatBg:  "#EAF3DE",
  chol:      "#854F0B",
  cholBg:    "#FAEEDA",
  bg:        "#FFFFFF",
  bg2:       "#F5F5F3",
  text:      "#1A1A1A",
  text2:     "#6B6B6B",
  border:    "#E5E5E5",
};

// ─── Default goals ──────────────────────────────────────────────────────────
const DEFAULT_GOALS = { protein: 150, sugar: 25, satfat: 20, chol: 300 };

// ─── Anthropic API call ─────────────────────────────────────────────────────
// Replace with your actual Anthropic API key (store securely in production!)
const ANTHROPIC_API_KEY = "YOUR_ANTHROPIC_API_KEY_HERE";

async function analyzeImage(base64Image, mediaType = "image/jpeg") {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1000,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: mediaType, data: base64Image },
            },
            {
              type: "text",
              text: `Analyze this food or nutrition label image. Respond ONLY with a JSON object (no markdown, no backticks) with these exact keys:
- name (string, food name)
- protein_g (number)
- added_sugar_g (number)
- saturated_fat_g (number)
- cholesterol_mg (number)
- serving_info (string, brief serving size note)

If this is a label, read the values directly. If it is a food photo, estimate nutrition for a typical serving.`,
            },
          ],
        },
      ],
    }),
  });
  const data = await response.json();
  const raw = (data.content || []).map((b) => b.text || "").join("");
  return JSON.parse(raw.trim());
}

// ═══════════════════════════════════════════════════════════════════════════
// NOTE: This file is designed for use with React (web) or React Native (mobile).
//
// FOR REACT (web):  npm install react react-dom
// FOR REACT NATIVE: npx create-expo-app NutritionTracker --template blank
//
// Platform-specific primitives (View, Text, etc.) are abstracted below.
// If using React Native, swap the JSX HTML elements for RN equivalents.
// ═══════════════════════════════════════════════════════════════════════════

export default function NutritionTracker() {
  const [view, setView]           = useState("today");   // "today" | "progress" | "goals"
  const [goals, setGoals]         = useState(DEFAULT_GOALS);
  const [draftGoals, setDraftGoals] = useState(DEFAULT_GOALS);
  const [log, setLog]             = useState([]);         // today's food log
  const [scanning, setScanning]   = useState(false);
  const [scanResult, setScanResult] = useState(null);
  const [scanError, setScanError] = useState("");
  const [period, setPeriod]       = useState("week");     // "week"|"month"|"year"
  const [saveMsg, setSaveMsg]     = useState(false);
  const fileRef = useRef(null);

  // ── Totals ──────────────────────────────────────────────────────────────
  const totals = log.reduce(
    (acc, item) => ({
      protein: acc.protein + item.protein,
      sugar:   acc.sugar   + item.sugar,
      satfat:  acc.satfat  + item.satfat,
      chol:    acc.chol    + item.chol,
    }),
    { protein: 0, sugar: 0, satfat: 0, chol: 0 }
  );

  // ── Scan handler ────────────────────────────────────────────────────────
  async function handleFileChange(e) {
    const file = e.target.files[0];
    if (!file) return;
    setScanResult(null);
    setScanError("");
    setScanning(true);
    try {
      const base64 = await fileToBase64(file);
      const result = await analyzeImage(base64, file.type);
      setScanResult(result);
    } catch (err) {
      setScanError("Could not analyze the image. Try a clearer photo.");
    } finally {
      setScanning(false);
      e.target.value = "";
    }
  }

  function fileToBase64(file) {
    return new Promise((res, rej) => {
      const reader = new FileReader();
      reader.onload = () => res(reader.result.split(",")[1]);
      reader.onerror = rej;
      reader.readAsDataURL(file);
    });
  }

  function addToLog() {
    if (!scanResult) return;
    const now = new Date();
    setLog((prev) => [
      ...prev,
      {
        id:      Date.now(),
        name:    scanResult.name,
        protein: scanResult.protein_g,
        sugar:   scanResult.added_sugar_g,
        satfat:  scanResult.saturated_fat_g,
        chol:    scanResult.cholesterol_mg,
        serving: scanResult.serving_info || "",
        time:    now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      },
    ]);
    setScanResult(null);
  }

  function removeItem(id) {
    setLog((prev) => prev.filter((i) => i.id !== id));
  }

  // ── Recommendations ─────────────────────────────────────────────────────
  function getRecs() {
    const recs = [];
    const pp = totals.protein / goals.protein;
    const sp = totals.sugar   / goals.sugar;
    const fp = totals.satfat  / goals.satfat;
    const cp = totals.chol    / goals.chol;

    if (pp >= 0.8)
      recs.push({ type: "good", title: "Great protein intake", body: `You've hit ${Math.round(pp * 100)}% of your daily protein goal.` });
    else if (pp < 0.4 && log.length)
      recs.push({ type: "info", title: "Boost your protein", body: `Only ${Math.round(totals.protein)}g so far — try Greek yogurt, eggs, or lean chicken.` });

    if (sp > 1)
      recs.push({ type: "warn", title: "Added sugar over limit", body: `Exceeded your ${goals.sugar}g limit by ${Math.round(totals.sugar - goals.sugar)}g. Swap sugary drinks for water.` });
    else if (sp < 0.5 && log.length)
      recs.push({ type: "good", title: "Sugar intake on track", body: `Only ${Math.round(totals.sugar)}g — well within your daily limit.` });

    if (fp > 0.85 && log.length)
      recs.push({ type: "warn", title: "Saturated fat near limit", body: `At ${Math.round(totals.satfat)}g, you're close to your ${goals.satfat}g limit.` });

    if (cp > 1)
      recs.push({ type: "warn", title: "Cholesterol over limit", body: `${Math.round(totals.chol)}mg vs your ${goals.chol}mg limit. Try lighter proteins like fish or legumes.` });
    else if (cp < 0.5 && log.length)
      recs.push({ type: "good", title: "Cholesterol in check", body: `${Math.round(goals.chol - totals.chol)}mg remaining today.` });

    if (!recs.length && log.length)
      recs.push({ type: "info", title: "All macros on track", body: "Everything looks great — keep logging your meals!" });

    return recs;
  }

  // ── Goals save ──────────────────────────────────────────────────────────
  function saveGoals() {
    setGoals({ ...draftGoals });
    setSaveMsg(true);
    setTimeout(() => setSaveMsg(false), 2000);
  }

  // ── Progress fake data ───────────────────────────────────────────────────
  // In production, replace with real historical data stored in AsyncStorage or a DB.
  function fakeHistory(goal, n) {
    const seed = goal * 7;
    return Array.from({ length: n }, (_, i) =>
      Math.max(0, Math.round(goal * (0.45 + ((seed + i * 37) % 100) / 145)))
    );
  }

  const periodLabels = {
    week:  ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"],
    month: Array.from({ length: 30 }, (_, i) => `${i + 1}`),
    year:  ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],
  };
  const labels = periodLabels[period];
  const n      = labels.length;

  // ══════════════════════════════════════════════════════════════════════════
  // RENDER
  // ══════════════════════════════════════════════════════════════════════════
  return (
    <div style={s.app}>
      {/* ── Top nav ── */}
      <nav style={s.nav}>
        {["today", "progress", "goals"].map((v) => (
          <button
            key={v}
            style={{ ...s.navBtn, ...(view === v ? s.navBtnActive : {}) }}
            onClick={() => setView(v)}
          >
            {v.charAt(0).toUpperCase() + v.slice(1)}
          </button>
        ))}
      </nav>

      {/* ════════════════ TODAY ════════════════ */}
      {view === "today" && (
        <div>
          {/* Macro cards */}
          <div style={s.macroGrid}>
            {[
              { key: "protein", label: "Protein",       val: totals.protein, unit: "g",  color: C.protein, bg: C.proteinBg, goal: goals.protein, goalLabel: "goal" },
              { key: "sugar",   label: "Added Sugar",   val: totals.sugar,   unit: "g",  color: C.sugar,   bg: C.sugarBg,   goal: goals.sugar,   goalLabel: "limit" },
              { key: "satfat",  label: "Saturated Fat", val: totals.satfat,  unit: "g",  color: C.satfat,  bg: C.satfatBg,  goal: goals.satfat,  goalLabel: "limit" },
              { key: "chol",    label: "Cholesterol",   val: totals.chol,    unit: "mg", color: C.chol,    bg: C.cholBg,    goal: goals.chol,    goalLabel: "limit" },
            ].map((m) => (
              <MacroCard key={m.key} {...m} />
            ))}
          </div>

          {/* Scan area */}
          <div style={s.scanArea} onClick={() => fileRef.current?.click()}>
            <div style={s.scanIcon}>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke={C.text2} strokeWidth="1.5">
                <rect x="2" y="7" width="20" height="14" rx="2" />
                <path d="M16 3l-4 4-4-4" />
                <circle cx="12" cy="14" r="3" />
              </svg>
            </div>
            <div style={s.scanTitle}>Scan food or nutrition label</div>
            <div style={s.scanSub}>Tap to take a photo or upload from your library</div>
          </div>
          <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }} onChange={handleFileChange} />

          {/* Loading */}
          {scanning && (
            <div style={s.loadingBox}>
              <div style={s.spinner} />
              <div style={{ fontSize: 14, color: C.text2 }}>Analyzing your food…</div>
            </div>
          )}

          {/* Scan error */}
          {scanError && (
            <div style={{ ...s.rec, borderColor: C.sugar, background: C.sugarBg, color: C.sugar, marginBottom: 16 }}>
              {scanError}
            </div>
          )}

          {/* Scan result */}
          {scanResult && (
            <div style={s.resultCard}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 8 }}>
                <div style={{ fontSize: 17, fontWeight: 500 }}>{scanResult.name}</div>
                <span style={s.badge}>AI analyzed</span>
              </div>
              {scanResult.serving_info && (
                <div style={{ fontSize: 12, color: C.text2, marginBottom: 12 }}>{scanResult.serving_info}</div>
              )}
              <div style={s.resultMacros}>
                {[
                  { label: "Protein",     val: `${(+scanResult.protein_g).toFixed(1)}g`,        color: C.protein, bg: C.proteinBg },
                  { label: "Added Sugar", val: `${(+scanResult.added_sugar_g).toFixed(1)}g`,    color: C.sugar,   bg: C.sugarBg },
                  { label: "Sat. Fat",    val: `${(+scanResult.saturated_fat_g).toFixed(1)}g`,  color: C.satfat,  bg: C.satfatBg },
                  { label: "Cholesterol", val: `${Math.round(scanResult.cholesterol_mg)}mg`,    color: C.chol,    bg: C.cholBg },
                ].map((m) => (
                  <div key={m.label} style={{ ...s.resultMacro, background: m.bg }}>
                    <div style={{ fontSize: 18, fontWeight: 500, fontFamily: "monospace", color: m.color }}>{m.val}</div>
                    <div style={{ fontSize: 11, color: C.text2, marginTop: 2 }}>{m.label}</div>
                  </div>
                ))}
              </div>
              <button style={s.addBtn} onClick={addToLog}>Add to today's log</button>
            </div>
          )}

          {/* Recommendations */}
          {log.length > 0 && (
            <div style={{ marginTop: 24 }}>
              <div style={s.sectionTitle}>Recommendations</div>
              {getRecs().map((r, i) => (
                <div key={i} style={{ ...s.rec, borderColor: r.type === "good" ? C.satfat : r.type === "warn" ? C.chol : C.protein, background: r.type === "good" ? C.satfatBg : r.type === "warn" ? C.cholBg : C.proteinBg }}>
                  <div style={{ fontWeight: 500, marginBottom: 2, color: r.type === "good" ? "#27500A" : r.type === "warn" ? "#633806" : "#0C447C" }}>{r.title}</div>
                  <div style={{ fontSize: 13, color: r.type === "good" ? "#3B6D11" : r.type === "warn" ? "#854F0B" : "#185FA5" }}>{r.body}</div>
                </div>
              ))}
            </div>
          )}

          {/* Food log */}
          <div style={{ marginTop: 24 }}>
            <div style={s.sectionTitle}>Today's log</div>
            {log.length === 0 ? (
              <div style={s.emptyState}>Nothing logged yet — scan your first item above</div>
            ) : (
              log.map((item) => (
                <div key={item.id} style={s.logItem}>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 500 }}>{item.name}</div>
                    <div style={{ fontSize: 12, color: C.text2 }}>{item.time}</div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <div style={{ display: "flex", gap: 8 }}>
                      <span style={{ fontSize: 12, fontFamily: "monospace", color: C.protein }}>{Math.round(item.protein)}g P</span>
                      <span style={{ fontSize: 12, fontFamily: "monospace", color: C.sugar }}>{Math.round(item.sugar)}g S</span>
                      <span style={{ fontSize: 12, fontFamily: "monospace", color: C.satfat }}>{Math.round(item.satfat)}g F</span>
                      <span style={{ fontSize: 12, fontFamily: "monospace", color: C.chol }}>{Math.round(item.chol)}mg C</span>
                    </div>
                    <button style={s.delBtn} onClick={() => removeItem(item.id)}>×</button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ════════════════ PROGRESS ════════════════ */}
      {view === "progress" && (
        <div>
          <div style={{ display: "flex", gap: 6, marginBottom: 20, flexWrap: "wrap" }}>
            {["week", "month", "year"].map((p) => (
              <button key={p} style={{ ...s.periodBtn, ...(period === p ? s.periodBtnActive : {}) }} onClick={() => setPeriod(p)}>
                {p.charAt(0).toUpperCase() + p.slice(1)}
              </button>
            ))}
          </div>
          {[
            { label: "Protein (g)",       data: fakeHistory(goals.protein, n), color: C.protein, goal: goals.protein },
            { label: "Added Sugar (g)",   data: fakeHistory(goals.sugar,   n), color: C.sugar,   goal: goals.sugar },
            { label: "Saturated Fat (g)", data: fakeHistory(goals.satfat,  n), color: C.satfat,  goal: goals.satfat },
            { label: "Cholesterol (mg)",  data: fakeHistory(goals.chol,    n), color: C.chol,    goal: goals.chol },
          ].map((chart) => (
            <MiniBarChart key={chart.label} labels={labels} {...chart} />
          ))}
        </div>
      )}

      {/* ════════════════ GOALS ════════════════ */}
      {view === "goals" && (
        <div>
          <div style={s.sectionTitle}>Customize your daily targets</div>
          {[
            { key: "protein", label: "Protein",       unit: "g",  min: 20,  max: 300, step: 5,  color: C.protein },
            { key: "sugar",   label: "Added Sugar",   unit: "g",  min: 5,   max: 100, step: 1,  color: C.sugar },
            { key: "satfat",  label: "Saturated Fat", unit: "g",  min: 5,   max: 60,  step: 1,  color: C.satfat },
            { key: "chol",    label: "Cholesterol",   unit: "mg", min: 50,  max: 600, step: 10, color: C.chol },
          ].map((g) => (
            <div key={g.key} style={s.goalRow}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 12 }}>
                <div style={{ fontSize: 15, fontWeight: 500, color: g.color }}>{g.label}</div>
                <div style={{ fontSize: 13, color: C.text2 }}>Daily {g.key === "protein" ? "goal" : "limit"}</div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <input
                  type="range" min={g.min} max={g.max} step={g.step}
                  value={draftGoals[g.key]}
                  style={{ flex: 1, accentColor: g.color }}
                  onChange={(e) => setDraftGoals((prev) => ({ ...prev, [g.key]: Number(e.target.value) }))}
                />
                <span style={{ fontFamily: "monospace", fontSize: 14, fontWeight: 500, minWidth: 60, textAlign: "right" }}>
                  {draftGoals[g.key]}{g.unit}
                </span>
              </div>
            </div>
          ))}
          <div style={{ display: "flex", alignItems: "center", marginTop: 20, gap: 12 }}>
            <button style={s.saveBtn} onClick={saveGoals}>Save goals</button>
            {saveMsg && <span style={{ fontSize: 13, color: C.satfat }}>Saved!</span>}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── MacroCard component ────────────────────────────────────────────────────
function MacroCard({ label, val, unit, color, bg, goal, goalLabel }) {
  const pct = Math.min(100, Math.round((val / goal) * 100));
  return (
    <div style={{ ...s.macroCard, background: C.bg2 }}>
      <div style={{ height: 3, background: color, borderRadius: "8px 8px 0 0", margin: "-14px -14px 12px", borderTopLeftRadius: 8, borderTopRightRadius: 8 }} />
      <div style={{ fontSize: 11, color: C.text2, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 6 }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 500, fontFamily: "monospace", color, lineHeight: 1, marginBottom: 4 }}>
        {Math.round(val)}{unit}
      </div>
      <div style={{ fontSize: 12, color: C.text2 }}>/ {goal}{unit} {goalLabel}</div>
      <div style={{ height: 4, background: C.border, borderRadius: 2, marginTop: 10, overflow: "hidden" }}>
        <div style={{ width: `${pct}%`, height: 4, background: color, borderRadius: 2, transition: "width 0.5s" }} />
      </div>
    </div>
  );
}

// ─── MiniBarChart component ──────────────────────────────────────────────────
function MiniBarChart({ label, data, color, goal, labels }) {
  const max = Math.max(...data, goal) * 1.1;
  const barW = Math.max(4, Math.floor(260 / data.length) - 2);
  return (
    <div style={s.chartWrap}>
      <div style={s.chartTitle}>{label}</div>
      <svg width="100%" height="120" viewBox={`0 0 ${data.length * (barW + 2) + 4} 120`} preserveAspectRatio="none">
        {/* Goal line */}
        <line
          x1="0" x2={data.length * (barW + 2) + 4}
          y1={100 - (goal / max) * 100} y2={100 - (goal / max) * 100}
          stroke={color} strokeWidth="1" strokeDasharray="4 3" opacity="0.5"
        />
        {data.map((v, i) => {
          const h = Math.max(2, (v / max) * 100);
          return (
            <rect key={i} x={i * (barW + 2) + 2} y={100 - h} width={barW} height={h}
              fill={color} opacity="0.25" rx="2" />
          );
        })}
      </svg>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: C.text2, marginTop: 4 }}>
        <span>{labels[0]}</span>
        <span>{labels[Math.floor(labels.length / 2)]}</span>
        <span>{labels[labels.length - 1]}</span>
      </div>
    </div>
  );
}

// ─── Styles ─────────────────────────────────────────────────────────────────
const s = {
  app:           { fontFamily: "'DM Sans', sans-serif", color: C.text, maxWidth: 900, margin: "0 auto", padding: "0 0 40px" },
  nav:           { display: "flex", gap: 4, padding: "16px 0 20px", borderBottom: `0.5px solid ${C.border}`, marginBottom: 20, flexWrap: "wrap" },
  navBtn:        { fontFamily: "inherit", fontSize: 13, fontWeight: 500, padding: "6px 16px", borderRadius: 20, border: `0.5px solid ${C.border}`, background: "transparent", color: C.text2, cursor: "pointer" },
  navBtnActive:  { background: C.text, color: "#FFF", borderColor: C.text },
  macroGrid:     { display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 10, marginBottom: 20 },
  macroCard:     { borderRadius: 8, padding: 14, overflow: "hidden" },
  scanArea:      { border: `1.5px dashed ${C.border}`, borderRadius: 12, padding: "32px 24px", textAlign: "center", cursor: "pointer", background: C.bg2, marginBottom: 20 },
  scanIcon:      { width: 48, height: 48, margin: "0 auto 12px", background: C.bg, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", border: `0.5px solid ${C.border}` },
  scanTitle:     { fontSize: 15, fontWeight: 500, marginBottom: 4 },
  scanSub:       { fontSize: 13, color: C.text2 },
  loadingBox:    { textAlign: "center", padding: 24 },
  spinner:       { width: 32, height: 32, border: `2px solid ${C.border}`, borderTopColor: C.protein, borderRadius: "50%", animation: "spin 0.8s linear infinite", margin: "0 auto 12px" },
  badge:         { fontSize: 11, padding: "3px 8px", borderRadius: 10, background: C.proteinBg, color: C.protein, fontWeight: 500 },
  resultCard:    { background: C.bg, border: `0.5px solid ${C.border}`, borderRadius: 12, padding: "16px 20px", marginBottom: 20 },
  resultMacros:  { display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8 },
  resultMacro:   { padding: "10px 8px", borderRadius: 8, textAlign: "center" },
  addBtn:        { width: "100%", marginTop: 14, padding: 10, borderRadius: 8, border: "none", background: C.protein, color: "#FFF", fontFamily: "inherit", fontSize: 14, fontWeight: 500, cursor: "pointer" },
  sectionTitle:  { fontSize: 13, fontWeight: 500, color: C.text2, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 12 },
  rec:           { padding: "12px 14px", borderRadius: 10, borderLeft: "3px solid", fontSize: 13, lineHeight: 1.6, marginBottom: 10 },
  logItem:       { display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 14px", background: C.bg, border: `0.5px solid ${C.border}`, borderRadius: 10, marginBottom: 8 },
  delBtn:        { background: "none", border: "none", color: C.text2, cursor: "pointer", fontSize: 18, padding: "2px 6px", borderRadius: 4 },
  emptyState:    { textAlign: "center", padding: "32px 16px", color: C.text2, fontSize: 14 },
  periodBtn:     { fontFamily: "inherit", fontSize: 12, padding: "5px 14px", borderRadius: 16, border: `0.5px solid ${C.border}`, background: "transparent", color: C.text2, cursor: "pointer" },
  periodBtnActive: { background: C.text, color: "#FFF", borderColor: C.text },
  chartWrap:     { background: C.bg, border: `0.5px solid ${C.border}`, borderRadius: 12, padding: "16px 20px", marginBottom: 12 },
  chartTitle:    { fontSize: 13, fontWeight: 500, color: C.text2, marginBottom: 12, textTransform: "uppercase", letterSpacing: "0.05em" },
  goalRow:       { background: C.bg, border: `0.5px solid ${C.border}`, borderRadius: 12, padding: "16px 20px", marginBottom: 12 },
  saveBtn:       { padding: "10px 24px", borderRadius: 8, border: "none", background: C.protein, color: "#FFF", fontFamily: "inherit", fontSize: 14, fontWeight: 500, cursor: "pointer" },
};
