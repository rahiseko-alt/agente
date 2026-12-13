/**
 * LinQ Deterministic CSP-Safe JavaScript & Python Syntax Validator (zero external deps, zero eval/Function).
 * Designed to catch real syntax errors (missing identifiers, reserved-word bindings, uninitialized const,
 * unnamed function declarations, malformed import/export, invalid assignment targets, dangling operators,
 * nested template literal `${...}` bracket mismatches, missing Python block colons, indentation errors)
 * identically inside strict-CSP browsers (Cloudflare Workers) and Node.js.
 */

const JS_REGEX_PREFIX_WORDS = new Set([
  "return", "case", "throw", "typeof", "void", "delete", "in", "of", "instanceof", "new", "yield", "await", "else", "do",
]);
const JS_REGEX_PREFIX_CHARS = new Set([
  "(", "[", "{", ",", ";", ":", "=", "!", "&", "|", "?", "+", "-", "*", "%", "^", "~", "<", ">",
]);

const JS_STRICT_RESERVED_BINDINGS = new Set([
  "break", "case", "catch", "class", "const", "continue", "debugger", "default", "delete", "do",
  "else", "enum", "export", "extends", "false", "finally", "for", "function", "if", "import",
  "in", "instanceof", "new", "null", "return", "super", "switch", "this", "throw", "true",
  "try", "typeof", "var", "void", "while", "with", "let",
]);

const JS_PURE_BINARY_OPS = new Set([
  "*", "**", "/", "%", "&&", "||", "??", "==", "!=", "===", "!==", "<=", ">=",
  "instanceof",
]);

const JS_ASSIGN_OPS = new Set([
  "=", "+=", "-=", "*=", "**=", "/=", "%=", "&&=", "||=", "??=", "&=", "|=", "^=", "<<=", ">>=", ">>>=",
]);

const JS_ALL_CONTINUATION_OPS = new Set([
  ...JS_PURE_BINARY_OPS,
  ...JS_ASSIGN_OPS,
  "+", "-", "!", "~", "<", ">",
  "?", "=>", "|", "&", "^", "<<", ">>", ">>>",
]);

const PY_RESERVED_KEYWORDS = new Set([
  "False", "None", "True", "and", "as", "assert", "async", "await", "break",
  "class", "continue", "def", "del", "elif", "else", "except", "finally",
  "for", "from", "global", "if", "import", "in", "is", "lambda", "nonlocal",
  "not", "or", "pass", "raise", "return", "try", "while", "with", "yield",
]);

// 第8回監査 C-5: words that may legally precede a value/name on the same line (exclude value literals true/false/null/this/super)
const JS_ADJACENCY_ALLOWED_WORDS = new Set([
  "break", "case", "catch", "class", "const", "continue", "debugger", "default", "delete", "do", "else", "enum",
  "export", "extends", "finally", "for", "function", "if", "import", "in", "instanceof", "new", "return",
  "switch", "throw", "try", "typeof", "var", "void", "while", "with", "yield", "let", "static", "await",
  "async", "of", "get", "set", "from", "as", "implements", "interface", "package", "private", "protected", "public",
  "accessor",
]);
const PY_SOFT_KEYWORDS_LEADING = new Set(["match", "case", "type"]);
const PY_VALUE_KEYWORDS = new Set(["True", "False", "None"]);

const PY_COLON_HEADERS = new Set([
  "def", "class", "if", "elif", "else", "for", "while", "try", "except", "finally", "with",
]);

/**
 * Tokenize JS source while recursively validating `${...}` expressions inside template literals
 * and checking bracket, quote, comment, and regex balance.
 */
