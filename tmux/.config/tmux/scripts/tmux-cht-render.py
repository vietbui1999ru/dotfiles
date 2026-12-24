"""tmux-cht-render.py: a doc with colours and marked code blocks, for tmux-cht.

Usage: python3 -I tmux-cht-render.py KIND ARG WIDTH FILE [SRC]

KIND and ARG are the first fields of the tmux-cht record (dedoc DOCSET, tldr
CMD, man, cht TOPIC, godoc, pydoc, note PATH, wiki PATH). FILE starts with two
"# " header lines. The body comes from SRC (HTML for dedoc, markdown for tldr)
or, without SRC, from the rest of FILE. Exit 1 if there is nothing to add; the
caller then shows FILE as plain text.

Control characters are removed from all input, after HTML entities are decoded.
The only escape sequences in the output are the colours added here and by bat.
Code blocks have a background colour and no border characters, so a copy
contains only the code.
"""
import html.parser
import json
import os
import re
import subprocess
import sys
import tempfile

RESET = "\x1b[0m"
TINT = "\x1b[48;5;237m"
HEADS = {1: "1;33", 2: "1;32", 3: "1;36", 4: "1;34", 5: "1;34", 6: "1;34"}
DIM, CODE, TERM, MARK, SLOT = "2", "36", "1;35", "33", "1;33"

# bat language of a docset, if it is not the name of the docset.
JS = ("async axios cypress dom express javascript nextjs node playwright react "
      "threejs vite").split()
SH = "docker git kubectl kubernetes redis bash".split()
PY = "fastapi flask matplotlib requests scikit_image scikit_learn".split()
LANGS = {**dict.fromkeys(JS, "js"), **dict.fromkeys(SH, "bash"),
         **dict.fromkeys(PY, "python"), "typescript": "ts", "sqlite": "sql",
         "htmx": "html", "tailwindcss": "html", "vulkan": "c"}


def clean(text):
    return re.sub(r"[\x00-\x08\x0b-\x1f\x7f-\x9f]", "", text)


def style(text, codes):
    return f"\x1b[{codes}m{text}{RESET}" if codes and text else text


def guess(text, lang):
    """The language of a code block in a doc whose main language is lang."""
    s = text.lstrip()
    if s.startswith(("$ ", "#!/bin/")):
        return "bash"
    if s.startswith("apiVersion:"):
        return "yaml"
    if s.startswith(("<!", "<html", "<div", "<script")) and lang in ("js", "ts", "css"):
        return "html"
    if s.startswith("{"):
        try:
            json.loads(s)
            return "json"
        except ValueError:
            pass
    return lang


def highlight(blocks):
    """Colour lines for each (lang, text); plain lines if bat cannot do it."""
    out = [text.split("\n") for _, text in blocks]
    langs = {}
    for i, (lang, _) in enumerate(blocks):
        if lang:
            langs.setdefault(lang, []).append(i)
    env = {**os.environ, "COLORTERM": "truecolor"}
    env.setdefault("BAT_THEME", "gruvbox-dark")
    with tempfile.TemporaryDirectory() as d:
        for lang, ids in langs.items():
            for i in ids:
                with open(f"{d}/{i}", "w", encoding="utf-8") as f:
                    f.write(blocks[i][1] + "\n")
            try:
                p = subprocess.run(
                    ["bat", "--no-config", "-l", lang, "--color=always", "--style=plain",
                     "--paging=never", "--wrap=never", "--tabs=0", *(f"{d}/{i}" for i in ids)],
                    env=env, capture_output=True, text=True, encoding="utf-8", timeout=10)
            except (OSError, subprocess.TimeoutExpired):
                return out
            lines = p.stdout.split("\n")[:-1]
            if p.returncode or len(lines) != sum(len(out[i]) for i in ids):
                continue
            for i in ids:
                n = len(out[i])
                out[i], lines = lines[:n], lines[n:]
    return out


