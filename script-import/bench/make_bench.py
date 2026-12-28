#!/usr/bin/env python3
"""Writes the import benchmark: one original scene set in the formats scripts really arrive in, each
with the answer key next to it (files/<name>.json). Needs reportlab. The output is committed, so
running the benchmark (node script-import/bench/run.js) needs nothing but Node.

    python3 script-import/bench/make_bench.py
"""
import json
import os
import re
import zipfile
from xml.sax.saxutils import escape
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen.canvas import Canvas

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'files')
IN = 72

# (type, text) in order. "cue" is a character name with any extension; what follows is its speech.
SCENE = [
    ('heading', 'INT. BOATHOUSE - NIGHT'),
    ('action', 'Rain hammers the tin roof. MARA QUILL (40s) kneels by a dead outboard motor, sleeves rolled, a torch clamped in her teeth.'),
    ('action', 'The door BANGS open. TOBY MCCRAE, soaked through, stands there holding two paper bags.'),
    ('cue', 'TOBY'),
    ('dialogue', "They were out of everything except the egg ones. I got you two egg ones."),
    ('cue', 'MARA'),
    ('paren', '(around the torch)'),
    ('dialogue', "Shut the door."),
    ('action', 'He does. The noise drops by half.'),
    ('cue', 'TOBY'),
    ('dialogue', "Is it the fuel line? Because last time it was the fuel line, and you said it wasn't the fuel line for about three hours."),
    ('cue', 'MARA'),
    ('dialogue', "It isn't the fuel line."),
    ('paren', '(beat)'),
    ('dialogue', "It might be the fuel line."),
    ('action', 'She takes the torch out of her mouth and points it at him. He squints.'),
    ('cue', 'DR. OKAFOR (O.S.)'),
    ('dialogue', "Is somebody in there? I can see a light."),
    ('action', 'They freeze.'),
    ('cue', 'MARA'),
    ('paren', '(whispering)'),
    ('dialogue', "Did you lock the gate?"),
    ('cue', 'TOBY'),
    ('dialogue', "Define lock."),
    ('transition', 'CUT TO:'),
    ('heading', 'EXT. JETTY - CONTINUOUS'),
    ('action', "DR. OKAFOR, sixties, umbrella losing its fight with the wind, picks her way along the boards. A SECURITY GUARD follows at a distance he considers safe."),
    ('cue', 'SECURITY GUARD'),
    ('dialogue', "Ma'am, I really think we should wait for the police. That's what they said on the phone. They said wait."),
    ('cue', 'DR. OKAFOR'),
    ('dialogue', "You wait. I have been waiting since 1987."),
    ('action', 'She reaches the boathouse door and knocks, politely, three times.'),
    ('cue', 'DR. OKAFOR'),
    ('dialogue', "Mara? It's only me. I brought the other key."),
    ('heading', 'INT. BOATHOUSE - NIGHT'),
    ('action', "Mara stares at the door. Toby stares at Mara."),
    ('cue', 'TOBY'),
    ('dialogue', "What other key?"),
    ('cue', 'MARA'),
    ('dialogue', "I told you there was a boat. I told you it didn't run. What I may not have mentioned, and I want you to stay calm, is whose boat it is."),
    ('cue', 'TOBY'),
    ('dialogue', "NO."),
    ('cue', 'MARA'),
    ('dialogue', "Toby."),
    ('cue', 'TOBY'),
    ('paren', '(backing into a shelf, which gives way behind him)'),
    ('dialogue', "No, no, no. I brought sandwiches. People who bring sandwiches are not accomplices, that is a legal principle."),
    ('action', 'Paint tins roll across the floor. One of them comes to rest against the door.'),
    ('cue', 'DR. OKAFOR (O.S.)'),
    ('dialogue', "Is that egg?"),
    ('action', 'Mara crosses to the door, puts her hand on the bolt, and looks back at the boat one more time.'),
    ('cue', 'MARA'),
    ('dialogue', "If I open this, we don't get to be people who didn't."),
    ('cue', 'TOBY'),
    ('dialogue', "We were never going to be those people."),
    ('action', 'She slides the bolt.'),
    ('transition', 'FADE OUT.'),
]
# A second scene, written after the parser was fixed on the first, with habits real scripts have:
# mixed-case names (McCOY), numbered parts, shared cues, shouted one-word lines, capitals and
# colons inside speech and action, numbers as dialogue, long speeches, V.O. and phone calls.
SCENE_2 = [
    ('heading', 'INT. DEPARTURES HALL, GATE 14 - MORNING'),
    ('action', 'A departures board flickers: DELAYED. DELAYED. CANCELLED. A crowd groans as one.'),
    ('action', "JUNE O'HARA-VANCE, thirty, wedding dress stuffed into a rucksack, is first in a queue that has stopped being a queue."),
    ('cue', "JUNE"),
    ('dialogue', "One seat. I don't need a window. I don't need a seat. Put me in with the dogs."),
    ('cue', 'GATE AGENT #2'),
    ('dialogue', "Ma'am, there are no dogs on this flight."),
    ('cue', 'JUNE'),
    ('dialogue', "Then there's room!"),
    ('action', 'Her phone buzzes. SCREEN: "MUM (DO NOT ANSWER)". She answers.'),
    ('cue', 'MUM (V.O.)'),
    ('paren', '(filtered)'),
    ('dialogue', "Where are you? Two hundred people are eating prawns and looking at me."),
    ('cue', 'JUNE'),
    ('dialogue', "I'm fine. Tell them: the bride is fine. Tell them I said thank you for the toaster."),
    ('cue', 'MUM (V.O.)'),
    ('dialogue', "Which toaster? There are four."),
    ('cue', 'JUNE'),
    ('dialogue', "Four?"),
    ('cue', 'MUM (V.O.)'),
    ('dialogue', "FOUR."),
    ('action', 'June hangs up. Behind her, WES, in a suit with a flower still pinned to it, lowers a newspaper.'),
    ('cue', 'WES'),
    ('dialogue', "You're holding up the line."),
    ('action', 'June turns. Doesn\'t scream. Considers it.'),
    ('cue', 'JUNE'),
    ('paren', '(to the agent)'),
    ('dialogue', "Do you have two seats, but very far apart?"),
    ('cue', 'GATE AGENT #2'),
    ('dialogue', "I have 11A and 34F."),
    ('cue', 'WES'),
    ('dialogue', "Perfect. Listen. I got as far as the car park. I sat in the car, and I thought, if she turns up I'll go in, and if she doesn't I'll never have to tell anyone I was sitting in the car. And then you ran past. In the dress. Quite fast, actually. I was impressed. So I followed you, which I realise sounds worse out loud than it did at the time."),
    ('cue', 'JUNE'),
    ('dialogue', "You were in the car park."),
    ('cue', 'WES'),
    ('dialogue', "Level 3."),
    ('paren', '(beat)'),
    ('dialogue', "I had the ticket validated."),
    ('transition', 'SMASH CUT TO:'),
    ('heading', 'INT. AEROPLANE - DAY'),
    ('action', 'Row 34. June, middle seat. A CHILD stares at the dress.'),
    ('cue', 'CHILD'),
    ('dialogue', "Are you a princess?"),
    ('cue', 'JUNE'),
    ('dialogue', "No."),
    ('cue', 'CHILD'),
    ('dialogue', "Are you a ghost?"),
    ('cue', 'JUNE'),
    ('paren', '(giving this real thought)'),
    ('dialogue', "What seat is 11A from here?"),
    ('action', 'The seatbelt sign goes off. BING.'),
    ('cue', 'JUNE AND WES'),
    ('dialogue', "Excuse me."),
    ('action', 'They meet halfway, by the toilets. It is not romantic. It is a little bit romantic.'),
    ('cue', 'WES'),
    ('dialogue', "Hello."),
    ('cue', 'JUNE'),
    ('dialogue', "Hi. Four toasters."),
    ('cue', 'WES'),
    ('dialogue', "I know: I bought one."),
    ('transition', 'FADE OUT.'),
]
TYPE = {'heading': 'scene_heading', 'action': 'action', 'dialogue': 'dialogue', 'paren': 'parenthetical', 'transition': 'transition', 'cue': 'character'}