export function tokenizeJavaScript(src) {
  const tokens = [];
  const stack = []; // entries: { closer: ")" | "]" | "}", isTemplateExpr?: boolean }
  const pairs = { "(": ")", "[": "]", "{": "}" };
  const closers = new Set([")", "]", "}"]);
  let lastSigChar = "";
  let lastWord = "";
  let i = 0;
  let line = 1;
  const n = src.length;

  const advanceLineCount = (chunk) => {
    for (let k = 0; k < chunk.length; k++) {
      if (chunk[k] === "\n") line++;
    }
  };

  function scanTemplateTail(startIdx) {
    let idx = startIdx;
    while (idx < n) {
      const ch = src[idx];
      if (ch === "\\") {
        if (idx + 1 < n && src[idx + 1] === "\n") line++;
        idx += 2;
        continue;
      }
      if (ch === "\n") {
        line++;
        idx++;
        continue;
      }
      if (ch === "`") {
        tokens.push({ type: "template_end", value: "`", line });
        lastSigChar = "`";
        lastWord = "";
        return { nextIdx: idx + 1, error: "" };
      }
      if (ch === "$" && src[idx + 1] === "{") {
        tokens.push({ type: "template_expr_open", value: "${", line });
        stack.push({ closer: "}", isTemplateExpr: true });
        lastSigChar = "{";
        lastWord = "";
        return { nextIdx: idx + 2, error: "", enteredExpr: true };
      }
      idx++;
    }
    return { nextIdx: idx, error: `L${line}: 閉じられていないテンプレートリテラル (\`) があります` };
  }

  while (i < n) {
    const c = src[i];

    if (c === "\n") {
      line++;
      i++;
      continue;
    }
    if (/\s/.test(c)) {
      i++;
      continue;
    }

    // Single-line comment
    if (c === "/" && src[i + 1] === "/") {
      i += 2;
      while (i < n && src[i] !== "\n") i++;
      continue;
    }

    // Block comment
    if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      if (end < 0) {
        return { tokens: [], error: `L${line}: 閉じられていないブロックコメント (/*) があります` };
      }
      advanceLineCount(src.slice(i + 2, end));
      i = end + 2;
      continue;
    }

    // Hashbang at start of file
    if (i === 0 && c === "#" && src[1] === "!") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }

    // Template literal start or continuation after `${ ... }`
    if (c === "`") {
      tokens.push({ type: "template_start", value: "`", line });
      const res = scanTemplateTail(i + 1);
      if (res.error) return { tokens: [], error: res.error };
      i = res.nextIdx;
      continue;
    }

    if (c === "}" && stack.length > 0 && stack[stack.length - 1].isTemplateExpr) {
      stack.pop();
      tokens.push({ type: "template_expr_close", value: "}", line });
      const res = scanTemplateTail(i + 1);
      if (res.error) return { tokens: [], error: res.error };
      i = res.nextIdx;
      continue;
    }

    // Regular expression literal
    const prevTok = tokens.length > 0 ? tokens[tokens.length - 1] : null;
    const prevAllowsRegex =
      lastSigChar === "" ||
      JS_REGEX_PREFIX_CHARS.has(lastSigChar) ||
      JS_REGEX_PREFIX_WORDS.has(lastWord) ||
      (prevTok && prevTok.type === "punct" && prevTok.value === "}");
    if (c === "/" && src[i + 1] !== "/" && src[i + 1] !== "*" && prevAllowsRegex) {
      const regLine = line;
      let j = i + 1;
      let inCharClass = false;
      let closedRegex = false;
      while (j < n) {
        const rc = src[j];
        if (rc === "\n" || rc === "\r") break;
        if (rc === "\\") {
          j += 2;
          continue;
        }
        if (rc === "[") inCharClass = true;
        else if (rc === "]" && inCharClass) inCharClass = false;
        else if (rc === "/" && !inCharClass) {
          j++;
          while (j < n && /[a-z]/i.test(src[j])) j++;
          closedRegex = true;
          break;
        }
        j++;
      }
      if (!closedRegex) {
        if (prevTok && prevTok.type === "punct" && prevTok.value === "}") {
          // Division after an object literal expression e.g. `({a:1}) / 2` or similar; fall through to `/` operator
        } else {
          return { tokens: [], error: `L${regLine}: 閉じられていない正規表現リテラル (/) があります` };
        }
      } else {
        tokens.push({ type: "regex", value: src.slice(i, j), line: regLine });
        i = j;
        lastSigChar = "/";
        lastWord = "";
        continue;
      }
    }

    // String literal ('...' or "...")
    if (c === "'" || c === '"') {
      const strLine = line;
      const q = c;
      i++;
      let closed = false;
      while (i < n) {
        if (src[i] === "\\") {
          if (i + 1 < n && src[i + 1] === "\n") line++;
          i += 2;
          continue;
        }
        if (src[i] === "\n" || src[i] === "\r") break;
        if (src[i] === q) {
          i++;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) {
        return { tokens: [], error: `L${strLine}: 閉じられていない文字列リテラル (${q}) があります` };
      }
      tokens.push({ type: "string", value: q, line: strLine });
      lastSigChar = '"';
      lastWord = "";
      continue;
    }

    // Number literal
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] || ""))) {
      const start = i;
      if (c === "0" && /[xXbBoO]/.test(src[i + 1] || "")) {
        i += 2;
        while (i < n && /[0-9A-Fa-f_]/.test(src[i])) i++;
      } else {
        while (i < n && /[0-9_]/.test(src[i])) i++;
        if (src[i] === ".") {
          i++;
          while (i < n && /[0-9_]/.test(src[i])) i++;
        }
        if (/[eE]/.test(src[i] || "")) {
          i++;
          if (/[+-]/.test(src[i] || "")) i++;
          if (!/[0-9]/.test(src[i] || "")) {
            return { tokens: [], error: `L${line}: 数値リテラルの指数部が不正です` };
          }
          while (i < n && /[0-9_]/.test(src[i])) i++;
        }
      }
      if (src[i] === "n") i++;
      tokens.push({ type: "number", value: src.slice(start, i), line });
      lastSigChar = "0";
      lastWord = "";
      continue;
    }

    // Identifier / keyword (including private fields #ident and Unicode identifiers)
    if (/[A-Za-z_$#]/.test(c) || c.charCodeAt(0) >= 0x80) {
      const start = i;
      if (c === "#") {
        i++;
        if (i >= n || !(/[A-Za-z_$]/.test(src[i]) || src.charCodeAt(i) >= 0x80)) {
          return { tokens: [], error: `L${line}: 不正なプライベート識別子 '#' です` };
        }
      }
      while (i < n && (/[A-Za-z0-9_$]/.test(src[i]) || src.charCodeAt(i) >= 0x80)) i++;
      const word = src.slice(start, i);
      tokens.push({ type: "ident", value: word, line });
      lastWord = word;
      lastSigChar = word[word.length - 1];
      continue;
    }

    // Brackets
    if (pairs[c]) {
      stack.push({ closer: pairs[c], isTemplateExpr: false });
      tokens.push({ type: "punct", value: c, line });
      lastSigChar = c;
      lastWord = "";
      i++;
      continue;
    }
    if (closers.has(c)) {
      const top = stack.pop();
      if (!top || top.closer !== c) {
        return { tokens: [], error: `L${line}: 括弧の対応不一致 ('${c}')` };
      }
      tokens.push({ type: "punct", value: c, line });
      lastSigChar = c;
      lastWord = "";
      i++;
      continue;
    }

    // Multi-char operators & punctuation
    const four = src.slice(i, i + 4);
    const three = src.slice(i, i + 3);
    const two = src.slice(i, i + 2);
    let op = "";
    if (four === ">>>=") op = four;
    else if (
      three === "===" || three === "!==" || three === "..." || three === ">>>" ||
      three === "<<=" || three === ">>=" || three === "**=" || three === "&&=" ||
      three === "||=" || three === "??="
    ) {
      op = three;
    } else if (
      two === "==" || two === "!=" || two === "<=" || two === ">=" || two === "=>" ||
      two === "&&" || two === "||" || two === "??" || two === "?." || two === "**" ||
      two === "++" || two === "--" || two === "+=" || two === "-=" || two === "*=" ||
      two === "/=" || two === "%=" || two === "&=" || two === "|=" || two === "^=" ||
      two === "<<" || two === ">>"
    ) {
      op = two;
    } else {
      op = c;
    }
    const isPunct = op === ";" || op === "," || op === "." || op === "?." || op === ":";
    tokens.push({ type: isPunct ? "punct" : "op", value: op, line });
    lastSigChar = op[op.length - 1];
    lastWord = "";
    i += op.length;
  }

  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    return {
      tokens: [],
      error: unclosed.isTemplateExpr
        ? `L${line}: テンプレートリテラル内の '\${' が閉じられていません`
        : `L${line}: 閉じられていない括弧があります ('${unclosed.closer}')`,
    };
  }
  return { tokens, error: "" };
}

