/**
 * CloudSentinel — PDF Export Utility
 * Uses jsPDF to generate professional A4 report pages.
 *
 * Key design decisions:
 *  - Strip emoji/Unicode symbols before sending text to jsPDF (Helvetica
 *    does not contain emoji glyphs, causing garbled output).
 *  - Replace emoji with ASCII-friendly prefixes so the meaning is preserved.
 *  - Multi-line recommendations (from the smart engine) are split on "\n"
 *    and each line is wrapped independently for clean paragraph rendering.
 *  - Recommendation source tags are rendered as small labeled pills.
 */
import jsPDF from "jspdf";

/* ── test key → readable name ── */
const TEST_NAMES = {
  "stop-ec2":          "Stop EC2",
  "terminate-ec2":     "Terminate EC2",
  "detach-lb":         "Detach LB Target",
  "reboot-ec2":        "Reboot EC2",
  "scale-asg":         "Force Scale Down",
  "cpu-stress":        "CPU Stress Scale-Out",
  "sg-block":          "Security Group Block",
  "az-failover":       "AZ Failover Simulation",
  "latency-inject":    "Network Latency Inject",
  "dns-failover":      "DNS Failover Test",
  "memory-pressure":   "Memory Pressure Test",
  "network-partition": "Network Partition",
};

function readableName(key) {
  return TEST_NAMES[key] || key;
}

/* ── Strip emoji and replace with text equivalents ── */
function sanitize(text) {
  if (!text) return "";
  return text
    // Replace specific emoji we use in recommendations with text markers
    .replace(/\u23F1\uFE0F?/g, "[TIME]")     // ⏱
    .replace(/\u{1F3E5}/gu,    "[HEALTH]")    // 🏥
    .replace(/\u{1F50C}/gu,    "[CONNECT]")   // 🔌
    .replace(/\u{1F4E6}/gu,    "[CAPACITY]")  // 📦
    .replace(/\u{1F6D1}/gu,    "[THROTTLE]")  // 🛑
    .replace(/\u{1F512}/gu,    "[ACCESS]")    // 🔒
    .replace(/\u2753/g,        "[MISSING]")   // ❓
    .replace(/\u{1F310}/gu,    "[NETWORK]")   // 🌐
    .replace(/\u{1F4BE}/gu,    "[MEMORY]")    // 💾
    .replace(/\u{1F527}/gu,    "[SSM]")       // 🔧
    .replace(/\u{1F525}/gu,    "[ALERT]")     // 🔥
    .replace(/\u26A1/g,        "[FAST]")      // ⚡
    .replace(/\u23F3/g,        "[SLOW]")      // ⏳
    .replace(/\u{1F4CB}/gu,    "[BASE]")      // 📋
    .replace(/\u{1F50D}/gu,    "[SCAN]")      // 🔍
    .replace(/\u26A0\uFE0F?/g, "[WARN]")      // ⚠
    // Strip any remaining emoji / symbols outside Basic Latin + Latin-1
    .replace(/[\u{1F000}-\u{1FFFF}]/gu, "")
    .replace(/[\u{2600}-\u{27BF}]/gu, "")
    .replace(/[\u{FE00}-\u{FE0F}]/gu, "")
    .replace(/[\u{200D}]/gu, "")
    .trim();
}

/* ── status → RGB ── */
function statusRGB(status) {
  switch (status) {
    case "passed":  return [34, 197, 94];
    case "failed":  return [239, 68, 68];
    case "running":
    case "queued":  return [245, 158, 11];
    default:        return [120, 120, 120];
  }
}

/* ── Source tag labels ── */
const SOURCE_LABELS = {
  "base":            "Base",
  "output-analysis": "Output Parsed",
  "duration-trend":  "Duration Trend",
  "failure-streak":  "Streak Alert",
};

function sourceLabel(src) {
  return SOURCE_LABELS[src] || src;
}

function sourceRGB(src) {
  switch (src) {
    case "output-analysis": return [34, 211, 238];   // cyan
    case "duration-trend":  return [245, 158, 11];   // amber
    case "failure-streak":  return [239, 68, 68];    // red
    default:                return [0, 180, 150];    // teal
  }
}