class Doc:
    """Output lines (str) and code blocks (lang, text, tinted)."""

    def __init__(self):
        self.items = []

    def line(self, text=""):
        if text or (self.items and self.items[-1] != ""):
            self.items.append(text)

    def code(self, lang, text, tinted=True):
        text = "\n".join(l.rstrip() for l in clean(text).split("\n")).strip("\n")
        if not text:
            return
        if tinted:
            self.line()
            self.line(style(f"── {lang or 'code'} ──", DIM))
        self.items.append((lang, text, tinted))
        if tinted:
            self.line()

    def write(self, out):
        done = iter(highlight([i[:2] for i in self.items if isinstance(i, tuple)]))
        for item in self.items:
            if isinstance(item, str):
                out.write(item + "\n")
                continue
            for l in next(done):
                if item[2]:
                    # Colour the line to its end; tmux does not copy that part.
                    l = TINT + l.replace(RESET, RESET + TINT) + "\x1b[K" + RESET
                out.write(l + "\n")


# ── HTML (dedoc) ──────────────────────────────────────────────────────
def layout(runs, width):
    """Wrap styled runs [(text, codes)] into lines [(styled, length)]."""
    words, word = [], []
    for text, codes in runs:
        if text == "\n" and codes is None:
            words += [word, None]
            word = []
            continue
        for part in re.split(r"(\s+)", text):
            if part.isspace():
                words.append(word)
                word = []
            elif part:
                word.append((part, codes))
    words.append(word)
    lines, cur, size = [], [], 0
    for w in words:
        if w == []:
            continue
        n = sum(len(t) for t, _ in w) if w else 0
        if cur and (w is None or size + 1 + n > width):
            lines.append((" ".join(cur), size))
            cur, size = [], 0
        if w:
            size += n + (1 if cur else 0)
            cur.append("".join(style(t, c) for t, c in w))
    if cur:
        lines.append((" ".join(cur), size))
    return lines


INLINE = {"code": CODE, "tt": CODE, "kbd": CODE, "samp": CODE, "strong": "1", "b": "1",
          "em": "3", "i": "3", "var": "3", "th": "1", "dt": TERM,
          **{f"h{n}": c for n, c in HEADS.items()}}
# Lists add no indent, but they keep a nested <li> from closing its parent.
INDENT = {"li": 2, "dd": 4, "blockquote": 2, "ul": 0, "ol": 0, "dl": 0}
HIDDEN = ("svg", "script", "style")
BLOCK = set("""p div section article header footer main aside nav figure figcaption
    details summary caption dt h1 h2 h3 h4 h5 h6 table hr form fieldset""".split()) | set(INDENT)