function _isValidJsBindingIdent(tok) {
  return Boolean(
    tok &&
    tok.type === "ident" &&
    !tok.value.startsWith("#") &&
    !JS_STRICT_RESERVED_BINDINGS.has(tok.value)
  );
}

function _skipBalancedTokenGroup(tokens, openIdx) {
  const openVal = tokens[openIdx].value;
  const closeVal = openVal === "(" ? ")" : openVal === "[" ? "]" : "}";
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === "punct" && t.value === openVal) depth++;
    else if (t.type === "punct" && t.value === closeVal) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return tokens.length - 1;
}

/**
 * Deterministic CSP-safe JavaScript syntax validator.
 * Returns "" when valid, or a human-readable Japanese syntax error string when invalid.
 */
export function checkJavaScriptSyntax(src) {
  const { tokens, error } = tokenizeJavaScript(String(src ?? ""));
  if (error) return error;
  if (tokens.length === 0) return "";

  const isJsValueTok = (t) =>
    Boolean(t) &&
    (t.type === "number" ||
      t.type === "string" ||
      (t.type === "ident" && !t.value.startsWith("#") && !JS_ADJACENCY_ALLOWED_WORDS.has(t.value)));

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const prev = i > 0 ? tokens[i - 1] : null;
    const next = i + 1 < tokens.length ? tokens[i + 1] : null;

    // 第8回監査 C-5: two values/names side by side on the same line without an operator (e.g. `const x = 1 2;`, `foo bar`)
    // Different lines are skipped because of automatic semicolon insertion.
    if (prev && prev.line === tok.line && isJsValueTok(prev) && isJsValueTok(tok)) {
      return `L${tok.line}: 値や名前が演算子なしで並んでいます ('${prev.value} ${tok.value}')`;
    }

    // Prevent property-access false positives (`obj.const`, `obj.import`, `obj.function`, `{ const: 1 }`)
    const isPropName =
      (prev && prev.type === "punct" && (prev.value === "." || prev.value === "?.")) ||
      (next && next.type === "punct" && next.value === ":" && prev && prev.type === "punct" && (prev.value === "{" || prev.value === ","));

    if (!isPropName && tok.type === "ident" && (tok.value === "const" || tok.value === "let" || tok.value === "var")) {
      // Allow `let` only if used properly; in modern JS `let` / `const` / `var` declaration requires binding target
      if (!next) {
        return `L${tok.line}: '${tok.value}' 宣言の後に変数名がありません`;
      }
      const isDestructure = next.type === "punct" && (next.value === "{" || next.value === "[");
      if (!isDestructure && !_isValidJsBindingIdent(next)) {
        return `L${tok.line}: '${tok.value}' 宣言の変数名が不正または欠落しています ('${next.value}')`;
      }
      if (tok.value === "const" && !isDestructure) {
        const afterIdent = tokens[i + 2];
        const inForHeader = prev && prev.type === "punct" && prev.value === "(" && i >= 2 && tokens[i - 2].value === "for";
        const isForInOf = afterIdent && afterIdent.type === "ident" && (afterIdent.value === "in" || afterIdent.value === "of");
        if (!inForHeader && !isForInOf && (!afterIdent || afterIdent.value !== "=")) {
          return `L${tok.line}: 'const ${next.value}' に初期化子 ('=') がありません`;
        }
      }
    }

    // Check `function` declaration vs expression
    if (!isPropName && tok.type === "ident" && tok.value === "function") {
      let idx = i + 1;
      if (idx < tokens.length && tokens[idx].type === "op" && tokens[idx].value === "*") {
        idx++;
      }
      const isExprContext = Boolean(
        prev && (
          prev.type === "op" ||
          prev.type === "template_expr_open" ||
          (prev.type === "punct" && (prev.value === "(" || prev.value === "[" || prev.value === "," || prev.value === ":")) ||
          (prev.type === "ident" && (
            prev.value === "return" || prev.value === "default" || prev.value === "yield" ||
            prev.value === "await" || prev.value === "typeof" || prev.value === "void" || prev.value === "new"
          ))
        )
      );
      let hasName = false;
      if (idx < tokens.length && tokens[idx].type === "ident") {
        if (JS_STRICT_RESERVED_BINDINGS.has(tokens[idx].value)) {
          return `L${tok.line}: 関数名に予約語 '${tokens[idx].value}' は使用できません`;
        }
        hasName = true;
        idx++;
      }
      if (!isExprContext && !hasName) {
        return `L${tok.line}: 関数宣言に関数名がありません`;
      }
      if (idx >= tokens.length || tokens[idx].type !== "punct" || tokens[idx].value !== "(") {
        return `L${tok.line}: function の引数括弧 '(' がありません`;
      }
      const closeParen = _skipBalancedTokenGroup(tokens, idx);
      const bodyOpen = tokens[closeParen + 1];
      if (!bodyOpen || bodyOpen.type !== "punct" || bodyOpen.value !== "{") {
        return `L${tok.line}: function の本体ブロック '{' がありません`;
      }
    }

    // Check `class` declaration / expression
    if (!isPropName && tok.type === "ident" && tok.value === "class") {
      let idx = i + 1;
      if (idx < tokens.length && tokens[idx].type === "ident" && tokens[idx].value !== "extends") {
        if (JS_STRICT_RESERVED_BINDINGS.has(tokens[idx].value)) {
          return `L${tok.line}: クラス名に予約語 '${tokens[idx].value}' は使用できません`;
        }
        idx++;
      }
      if (idx >= tokens.length) {
        return `L${tok.line}: class 定義が不完全です`;
      }
    }

    // Check `import` syntax (`import 'mod'`, `import x from 'mod'`, `import { a } from 'mod'`, `import * as ns from 'mod'`, `import('mod')`, `import.meta`)
    if (!isPropName && tok.type === "ident" && tok.value === "import") {
      if (!next) return `L${tok.line}: import 文が不完全です`;
      if (next.type === "punct" && (next.value === "(" || next.value === ".")) {
        // dynamic import(...) or import.meta
      } else if (next.type === "string") {
        // side-effect import "pkg"
      } else if (next.type === "ident" && next.value === "from") {
        return `L${tok.line}: import 文にインポート対象がありません ('import from')`;
      } else {
        const validImportHead =
          (next.type === "op" && next.value === "*") ||
          (next.type === "punct" && next.value === "{") ||
          _isValidJsBindingIdent(next);
        if (!validImportHead) {
          return `L${tok.line}: import 文の構文が不正です ('${next.value}')`;
        }
      }
    }

    // Check binary / assignment operator placement
    if (tok.type === "op") {
      const val = tok.value;
      // Binary-only operators cannot appear at start of file or right after `(`, `[`, `{`, `;`, `,`, `${`, or binary/assign operators
      const isUnaryCapable =
        val === "+" || val === "-" || val === "!" || val === "~" ||
        val === "++" || val === "--" || val === "...";
      // Note: `*` is valid after `function` (`function*`) or `yield` (`yield*`) or `import` / `export` (`import * as`, `export * from`)
      if (JS_PURE_BINARY_OPS.has(val) || JS_ASSIGN_OPS.has(val) || val === "=>") {
        const validStarContext =
          val === "*" &&
          prev &&
          ((prev.type === "ident" && (prev.value === "function" || prev.value === "yield" || prev.value === "import" || prev.value === "export")) ||
            (prev.type === "punct" && (prev.value === "{" || prev.value === ";" || prev.value === "}" || prev.value === ",")));
        if (!validStarContext && !isUnaryCapable) {
          if (
            !prev ||
            prev.type === "template_expr_open" ||
            (prev.type === "punct" && (prev.value === "(" || prev.value === "[" || prev.value === "{" || prev.value === ";" || prev.value === ",")) ||
            (prev.type === "op" && prev.value !== "++" && prev.value !== "--")
          ) {
            return `L${tok.line}: 演算子 '${val}' の左辺がありません`;
          }
        }
      }

      // Operators that require a right-hand operand cannot precede `;`, `)`, `]`, `}`, `,`, `template_expr_close`, or EOF
      if (JS_ALL_CONTINUATION_OPS.has(val) && val !== "*") {
        if (
          !next ||
          next.type === "template_expr_close" ||
          (next.type === "punct" && (next.value === ";" || next.value === ")" || next.value === "]" || next.value === "}" || next.value === ","))
        ) {
          return `L${tok.line}: 演算子 '${val}' の右辺がありません`;
        }
      }

      // Assignment LHS cannot be a literal or another comparison expression
      if (JS_ASSIGN_OPS.has(val)) {
        if (
          prev &&
          (prev.type === "number" || prev.type === "string" || prev.type === "regex" || prev.type === "template_end")
        ) {
          return `L${tok.line}: リテラルに対して代入 ('${val}') はできません`;
        }
      }
    }
  }

  return "";
}

