#!/usr/bin/env python3
"""Writes ui/components/pip-face.slint: Pip's 2D face as Slint Path shapes, one set per look.

The shapes are client/src/components/Avatar.tsx's SVG rig (200×200 viewbox), turned into path
commands: circles and ellipses become two arcs, rotated ellipses use the arc's x-axis rotation.
Run it again after changing a look:  python3 desktop/app/tools/make_pip_face.py
"""
import math
import pathlib

INK = "#2A1D3A"
OUT = pathlib.Path(__file__).resolve().parent.parent / "ui" / "components" / "pip-face.slint"


def circle(cx, cy, r):
    return ellipse(cx, cy, r, r)


def ellipse(cx, cy, rx, ry, rot=0.0):
    a = math.radians(rot)
    dx, dy = rx * math.cos(a), rx * math.sin(a)
    x1, y1, x2, y2 = cx - dx, cy - dy, cx + dx, cy + dy
    f = lambda v: f"{v:.2f}".rstrip("0").rstrip(".")
    return f"M {f(x1)} {f(y1)} A {f(rx)} {f(ry)} {f(rot)} 1 0 {f(x2)} {f(y2)} A {f(rx)} {f(ry)} {f(rot)} 1 0 {f(x1)} {f(y1)} Z"


def rect(x, y, w, h, r):
    return (f"M {x + r} {y} L {x + w - r} {y} A {r} {r} 0 0 1 {x + w} {y + r} L {x + w} {y + h - r} "
            f"A {r} {r} 0 0 1 {x + w - r} {y + h} L {x + r} {y + h} A {r} {r} 0 0 1 {x} {y + h - r} "
            f"L {x} {y + r} A {r} {r} 0 0 1 {x + r} {y} Z")


# (commands, fill, stroke, stroke_width)
def F(d, fill, stroke=None, sw=0):
    return (d, fill, stroke, sw)


BUDDY_GRAD = "@linear-gradient(150deg, #E7B4EE 0%, #EFA6B8 55%, #F7A055 100%)"