/* ══════════════════════════════════════════════
   RENDER ONE RUN PAGE (called for every run)
   ══════════════════════════════════════════════ */
function renderPage(doc, run, report) {
  const W  = 210;   // A4 width mm
  const M  = 18;    // margin
  const CW = W - M * 2;
  let y = 0;

  /* ── Dark header bar ─────────────────────── */
  doc.setFillColor(10, 14, 20);
  doc.rect(0, 0, W, 38, "F");

  /* Gradient accent line at top */
  doc.setFillColor(0, 229, 192);
  doc.rect(0, 0, W, 1.5, "F");

  /* Brand mark (teal→purple gradient — approximate with teal) */
  doc.setFillColor(0, 229, 192);
  doc.roundedRect(M, 12, 8, 8, 2, 2, "F");

  /* Brand name */
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.setTextColor(232, 236, 240);
  doc.text("CloudSentinel", M + 12, 18);

  /* Tagline */
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(122, 133, 153);
  doc.text("AWS Reliability Test Report", M + 12, 24);

  /* Date top-right */
  doc.setFontSize(8);
  doc.setTextColor(100, 110, 130);
  doc.text(new Date(run.created_at).toLocaleString(), W - M, 18, { align: "right" });

  y = 50;

  /* ── Test name ───────────────────────────── */
  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  doc.setTextColor(15, 15, 15);
  doc.text(readableName(run.test_name), M, y);
  y += 7;

  /* Test ID (monospace) */
  doc.setFont("courier", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(140, 150, 160);
  doc.text(run.test_name, M, y);
  y += 12;

  /* ── Status badge + Run ID row ──────────── */
  const [sr, sg, sb] = statusRGB(run.status);
  doc.setFillColor(sr, sg, sb);
  doc.roundedRect(M, y, 34, 8, 2, 2, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(255, 255, 255);
  doc.text((run.status || "unknown").toUpperCase(), M + 17, y + 5.5, { align: "center" });

  /* Run ID */
  doc.setFont("courier", "normal");
  doc.setFontSize(8);
  doc.setTextColor(130, 140, 150);
  doc.text(`Run ID: ${run.id}`, M + 40, y + 5.5);

  /* Duration next to run ID */
  const dur = report?.duration;
  if (dur) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(0, 180, 150);
    doc.text(`Duration: ${sanitize(dur)}`, W - M, y + 5.5, { align: "right" });
  }

  y += 16;

  /* ── Divider ─────────────────────────────── */
  doc.setDrawColor(210, 215, 220);
  doc.setLineWidth(0.3);
  doc.line(M, y, W - M, y);
  y += 10;

  /* ── Summary ─────────────────────────────── */
  const summary = sanitize(report?.summary || run.summary);
  if (summary) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(100, 110, 130);
    doc.text("SUMMARY", M, y);
    y += 5;

    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(35, 35, 40);
    const sumLines = doc.splitTextToSize(summary, CW);
    doc.text(sumLines, M, y);
    y += sumLines.length * 5 + 8;
  }

  /* ── Recommendation ──────────────────────── */
  const rec = report?.recommendation;
  if (rec) {
    const cleanRec = sanitize(rec);
    // Split by newlines (the smart engine sends multi-line)
    const paragraphs = cleanRec.split("\n").filter(p => p.trim());
    const innerW = CW - 16;

    // Calculate total height needed
    let totalTextLines = 0;
    const wrappedParagraphs = paragraphs.map(p => {
      const lines = doc.splitTextToSize(p, innerW);
      totalTextLines += lines.length;
      return lines;
    });
    // spacing between paragraphs: 2mm each gap
    const paraGap = 2;
    const textBlockH = totalTextLines * 4.5 + (paragraphs.length - 1) * paraGap;
    const recH = textBlockH + 20; // 10 top (label) + 10 bottom padding

    // Check if we need a new page
    if (y + recH > 270) {
      doc.addPage();
      y = 20;
    }

    /* Background fill — light teal */
    doc.setFillColor(236, 253, 248);
    doc.roundedRect(M, y, CW, recH, 2.5, 2.5, "F");

    /* Teal left accent bar */
    doc.setFillColor(0, 200, 170);
    doc.roundedRect(M, y, 3, recH, 1.5, 1.5, "F");

    /* Section label */
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(0, 140, 110);
    doc.text("RECOMMENDATION", M + 10, y + 7);

    /* Render each paragraph */
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(15, 80, 60);
    let textY = y + 13;

    for (let pi = 0; pi < wrappedParagraphs.length; pi++) {
      const lines = wrappedParagraphs[pi];

      // Check if this paragraph starts with a marker — make it bold
      const firstLine = lines[0] || "";
      const isInsight = firstLine.startsWith("[");

      if (isInsight) {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8.5);
        doc.setTextColor(0, 100, 80);
      } else {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(9);
        doc.setTextColor(15, 80, 60);
      }

      doc.text(lines, M + 10, textY);
      textY += lines.length * 4.5 + paraGap;
    }

    y += recH + 4;

    /* ── Source insight tags ── */
    const sources = report?.recommendation_sources;
    if (sources && sources.length > 0) {
      let tagX = M;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6);

      // Label
      doc.setTextColor(130, 140, 150);
      doc.text("Analysis:", tagX, y + 3.5);
      tagX += 17;

      for (const src of sources) {
        const lbl = sourceLabel(src);
        const [tr, tg, tb] = sourceRGB(src);
        const tw = doc.getTextWidth(lbl) + 6;

        // Tag background
        doc.setFillColor(tr, tg, tb, 0.1);
        doc.setDrawColor(tr, tg, tb);
        doc.setLineWidth(0.3);
        doc.roundedRect(tagX, y, tw, 5.5, 1, 1, "FD");

        // Tag text
        doc.setTextColor(tr, tg, tb);
        doc.text(lbl, tagX + 3, y + 3.8);

        tagX += tw + 3;
      }

      y += 10;
    } else {
      y += 6;
    }
  }

  /* ── Divider ─────────────────────────────── */
  doc.setDrawColor(210, 215, 220);
  doc.setLineWidth(0.3);
  doc.line(M, y, W - M, y);
  y += 8;

  /* ── Terminal output ─────────────────────── */
  const output = sanitize(report?.output || run.output);
  if (output) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(100, 110, 130);
    doc.text("OUTPUT", M, y);
    y += 5;

    const remaining = 278 - y;
    const termH = Math.max(30, Math.min(remaining, 120));

    /* Terminal background — dark */
    doc.setFillColor(6, 10, 18);
    doc.roundedRect(M, y, CW, termH, 2.5, 2.5, "F");

    /* macOS traffic-light dots */
    doc.setFillColor(255, 95, 87);  doc.circle(M + 7,  y + 6, 1.8, "F");
    doc.setFillColor(254, 188, 46); doc.circle(M + 14, y + 6, 1.8, "F");
    doc.setFillColor(40,  200, 64); doc.circle(M + 21, y + 6, 1.8, "F");

    /* Terminal window title */
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(60, 70, 80);
    doc.text("cloudsentinel — output", W / 2, y + 6.5, { align: "center" });

    /* Inner divider */
    doc.setDrawColor(20, 28, 38);
    doc.setLineWidth(0.2);
    doc.line(M + 1, y + 11, M + CW - 1, y + 11);

    /* Output text */
    doc.setFont("courier", "normal");
    doc.setFontSize(7);
    doc.setTextColor(93, 184, 168);

    const outLines = doc.splitTextToSize(output, CW - 12);
    const lineH = 3.8;
    const maxLines = Math.floor((termH - 16) / lineH);
    const visible  = outLines.slice(0, maxLines);

    visible.forEach((line, i) => {
      const ly = y + 16 + i * lineH;

      // Color-code log lines
      if (/FAIL|ERROR|CRITICAL/i.test(line)) {
        doc.setTextColor(248, 113, 113);
      } else if (/PASS|SUCCESS|OK/i.test(line)) {
        doc.setTextColor(52, 211, 153);
      } else if (/WARN/i.test(line)) {
        doc.setTextColor(251, 191, 36);
      } else {
        doc.setTextColor(93, 184, 168);
      }

      doc.text(line, M + 6, ly);
    });

    if (outLines.length > maxLines) {
      doc.setFontSize(7);
      doc.setTextColor(50, 60, 75);
      doc.text(
        `... ${outLines.length - maxLines} more lines (truncated for PDF)`,
        M + 6, y + termH - 4
      );
    }
  }

  /* ── Footer ──────────────────────────────── */
  doc.setDrawColor(200, 205, 215);
  doc.setLineWidth(0.2);
  doc.line(M, 288, W - M, 288);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.setTextColor(160, 170, 180);
  doc.text(
    "Generated by CloudSentinel  |  AWS Reliability Validation Dashboard",
    W / 2, 293,
    { align: "center" }
  );
}