/**
 * Tokenize Python source into logical lines with indentation tracking and bracket/string balance checking.
 */
export function analyzePythonLogicalLines(src) {
  const stack = [];
  const pairs = { "(": ")", "[": "]", "{": "}" };
  const closers = new Set([")", "]", "}"]);
  const logicalLines = [];

  let curTokens = [];
  let curLineIndent = null;
  let curLineIndentChars = "";
  let curLineStart = 1;
  let atPhysicalLineStart = true;
  let physIndent = 0;
  let physIndentChars = "";
  let line = 1;
  let i = 0;
  const n = src.length;

  const flushLogicalLine = () => {
    if (curTokens.length > 0) {
      logicalLines.push({
        line: curLineStart,
        indent: curLineIndent ?? 0,
        indentChars: curLineIndentChars,
        tokens: curTokens,
      });
      curTokens = [];
      curLineIndent = null;
      curLineIndentChars = "";
    }
  };

  const pushTok = (type, value, tokLine) => {
    if (curTokens.length === 0) {
      curLineIndent = physIndent;
      curLineIndentChars = physIndentChars;
      curLineStart = tokLine;
    }
    curTokens.push({ type, value, line: tokLine, depth: stack.length });
  };

  while (i < n) {
    const c = src[i];

    if (atPhysicalLineStart) {
      physIndent = 0;
      physIndentChars = "";
      while (i < n && (src[i] === " " || src[i] === "\t" || src[i] === "\r")) {
        if (src[i] === " ") {
          physIndent += 1;
          physIndentChars += " ";
        } else if (src[i] === "\t") {
          physIndent += 8;
          physIndentChars += "\t";
        }
        i++;
      }
      atPhysicalLineStart = false;
      if (i >= n) break;
    }

    const ch = src[i];

    // Explicit line continuation `\`
    if (ch === "\\") {
      if (src[i + 1] === "\n") {
        i += 2;
        line++;
        atPhysicalLineStart = true;
        continue;
      }
      if (src[i + 1] === "\r" && src[i + 2] === "\n") {
        i += 3;
        line++;
        atPhysicalLineStart = true;
        continue;
      }
      return { logicalLines: [], error: `L${line}: 行継続バックスラッシュ '\\' の後に不正な文字があります` };
    }

    if (ch === "\n") {
      if (stack.length === 0) {
        flushLogicalLine();
      }
      line++;
      i++;
      atPhysicalLineStart = true;
      continue;
    }

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Comment
    if (ch === "#") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }

    // String prefix + string literal (f"...", r'...', b"""...""", etc.)
    let strPrefixLen = 0;
    if (/[fFrRbBuU]/.test(ch)) {
      if (src[i + 1] === "'" || src[i + 1] === '"') {
        strPrefixLen = 1;
      } else if (/[fFrRbBuU]/.test(src[i + 1] || "") && (src[i + 2] === "'" || src[i + 2] === '"')) {
        strPrefixLen = 2;
      }
    }
    if (strPrefixLen > 0 || ch === "'" || ch === '"') {
      const strLine = line;
      const qChar = src[i + strPrefixLen];
      const isTriple = src.slice(i + strPrefixLen, i + strPrefixLen + 3) === qChar + qChar + qChar;
      const delim = isTriple ? qChar + qChar + qChar : qChar;
      i += strPrefixLen + delim.length;
      let closed = false;
      while (i < n) {
        if (src[i] === "\\") {
          if (i + 1 < n && src[i + 1] === "\n") line++;
          i += 2;
          continue;
        }
        if (!isTriple && (src[i] === "\n" || src[i] === "\r")) {
          break;
        }
        if (src[i] === "\n") {
          line++;
          i++;
          continue;
        }
        if (src.slice(i, i + delim.length) === delim) {
          i += delim.length;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) {
        return { logicalLines: [], error: `L${strLine}: 閉じられていない文字列リテラル (${delim}) があります` };
      }
      pushTok("string", delim, strLine);
      continue;
    }

    // Number literal
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(src[i + 1] || ""))) {
      const start = i;
      if (ch === "0" && /[xXbBoO]/.test(src[i + 1] || "")) {
        i += 2;
        while (i < n && /[0-9A-Fa-f_]/.test(src[i])) i++;
      } else {
        while (i < n && /[0-9_]/.test(src[i])) i++;
        if (src[i] === ".") {
          i++;
          while (i < n && /[0-9_]/.test(src[i])) i++;
        }
        if (/[eE]/.test(src[i] || "")) {
          i++;
          if (/[+-]/.test(src[i] || "")) i++;
          if (!/[0-9]/.test(src[i] || "")) {
            return { logicalLines: [], error: `L${line}: Python 数値リテラルの指数部が不正です` };
          }
          while (i < n && /[0-9_]/.test(src[i])) i++;
        }
      }
      if (/[jJ]/.test(src[i] || "")) i++;
      pushTok("number", src.slice(start, i), line);
      continue;
    }

    // Identifier / keyword
    if (/[A-Za-z_]/.test(ch) || ch.charCodeAt(0) >= 0x80) {
      const start = i;
      i++;
      while (i < n && (/[A-Za-z0-9_]/.test(src[i]) || src.charCodeAt(i) >= 0x80)) i++;
      const word = src.slice(start, i);
      pushTok("ident", word, line);
      continue;
    }

    // Brackets
    if (pairs[ch]) {
      pushTok("punct", ch, line);
      stack.push(pairs[ch]);
      i++;
      continue;
    }
    if (closers.has(ch)) {
      const expected = stack.pop();
      if (expected !== ch) {
        return { logicalLines: [], error: `L${line}: 括弧の対応不一致 ('${ch}')` };
      }
      pushTok("punct", ch, line);
      i++;
      continue;
    }

    // Multi-char operators & punctuation
    const three = src.slice(i, i + 3);
    const two = src.slice(i, i + 2);
    let op = "";
    if (
      three === "..." || three === "//=" || three === "**=" || three === "<<=" || three === ">>="
    ) {
      op = three;
    } else if (
      two === "==" || two === "!=" || two === "<=" || two === ">=" || two === ":=" ||
      two === "->" || two === "**" || two === "//" || two === "<<" || two === ">>" ||
      two === "+=" || two === "-=" || two === "*=" || two === "/=" || two === "%=" ||
      two === "&=" || two === "|=" || two === "^=" || two === "@="
    ) {
      op = two;
    } else {
      op = ch;
    }
    const isPunct = op === ":" || op === "," || op === ";" || op === "." || op === "...";
    pushTok(isPunct ? "punct" : "op", op, line);
    i += op.length;
  }

  if (stack.length > 0) {
    return { logicalLines: [], error: `L${line}: 閉じられていない括弧があります ('${stack[stack.length - 1]}')` };
  }
  flushLogicalLine();
  return { logicalLines, error: "" };
}