RIGS = {
    "buddy": dict(eyeY=100, eyeDX=16, mouthY=128, eye="round",
                  ears=[],
                  back=[F("M100 48 C138 48 155 75 155 107 C155 139 133 155 100 155 C67 155 45 139 45 107 C45 75 62 48 100 48 Z", BUDDY_GRAD)],
                  markings=[F(circle(75, 120, 6), "#FFF4FB8C"), F(circle(125, 120, 6), "#FFF4FB8C")],
                  front=[]),
    "fox": dict(eyeY=104, eyeDX=21, mouthY=140, eye="round",
                ears=[F("M58 86 L44 36 L92 64 Z", "#E07A2C"), F("M64 78 L56 50 L82 66 Z", "#FFE3CF"),
                      F("M142 86 L156 36 L108 64 Z", "#E07A2C"), F("M136 78 L144 50 L118 66 Z", "#FFE3CF")],
                back=[F(ellipse(100, 112, 58, 50), "#F28C38")],
                markings=[F("M58 118 Q100 176 142 118 Q122 128 100 126 Q78 128 58 118 Z", "#FFF4EC")],
                front=[F(ellipse(100, 126, 7, 5), INK)]),
    "cat": dict(eyeY=106, eyeDX=22, mouthY=138, eye="round",
                ears=[F("M54 92 L58 40 L96 70 Z", "#E9A74F"), F("M146 92 L142 40 L104 70 Z", "#E9A74F"),
                      F("M62 82 L64 54 L86 70 Z", "#FFD9E8"), F("M138 82 L136 54 L114 70 Z", "#FFD9E8")],
                back=[F(circle(100, 114, 54), "#F2B45A")],
                markings=[F("M70 96 Q76 90 82 96 M118 96 Q124 90 130 96", "transparent", "#D98E35", 4)],
                front=[F("M94 124 L106 124 L100 131 Z", "#E9728F"),
                       F("M58 128 L80 130 M58 138 L80 135 M142 128 L120 130 M142 138 L120 135", "transparent", "#7A4A2A99", 2)]),
    "dragon": dict(eyeY=102, eyeDX=22, mouthY=142, eye="round",
                   ears=[F("M66 78 Q52 44 70 30 Q66 56 82 70 Z", "#F2E3B0"), F("M134 78 Q148 44 130 30 Q134 56 118 70 Z", "#F2E3B0"),
                         F("M92 64 L100 48 L108 64 Z", "#9B7BD0")],
                   back=[F(ellipse(100, 112, 56, 52), "#6FBF8E")],
                   markings=[F(ellipse(100, 136, 34, 22), "#A8DDB5")],
                   front=[F(circle(92, 128, 3), "#2F6B47"), F(circle(108, 128, 3), "#2F6B47")]),
    "robot": dict(eyeY=104, eyeDX=22, mouthY=136, eye="screen",
                  ears=[F("M100 64 L100 40", "transparent", "#8E9AB0", 5), F(circle(100, 36, 8), "#F59646"),
                        F(circle(50, 110, 7), "#8E9AB0"), F(circle(150, 110, 7), "#8E9AB0")],
                  back=[F(rect(50, 64, 100, 92, 24), "#B8C4D6")],
                  markings=[F(rect(62, 82, 76, 40, 14), "#2A2F45")],
                  front=[]),
    "star": dict(eyeY=108, eyeDX=17, mouthY=134, eye="round",
                 ears=[],
                 back=[F("M100 38 L117 84 L166 86 L128 116 L141 164 L100 137 L59 164 L72 116 L34 86 L83 84 Z", "#F7CF5A", "#F2B45A", 6)],
                 markings=[], front=[]),
    "frog": dict(eyeY=80, eyeDX=26, mouthY=136, eye="round",
                 ears=[F(circle(74, 82, 22), "#79C26B"), F(circle(126, 82, 22), "#79C26B")],
                 back=[F(ellipse(100, 122, 64, 44), "#79C26B")],
                 markings=[F(circle(74, 80, 14), "#F4FBEF"), F(circle(126, 80, 14), "#F4FBEF")],
                 front=[]),
    "owl": dict(eyeY=104, eyeDX=22, mouthY=144, eye="round",
                ears=[F("M56 80 L50 44 L84 66 Z", "#8A6246"), F("M144 80 L150 44 L116 66 Z", "#8A6246")],
                back=[F(ellipse(100, 114, 58, 54), "#A57A5A")],
                markings=[F(circle(78, 104, 20), "#E9D3B8"), F(circle(122, 104, 20), "#E9D3B8")],
                front=[F("M93 122 L107 122 L100 134 Z", "#F59646")]),
    "panda": dict(eyeY=106, eyeDX=22, mouthY=140, eye="round",
                  ears=[F(circle(60, 70, 18), "#2A2530"), F(circle(140, 70, 18), "#2A2530")],
                  back=[F(ellipse(100, 114, 58, 52), "#F4F1F4")],
                  markings=[F(ellipse(78, 106, 14, 17, -25), "#2A2530"), F(ellipse(122, 106, 14, 17, 25), "#2A2530")],
                  front=[F(ellipse(100, 126, 8, 5), "#2A2530")]),
}


def eyes(look, r, mood):
    y, dx = r["eyeY"], r["eyeDX"]
    light = look in ("panda", "robot")
    fill = "#9CF0D0" if r["eye"] == "screen" else ("#FFFFFF" if light else INK)
    out = []
    if mood in ("sleepy", "resting"):
        st = "#FFFFFF" if light else INK
        d = (f"M{100 - dx - 7} {y} Q{100 - dx} {y + 6} {100 - dx + 7} {y} "
             f"M{100 + dx - 7} {y} Q{100 + dx} {y + 6} {100 + dx + 7} {y}")
        return [F(d, "transparent", st, 4)]
    if r["eye"] == "screen":
        out += [F(rect(100 - dx - 7, y - 9, 14, 18, 5), fill), F(rect(100 + dx - 7, y - 9, 14, 18, 5), fill)]
    else:
        hl = INK if light else "#FFFFFF"
        out += [F(ellipse(100 - dx, y, 7.5, 9), fill), F(ellipse(100 + dx, y, 7.5, 9), fill),
                F(circle(100 - dx + 2.5, y - 3.5, 2.6), hl), F(circle(100 + dx + 2.5, y - 3.5, 2.6), hl)]
    if mood == "concerned":
        st = "#2A2530" if light else INK
        out.append(F(f"M{100 - dx - 9} {y - 16} L{100 - dx + 6} {y - 19} M{100 + dx + 9} {y - 16} L{100 + dx - 6} {y - 19}", "transparent", st, 3.5))
    return out


