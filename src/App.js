import { useState, useEffect, useRef, useCallback } from "react";

// ── Helpers ──────────────────────────────────────────────────────────────────
const TODAY = () => new Date().toISOString().slice(0, 10);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const GOALS = { protein: 50, sugar: 25, satFat: 20, cholesterol: 300 };

const NUTRIENT_META = {
  protein: { label: "Protein", unit: "g", color: "#22d3a5", icon: "💪" },
  sugar: { label: "Added Sugar", unit: "g", color: "#f87171", icon: "🍬" },
  satFat: { label: "Saturated Fat", unit: "g", color: "#fb923c", icon: "🧈" },
  cholesterol: {
    label: "Cholesterol",
    unit: "mg",
    color: "#a78bfa",
    icon: "🫀",
  },
};

function pct(val, goal) {
  return Math.min(100, Math.round((val / goal) * 100));
}

function formatDate(dateStr) {
  const d = new Date(dateStr + "T12:00:00");
  return `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

function getDatesInRange(start, end) {
  const dates = [];
  let cur = new Date(start + "T12:00:00");
  const endD = new Date(end + "T12:00:00");
  while (cur <= endD) {
    dates.push(cur.toISOString().slice(0, 10));
    cur.setDate(cur.getDate() + 1);
  }
  return dates;
}

function getWeekDates(date) {
  const d = new Date(date + "T12:00:00");
  const day = d.getDay();
  const monday = new Date(d);
  monday.setDate(d.getDate() - day);
  return getDatesInRange(monday.toISOString().slice(0, 10), date);
}

function getMonthDates(date) {
  const d = new Date(date + "T12:00:00");
  const start = new Date(d.getFullYear(), d.getMonth(), 1)
    .toISOString()
    .slice(0, 10);
  return getDatesInRange(start, date);
}

// ── Storage ──────────────────────────────────────────────────────────────────
async function loadDay(dateStr) {
  try {
    const r = await window.storage.get("day:" + dateStr);
    return r ? JSON.parse(r.value) : { items: [] };
  } catch {
    return { items: [] };
  }
}

async function saveDay(dateStr, data) {
  try {
    await window.storage.set("day:" + dateStr, JSON.stringify(data));
  } catch {}
}

async function loadAllDays() {
  try {
    const r = await window.storage.list("day:");
    const days = {};
    await Promise.all(
      (r?.keys || []).map(async (k) => {
        const d = await window.storage.get(k);
        if (d) days[k.replace("day:", "")] = JSON.parse(d.value);
      })
    );
    return days;
  } catch {
    return {};
  }
}

function sumDay(data) {
  return data.items.reduce(
    (acc, item) => {
      acc.protein += item.protein || 0;
      acc.sugar += item.sugar || 0;
      acc.satFat += item.satFat || 0;
      acc.cholesterol += item.cholesterol || 0;
      return acc;
    },
    { protein: 0, sugar: 0, satFat: 0, cholesterol: 0 }
  );
}

// ── AI Call ──────────────────────────────────────────────────────────────────
async function analyzeImage(base64, mimeType) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1000,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: mimeType, data: base64 },
            },
            {
              type: "text",
              text: `You are a nutrition label reader. Extract ONLY these 4 nutrients from this image (nutrition label or food item).
Return ONLY valid JSON, no markdown, no explanation:
{
  "name": "food name (short, 30 chars max)",
  "protein": grams as number,
  "sugar": grams of added sugar as number (use total sugars if added sugar not listed),
  "satFat": grams of saturated fat as number,
  "cholesterol": milligrams of cholesterol as number,
  "servings": number of servings visible (default 1),
  "confidence": "high" or "medium" or "low"
}
If you cannot determine a value, use 0. If this is not a food image, set name to "Unknown" and all nutrients to 0.`,
            },
          ],
        },
      ],
    }),
  });
  const data = await res.json();
  const text = data.content?.find((b) => b.type === "text")?.text || "{}";
  return JSON.parse(text.replace(/```json|```/g, "").trim());
}

async function getRecommendations(totals, items) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 600,
      messages: [
        {
          role: "user",
          content: `Based on today's nutrition intake, give 3 short, actionable recommendations.
Today's totals: Protein ${totals.protein.toFixed(1)}g (goal: ${
            GOALS.protein
          }g), Added Sugar ${totals.sugar.toFixed(1)}g (goal: ${
            GOALS.sugar
          }g), Saturated Fat ${totals.satFat.toFixed(1)}g (goal: ${
            GOALS.satFat
          }g), Cholesterol ${totals.cholesterol.toFixed(0)}mg (goal: ${
            GOALS.cholesterol
          }mg).