const PY_ASSIGN_OPS = new Set([
  "=", "+=", "-=", "*=", "/=", "//=", "%=", "**=", "&=", "|=", "^=", "<<=", ">>=", "@=",
]);

const PY_DANGLING_END_OPS = new Set([
  ...PY_ASSIGN_OPS,
  "+", "-", "*", "**", "/", "//", "%", "==", "!=", "<", ">", "<=", ">=", ":=", "->",
  "&", "|", "^", "<<", ">>",
]);

const PY_DANGLING_END_WORDS = new Set(["and", "or", "not", "in", "is"]);

function _isValidPythonAssignTargetTokens(lhsTokens, allowTypeAnnotation = false) {
  if (!lhsTokens.length) return false;
  let targetTokens = lhsTokens;
  if (allowTypeAnnotation) {
    const colonIdx = lhsTokens.findIndex((t) => t.depth === 0 && t.type === "punct" && t.value === ":");
    if (colonIdx >= 0) {
      const annTokens = lhsTokens.slice(colonIdx + 1);
      if (annTokens.length === 0) return false;
      targetTokens = lhsTokens.slice(0, colonIdx);
      if (!targetTokens.length) return false;
    }
  }
  // Disallow comparisons, binary arithmetic, boolean operators, or literals at top-level of assignment LHS
  for (let i = 0; i < targetTokens.length; i++) {
    const t = targetTokens[i];
    if (t.depth > 0) continue;
    if (t.type === "op" && t.value !== "*") return false;
    if (t.type === "ident" && PY_RESERVED_KEYWORDS.has(t.value)) return false;
  }
  // If single token on LHS, must be a non-reserved identifier
  if (targetTokens.length === 1) {
    const only = targetTokens[0];
    return only.type === "ident" && !PY_RESERVED_KEYWORDS.has(only.value);
  }
  // Reject function call result `foo() = 1` (ends with `)` while preceded by ident/attr, vs tuple `(a, b) = 1`)
  const last = targetTokens[targetTokens.length - 1];
  if (last.depth === 0 && last.type === "punct" && last.value === ")") {
    if (targetTokens[0].type !== "punct" || targetTokens[0].value !== "(") {
      return false;
    }
  }
  if (targetTokens.every((t) => t.type === "number" || t.type === "string" || (t.type === "punct" && t.value === ","))) {
    return false;
  }
  return true;
}