def key(rows):
    """The answer: every block with its type and speaker (bare name)."""
    out, who = [], None
    for kind, text in rows:
        if kind == 'cue':
            who = re.sub(r'\s*\([^)]*\)', '', text)
            text = who
        elif kind not in ('dialogue', 'paren'):
            who = None
        out.append({'type': TYPE[kind], 'text': text, 'who': who})
    return out


def save_key(name, rows, **extra):
    with open(os.path.join(OUT, name + '.json'), 'w') as f:
        json.dump({'blocks': key(rows), **extra}, f, indent=0, ensure_ascii=False)


def wrap(text, font, size, width):
    lines, cur = [], ''
    for word in text.split(' '):
        t = (cur + ' ' + word).strip()
        if cur and stringWidth(t, font, size) > width:
            lines.append(cur)
            cur = word
        else:
            cur = t
    return lines + [cur]


class Pdf:
    def __init__(self, name, font='Courier', size=12, lead=12, page=(612, 792), top=1.0, bottom=1.0, furniture=None):
        self.c = Canvas(os.path.join(OUT, name + '.pdf'), pagesize=page, invariant=1)
        self.font, self.size, self.lead = font, size, lead
        self.w, self.h = page
        self.top, self.bottom = top * IN, bottom * IN
        self.furniture, self.n = furniture, 0
        self.start()

    def start(self):
        self.n += 1
        self.y = self.top + self.lead
        if self.furniture:
            self.furniture(self, self.n)

    def new_page(self):
        self.c.showPage()
        self.start()

    def room(self, lines):
        return self.y + (lines - 1) * self.lead <= self.h - self.bottom

    def put(self, text, x, y=None, font=None, size=None):
        self.c.setFont(font or self.font, size or self.size)
        self.c.drawString(x, self.h - (self.y if y is None else y), text)

    def width(self, text, font=None):
        return stringWidth(text, font or self.font, self.size)

    def line(self, text, x=None, align='left', font=None):
        if align == 'center':
            x = (self.w - self.width(text, font)) / 2
        elif align == 'right':
            x = x - self.width(text, font)
        self.put(text, x, font=font)
        self.y += self.lead

    def blank(self, n=1):
        self.y += self.lead * n

    def save(self):
        self.c.save()