Foods eaten today: ${items.map((i) => i.name).join(", ") || "nothing yet"}.
Return ONLY JSON array of 3 objects: [{"icon":"emoji","title":"short title","tip":"1-2 sentence advice"}]
No markdown, no explanation.`,
        },
      ],
    }),
  });
  const data = await res.json();
  const text = data.content?.find((b) => b.type === "text")?.text || "[]";
  return JSON.parse(text.replace(/```json|```/g, "").trim());
}

// ── Ring Component ────────────────────────────────────────────────────────────
function Ring({ value, goal, color, label, unit, icon, size = 110 }) {
  const r = size * 0.38;
  const circ = 2 * Math.PI * r;
  const p = pct(value, goal);
  const dash = (p / 100) * circ;
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 6,
      }}
    >
      <div style={{ position: "relative", width: size, height: size }}>
        <svg width={size} height={size} style={{ transform: "rotate(-90deg)" }}>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth={size * 0.07}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={size * 0.07}
            strokeDasharray={`${dash} ${circ}`}
            strokeLinecap="round"
            style={{
              transition:
                "stroke-dasharray 0.8s cubic-bezier(0.34,1.56,0.64,1)",
            }}
          />
        </svg>
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div style={{ fontSize: size * 0.22 }}>{icon}</div>
          <div
            style={{
              fontSize: size * 0.18,
              fontWeight: 700,
              color,
              fontFamily: "'DM Mono', monospace",
              lineHeight: 1,
            }}
          >
            {p}%
          </div>
        </div>
      </div>
      <div style={{ textAlign: "center" }}>
        <div
          style={{
            fontSize: 11,
            color: "rgba(255,255,255,0.5)",
            textTransform: "uppercase",
            letterSpacing: "0.08em",
          }}
        >
          {label}
        </div>
        <div style={{ fontSize: 13, fontWeight: 600, color: "#fff" }}>
          {value % 1 === 0 ? value : value.toFixed(1)}
          <span
            style={{
              fontSize: 10,
              color: "rgba(255,255,255,0.4)",
              marginLeft: 2,
            }}
          >
            {unit}
          </span>
        </div>
        <div style={{ fontSize: 10, color: "rgba(255,255,255,0.3)" }}>
          of {goal}
          {unit}
        </div>
      </div>
    </div>
  );
}

// ── MiniBar ───────────────────────────────────────────────────────────────────
function MiniBar({ value, goal, color }) {
  const p = pct(value, goal);
  return (
    <div
      style={{
        height: 4,
        background: "rgba(255,255,255,0.08)",
        borderRadius: 2,
        overflow: "hidden",
      }}
    >
      <div
        style={{
          width: `${p}%`,
          height: "100%",
          background: color,
          borderRadius: 2,
          transition: "width 0.6s ease",
        }}
      />
    </div>
  );
}

// ── Chart ─────────────────────────────────────────────────────────────────────
function BarChart({ data, nutrient, label, color, unit }) {
  if (!data.length)
    return (
      <div
        style={{
          color: "rgba(255,255,255,0.3)",
          fontSize: 13,
          textAlign: "center",
          padding: 20,
        }}
      >
        No data yet
      </div>
    );
  const max = Math.max(...data.map((d) => d.value), GOALS[nutrient]);
  return (
    <div
      style={{
        display: "flex",
        alignItems: "flex-end",
        gap: 4,
        height: 80,
        paddingBottom: 20,
        position: "relative",
      }}
    >
      <div
        style={{
          position: "absolute",
          bottom: 20,
          left: 0,
          right: 0,
          borderTop: `1px dashed rgba(255,255,255,0.12)`,
          top: `${(1 - GOALS[nutrient] / max) * 80}px`,
        }}
      />
      {data.map((d, i) => (
        <div
          key={i}
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 2,
          }}
        >
          <div
            style={{
              width: "100%",
              display: "flex",
              alignItems: "flex-end",
              height: 80,
              paddingBottom: 20,
            }}
          >
            <div
              style={{
                width: "100%",
                background: d.value > GOALS[nutrient] ? "#f87171" : color,
                height: `${(d.value / max) * 60}px`,
                borderRadius: "3px 3px 0 0",
                transition: "height 0.5s ease",
                opacity: i === data.length - 1 ? 1 : 0.6,
              }}
            />
          </div>
          <div
            style={{
              fontSize: 9,
              color: "rgba(255,255,255,0.3)",
              textAlign: "center",
              marginTop: -16,
            }}
          >
            {d.label}
          </div>
        </div>
      ))}
    </div>
  );
}

// ── Main App ──────────────────────────────────────────────────────────────────
export default function App() {
  const [tab, setTab] = useState("today");
  const [historyRange, setHistoryRange] = useState("week");
  const [todayData, setTodayData] = useState({ items: [] });
  const [allDays, setAllDays] = useState({});
  const [scanning, setScanning] = useState(false);
  const [scanResult, setScanResult] = useState(null);
  const [scanError, setScanError] = useState("");
  const [pendingItem, setPendingItem] = useState(null);
  const [recs, setRecs] = useState(null);
  const [loadingRecs, setLoadingRecs] = useState(false);
  const [preview, setPreview] = useState(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manual, setManual] = useState({
    name: "",
    protein: 0,
    sugar: 0,
    satFat: 0,
    cholesterol: 0,
  });
  const fileRef = useRef();

  const today = TODAY();
  const totals = sumDay(todayData);

  useEffect(() => {
    loadDay(today).then(setTodayData);
    loadAllDays().then(setAllDays);
  }, []);

  const handleFile = useCallback(async (file) => {
    if (!file) return;
    setScanError("");
    setScanResult(null);
    setPendingItem(null);
    setScanning(true);
    const reader = new FileReader();
    reader.onload = async (e) => {
      const b64 = e.target.result.split(",")[1];
      setPreview(e.target.result);
      try {
        const result = await analyzeImage(b64, file.type);
        setScanResult(result);
        setPendingItem({ ...result, id: Date.now() });
      } catch (err) {
        setScanError(
          "Couldn't read that image. Try a clearer photo of a nutrition label."
        );
      }
      setScanning(false);
    };
    reader.readAsDataURL(file);
  }, []);

  const confirmItem = async () => {
    if (!pendingItem) return;
    const newData = { ...todayData, items: [...todayData.items, pendingItem] };
    setTodayData(newData);
    await saveDay(today, newData);
    setAllDays((prev) => ({ ...prev, [today]: newData }));
    setScanResult(null);
    setPendingItem(null);
    setPreview(null);
    setRecs(null);
  };

  const removeItem = async (id) => {
    const newData = {
      ...todayData,
      items: todayData.items.filter((i) => i.id !== id),
    };
    setTodayData(newData);
    await saveDay(today, newData);
    setAllDays((prev) => ({ ...prev, [today]: newData }));
    setRecs(null);
  };

  const addManual = async () => {
    if (!manual.name.trim()) return;
    const item = {
      ...manual,
      protein: +manual.protein,
      sugar: +manual.sugar,
      satFat: +manual.satFat,
      cholesterol: +manual.cholesterol,
      id: Date.now(),
      confidence: "manual",
    };
    const newData = { ...todayData, items: [...todayData.items, item] };
    setTodayData(newData);
    await saveDay(today, newData);
    setAllDays((prev) => ({ ...prev, [today]: newData }));
    setManual({ name: "", protein: 0, sugar: 0, satFat: 0, cholesterol: 0 });
    setManualOpen(false);
    setRecs(null);
  };

  const fetchRecs = async () => {
    setLoadingRecs(true);
    try {
      setRecs(await getRecommendations(totals, todayData.items));
    } catch {
      setRecs([
        {
          icon: "⚠️",
          title: "Error",
          tip: "Couldn't load recommendations. Try again.",
        },
      ]);
    }
    setLoadingRecs(false);
  };

  // History data
  const getHistoryData = (nutrient) => {
    let dates = [];
    if (historyRange === "week") dates = getWeekDates(today);
    else if (historyRange === "month") dates = getMonthDates(today);
    else {
      const yr = new Date(today + "T12:00:00").getFullYear();
      for (let m = 0; m < 12; m++) {
        const d = new Date(yr, m, 1).toISOString().slice(0, 10);
        if (d <= today) dates.push(d);
      }
      return MONTHS.slice(0, dates.length).map((lbl, i) => {
        const monthDays = Object.keys(allDays).filter((k) =>
          k.startsWith(`${today.slice(0, 4)}-${String(i + 1).padStart(2, "0")}`)
        );
        const total = monthDays.reduce(
          (s, k) => s + sumDay(allDays[k])[nutrient],
          0
        );
        const avg = monthDays.length ? total / monthDays.length : 0;
        return { label: lbl, value: +avg.toFixed(1) };
      });
    }
    return dates.map((d) => {
      const data = allDays[d] || { items: [] };
      const val = sumDay(data)[nutrient];
      const lbl =
        historyRange === "week"
          ? DAYS[new Date(d + "T12:00:00").getDay()]
          : String(new Date(d + "T12:00:00").getDate());
      return { label: lbl, value: +val.toFixed(1) };
    });
  };

  // ── Styles ──
  const s = {
    app: {
      minHeight: "100vh",
      background: "#0a0a0f",
      color: "#fff",
      fontFamily: "'DM Sans', sans-serif",
      paddingBottom: 80,
    },
    header: {
      padding: "20px 20px 0",
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
    },
    title: {
      fontSize: 22,
      fontWeight: 800,
      letterSpacing: "-0.03em",
      background: "linear-gradient(135deg,#22d3a5,#a78bfa)",
      WebkitBackgroundClip: "text",
      WebkitTextFillColor: "transparent",
    },
    date: { fontSize: 12, color: "rgba(255,255,255,0.35)", marginTop: 2 },
    nav: {
      position: "fixed",
      bottom: 0,
      left: 0,
      right: 0,
      background: "rgba(10,10,15,0.95)",
      backdropFilter: "blur(20px)",
      borderTop: "1px solid rgba(255,255,255,0.06)",
      display: "flex",
      zIndex: 100,
    },
    navBtn: (active) => ({
      flex: 1,
      padding: "12px 4px 10px",
      border: "none",
      background: "none",
      cursor: "pointer",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      gap: 3,
      color: active ? "#22d3a5" : "rgba(255,255,255,0.3)",
      fontSize: 10,
      fontFamily: "inherit",
      transition: "color 0.2s",
    }),
    card: {
      background: "rgba(255,255,255,0.04)",
      border: "1px solid rgba(255,255,255,0.07)",
      borderRadius: 16,
      padding: 16,
      marginBottom: 12,
    },
    btn: (color = "#22d3a5", outline = false) => ({
      background: outline ? "transparent" : color,
      color: outline ? color : "#000",
      border: `1.5px solid ${color}`,
      borderRadius: 10,
      padding: "10px 18px",
      fontWeight: 700,
      fontSize: 14,
      cursor: "pointer",
      fontFamily: "inherit",
    }),
    input: {
      background: "rgba(255,255,255,0.06)",
      border: "1px solid rgba(255,255,255,0.1)",
      borderRadius: 8,
      padding: "8px 12px",
      color: "#fff",
      fontSize: 14,
      fontFamily: "inherit",
      width: "100%",
      boxSizing: "border-box",
    },
    sectionTitle: {
      fontSize: 13,
      fontWeight: 700,
      color: "rgba(255,255,255,0.5)",
      textTransform: "uppercase",
      letterSpacing: "0.1em",
      marginBottom: 12,
    },
  };

  return (
    <>
      <link
        href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;600;800&family=DM+Mono:wght@500&display=swap"
        rel="stylesheet"
      />
      <div style={s.app}>
        {/* Header */}
        <div style={s.header}>
          <div>
            <div style={s.title}>NutriScan</div>
            <div style={s.date}>{formatDate(today)}</div>
          </div>
          <div style={{ fontSize: 28 }}>🥗</div>
        </div>

        <div style={{ padding: "16px 16px 0" }}>
          {/* ── TODAY TAB ── */}
          {tab === "today" && (
            <>
              {/* Rings */}
              <div style={{ ...s.card, padding: 20 }}>
                <div style={s.sectionTitle}>Today's Intake</div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: 16,
                  }}
                >
                  {Object.entries(NUTRIENT_META).map(([k, m]) => (
                    <Ring
                      key={k}
                      value={+totals[k].toFixed(1)}
                      goal={GOALS[k]}
                      color={m.color}
                      label={m.label}
                      unit={m.unit}
                      icon={m.icon}
                      size={120}
                    />
                  ))}
                </div>
              </div>

              {/* Scan Buttons */}
              <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                <button
                  style={{ ...s.btn(), flex: 1 }}
                  onClick={() => fileRef.current.click()}
                >
                  📸 Scan Label
                </button>
                <button
                  style={{ ...s.btn("#a78bfa", true), flex: 1 }}
                  onClick={() => setManualOpen(!manualOpen)}
                >
                  ✏️ Add Manual
                </button>
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                capture="environment"
                style={{ display: "none" }}
                onChange={(e) => handleFile(e.target.files[0])}
              />

              {/* Manual Entry */}
              {manualOpen && (
                <div style={s.card}>
                  <div style={s.sectionTitle}>Manual Entry</div>
                  <div
                    style={{ display: "flex", flexDirection: "column", gap: 8 }}
                  >
                    <input
                      style={s.input}
                      placeholder="Food name"
                      value={manual.name}
                      onChange={(e) =>
                        setManual((p) => ({ ...p, name: e.target.value }))
                      }
                    />
                    {[
                      ["protein", "Protein (g)"],
                      ["sugar", "Added Sugar (g)"],
                      ["satFat", "Saturated Fat (g)"],
                      ["cholesterol", "Cholesterol (mg)"],
                    ].map(([k, lbl]) => (
                      <div
                        key={k}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                        }}
                      >
                        <label
                          style={{
                            fontSize: 12,
                            color: "rgba(255,255,255,0.5)",
                            width: 140,
                          }}
                        >
                          {lbl}
                        </label>
                        <input
                          style={{ ...s.input, width: 80 }}
                          type="number"
                          min={0}
                          value={manual[k]}
                          onChange={(e) =>
                            setManual((p) => ({ ...p, [k]: e.target.value }))
                          }
                        />
                      </div>
                    ))}
                    <button style={s.btn()} onClick={addManual}>
                      Add Item
                    </button>
                  </div>
                </div>
              )}

              {/* Scan Result */}
              {scanning && (
                <div style={{ ...s.card, textAlign: "center", padding: 24 }}>
                  <div style={{ fontSize: 32, marginBottom: 8 }}>🔍</div>
                  <div style={{ color: "rgba(255,255,255,0.5)", fontSize: 14 }}>
                    Analyzing label...
                  </div>
                </div>
              )}

              {scanError && (
                <div
                  style={{
                    ...s.card,
                    borderColor: "rgba(248,113,113,0.3)",
                    color: "#f87171",
                    fontSize: 13,
                  }}
                >
                  {scanError}
                </div>
              )}

              {scanResult && pendingItem && (
                <div style={{ ...s.card, borderColor: "rgba(34,211,165,0.3)" }}>
                  {preview && (
                    <img
                      src={preview}
                      alt="scan"
                      style={{
                        width: "100%",
                        borderRadius: 8,
                        marginBottom: 12,
                        maxHeight: 160,
                        objectFit: "cover",
                      }}
                    />
                  )}
                  <div
                    style={{ fontWeight: 700, fontSize: 16, marginBottom: 4 }}
                  >
                    {scanResult.name}
                  </div>
                  <div
                    style={{
                      fontSize: 11,
                      color: "rgba(255,255,255,0.3)",
                      marginBottom: 12,
                    }}
                  >
                    Confidence: {scanResult.confidence} ·{" "}
                    {scanResult.servings > 1
                      ? `${scanResult.servings} servings`
                      : "1 serving"}
                  </div>
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                      marginBottom: 14,
                    }}
                  >
                    {Object.entries(NUTRIENT_META).map(([k, m]) => (
                      <div
                        key={k}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                        }}
                      >
                        <span
                          style={{
                            fontSize: 13,
                            color: "rgba(255,255,255,0.6)",
                          }}
                        >
                          {m.icon} {m.label}
                        </span>
                        <span style={{ fontWeight: 700, color: m.color }}>
                          {pendingItem[k]}
                          {m.unit}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      style={{ ...s.btn(), flex: 1 }}
                      onClick={confirmItem}
                    >
                      ✓ Add to Log
                    </button>
                    <button
                      style={{ ...s.btn("#f87171", true), flex: 1 }}
                      onClick={() => {
                        setScanResult(null);
                        setPendingItem(null);
                        setPreview(null);
                      }}
                    >
                      Discard
                    </button>
                  </div>
                </div>
              )}

              {/* Today's Log */}
              {todayData.items.length > 0 && (
                <div style={s.card}>
                  <div style={s.sectionTitle}>
                    Today's Log ({todayData.items.length} items)
                  </div>
                  <div
                    style={{ display: "flex", flexDirection: "column", gap: 8 }}
                  >
                    {todayData.items.map((item) => (
                      <div
                        key={item.id}
                        style={{
                          background: "rgba(255,255,255,0.03)",
                          borderRadius: 10,
                          padding: "10px 12px",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 14 }}>
                            {item.name}
                          </div>
                          <div
                            style={{ display: "flex", gap: 10, marginTop: 4 }}
                          >
                            {Object.entries(NUTRIENT_META).map(([k, m]) => (
                              <span
                                key={k}
                                style={{ fontSize: 11, color: m.color }}
                              >
                                {item[k]}
                                {m.unit === "mg" ? "mg" : "g"}
                              </span>
                            ))}
                          </div>
                        </div>
                        <button
                          onClick={() => removeItem(item.id)}
                          style={{
                            background: "none",
                            border: "none",
                            color: "rgba(255,255,255,0.2)",
                            fontSize: 18,
                            cursor: "pointer",
                            padding: 4,
                          }}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Recommendations */}
              <div style={s.card}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: 12,
                  }}
                >
                  <div style={s.sectionTitle}>Recommendations</div>
                  <button
                    style={{
                      ...s.btn("#a78bfa"),
                      fontSize: 12,
                      padding: "6px 12px",
                    }}
                    onClick={fetchRecs}
                    disabled={loadingRecs}
                  >
                    {loadingRecs ? "Loading..." : "Refresh"}
                  </button>
                </div>
                {!recs && !loadingRecs && (
                  <div
                    style={{
                      color: "rgba(255,255,255,0.3)",
                      fontSize: 13,
                      textAlign: "center",
                    }}
                  >
                    Tap Refresh to get AI-powered nutrition advice
                  </div>
                )}
                {loadingRecs && (
                  <div
                    style={{
                      color: "rgba(255,255,255,0.3)",
                      fontSize: 13,
                      textAlign: "center",
                    }}
                  >
                    Generating advice...
                  </div>
                )}
                {recs &&
                  recs.map((r, i) => (
                    <div
                      key={i}
                      style={{
                        display: "flex",
                        gap: 12,
                        marginBottom: 10,
                        background: "rgba(255,255,255,0.03)",
                        borderRadius: 10,
                        padding: 12,
                      }}
                    >
                      <div style={{ fontSize: 22 }}>{r.icon}</div>
                      <div>
                        <div
                          style={{
                            fontWeight: 700,
                            fontSize: 13,
                            marginBottom: 3,
                          }}
                        >
                          {r.title}
                        </div>
                        <div
                          style={{
                            fontSize: 12,
                            color: "rgba(255,255,255,0.5)",
                            lineHeight: 1.5,
                          }}
                        >
                          {r.tip}
                        </div>
                      </div>
                    </div>
                  ))}
              </div>
            </>
          )}

          {/* ── HISTORY TAB ── */}
          {tab === "history" && (
            <>
              {/* Range Selector */}
              <div
                style={{
                  display: "flex",
                  gap: 6,
                  marginBottom: 16,
                  background: "rgba(255,255,255,0.04)",
                  borderRadius: 12,
                  padding: 4,
                }}
              >
                {[
                  ["week", "Week"],
                  ["month", "Month"],
                  ["year", "Year"],
                ].map(([v, l]) => (
                  <button
                    key={v}
                    onClick={() => setHistoryRange(v)}
                    style={{
                      flex: 1,
                      padding: "8px",
                      border: "none",
                      borderRadius: 8,
                      cursor: "pointer",
                      fontFamily: "inherit",
                      fontSize: 13,
                      fontWeight: 600,
                      background:
                        historyRange === v ? "rgba(34,211,165,0.15)" : "none",
                      color:
                        historyRange === v
                          ? "#22d3a5"
                          : "rgba(255,255,255,0.4)",
                    }}
                  >
                    {l}
                  </button>
                ))}
              </div>

              {/* Charts per nutrient */}
              {Object.entries(NUTRIENT_META).map(([k, m]) => {
                const chartData = getHistoryData(k);
                const avg = chartData.length
                  ? chartData.reduce((s, d) => s + d.value, 0) /
                    chartData.length
                  : 0;
                return (
                  <div key={k} style={s.card}>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        marginBottom: 8,
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 14 }}>
                          {m.icon} {m.label}
                        </div>
                        <div
                          style={{
                            fontSize: 11,
                            color: "rgba(255,255,255,0.4)",
                          }}
                        >
                          Avg:{" "}
                          <span style={{ color: m.color }}>
                            {avg.toFixed(1)}
                            {m.unit}
                          </span>{" "}
                          · Goal: {GOALS[k]}
                          {m.unit}
                        </div>
                      </div>
                    </div>
                    <BarChart
                      data={chartData}
                      nutrient={k}
                      color={m.color}
                      unit={m.unit}
                    />
                    <MiniBar value={avg} goal={GOALS[k]} color={m.color} />
                  </div>
                );
              })}

              {/* Summary table */}
              {Object.keys(allDays).length > 0 && (
                <div style={s.card}>
                  <div style={s.sectionTitle}>Recent Days</div>
                  <div
                    style={{ display: "flex", flexDirection: "column", gap: 6 }}
                  >
                    {Object.keys(allDays)
                      .sort()
                      .reverse()
                      .slice(0, 7)
                      .map((d) => {
                        const t = sumDay(allDays[d]);
                        return (
                          <div
                            key={d}
                            style={{
                              background: "rgba(255,255,255,0.03)",
                              borderRadius: 10,
                              padding: "10px 12px",
                            }}
                          >
                            <div
                              style={{
                                fontWeight: 600,
                                fontSize: 13,
                                marginBottom: 6,
                              }}
                            >
                              {d === today ? "Today" : formatDate(d)}
                            </div>
                            <div
                              style={{
                                display: "flex",
                                gap: 10,
                                flexWrap: "wrap",
                              }}
                            >
                              {Object.entries(NUTRIENT_META).map(([k, m]) => (
                                <div key={k} style={{ flex: "1 0 40%" }}>
                                  <div
                                    style={{
                                      display: "flex",
                                      justifyContent: "space-between",
                                      fontSize: 11,
                                      marginBottom: 3,
                                    }}
                                  >
                                    <span
                                      style={{ color: "rgba(255,255,255,0.4)" }}
                                    >
                                      {m.label}
                                    </span>
                                    <span
                                      style={{
                                        color:
                                          t[k] > GOALS[k] ? "#f87171" : m.color,
                                      }}
                                    >
                                      {t[k].toFixed(1)}
                                      {m.unit}
                                    </span>
                                  </div>
                                  <MiniBar
                                    value={t[k]}
                                    goal={GOALS[k]}
                                    color={
                                      t[k] > GOALS[k] ? "#f87171" : m.color
                                    }
                                  />
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}
            </>
          )}

          {/* ── GOALS TAB ── */}
          {tab === "goals" && (
            <div style={s.card}>
              <div style={s.sectionTitle}>Daily Goals</div>
              <div
                style={{ display: "flex", flexDirection: "column", gap: 16 }}
              >
                {Object.entries(NUTRIENT_META).map(([k, m]) => {
                  const p = pct(totals[k], GOALS[k]);
                  const over = totals[k] > GOALS[k];
                  return (
                    <div key={k}>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          marginBottom: 8,
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 15 }}>
                            {m.icon} {m.label}
                          </div>
                          <div
                            style={{
                              fontSize: 12,
                              color: "rgba(255,255,255,0.4)",
                            }}
                          >
                            {totals[k].toFixed(1)} / {GOALS[k]} {m.unit}
                          </div>
                        </div>
                        <div style={{ textAlign: "right" }}>
                          <div
                            style={{
                              fontWeight: 800,
                              fontSize: 20,
                              color: over ? "#f87171" : m.color,
                            }}
                          >
                            {p}%
                          </div>
                          <div
                            style={{
                              fontSize: 11,
                              color: "rgba(255,255,255,0.3)",
                            }}
                          >
                            {over
                              ? `+${(totals[k] - GOALS[k]).toFixed(1)} over`
                              : `${(GOALS[k] - totals[k]).toFixed(
                                  1
                                )} remaining`}
                          </div>
                        </div>
                      </div>
                      <div
                        style={{
                          height: 8,
                          background: "rgba(255,255,255,0.08)",
                          borderRadius: 4,
                          overflow: "hidden",
                        }}
                      >
                        <div
                          style={{
                            width: `${Math.min(100, p)}%`,
                            height: "100%",
                            background: over ? "#f87171" : m.color,
                            borderRadius: 4,
                            transition: "width 0.6s ease",
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
              <div
                style={{
                  marginTop: 20,
                  padding: "12px",
                  background: "rgba(255,255,255,0.03)",
                  borderRadius: 10,
                }}
              >
                <div
                  style={{
                    fontSize: 12,
                    color: "rgba(255,255,255,0.4)",
                    lineHeight: 1.6,
                  }}
                >
                  <div
                    style={{
                      fontWeight: 700,
                      color: "rgba(255,255,255,0.7)",
                      marginBottom: 4,
                    }}
                  >
                    📌 Based on FDA Daily Values
                  </div>
                  Protein: 50g · Added Sugar: 25g (5% of 2000 cal) · Saturated
                  Fat: 20g · Cholesterol: 300mg
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Bottom Nav */}
        <nav style={s.nav}>
          {[
            ["today", "📊", "Today"],
            ["history", "📈", "History"],
            ["goals", "🎯", "Goals"],
          ].map(([v, icon, lbl]) => (
            <button
              key={v}
              style={s.navBtn(tab === v)}
              onClick={() => setTab(v)}
            >
              <span style={{ fontSize: 20 }}>{icon}</span>
              <span>{lbl}</span>
            </button>
          ))}
        </nav>
      </div>
    </>
  );
}
