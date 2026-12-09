"""tmux-cht-pre.py: code examples from a DevDocs (dedoc) HTML page, for tmux-cht.

Usage: python3 -I tmux-cht-pre.py OUTDIR FILE

Write each <pre> block of FILE to OUTDIR/N and print
"N<TAB>raw<TAB>description<TAB>first line". The description is the last
heading before the block. In a block with shell or REPL prompts (">>> ",
"... ", "$ "), keep only the prompt lines without the prompt; the other lines
are output.
"""
import html.parser
import os
import sys

PROMPTS = (">>> ", "... ", "$ ")


class Pre(html.parser.HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.pre = 0
        self.head = None  # text of the open heading, or None
        self.desc = ""
        self.buf = []
        self.blocks = []  # (description, text)

    def handle_starttag(self, tag, attrs):
        if tag == "pre":
            self.pre += 1
            self.buf = []
        elif tag in ("h1", "h2", "h3", "h4") and not self.pre:
            self.head = []

    def handle_endtag(self, tag):
        if tag == "pre" and self.pre:
            self.pre -= 1
            if not self.pre:
                self.blocks.append((self.desc, "".join(self.buf)))
        elif tag in ("h1", "h2", "h3", "h4") and self.head is not None:
            self.desc = " ".join("".join(self.head).split())
            self.head = None

    def handle_data(self, data):
        if self.pre:
            self.buf.append(data)
        elif self.head is not None:
            self.head.append(data)


def clean(text):
    lines = text.strip("\n").split("\n")
    if any(l.startswith(PROMPTS) for l in lines):
        lines = [l[len(p):] for l in lines for p in PROMPTS if l.startswith(p)]
    return "\n".join(l.rstrip() for l in lines).strip("\n")


def main():
    out, path = sys.argv[1], sys.argv[2]
    p = Pre()
    with open(path, encoding="utf-8", errors="replace") as f:
        p.feed(f.read())
    n = 0
    for desc, text in p.blocks:
        text = clean(text)
        if not text:
            continue
        n += 1
        with open(os.path.join(out, str(n)), "w", encoding="utf-8") as f:
            f.write(text)
        first = text.split("\n", 1)[0].replace("\t", " ")
        desc = desc.replace("\t", " ")[:80]
        print(f"{n}\traw\t{desc}\t{first}")


if __name__ == "__main__":
    main()