STD = dict(action=1.5, dialogue=2.5, paren=3.1, cue=3.7, right=7.5, action_w=6.0, dialogue_w=3.5, paren_w=2.0)


def screenplay(name, rows, ind=None, split=True, numbers=False, revised=(), draw=None, double=False,
               caps_action=False, center_cue=False, gap=1, heading_font=None, **pdf):
    """Lays the scene out like screenwriting software, including (MORE)/(CONT'D) across pages."""
    I = {**STD, **(ind or {})}
    p = Pdf(name, **pdf)
    put = draw or (lambda p, text, x, **k: p.line(text, x, **k))
    scene, cue = 0, None
    step = 2 if double else 1

    def emit(text, x, **k):
        put(p, text, x, **k)
        if double:
            p.blank()

    i = 0
    while i < len(rows):
        kind, text = rows[i]
        if kind in ('heading', 'action'):
            lines = wrap(text.upper() if caps_action and kind == 'action' else text, p.font, p.size, I['action_w'] * IN)
            if not p.room(len(lines) + (3 if kind == 'heading' else 0)):
                p.new_page()
            if kind == 'heading':
                scene += 1
                if numbers:
                    p.put(str(scene), (I['action'] - 0.75) * IN)
                    p.put(str(scene), (I['right'] + 0.1) * IN)
            for l in lines:
                if i in revised:
                    p.put('*', (I['right'] + 0.4) * IN)
                put(p, l, I['action'] * IN, **({'font': heading_font} if heading_font and kind == 'heading' else {}))
            p.blank(gap)
        elif kind == 'transition':
            if not p.room(1):
                p.new_page()
            put(p, text, I['right'] * IN, align='right')
            p.blank(gap)
        elif kind == 'cue':
            cue = text
            if not p.room(3 * step):
                p.new_page()
            if center_cue:
                emit(text, None, align='center')
            else:
                emit(text, I['cue'] * IN)
        else:
            x, w = (I['dialogue'], I['dialogue_w']) if kind == 'dialogue' else (I['paren'], I['paren_w'])
            for l in wrap(text, p.font, p.size, w * IN):
                if not p.room(2 * step) and split:
                    p.line('(MORE)', I['cue'] * IN)
                    p.new_page()
                    base = re.sub(r"\s*\(CONT'D\)", '', cue)
                    emit(base + " (CONT'D)", I['cue'] * IN)
                elif not p.room(step):
                    p.new_page()
                if i in revised:
                    p.put('*', (I['right'] + 0.4) * IN)
                emit(l, x * IN)
            if i + 1 >= len(rows) or rows[i + 1][0] not in ('dialogue', 'paren'):
                p.blank(gap if not double else 0)
        i += 1
    p.save()


