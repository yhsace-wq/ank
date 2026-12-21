// A small Anki card-template renderer.
// Handles {{Field}}, {{#Field}}..{{/Field}}, {{^Field}}..{{/Field}}, {{FrontSide}},
// filters (text:, cloze:, hint:, type:, furigana:, kana:, kanji:), and cloze deletions.

const CLOZE_RE = /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g;

export function stripHtml(html) {
  return String(html ?? '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(div|p|li)>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\[sound:[^\]]+\]/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// ---- template parsing -------------------------------------------------------

function tokenize(template) {
  const tokens = [];
  const re = /\{\{([\s\S]*?)\}\}/g;
  let last = 0;
  let m;
  while ((m = re.exec(template))) {
    if (m.index > last) tokens.push({ type: 'text', value: template.slice(last, m.index) });
    const inner = m[1].trim();
    if (inner.startsWith('#')) tokens.push({ type: 'open', name: inner.slice(1).trim(), negated: false });
    else if (inner.startsWith('^')) tokens.push({ type: 'open', name: inner.slice(1).trim(), negated: true });
    else if (inner.startsWith('/')) tokens.push({ type: 'close', name: inner.slice(1).trim() });
    else tokens.push({ type: 'field', value: inner });
    last = re.lastIndex;
  }
  if (last < template.length) tokens.push({ type: 'text', value: template.slice(last) });
  return tokens;
}

function buildTree(tokens) {
  const root = { children: [] };
  const stack = [root];
  for (const t of tokens) {
    const top = stack[stack.length - 1];
    if (t.type === 'open') {
      const node = { type: 'section', name: t.name, negated: t.negated, children: [] };
      top.children.push(node);
      stack.push(node);
    } else if (t.type === 'close') {
      // Close the nearest matching section; ignore stray closers like Anki does.
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].name === t.name) {
          stack.length = i;
          break;
        }
      }
    } else {
      top.children.push(t);
    }
  }
  return root.children;
}

function lookup(ctx, name) {
  if (Object.prototype.hasOwnProperty.call(ctx.fields, name)) return ctx.fields[name];
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(ctx.fields)) if (k.toLowerCase() === lower) return v;
  return undefined;
}

function isNonEmpty(value) {
  return stripHtml(value ?? '').length > 0 || /<img/i.test(value ?? '');
}

// ---- cloze ------------------------------------------------------------------

function renderCloze(text, clozeNum, side) {
  return String(text).replace(CLOZE_RE, (_, n, answer, hint) => {
    if (Number(n) !== clozeNum) return answer;
    if (side === 'q') return `<span class="cloze">[${hint ? escapeHtml(hint) : '...'}]</span>`;
    return `<span class="cloze">${answer}</span>`;
  });
}

export function clozeNumbers(text) {
  const nums = new Set();
  for (const m of String(text).matchAll(CLOZE_RE)) nums.add(Number(m[1]));
  return [...nums].sort((a, b) => a - b);
}

export function clozeAnswers(text, clozeNum) {
  const out = [];
  for (const m of String(text).matchAll(CLOZE_RE)) if (Number(m[1]) === clozeNum) out.push(stripHtml(m[2]));
  return out;
}

// ---- filters ----------------------------------------------------------------

function furigana(s, mode) {
  return String(s).replace(/ ?([^ >]+?)\[(.+?)\]/g, (_, base, reading) => {
    if (mode === 'kanji') return base;
    if (mode === 'kana') return reading;
    return `<ruby><rb>${base}</rb><rt>${reading}</rt></ruby>`;
  });
}

let hintCounter = 0;