/* ══════════════════════════════════════════════
   COVER PAGE  (bulk export only)
   ══════════════════════════════════════════════ */
function renderCover(doc, items) {
  const W = 210, M = 18;

  /* Full dark background */
  doc.setFillColor(8, 12, 18);
  doc.rect(0, 0, W, 297, "F");

  /* Accent line at top */
  doc.setFillColor(0, 229, 192);
  doc.rect(0, 0, W, 2, "F");

  /* Dot-grid decoration */
  doc.setFillColor(18, 24, 32);
  for (let x = 12; x < W; x += 15) {
    for (let yy = 12; yy < 297; yy += 15) {
      doc.circle(x, yy, 0.5, "F");
    }
  }

  /* Brand mark */
  doc.setFillColor(0, 229, 192);
  doc.roundedRect(M, 72, 14, 14, 3, 3, "F");

  /* Large title */
  doc.setFont("helvetica", "bold");
  doc.setFontSize(30);
  doc.setTextColor(232, 236, 240);
  doc.text("CloudSentinel", M, 110);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(13);
  doc.setTextColor(122, 133, 153);
  doc.text("Bulk Reliability Test Report", M, 120);

  doc.setFontSize(9);
  doc.setTextColor(70, 80, 100);
  doc.text(`Generated: ${new Date().toLocaleString()}`, M, 130);
  doc.text(`Total tests: ${items.length}`, M, 138);

  /* Pass/fail stats */
  const passed = items.filter(i => i.run.status === "passed").length;
  const failed = items.filter(i => i.run.status === "failed").length;
  const rate = items.length > 0 ? Math.round((passed / items.length) * 100) : 0;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(34, 197, 94);
  doc.text(`Passed: ${passed}`, M, 146);
  doc.setTextColor(239, 68, 68);
  doc.text(`Failed: ${failed}`, M + 30, 146);
  doc.setTextColor(0, 229, 192);
  doc.text(`Pass rate: ${rate}%`, M + 58, 146);

  /* Divider */
  doc.setDrawColor(25, 32, 42);
  doc.setLineWidth(0.3);
  doc.line(M, 155, W - M, 155);

  /* Contents list */
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(70, 80, 100);
  doc.text("CONTENTS", M, 165);

  let ty = 174;
  items.forEach(({ run }, i) => {
    const [cr, cg, cb] = statusRGB(run.status);

    /* Status dot */
    doc.setFillColor(cr, cg, cb);
    doc.circle(M + 2.5, ty - 1.5, 2, "F");

    /* Test name */
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(170, 180, 195);
    doc.text(`${i + 1}. ${readableName(run.test_name)}`, M + 8, ty);

    /* Test key right-aligned */
    doc.setFont("courier", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(55, 65, 80);
    doc.text(run.test_name, W - M, ty, { align: "right" });

    ty += 9;
  });

  /* Footer */
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.setTextColor(40, 50, 65);
  doc.text("AWS Reliability Validation Dashboard", W / 2, 292, { align: "center" });
}

/* ══════════════════════════════════════════════
   PUBLIC API
   ══════════════════════════════════════════════ */

/** Export one run as a standalone PDF. */
export function exportSinglePDF(run, report) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  renderPage(doc, run, report);
  const slug = (run.test_name || "report").replace(/[^a-z0-9]/gi, "-");
  doc.save(`cloudsentinel-${slug}.pdf`);
}

/** Export multiple runs as one PDF (cover page + one page per run). */
export function exportBulkPDF(items) {
  if (!items.length) return;
  const doc = new jsPDF({ unit: "mm", format: "a4" });

  renderCover(doc, items);

  items.forEach(({ run, report }) => {
    doc.addPage();
    renderPage(doc, run, report);
  });

  doc.save(`cloudsentinel-bulk-report-${Date.now()}.pdf`);
}