def page_number(p, n):
    if n > 1:
        p.put(f'{n}.', 7.2 * IN, 0.5 * IN)


def shooting(p, n):
    p.put('THE OTHER KEY   Blue Rev. 03/11/26', 1.5 * IN, 0.5 * IN)
    p.put(f'{n}.', 7.2 * IN, 0.5 * IN)
    if n > 1:
        p.put('CONTINUED:', 1.5 * IN, 0.8 * IN)
    p.put('(CONTINUED)', 6.4 * IN, 10.4 * IN)


def sides(p, n):
    """Audition sides: a diagonal watermark, a casting header and a footer stamp."""
    c = p.c
    c.saveState()
    c.setFillGray(0.85)
    c.setFont('Helvetica-Bold', 54)
    c.translate(p.w / 2, p.h / 2)
    c.rotate(50)
    c.drawCentredString(0, 0, 'JAMIE LARK 4417')
    c.restoreState()
    p.put('Sides - TOBY - pg %d of 4' % n, 1.5 * IN, 0.45 * IN, 'Helvetica', 9)
    p.put('Property of Lantern Casting. Do not distribute.', 2.6 * IN, 10.65 * IN, 'Helvetica', 8)


def stamped(p, n):
    """What casting offices type over sides: the role, START and END, and the service's name."""
    p.put('Role: TOBY  %d/3' % n, 0.7 * IN, 0.35 * IN, 'Helvetica-Bold', 16)
    p.put('START', 0.35 * IN, p.top + 2 * p.lead, 'Helvetica-Bold', 14)
    p.put('Sc 1', 0.35 * IN, p.top + 3 * p.lead, 'Helvetica', 14)
    p.put('END', 7.4 * IN, p.top + 9 * p.lead, 'Helvetica-Bold', 14)
    c = p.c
    c.saveState()
    c.translate(8.2 * IN, 4 * IN)
    c.rotate(90)
    c.setFont('Helvetica-Bold', 9)
    c.drawString(0, 0, 'Sides by Lantern Casting')
    c.restoreState()


def whited_out(p, text, x, align='left', font=None):
    # Nudges a letter in long words, and paints over a line of another scene further down.
    if align == 'right':
        x -= p.width(text)
    m = re.search(r'[a-z]{7,}', text)
    if m:
        cut = m.start() + 3
        p.put(text[:cut], x)
        p.put(text[cut:], x + p.width(text[:cut]) + 1.6)
    else:
        p.put(text, x)
    if not getattr(p.c, 'covered', None) == p.n:
        p.c.covered = p.n
        y = p.h - 0.7 * IN
        p.put('HARBOURMASTER', 3.7 * IN, y)
        p.put('This belongs to another scene.', 2.5 * IN, y + 12)
        p.c.setFillGray(1)
        p.c.rect(1 * IN, p.h - y - 20, 6 * IN, 34, stroke=0, fill=1)
        p.c.setFillGray(0)
    p.y += p.lead


def small_page(p, n):
    p.put(str(n), p.w / 2 - 4, p.h - 0.5 * IN)


def fake_bold(p, text, x, align='left', font=None):
    # Some exporters make bold by drawing the text twice, a hair apart.
    if text.isupper():
        y = p.y
        p.line(text, x + 0.4, align=align)
        p.y = y
    p.line(text, x, align=align)


def words(p, text, x, align='left', font=None):
    # One text object per word, as many "Print to PDF" drivers write it.
    if align == 'right':
        x -= p.width(text)
    for w in text.split(' '):
        p.put(w, x)
        x += p.width(w + ' ')
    p.y += p.lead