def mouth(look, r, mood):
    y = r["mouthY"]
    st = "#9CF0D0" if look == "robot" else INK
    d = {"happy": f"M88 {y - 3} Q100 {y + 9} 112 {y - 3}",
         "thinking": f"M93 {y + 1} Q101 {y - 2} 108 {y + 1}",
         "concerned": f"M90 {y + 3} Q100 {y - 3} 110 {y + 3}"}.get(mood, f"M94 {y} Q100 {y + 4} 106 {y}")
    out = [F(d, "transparent", st, 4)]
    if mood == "happy" and look != "robot":
        out = [F(circle(100 - r["eyeDX"] - 10, y - 10, 8), "#FF8FB859"), F(circle(100 + r["eyeDX"] + 10, y - 10, 8), "#FF8FB859")] + out
    return out


def path(shape, indent):
    d, fill, stroke, sw = shape
    p = " " * indent
    lines = [f"{p}Path {{", f"{p}    width: 100%;", f"{p}    height: 100%;", f"{p}    viewbox-width: 200;", f"{p}    viewbox-height: 200;",
             f'{p}    commands: "{d}";']
    fill = fill if fill.startswith("@") else (f"#{fill[1:]}" if fill != "transparent" else "transparent")
    lines.append(f"{p}    fill: {fill};")
    if stroke:
        lines += [f"{p}    stroke: {stroke};", f"{p}    stroke-width: {sw}px * root.unit;", f"{p}    stroke-line-cap: round;"]
    lines.append(f"{p}}}")
    return "\n".join(lines)


MOODS = ["happy", "thinking", "sleepy", "resting", "concerned"]

parts = ["""// Generated by desktop/app/tools/make_pip_face.py from client/src/components/Avatar.tsx: edit
// the generator, not this file. Pip's 2D face, drawn with vector paths from its look and mood.

export component PipFace inherits Rectangle {
    /// buddy, fox, cat, dragon, robot, star, frog, owl, panda (anything else shows Buddy).
    in property <string> look: "buddy";
    /// happy, thinking, sleepy, resting, concerned
    in property <string> mood: "happy";
    in property <bool> reduce-motion: false;
    /// One unit of the 200×200 drawing, for stroke widths.
    property <float> unit: self.width / 200px;
    property <string> shown: (look == "fox" || look == "cat" || look == "dragon" || look == "robot" || look == "star" || look == "frog" || look == "owl" || look == "panda") ? look : "buddy";
    property <string> face-mood: (mood == "thinking" || mood == "sleepy" || mood == "resting" || mood == "concerned") ? mood : "happy";
    accessible-role: image;
    accessible-label: shown + ", " + face-mood;
"""]
for look, r in RIGS.items():
    body = [path(s, 8) for s in r["ears"] + r["back"] + r["markings"] + r["front"]]
    parts.append(f'    if root.shown == "{look}": Rectangle {{\n' + "\n".join(body) + "\n")
    for m in MOODS:
        shapes = eyes(look, r, m) + mouth(look, r, m)
        parts.append(f'        if root.face-mood == "{m}": Rectangle {{\n' + "\n".join(path(s, 12) for s in shapes) + "\n        }\n")
    parts.append("    }\n")

parts.append("""
    // Thinking: three dots; sleepy or resting: z z.
    if root.face-mood == "thinking": Rectangle {
        dots := Rectangle {
            opacity: root.reduce-motion ? 1 : 0.55 + 0.45 * Math.sin(animation-tick() / 1s * 260deg);
""" + "\n".join(path((circle(cx, 44, 5), "#FBEAF6", None, 0), 12) for cx in (150, 164, 178)) + """
        }
    }
    if root.face-mood == "sleepy" || root.face-mood == "resting": Rectangle {
        Text { x: root.width * 0.75; y: root.height * 0.18; text: "z"; color: #FBEAF6; font-size: 20px * root.unit; font-weight: 900; accessible-role: none; }
        Text { x: root.width * 0.82; y: root.height * 0.10; text: "z"; color: #FBEAF6; font-size: 14px * root.unit; font-weight: 900; accessible-role: none; }
    }
}
""")
OUT.write_text("".join(parts))
print(f"wrote {OUT}")
