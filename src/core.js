"use strict";

// Retain the physical page and a PDF-space starting point for each paragraph.
const DuoCore = (() => {
  function clean(s) {
    return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u00ad\u200b]/g, "")
      .replace(/[\ufb00-\ufb06]/g, c => c.normalize("NFKC"))
      .replace(/([a-z])-\s*\n\s*(?=[a-z])/g, "$1")
      .replace(/\s+/gu, " ").trim();
  }
  function paragraphs(chars) {
    const out = [];
    let raw = "", point, size;
    function flush() {
      const text = clean(raw);
      if (text) out.push({text, point, size});
      raw = ""; point = null; size = 0;
    }
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i];
      if (c.ignorable) continue;
      const letter = c.c ?? c.u ?? "";
      if (!point && c.rect && letter.trim()) {
        point = [Number(c.rect[0]), Number(c.rect[3])];
        size = Math.abs(c.rect[3] - c.rect[1]);
      }
      raw += letter;
      let gap = false;
      if (c.lineBreakAfter && c.rect && chars[i+1]?.rect) {
        const a = c.rect, b = chars[i+1].rect;
        const h = Math.max(1,a[3]-a[1]), k = Math.max(1,b[3]-b[1]);
        gap = a[3]-b[3] > Math.max(h,k)*1.93 || (Math.max(h,k) / Math.min(h,k) > 1.28 &&
          raw.length < 140 && Math.min(h,k) > 0.75 * (size || 1));
      }
      if (gap || c.paragraphBreakAfter || (raw.length > 1250 && c.lineBreakAfter)) flush();
      else if (c.lineBreakAfter) raw += "\n";
      else if (c.spaceAfter) raw += " ";
    }
    flush();
    return out;
  }
  function chunks(text, limit = 900) {
    const parts = [];
    let rest = text.trim();
    while (rest.length > limit) {
      const part = rest.slice(0, limit);
      const minimum = Math.floor(limit * 0.45);
      let cut = -1;
      for (const re of [/[.!?。！？](?:\s+|$)/gu, /[;,:；，]\s+/gu, /\s+/gu]) {
        for (const m of part.matchAll(re)) cut = m.index + m[0].length;
        if (cut >= minimum) break;
      }
      if (cut < minimum) cut = limit;
      if (/[\ud800-\udbff]/.test(rest[cut - 1])) cut--;
      parts.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trimStart();
    }
    if (rest) parts.push(rest);
    return parts;
  }
  function plan(paras, engine) {
    const tasks = [];
    const blocks = paras.map(({text,point,size}) => {
      const parts = chunks(text,engine === "fast" ? 1000 : 700);
      parts.forEach((piece,i) => {
        if (/[a-zA-Z]{2}/.test(piece) && !/^(?:https?:\/\/|doi:|10\.\d+\/)[^\s]+$/i.test(piece)) {
          tasks.push({piece, save: result => {parts[i] = result;}});
        }
      });
      return {point, size, parts};
    });
    return {tasks, result: () => blocks.map(({point,size,parts}) => ({point,size,text:parts.join(" ")}))};
  }
  const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
  // Two continuous, independently typeset scroll surfaces. Locate a page with
  // binary search, then interpolate within its page span, including the gutter.
  function locate(count, top, y, end) {
    let lo = 0, hi = count;
    while (lo + 1 < hi) {
      const mid = (lo+hi)>>1;
      if (top(mid) <= y) lo = mid;
      else hi = mid;
    }
    const a = top(lo), b = lo+1 === count ? end : top(lo+1);
    return {index:lo, fraction:clamp((y-a)/Math.max(1,b-a),0,1)};
  }
  function project(count, top, pos, end) {
    const start = top(pos.index), stop = pos.index+1 < count ? top(pos.index+1) : end;
    return start + (stop - start)*pos.fraction;
  }
  function nextPage(states, at) {
    for (let j = 0; j < states.length; j++) {
      const i = (at+j) % states.length;
      if (states[i] === "pending") return i;
    }
    return -1;
  }
  return {clean, paragraphs, chunks, plan, clamp, locate, project, nextPage};
})();
if (typeof module !== "undefined") module.exports = DuoCore;