function applyField(expr, ctx) {
  const parts = expr.split(':');
  const name = parts.pop().trim();
  const filters = parts.map((p) => p.trim().toLowerCase());

  if (name === 'FrontSide' && filters.length === 0) return ctx.frontSide ?? '';
  let value;
  if (name === 'Tags') value = ctx.tags.join(' ');
  else if (name === 'Deck') value = ctx.deck;
  else if (name === 'Subdeck') value = ctx.deck.split('::').pop();
  else if (name === 'Card') value = ctx.cardName;
  else if (name === 'Type') value = ctx.notetypeName;
  else if (name === 'CardFlag' || name === 'CardID') value = '';
  else value = lookup(ctx, name);

  if (value === undefined) return '';

  // Apply filters right-to-left, like Anki.
  for (let i = filters.length - 1; i >= 0; i--) {
    const f = filters[i];
    if (f === 'text') value = stripHtml(value);
    else if (f === 'cloze') value = renderCloze(value, ctx.clozeNum, ctx.side);
    else if (f === 'cloze-only') value = clozeAnswers(value, ctx.clozeNum).join(', ');
    else if (f === 'type') {
      // The app has its own typed-answer box. On the back, show the expected answer instead.
      ctx.typeField = name;
      value = ctx.side === 'a' ? `<div class="typed-answer">${value}</div>` : '';
    } else if (f === 'hint') {
      if (!isNonEmpty(value)) return '';
      const id = `hint${++hintCounter}`;
      value = `<a class="hint" href="#" onclick="this.style.display='none';document.getElementById('${id}').style.display='block';return false;">Show ${escapeHtml(name)}</a><div id="${id}" class="hint" style="display:none">${value}</div>`;
    } else if (f === 'furigana' || f === 'kana' || f === 'kanji') value = furigana(value, f);
    else if (f.startsWith('tts') || f === 'edit') {
      if (f.startsWith('tts')) value = '';
    }
    // Unknown filters (e.g. add-on filters) leave the value unchanged.
  }
  return value;
}

function renderNodes(nodes, ctx) {
  let out = '';
  for (const node of nodes) {
    if (node.type === 'text') out += node.value;
    else if (node.type === 'field') out += applyField(node.value, ctx);
    else if (node.type === 'section') {
      let present;
      const name = node.name;
      if (name.includes(':')) present = isNonEmpty(applyField(name, ctx));
      else if (name === 'Tags') present = ctx.tags.length > 0;
      else present = isNonEmpty(lookup(ctx, name));
      if (present !== node.negated) out += renderNodes(node.children, ctx);
    }
  }
  return out;
}

export function renderTemplate(template, ctx) {
  return renderNodes(buildTree(tokenize(template)), ctx);
}

/** Field names a template displays (ignoring sections and FrontSide). */
export function referencedFields(template) {
  const names = [];
  for (const t of tokenize(template)) {
    if (t.type !== 'field') continue;
    const name = t.value.split(':').pop().trim();
    if (name !== 'FrontSide' && !names.includes(name)) names.push(name);
  }
  return names;
}

/**
 * Render one card. Returns question/answer HTML and a short plain-text answer key
 * (used for multiple choice and typed answers), or answerKey=null if there is no
 * clean single answer.
 */
export function renderCard({ notetype, template, fieldValues, tags, deck, ord }) {
  const fields = {};
  notetype.fields.forEach((name, i) => {
    fields[name] = fieldValues[i] ?? '';
  });
  const clozeNum = notetype.isCloze ? ord + 1 : 0;
  const base = {
    fields,
    tags,
    deck,
    clozeNum,
    cardName: template.name,
    notetypeName: notetype.name,
  };
  const qctx = { ...base, side: 'q' };
  const question = renderTemplate(template.qfmt, qctx);
  const actx = { ...base, side: 'a', frontSide: question };
  const answer = renderTemplate(template.afmt, actx);

  let answerKey = null;
  if (notetype.isCloze) {
    const clozeField = referencedFields(template.qfmt).map((n) => fields[n]).find((v) => v && clozeNumbers(v).includes(clozeNum));
    if (clozeField) answerKey = clozeAnswers(clozeField, clozeNum).join(', ');
  } else if (qctx.typeField && fields[qctx.typeField] !== undefined) {
    answerKey = stripHtml(fields[qctx.typeField]);
  } else {
    const qFields = new Set(referencedFields(template.qfmt));
    const candidates = referencedFields(template.afmt).filter((n) => !qFields.has(n) && fields[n] !== undefined);
    for (const n of candidates) {
      const t = stripHtml(fields[n]);
      if (t) {
        answerKey = t;
        break;
      }
    }
  }
  if (answerKey !== null && (answerKey.length === 0 || answerKey.length > 140)) answerKey = null;

  const questionEmpty = !isNonEmpty(question.replace(/<span class="cloze">\[[^\]]*\]<\/span>/g, 'x'));
  return { question, answer, answerKey, typeAnswer: Boolean(qctx.typeField), questionEmpty };
}
