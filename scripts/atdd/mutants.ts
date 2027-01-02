// SPDX-FileCopyrightText: 2026 4rtofl
//
// SPDX-License-Identifier: MPL-2.0

// The small wrong changes the mutation tests try on a line (#2310): a boundary moved by one, and a comparison, a logical
// operator or a boolean turned round.
//
// Node blanks the types out without moving anything (stripTypeScriptTypes), so a `<` left in the code compares. What is in
// strings, comments and regular expressions is passed over; the code inside a template's ${} is not.

import { stripTypeScriptTypes } from "node:module";

/** What each turns into, and how soon it is tried: the boundaries first. */
const TURNS: Record<string, { to: string; order: number }> = {
  "<": { to: "<=", order: 0 },
  "<=": { to: "<", order: 0 },
  ">": { to: ">=", order: 0 },
  ">=": { to: ">", order: 0 },
  "===": { to: "!==", order: 1 },
  "!==": { to: "===", order: 1 },
  "==": { to: "!=", order: 1 },
  "!=": { to: "==", order: 1 },
  "&&": { to: "||", order: 2 },
  "||": { to: "&&", order: 2 },
  true: { to: "false", order: 3 },
  false: { to: "true", order: 3 },
};
const SIGNS = [">>>=", "===", "!==", "**=", "<<=", ">>=", ">>>", "&&=", "||=", "??=", "...", "=>", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "<<", ">>", "**", "++", "--"];
/** Words after which a `/` begins a regular expression, as after a sign. */
const BEFORE_REGEX = /^(return|typeof|case|in|of|delete|void|throw|new|else|do|await|yield|instanceof)$/;

export interface Mutant {
  /** Where it is in the text. */
  at: number;
  line: number;
  from: string;
  to: string;
  order: number;
}

interface Token {
  at: number;
  text: string;
}

/** The words and signs of JavaScript code, without strings, comments and regular expressions. */
function tokens(code: string): Token[] {
  const out: Token[] = [];
  /** For each template whose ${} the code is in, how many { are open in it. */
  const templates: number[] = [];
  let i = 0;
  const template = () => {
    for (; i < code.length; i++) {
      if (code[i] === "\\") i++;
      else if (code[i] === "`") return void i++;
      else if (code.startsWith("${", i)) {
        templates.push(0);
        return void (i += 2);
      }
    }
  };
  const quoted = (end: string) => {
    for (i++; i < code.length && code[i] !== end && code[i] !== "\n"; i++) if (code[i] === "\\") i++;
    i++;
  };
  const regex = () => {
    let set = false;
    for (i++; i < code.length && code[i] !== "\n" && (set || code[i] !== "/"); i++) {
      if (code[i] === "\\") i++;
      else if (code[i] === "[") set = true;
      else if (code[i] === "]") set = false;
    }
    i++;
  };
  while (i < code.length) {
    const c = code[i];
    if (/\s/.test(c)) i++;
    else if (code.startsWith("//", i)) i = code.indexOf("\n", i) < 0 ? code.length : code.indexOf("\n", i);
    else if (code.startsWith("/*", i)) i = code.indexOf("*/", i + 2) < 0 ? code.length : code.indexOf("*/", i + 2) + 2;
    else if (c === '"' || c === "'") {
      out.push({ at: i, text: '""' });
      quoted(c);
    } else if (c === "`") {
      out.push({ at: i, text: '""' });
      i++;
      template();
    } else if (c === "}" && templates.at(-1) === 0) {
      templates.pop();
      i++;
      template();
    } else {
      const last = out.at(-1)?.text;
      if (c === "/" && (last === undefined || BEFORE_REGEX.test(last) || !/^([\w$\u0080-\uffff]+|""|\)|\]|\})$/.test(last))) {
        out.push({ at: i, text: '""' });
        regex();
        continue;
      }
      if (c === "{" && templates.length > 0) templates[templates.length - 1]++;
      if (c === "}" && templates.length > 0) templates[templates.length - 1]--;
      const text = /^[\w$\u0080-\uffff]+/.exec(code.slice(i, i + 200))?.[0] ?? SIGNS.find((s) => code.startsWith(s, i)) ?? c;
      out.push({ at: i, text });
      i += text.length;
    }
  }
  return out;
}

/** The changes to try on the lines of a TypeScript file. Throws when it cannot be read. */
export function mutantsOf(source: string, lines: Set<number>): Mutant[] {
  const code = stripTypeScriptTypes(source);
  const all = tokens(code);
  const out: Mutant[] = [];
  let line = 1;
  let from = 0;
  for (const [i, t] of all.entries()) {
    for (; from < t.at; from++) if (source[from] === "\n") line++;
    const turn = Object.hasOwn(TURNS, t.text) ? TURNS[t.text] : undefined;
    if (!turn || !lines.has(line) || !source.startsWith(t.text, t.at)) continue;
    // A name that is not the boolean: a.true, { true: 1 }.
    if (turn.order === 3 && ([".", "?."].includes(all[i - 1]?.text) || all[i + 1]?.text === ":" && ["{", ","].includes(all[i - 1]?.text))) continue;
    out.push({ at: t.at, line, from: t.text, to: turn.to, order: turn.order });
  }
  return out;
}

export const mutated = (source: string, m: Mutant) => source.slice(0, m.at) + m.to + source.slice(m.at + m.from.length);
