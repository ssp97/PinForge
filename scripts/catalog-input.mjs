// Map STM32 XML RefName -> canonical hand-curated ID & part_number so existing projects & tests upgrade seamlessly
const STM32_CANONICAL_ID_MAP = new Map([
  ["STM32F407VGTx", { id: "stm32f407vgt6", partNumber: "STM32F407VGT6" }],
  ["STM32H743VITx", { id: "stm32h743vit6", partNumber: "STM32H743VIT6" }],
  ["STM32F103C8Tx", { id: "stm32f103c8t6", partNumber: "STM32F103C8T6" }],
]);

function parseAttrMap(attrStr) {
  const map = {};
  const re = /([A-Za-z0-9_:-]+)="([^"]*)"/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    map[m[1]] = m[2];
  }
  return map;
}

function expandRefName(refName) {
  const m = refName.match(/^([^(]*)\(([^)]+)\)(.*)$/);
  if (!m) return [refName];
  const [, prefix, group, suffix] = m;
  return group.split("-").map((ch) => `${prefix}${ch}${suffix}`);
}

function parseScalar(raw) {
  let s = raw.trim();
  // Strip inline comment outside quotes
  if (!s.startsWith('"') && !s.startsWith("'")) {
    const hashIdx = s.indexOf(" #");
    if (hashIdx >= 0) s = s.slice(0, hashIdx).trim();
  }
  if (s === "" || s === "null" || s === "~") return null;
  if (s === "true") return true;
  if (s === "false") return false;
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  if (/^0b[01_]+$/i.test(s)) return parseInt(s.slice(2).replace(/_/g, ""), 2);
  if (/^0x[0-9a-f_]+$/i.test(s)) return parseInt(s.slice(2).replace(/_/g, ""), 16);
  if (/^-?\d+$/.test(s)) return parseInt(s, 10);
  if (/^-?\d+\.\d+$/.test(s)) return parseFloat(s);
  if (s.startsWith("{") && s.endsWith("}")) {
    const obj = {};
    const inner = s.slice(1, -1).trim();
    if (!inner) return obj;
    for (const part of inner.split(",")) {
      const ci = part.indexOf(":");
      if (ci > 0) {
        obj[part.slice(0, ci).trim()] = parseScalar(part.slice(ci + 1));
      }
    }
    return obj;
  }
  if (s.startsWith("[") && s.endsWith("]")) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(",").map((x) => parseScalar(x));
  }
  return s;
}

function parseSimpleYaml(text) {
  const rawLines = text.split(/\r?\n/);
  const lines = [];
  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const indent = raw.match(/^ */)[0].length;
    lines.push({ indent, text: trimmed });
  }

  let idx = 0;

  function isSeqLine(t) {
    return t.startsWith("- ") || t === "-";
  }

  function hasNestedBlock(parentIndent) {
    if (idx >= lines.length) return false;
    const next = lines[idx];
    if (next.indent > parentIndent) return true;
    // Standard YAML allows compact sequence items at the SAME indent as their mapping key!
    if (next.indent === parentIndent && isSeqLine(next.text)) return true;
    return false;
  }

  function parseBlock(minIndent) {
    if (idx >= lines.length) return null;
    if (isSeqLine(lines[idx].text)) {
      const arr = [];
      const seqIndent = lines[idx].indent;
      while (idx < lines.length && lines[idx].indent === seqIndent && isSeqLine(lines[idx].text)) {
        const afterDash = lines[idx].text.slice(1).trim();
        idx++;
        if (!afterDash) {
          arr.push(idx < lines.length && lines[idx].indent > seqIndent ? parseBlock(seqIndent + 1) : null);
          continue;
        }
        // Inline object starting after "- " like "- name: USART1"
        const colonIdx = findKeyColon(afterDash);
        if (colonIdx > 0 && !afterDash.startsWith("{") && !afterDash.startsWith('"') && !afterDash.startsWith("'")) {
          const obj = {};
          const k = afterDash.slice(0, colonIdx).trim().replace(/^["']|["']$/g, "");
          const vRaw = afterDash.slice(colonIdx + 1).trim();
          const baseItemIndent = seqIndent + 2;
          if (vRaw === "") {
            obj[k] = hasNestedBlock(baseItemIndent) ? parseBlock(baseItemIndent) : null;
          } else {
            obj[k] = parseScalar(vRaw);
          }
          // Determine actual sibling indent if next line is deeper than seqIndent
          const itemIndent =
            idx < lines.length && lines[idx].indent > seqIndent
              ? lines[idx].indent
              : baseItemIndent;
          while (idx < lines.length && lines[idx].indent >= itemIndent) {
            if (lines[idx].indent > itemIndent) {
              idx++;
              continue;
            }
            const t = lines[idx].text;
            if (isSeqLine(t)) break;
            const ci = findKeyColon(t);
            if (ci < 0) {
              idx++;
              continue;
            }
            const key = t.slice(0, ci).trim().replace(/^["']|["']$/g, "");
            const valRaw = t.slice(ci + 1).trim();
            idx++;
            if (valRaw === "") {
              obj[key] = hasNestedBlock(itemIndent) ? parseBlock(itemIndent) : null;
            } else {
              obj[key] = parseScalar(valRaw);
            }
          }
          arr.push(obj);
        } else {
          arr.push(parseScalar(afterDash));
        }
      }
      return arr;
    }

    // Mapping block
    const obj = {};
    const mapIndent = lines[idx].indent;
    while (idx < lines.length && lines[idx].indent >= minIndent) {
      if (lines[idx].indent < mapIndent) break;
      if (lines[idx].indent > mapIndent) {
        idx++;
        continue;
      }
      const t = lines[idx].text;
      if (isSeqLine(t)) break;
      const ci = findKeyColon(t);
      if (ci < 0) {
        idx++;
        continue;
      }
      const key = t.slice(0, ci).trim().replace(/^["']|["']$/g, "");
      const valRaw = t.slice(ci + 1).trim();
      idx++;
      if (valRaw === "") {
        obj[key] = hasNestedBlock(mapIndent) ? parseBlock(mapIndent) : null;
      } else {
        obj[key] = parseScalar(valRaw);
      }
    }
    return obj;
  }

  function findKeyColon(str) {
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < str.length; i++) {
      const c = str[i];
      if (c === "'" && !inDouble) inSingle = !inSingle;
      else if (c === '"' && !inSingle) inDouble = !inDouble;
      else if (c === ":" && !inSingle && !inDouble) {
        if (i + 1 === str.length || str[i + 1] === " ") return i;
      }
    }
    return -1;
  }

  return parseBlock(0) || {};
}

export { STM32_CANONICAL_ID_MAP, parseAttrMap, expandRefName, parseSimpleYaml };

export const curatedWch = [
  { part_number:"CH32V307VCT6", usb:true },
  { part_number:"CH32X035G8U6", usb:true },
  { part_number:"WeAct-CH32V307VCT6-Core", internal_mcu:"CH32V307VCT6", usb:true },
];