/**
 * Deterministic CSP-safe Python syntax & indentation validator.
 * Returns "" when valid, or a human-readable Japanese syntax error string when invalid.
 */
export function checkPythonSyntax(src) {
  const { logicalLines, error } = analyzePythonLogicalLines(String(src ?? ""));
  if (error) return error;
  if (logicalLines.length === 0) return "";

  const indentStack = [0];
  const lastHeaderByIndent = new Map();
  let expectIndent = false;
  let prevHeaderLine = 1;

  for (const row of logicalLines) {
    const { line, indent, indentChars, tokens } = row;
    if (indentChars.includes(" ") && indentChars.includes("\t")) {
      return `L${line}: インデントにタブとスペースが混在しています (TabError)`;
    }

    if (expectIndent) {
      if (indent <= indentStack[indentStack.length - 1]) {
        return `L${line}: L${prevHeaderLine} の ':' ブロック直後にインデントが必要です (IndentationError)`;
      }
      indentStack.push(indent);
      lastHeaderByIndent.delete(indent);
      expectIndent = false;
    } else {
      if (indent > indentStack[indentStack.length - 1]) {
        return `L${line}: 予期しないインデント増加があります (IndentationError)`;
      }
      while (indentStack.length > 1 && indent < indentStack[indentStack.length - 1]) {
        const popped = indentStack.pop();
        lastHeaderByIndent.delete(popped);
      }
      if (indent !== indentStack[indentStack.length - 1]) {
        return `L${line}: インデント幅が外側のブロックと一致しません (IndentationError)`;
      }
    }

    // Split semicolon-separated simple statements at depth 0
    const stmts = [];
    let cur = [];
    for (const t of tokens) {
      if (t.depth === 0 && t.type === "punct" && t.value === ";") {
        if (cur.length > 0) stmts.push(cur);
        cur = [];
      } else {
        cur.push(t);
      }
    }
    if (cur.length > 0) stmts.push(cur);

    for (let sIdx = 0; sIdx < stmts.length; sIdx++) {
      const st = stmts[sIdx];
      const first = st[0];
      const last = st[st.length - 1];

      // 第8回監査 C-5: two values/names side by side without an operator (e.g. `return 1 2`, `return True 1`, `x = None 2`)
      for (let k = 1; k < st.length; k++) {
        const a = st[k - 1];
        const b = st[k];
        const pyValKind = (t) =>
          t.type === "number"
            ? "num"
            : t.type === "string"
              ? "str"
              : t.type === "ident" && (PY_VALUE_KEYWORDS.has(t.value) || !PY_RESERVED_KEYWORDS.has(t.value))
                ? "id"
                : "";
        const aKind = pyValKind(a);
        const bKind = pyValKind(b);
        if (!aKind || !bKind) continue;
        if (aKind === "str" && bKind === "str") continue; // implicit string concatenation is legal
        if (aKind === "id" && k - 1 === 0 && PY_SOFT_KEYWORDS_LEADING.has(a.value)) continue; // match / case / type statements
        return `L${b.line}: 値や名前が演算子なしで並んでいます ('${a.value} ${b.value}')`;
      }

      // 第9回監査 R9-C03: invalid adjacent binary operators (e.g. `return 1 + * 2`, `x = a / / b`)
      // Allows unary `+`, `-`, `~` after a binary operator (`1 + -2`) and unpacking `*`/`**` after punct/keywords (`f(*a, **k)`).
      const PY_BIN_PREV_OPS = new Set([
        "+", "-", "~", "*", "/", "//", "%", "**", "@", "<<", ">>", "&", "|", "^",
        "==", "!=", "<", ">", "<=", ">=", "=", "+=", "-=", "*=", "/=", "//=", "%=", "**=", "&=", "|=", "^=", ">>=", "<<=", ":=",
      ]);
      const PY_NON_UNARY_NEXT_OPS = new Set([
        "*", "/", "//", "%", "**", "@", "<<", ">>", "&", "|", "^",
        "==", "!=", "<", ">", "<=", ">=", "=", "+=", "-=", "*=", "/=", "//=", "%=", "**=", "&=", "|=", "^=", ">>=", "<<=", ":=",
      ]);
      for (let k = 1; k < st.length; k++) {
        const a = st[k - 1];
        const b = st[k];
        if (a.type === "op" && b.type === "op" && PY_BIN_PREV_OPS.has(a.value) && PY_NON_UNARY_NEXT_OPS.has(b.value)) {
          return `L${b.line}: 演算子 '${a.value}' の直後に無効な演算子 '${b.value}' が続いています`;
        }
      }

      // Decorator line `@decorator`
      if (first.depth === 0 && first.type === "op" && first.value === "@") {
        if (st.length < 2) return `L${line}: デコレータ '@' の後に対象がありません`;
        continue;
      }

      // Check trailing dangling operators
      if (
        last.depth === 0 &&
        ((last.type === "op" && PY_DANGLING_END_OPS.has(last.value)) ||
          (last.type === "ident" && PY_DANGLING_END_WORDS.has(last.value)))
      ) {
        return `L${last.line}: 文末が演算子 '${last.value}' のまま途切れています`;
      }

      // Compound headers (`async def`, `async for`, `async with`, `def`, `class`, `if`, `elif`, `else`, `for`, `while`, `try`, `except`, `finally`, `with`, `match`, `case`)
      let kw = first.type === "ident" ? first.value : "";
      let kwIdx = 0;
      if (kw === "async" && st.length >= 2 && st[1].type === "ident" && (st[1].value === "def" || st[1].value === "for" || st[1].value === "with")) {
        kw = st[1].value;
        kwIdx = 1;
      }

      const isMatchOrCase =
        (kw === "match" || kw === "case") &&
        st.length >= 3 &&
        st.some((t) => t.depth === 0 && t.type === "punct" && t.value === ":");

      if (PY_COLON_HEADERS.has(kw) || isMatchOrCase) {
        const prevHdr = lastHeaderByIndent.get(indent) || "";
        if (kw === "elif" && prevHdr !== "if" && prevHdr !== "elif") {
          return `L${line}: 対応する 'if' のない 'elif' 文です`;
        }
        if (
          kw === "else" &&
          prevHdr !== "if" &&
          prevHdr !== "elif" &&
          prevHdr !== "for" &&
          prevHdr !== "while" &&
          prevHdr !== "except"
        ) {
          return `L${line}: 対応する 'if'/'for'/'while'/'except' のない 'else' 文です`;
        }
        if (kw === "except" && prevHdr !== "try" && prevHdr !== "except") {
          return `L${line}: 対応する 'try' のない 'except' 文です`;
        }
        if (kw === "finally" && prevHdr !== "try" && prevHdr !== "except" && prevHdr !== "else_after_except") {
          return `L${line}: 対応する 'try' のない 'finally' 文です`;
        }

        // Find top-level header colon `:`
        let colonIdx = -1;
        for (let k = kwIdx + 1; k < st.length; k++) {
          if (st[k].depth === 0 && st[k].type === "punct" && st[k].value === ":") {
            colonIdx = k;
            break;
          }
        }
        if (colonIdx < 0) {
          return `L${line}: '${kw}' 文の末尾にコロン ':' がありません`;
        }

        const headerBody = st.slice(kwIdx + 1, colonIdx);
        if ((kw === "else" || kw === "try" || kw === "finally") && headerBody.length > 0) {
          return `L${line}: '${kw}' の直後にはコロン ':' が必要です`;
        }
        if ((kw === "if" || kw === "elif" || kw === "while" || kw === "for" || kw === "with" || kw === "match" || kw === "case") && headerBody.length === 0) {
          return `L${line}: '${kw}' 文の条件または対象が空です`;
        }
        if (kw === "def") {
          const fnName = headerBody[0];
          const openP = headerBody[1];
          if (!fnName || fnName.type !== "ident" || PY_RESERVED_KEYWORDS.has(fnName.value) || !openP || openP.value !== "(") {
            return `L${line}: 'def' 関数定義の関数名または引数括弧 '(' が不正です`;
          }
        }
        if (kw === "class") {
          const clsName = headerBody[0];
          if (!clsName || clsName.type !== "ident" || PY_RESERVED_KEYWORDS.has(clsName.value)) {
            return `L${line}: 'class' 定義のクラス名が不正です`;
          }
        }

        lastHeaderByIndent.set(indent, kw === "else" && prevHdr === "except" ? "else_after_except" : kw);

        const inlineSuite = st.slice(colonIdx + 1);
        if (inlineSuite.length === 0) {
          if (sIdx !== stmts.length - 1) {
            return `L${line}: ブロックヘッダ ':' の後に不正なセミコロンがあります`;
          }
          expectIndent = true;
          prevHeaderLine = line;
        }
        continue;
      }

      lastHeaderByIndent.delete(indent);

      // Simple statement checks: assignment LHS validation & consecutive binary operators
      const assignPositions = [];
      for (let k = 0; k < st.length; k++) {
        const t = st[k];
        if (t.depth === 0 && t.type === "op" && PY_ASSIGN_OPS.has(t.value)) {
          assignPositions.push(k);
        }
      }
      if (assignPositions.length > 0) {
        const firstAssign = st[assignPositions[0]];
        if (firstAssign.value !== "=" && assignPositions.length > 1) {
          return `L${line}: 複合代入演算子 '${firstAssign.value}' は連鎖代入できません`;
        }
        const canHaveTypeAnn = assignPositions.length === 1 && firstAssign.value === "=";
        let prevCut = 0;
        for (const pos of assignPositions) {
          const lhs = st.slice(prevCut, pos);
          if (!_isValidPythonAssignTargetTokens(lhs, canHaveTypeAnn)) {
            return `L${line}: 代入 ('${st[pos].value}') の左辺が有効な変数・代入先ではありません`;
          }
          prevCut = pos + 1;
        }
        if (prevCut >= st.length) {
          return `L${line}: 代入の右辺がありません`;
        }
      }
    }
  }

  if (expectIndent) {
    return `L${prevHeaderLine}: ファイル末尾の ':' ブロックに本体がありません (IndentationError)`;
  }

  return "";
}