def play_run_in(name, rows, sep):
    """Published plays and transcripts: the name and the line share a row ("MARA. Shut the door.")."""
    p = Pdf(name, font='Times-Roman', size=11, lead=14, furniture=small_page)
    left, hang, width = 1.0 * IN, 1.3 * IN, 6.2 * IN
    speech = None
    out = []

    def flush():
        nonlocal speech
        if not speech:
            return
        lines = wrap(speech, p.font, p.size, width)
        if not p.room(len(lines)):
            p.new_page()
        for n, l in enumerate(lines):
            p.line(l, left if n == 0 else hang)
        p.y += 5
        speech = None

    for kind, text in rows:
        if kind == 'cue':
            flush()
            speech = re.sub(r'\s*\([^)]*\)', '', text) + sep
        elif kind in ('dialogue', 'paren'):
            speech += ' ' + text
        elif kind == 'transition':
            continue
        else:
            flush()
            for l in wrap(text, p.font, p.size, width):
                if not p.room(1):
                    p.new_page()
                p.line(l, left, font='Times-Italic' if kind == 'action' else 'Times-Bold')
            p.y += 5
    flush()
    p.save()


def play_centred(name, rows):
    """Play manuscript: centred names, speeches at the left margin, stage directions indented."""
    p = Pdf(name, font='Times-Roman', size=12, lead=14, furniture=small_page)
    for i, (kind, text) in enumerate(rows):
        if kind == 'transition':
            continue
        x, w = (2.75, 4.0) if kind in ('action', 'paren') else (1.25, 6.0)
        if kind == 'action':
            text = f'({text})'
        lines = wrap(text, p.font, p.size, w * IN)
        if not p.room(len(lines) + (2 if kind == 'cue' else 0)):
            p.new_page()
        for l in lines:
            p.line(l, None if kind == 'cue' else x * IN, align='center' if kind == 'cue' else 'left')
        if i + 1 >= len(rows) or (kind in ('heading', 'action')) or rows[i + 1][0] not in ('dialogue', 'paren'):
            if kind != 'cue':
                p.blank()
    p.save()


def text_file(name, lines):
    with open(os.path.join(OUT, name + '.txt'), 'w') as f:
        f.write('\n'.join(lines) + '\n')


def wrap_chars(text, n):
    return wrap(text, 'Courier', 10, n * 6)


def text_indented(name, rows):
    out = []
    I = {'heading': (0, 60), 'action': (0, 60), 'cue': (22, 38), 'paren': (16, 22), 'dialogue': (10, 35), 'transition': (50, 20)}
    for i, (kind, text) in enumerate(rows):
        x, w = I[kind]
        out += [' ' * x + l for l in wrap_chars(text, w)]
        if kind not in ('cue', 'paren') and (i + 1 >= len(rows) or rows[i + 1][0] not in ('paren', 'dialogue')):
            out.append('')
    text_file(name, out)


def text_flat(name, rows, every_line=False):
    """Copied out of a PDF viewer: indents lost, lines still wrapped, page numbers left in."""
    out, page, due = [], 1, False
    for i, (kind, text) in enumerate(rows):
        w = {'dialogue': 35, 'paren': 22}.get(kind, 60)
        out += wrap_chars(text, w)
        if not every_line and kind not in ('cue', 'paren') and (i + 1 >= len(rows) or rows[i + 1][0] not in ('paren', 'dialogue')):
            out.append('')
        # A page can't break between a name and its line, so neither can its number.
        due = due or i in (20, 40)
        if due and kind not in ('cue', 'paren'):
            page, due = page + 1, False
            out += [f'{page}.'] + ([] if every_line else [''])
    text_file(name, out)


def text_colon(name, rows, bracket=True):
    """How people type a scene by hand: "Mara: Shut the door." """
    out, line = [], None
    for kind, text in rows:
        if kind == 'cue':
            if line:
                out.append(line)
            line = re.sub(r'\s*\([^)]*\)', '', text).title() + ':'
        elif kind in ('dialogue', 'paren'):
            line += ' ' + text
        else:
            if line:
                out.append(line)
                line = None
            out.append(f'[{text}]' if bracket and kind == 'action' else text)
    if line:
        out.append(line)
    text_file(name, out)