SPACED = {"p", "ul", "ol", "dl", "table", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote"}


class Page(html.parser.HTMLParser):
    def __init__(self, width, lang, fragment):
        super().__init__(convert_charrefs=True)
        self.doc, self.width, self.lang = Doc(), width, lang
        self.fragment = fragment.lower()
        self.on = not fragment      # inside the part to show
        self.base = 0               # indent where that part starts
        self.runs, self.styles, self.indents, self.lists = [], [], [], []
        self.bullet = ""
        self.pre = None             # text of the open <pre>
        self.rows = None            # rows of the open table; a cell is its runs
        self.cell = False
        self.tables = 0             # open tables; a nested one adds rows to the outer one
        self.skip = 0

    def margin(self):
        return max(0, sum(n for _, n in self.indents) - self.base)

    def blank(self):
        if self.on and not self.cell:
            self.doc.line()

    def flush(self):
        if self.cell:
            self.runs.append((" ", ""))
            return
        runs, self.runs = self.runs, []
        pad = self.margin()
        lines = layout(runs, max(20, self.width - pad))
        if not self.on or not lines:
            return
        for text, _ in lines:
            lead = " " * pad
            if self.bullet:
                lead = " " * max(0, pad - len(self.bullet)) + style(self.bullet, MARK)
                self.bullet = ""
            self.doc.line(lead + text)

    def end_cell(self):
        if self.cell:
            self.rows[-1].append(self.runs)
            self.runs, self.cell = [], False

    def end_table(self):
        """Show the rows read so far: in columns if they fit, else as lists."""
        self.end_cell()
        rows = [[layout([(" ", "") if r[1] is None else r for r in c], 10 ** 6) for c in row]
                for row in self.rows]
        rows = [[c[0] if c else ("", 0) for c in row] for row in rows]
        raw, self.rows = self.rows, []
        if not self.on:
            return
        pad, cols = " " * self.margin(), max(map(len, rows), default=0)
        size = [max((r[i][1] for r in rows if i < len(r)), default=0) for i in range(cols)]
        fits = len(pad) + sum(size) + 2 * cols <= self.width
        for row, cells in zip(rows, raw):
            if not any(n for _, n in row):
                continue
            if fits:
                self.doc.line((pad + "  ".join(t + " " * (s - n) for (t, n), s in zip(row, size))).rstrip())
                continue
            for i, runs in enumerate(cells):
                lead = pad + ("    " if i else "")
                for text, _ in layout(runs, max(20, self.width - len(lead))):
                    self.doc.line(lead + text)

    def pop(self, stack, tag):
        for i in range(len(stack) - 1, -1, -1):
            if stack[i][0] == tag:
                del stack[i:]
                return

    def handle_starttag(self, tag, attrs):
        if tag in HIDDEN:
            self.skip += 1
        if self.pre is not None:
            if tag == "br":
                self.pre.append("\n")
            return
        if tag in BLOCK:
            self.flush()
        if tag in ("li", "dd", "dt") and self.indents and self.indents[-1][0] in ("li", "dd"):
            if self.indents[-1][0] == tag or tag == "dt":
                self.indents.pop()      # the end tag was left out
        if self.fragment:
            self.check_id(dict(attrs).get("id"))
        if tag in SPACED and not self.lists:
            self.blank()
        if tag == "br":
            self.runs.append(("\n", None))
        elif tag == "pre":
            if self.cell:
                self.end_table()
                self.rows.append([])
                self.cell = True
            else:
                self.flush()
            self.pre = []
        elif tag == "table":
            self.tables += 1
            if self.rows is None:
                self.rows = []
        elif tag == "tr" and self.rows is not None:
            self.end_cell()
            self.rows.append([])
        elif tag in ("td", "th") and self.rows is not None:
            self.end_cell()
            if not self.rows:
                self.rows.append([])
            self.cell = True
        elif tag in ("ul", "ol"):
            self.lists.append([tag, 0])
        if tag in INDENT:
            self.indents.append((tag, INDENT[tag]))
        if tag == "li" and self.lists:
            self.lists[-1][1] += 1
            self.bullet = f"{self.lists[-1][1]}. " if self.lists[-1][0] == "ol" else "- "
        if tag in INLINE:
            self.styles.append((tag, INLINE[tag]))

    def check_id(self, name):
        """Show the page from the wanted id to the next id, as dedoc does."""
        if not name or self.on and any(t.strip() for t, _ in self.runs):
            return
        if name.lower() == self.fragment and not self.doc.items:
            self.runs, self.bullet = [], ""     # drop what came before
            if self.rows is not None:
                self.rows = [[]]
            self.on, self.base = True, sum(n for _, n in self.indents)
        elif self.on and self.doc.items:
            self.on = False

    def handle_endtag(self, tag):
        if tag in HIDDEN and self.skip:
            self.skip -= 1
        if self.pre is not None:
            if tag == "pre":
                text, self.pre = "".join(self.pre), None
                if self.on:
                    self.doc.code(guess(text, self.lang), text)
            elif tag == "div" and self.pre and not self.pre[-1].endswith("\n"):
                self.pre.append("\n")
            return
        if tag in BLOCK:
            size = sum(len(t) for t, _ in self.runs)
            self.flush()
            if tag in ("h1", "h2") and self.on and size and not self.cell:
                self.doc.line(" " * self.margin() + style("─" * min(size, self.width - self.margin()), DIM))
        if tag in ("td", "th"):
            self.end_cell()
        elif tag == "table" and self.tables:
            self.tables -= 1
            self.end_cell()
            if not self.tables:
                self.end_table()
                self.rows = None
        elif tag in ("ul", "ol"):
            self.pop(self.lists, tag)
        self.pop(self.styles, tag)
        if tag in INDENT:
            self.pop(self.indents, tag)
            self.bullet = ""
        if tag in SPACED and not self.lists:
            self.blank()

    def handle_data(self, data):
        if self.skip:
            return
        if self.pre is not None:
            self.pre.append(data)
        else:
            self.runs.append((clean(data), ";".join(c for _, c in self.styles)))


def render_html(text, width, lang, fragment):
    page = Page(width, lang, fragment)
    page.feed(text)
    page.close()
    page.flush()
    if fragment and not page.doc.items:
        return render_html(text, width, lang, "")
    return page.doc


# ── markdown (notes, wiki, tldr) ──────────────────────────────────────
def render_markdown(text):
    """Colour markdown and keep its characters, except the ``` lines."""
    doc, fence, lang, block = Doc(), "", "", []
    lines = clean(text).split("\n")
    front = lines[0] == "---" and "---" in lines[1:]
    for n, l in enumerate(lines):
        m = re.match(r"\s*(`{3,}|~{3,})\s*([\w+#-]*)", l)
        if front:
            doc.line(style(l, DIM))
            front = n == 0 or l != "---"
        elif fence:
            if m and m[1].startswith(fence) and not m[2]:
                doc.code(lang, "\n".join(block))
                fence, block = "", []
            else:
                block.append(l)
        elif m:
            fence, lang = m[1], m[2]
        elif m := re.match(r"(#{1,6})\s", l):
            doc.line(style(l, HEADS[len(m[1])]))
        elif re.match(r"\s*>", l):
            doc.line(style(l, "3"))
        else:
            l = re.sub(r"(`[^`]+`)|(\*\*[^*]+\*\*)",
                       lambda m: style(m[0], CODE if m[1] else "1"), l)
            doc.line(re.sub(r"^(\s*)([-*+]|\d+\.)(?=\s)", lambda m: m[1] + style(m[2], MARK), l))
    if fence:
        doc.code(lang, "\n".join(block))
    return doc


def render_tldr(text):
    """A tldr page: each command is a block, with its placeholders marked."""
    doc = Doc()

    def slot(m):
        value = re.sub(r"^\[[^|\]]*\|([^\]]*)\]$", r"\1", m[1])
        return style(value, SLOT)

    for l in clean(text).split("\n"):
        if m := re.fullmatch(r"`(.*)`", l):
            cmd = re.sub(r"\{\{(.*?)\}\}", slot, m[1])
            doc.line(TINT + cmd.replace(RESET, RESET + TINT) + "\x1b[K" + RESET)
        elif l.startswith("# "):
            doc.line(style(l[2:], HEADS[1]))
        elif l.startswith(">"):
            doc.line(style(l[1:].strip(), "3"))
        else:
            doc.line(style(l, "32") if l.startswith("- ") else l)
    return doc


# ── local command output ──────────────────────────────────────────────
def render_godoc(text):
    """go doc: declarations start in column 0, the text is indented."""
    doc, block, close = Doc(), [], ""
    for l in clean(text).split("\n"):
        if close or re.match(r"(package|func|type|var|const)\b", l):
            block.append(l)
            if not close and l.endswith(("{", "(")):
                close = "}" if l.endswith("{") else ")"
            elif l == close:
                close = ""
            continue
        doc.code("go", "\n".join(block))
        block = []
        doc.line(l)
    doc.code("go", "\n".join(block))
    return doc


def main():
    kind, arg, width, path = sys.argv[1:5]
    src = sys.argv[5] if len(sys.argv) > 5 else ""
    with open(path, encoding="utf-8", errors="replace") as f:
        head, body = [f.readline().rstrip("\n") for _ in range(2)], f.read().lstrip("\n")
    if src:
        with open(src, encoding="utf-8", errors="replace") as f:
            body = f.read()
    width = min(int(width), 110)
    if kind == "dedoc" and src:
        docset = arg.split("~")[0]
        fragment = head[0].partition("#")[2].partition("#")[2]
        doc = render_html(body, width, LANGS.get(docset, docset), fragment)
    elif kind == "tldr":
        doc = render_tldr(body)
    elif kind in ("note", "wiki"):
        doc = render_markdown(body)
    elif kind == "godoc":
        doc = render_godoc(body)
    elif kind in ("man", "pydoc", "cht"):
        topic = arg.split("/")[0]
        doc = Doc()
        doc.code("man" if kind != "cht" else LANGS.get(topic, topic), body, tinted=False)
    else:
        return 1
    if not doc.items:
        return 1
    sys.stdout.reconfigure(encoding="utf-8")
    for l in head:
        print(style(clean(l), DIM))
    print()
    doc.write(sys.stdout)
    return 0


if __name__ == "__main__":
    sys.exit(main())