def docx(name, rows, styles):
    """A Word file, either with screenplay styles or with plain indents."""
    IND = {'heading': 0, 'action': 0, 'cue': 3168, 'paren': 2304, 'dialogue': 1440, 'transition': 0}
    STYLE = {'heading': 'SceneHeading', 'action': 'Action', 'cue': 'Character', 'paren': 'Parenthetical', 'dialogue': 'Dialogue', 'transition': 'Transition'}
    body = []
    for i, (kind, text) in enumerate(rows):
        if styles:
            ppr = f'<w:pStyle w:val="{STYLE[kind]}"/>'
        else:
            after = 0 if kind in ('cue', 'paren') or (i + 1 < len(rows) and rows[i + 1][0] in ('paren', 'dialogue')) else 240
            ppr = f'<w:spacing w:after="{after}"/><w:ind w:left="{IND[kind]}"/>' + ('<w:jc w:val="right"/>' if kind == 'transition' else '')
        half = len(text) // 2
        runs = ''.join(f'<w:r><w:t xml:space="preserve">{escape(t)}</w:t></w:r>' for t in (text[:half], text[half:]))
        body.append(f'<w:p><w:pPr>{ppr}</w:pPr>{runs}</w:p>')
    ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    parts = {
        '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
        '_rels/.rels': '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
        'word/_rels/document.xml.rels': '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
        'word/styles.xml': f'<?xml version="1.0" encoding="UTF-8"?><w:styles {ns}>' + ''.join(
            f'<w:style w:type="paragraph" w:styleId="{STYLE[k]}"><w:name w:val="{n}"/></w:style>' for k, n in
            {'heading': 'Scene Heading', 'action': 'Action', 'cue': 'Character', 'paren': 'Parenthetical', 'dialogue': 'Dialogue', 'transition': 'Transition'}.items()) + '</w:styles>',
        'word/document.xml': f'<?xml version="1.0" encoding="UTF-8"?><w:document {ns}><w:body>{"".join(body)}</w:body></w:document>',
    }
    with zipfile.ZipFile(os.path.join(OUT, name + '.docx'), 'w', zipfile.ZIP_DEFLATED) as z:
        for path, data in parts.items():
            info = zipfile.ZipInfo(path, (2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, data)


def write_set(scene, cut, tag=''):
    """Every format for one scene. `cut` is the mid-scene extract used for audition sides."""
    bare = [(k, t) for k, t in scene if k != 'transition']
    no_ext = lambda rows: [(k, re.sub(r'\s*\([^)]*\)', '', t) if k == 'cue' else t) for k, t in rows]
    revised = (10, 26, 38)

    def make(name, rows, fn, *args, **kw):
        fn(name + tag, scene if fn is not sides_pdf else cut, *args, **kw)
        save_key(name + tag, rows)

    def sides_pdf(name, rows):
        screenplay(name, rows, furniture=sides, bottom=6)

    make('screenplay', scene, screenplay, furniture=page_number, bottom=5)
    make('shooting-script', scene, screenplay, furniture=shooting, numbers=True, revised=revised, bottom=4)
    make('sides-watermark', cut, sides_pdf)
    make('sides-stamped', scene, screenplay, furniture=stamped, draw=whited_out)
    make('fake-bold', scene, screenplay, furniture=page_number, draw=fake_bold)
    make('word-by-word', scene, screenplay, furniture=page_number, draw=words)
    make('narrow-indents', scene, screenplay, ind=dict(action=1.0, dialogue=1.6, paren=2.0, cue=2.6, right=7.0), furniture=page_number, split=False)
    make('word-times-centred', scene, screenplay, ind=dict(action=1.0, dialogue=2.0, dialogue_w=4.5, paren=2.6, right=7.5), center_cue=True, font='Times-Roman', lead=14, split=False, furniture=small_page)
    make('a4-page-spaced', scene, screenplay, page=(595, 842), gap=2, split=False, furniture=small_page)
    make('sitcom-double-spaced', [(k, t.upper() if k == 'action' else t) for k, t in scene], screenplay, double=True, caps_action=True, split=False, furniture=page_number)
    make('play-names-inline', no_ext(bare), play_run_in, '.')
    make('transcript-colons', no_ext(bare), play_run_in, ':')
    make('play-centred-names', [(k, f'({t})' if k == 'action' else t) for k, t in bare], play_centred)
    make('text-indented', scene, text_indented)
    make('text-pasted', scene, text_flat)
    make('text-pasted-no-gaps', scene, text_flat, True)
    make('text-typed-colons', [(k, f'[{t}]' if k == 'action' else t) for k, t in no_ext(scene)], text_colon)
    make('word-styles', scene, docx, True)
    make('word-indents', scene, docx, False)


def main():
    os.makedirs(OUT, exist_ok=True)
    # Sides start mid-scene: no heading, and just the lines the actor needs.
    write_set(SCENE, SCENE[8:25])
    write_set(SCENE_2, SCENE_2[23:39], '-2')


if __name__ == '__main__':
    main()
