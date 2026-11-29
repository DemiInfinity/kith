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

# Where it sits at its laptop (Avatar.tsx seat()), and its paws' colour (PAW).
SEAT = {look: ((-34, 2) if look in ("buddy", "star") else (-34, -8)) for look in RIGS}
PAW = {"buddy": "#EFA6B8", "fox": "#E07A2C", "cat": "#E9A74F", "dragon": "#5FAF7E", "robot": "#8E9AB0",
       "star": "#F2B45A", "frog": "#69B25B", "owl": "#8A6246", "panda": "#2A2530"}


def poly(pts):
    return "M " + " L ".join(f"{x:g} {y:g}" for x, y in pts) + " Z"


def mat(a, b, c, d, e, f):
    return lambda x, y: (a * x + c * y + e, b * x + d * y + f)


def skewed_ellipse(cx, cy, rx, ry, m, n=20):
    pts = [m(cx + rx * math.cos(2 * math.pi * i / n), cy + ry * math.sin(2 * math.pi * i / n)) for i in range(n)]
    return poly([(round(x, 2), round(y, 2)) for x, y in pts])


def shift(pts, dx):
    return [(x + dx, y) for x, y in pts]


def laptop_static():
    """The laptop (Avatar.tsx Laptop()), in the avatar's coordinates (the group is moved 12 right)."""
    out = [F(ellipse(124, 176, 62, 7), "#0000002E"),
           F(poly(shift([(62, 162), (124, 170), (124, 176), (62, 168)], 12)), "#A9A9A9"),
           F(poly(shift([(124, 170), (160, 144), (98, 136), (62, 162)], 12)), "#D3D3D3", "#BDBDBD", 1)]
    k = mat(36, -26, -62, -8, 124 + 12, 170)
    keys = []
    for r in range(4):
        for c in range(7):
            x, y, w, h = 0.08 + c * 0.122, 0.1 + r * 0.13, 0.1, 0.1
            keys.append(poly([tuple(round(v, 2) for v in k(px, py)) for px, py in ((x, y), (x + w, y), (x + w, y + h), (x, y + h))]))
    out.append(F(" ".join(keys), "#9B9B9B"))
    x, y, w, h = 0.34, 0.68, 0.32, 0.22
    out.append(F(poly([tuple(round(v, 2) for v in k(px, py)) for px, py in ((x, y), (x + w, y), (x + w, y + h), (x, y + h))]), "#BDBDBD"))
    return out


def laptop_lid():
    m = mat(1, -0.722, 0, 1, 12, 0)
    return ([F(poly(shift([(124, 170), (138, 114), (134, 115), (120, 171)], 12)), "#5B528A"),
             F(poly(shift([(124, 170), (160, 144), (174, 88), (138, 114)], 12)), "#7167A4", "#857BB8", 1.5)],
            F(skewed_ellipse(149, 236.6, 7.5, 7, m), "#E7B4EE"),
            [F(skewed_ellipse(146.4, 236, 1.2, 1.8, m, 12), "#2A1C27"), F(skewed_ellipse(151.6, 236, 1.2, 1.8, m, 12), "#2A1C27")])


def arms(look):
    ox, oy = SEAT[look]
    lx, ly = 48 + ox - 12 + 12, 146 + oy
    rx, ry = 152 + ox - 12 + 12, 146 + oy
    paw = PAW[look]
    left = [F(f"M{lx} {ly} Q{lx + 6} {ly + 24} {lx + 34} {ly + 22} T113 158", "transparent", paw, 11),
            F(ellipse(114, 157.5, 7.5, 5.2), paw, "#00000026", 1)]
    right = [F(f"M{rx} {ry} Q{rx + 8} {ry + 4} 133 148", "transparent", paw, 10),
             F(ellipse(134, 148, 7, 4.8), paw, "#00000026", 1)]
    return left, right


def group(name, body, props, indent=8):
    p = " " * indent
    return f"{p}{name}Rectangle {{\n" + "".join(f"{p}    {k}: {v};\n" for k, v in props) + body + f"{p}}}\n"


parts = ["""// Generated by desktop/app/tools/make_pip_face.py from client/src/components/Avatar.tsx and the
// avatar animations in client/src/theme.css: edit the generator, not this file.
//
// Pip's 2D face, drawn with vector paths from its look and mood. Like the web's, it breathes
// (3.2s, slower when sleepy), blinks (every 4.6s), glances left and right now and then while idle
// (11s: the face turns most, the head a little, the ears swing the other way), and at its laptop
// it sits to the left, turned to the screen, typing, glancing back at us now and then (9s).
// Nothing moves when motion is reduced.

export component PipFace inherits Rectangle {
    /// buddy, fox, cat, dragon, robot, star, frog, owl, panda (anything else shows Buddy).
    in property <string> look: "buddy";
    /// happy, thinking, sleepy, resting, concerned
    in property <string> mood: "happy";
    in property <bool> reduce-motion: false;
    /// Working on its own laptop (its desk is busy).
    in property <bool> laptop: false;
    /// How open the mouth is (0–1), from a voice; or `talking` to move it by itself.
    in property <float> mouth: 0;
    in property <bool> talking: false;
    /// Glance left and right now and then while idle.
    in property <bool> look-around: true;
    /// One unit of the 200×200 drawing, for stroke widths.
    property <float> unit: self.width / 200px;
    property <string> shown: (look == "fox" || look == "cat" || look == "dragon" || look == "robot" || look == "star" || look == "frog" || look == "owl" || look == "panda") ? look : "buddy";
    property <string> face-mood: (mood == "thinking" || mood == "sleepy" || mood == "resting" || mood == "concerned") ? mood : "happy";
    property <bool> still: reduce-motion;
    property <duration> t: still ? 0ms : animation-tick();
    property <bool> slow: face-mood == "sleepy" || face-mood == "resting";
    // breathe: scale 1 → 1.035 → 1
    property <float> breath: still ? 1 : 1 + 0.0175 * (1 - Math.cos(t / (slow ? 5.2s : 3.2s) * 360deg));
    // blink: 93% → 95% → 100% of 4.6s
    property <float> bp: Math.mod(t / 4.6s, 1);
    property <float> blink: still || slow ? 1 : bp < 0.93 ? 1 : bp < 0.95 ? 1 - (bp - 0.93) / 0.02 * 0.92 : 0.08 + (bp - 0.95) / 0.05 * 0.92;
    // talking with no voice to follow: syllables, then a little pause
    property <float> auto-mouth: !talking || still ? (talking ? 0.3 : 0) : Math.mod(t / 1.3s, 1) > 0.75 ? 0 : max(0, Math.sin(t / 0.22s * 360deg)) * 0.85;
    property <float> open: mouth > 0 ? mouth : auto-mouth;
    property <float> mrx: 8 + open * 5;
    property <float> mry: 2.5 + open * 9;
    property <bool> idle: look-around && !laptop && open <= 0.06 && (face-mood == "happy" || face-mood == "concerned");
    // glance: -1 left, 1 right (keyframes 30/36/46/52/62/68/78/84% of 11s)
    property <float> gp: Math.mod(t / 11s, 1);
    property <float> g: still || !idle ? 0 : gp < 0.30 ? 0 : gp < 0.36 ? -(gp - 0.30) / 0.06 : gp < 0.46 ? -1 : gp < 0.52 ? -1 + (gp - 0.46) / 0.06 : gp < 0.62 ? 0 : gp < 0.68 ? (gp - 0.62) / 0.06 : gp < 0.78 ? 1 : gp < 0.84 ? 1 - (gp - 0.78) / 0.06 : 0;
    // at the laptop: 1 turned to the screen, 0 looking back at us (keyframes 70/76/86/92% of 9s)
    property <float> pp: Math.mod(t / 9s, 1);
    property <float> a: !laptop ? 0 : still ? 1 : pp < 0.70 ? 1 : pp < 0.76 ? 1 - (pp - 0.70) / 0.06 : pp < 0.86 ? 0 : pp < 0.92 ? (pp - 0.86) / 0.06 : 1;
    property <float> type-l: still || !laptop ? 0 : (1 - Math.cos(t / 0.36s * 360deg)) / 2;
    property <float> type-r: still || !laptop ? 0 : (1 - Math.cos((t + 0.18s) / 0.36s * 360deg)) / 2;
    property <float> face-dx: laptop ? 9 * a : 6 * g;
    property <float> face-dy: laptop ? -4 + a : 0;
    property <float> face-rot: laptop ? 5 * a : 2 * g;
    property <float> head-dx: laptop ? 3 * a : 2 * g;
    property <float> head-dy: laptop ? 2 * a : 0;
    property <float> head-rot: laptop ? 5 * a : 2 * g;
    property <float> ears-dx: laptop ? -3 * a : -2 * g;
    property <float> ears-dy: laptop ? 2 * a : abs(g);
    property <float> ears-rot: laptop ? -10 * a : -7 * g;
    accessible-role: image;
    accessible-label: shown + ", " + (laptop ? "working on its laptop" : face-mood);
"""]

ORIGIN = "{ x: 100px * root.unit, y: 120px * root.unit }"
for look, r in RIGS.items():
    sx, sy = SEAT[look]
    body = ""
    body += group("", "\n".join(path(s, 16) for s in r["ears"]) + "\n" if r["ears"] else "", [
        ("x", "root.ears-dx * 1px * root.unit"), ("y", "root.ears-dy * 1px * root.unit"),
        ("transform-rotation", "root.ears-rot * 1deg"), ("transform-origin", "{ x: 100px * root.unit, y: 130px * root.unit }")], 12)
    body += group("", "\n".join(path(s, 16) for s in r["back"]) + "\n", [
        ("x", "root.head-dx * 1px * root.unit"), ("y", "root.head-dy * 1px * root.unit"),
        ("transform-rotation", "root.head-rot * 1deg"), ("transform-origin", ORIGIN)], 12)
    face = "\n".join(path(s, 16) for s in r["markings"]) + "\n" if r["markings"] else ""
    for m in MOODS:
        ms = mouth(look, r, m)
        cheeks, line = ms[:-1], ms[-1:]
        inner = "\n".join(path(s, 20) for s in cheeks) + ("\n" if cheeks else "")
        inner += group("", "\n".join(path(s, 24) for s in eyes(look, r, m)) + "\n", [
            ("transform-scale-y", "root.blink"), ("transform-origin", f"{{ x: 100px * root.unit, y: {r['eyeY']}px * root.unit }}")], 20)
        inner += "\n".join(path(s, 20) for s in r["front"]) + ("\n" if r["front"] else "")
        inner += f"                    if root.open <= 0.06: Rectangle {{\n" + "\n".join(path(s, 24) for s in line) + "\n                    }\n"
        face += f'                if root.face-mood == "{m}": Rectangle {{\n' + inner + "                }\n"
    y = r["mouthY"]
    robot = look == "robot"
    face += f"""                if root.open > 0.06: Rectangle {{
                    Path {{
                        width: 100%; height: 100%; viewbox-width: 200; viewbox-height: 200;
                        commands: "M " + (100 - root.mrx) + " {y} A " + root.mrx + " " + root.mry + " 0 1 0 " + (100 + root.mrx) + " {y} A " + root.mrx + " " + root.mry + " 0 1 0 " + (100 - root.mrx) + " {y} Z";
                        fill: {"#2A2F45" if robot else "#5A1F3A"};
                        {"stroke: #9CF0D0; stroke-width: 2px * root.unit;" if robot else ""}
                    }}
                    {"" if robot else f'''if root.mry > 6: Path {{
                        width: 100%; height: 100%; viewbox-width: 200; viewbox-height: 200;
                        property <float> cy: {y} + root.mry * 0.45;
                        property <float> erx: root.mrx * 0.6;
                        property <float> ery: root.mry * 0.35;
                        commands: "M " + (100 - self.erx) + " " + self.cy + " A " + self.erx + " " + self.ery + " 0 1 0 " + (100 + self.erx) + " " + self.cy + " A " + self.erx + " " + self.ery + " 0 1 0 " + (100 - self.erx) + " " + self.cy + " Z";
                        fill: #E9728F;
                    }}'''}
                }}
"""
    body += group("", face, [
        ("x", "root.face-dx * 1px * root.unit"), ("y", "root.face-dy * 1px * root.unit"),
        ("transform-rotation", "root.face-rot * 1deg"), ("transform-origin", ORIGIN)], 12)
    figure = group("", body, [("transform-scale-x", "root.breath"), ("transform-scale-y", "root.breath"), ("transform-origin", ORIGIN)], 8)
    seat = group("", figure, [("x", f"root.laptop ? {sx}px * root.unit : 0px"), ("y", f"root.laptop ? {sy}px * root.unit : 0px")], 4)
    parts.append(f'    if root.shown == "{look}": Rectangle {{\n' + seat + "    }\n")

static = laptop_static()
lid, glow, lid_eyes = laptop_lid()
left = {look: arms(look) for look in RIGS}
parts.append("""
    // Its own little laptop (the Fluent Emoji style): we see the back of the lid, with the Kith face.
    if root.laptop: Rectangle {
""" + "\n".join(path(s, 8) for s in static) + "\n")
for look in RIGS:
    lft, rgt = left[look]
    parts.append(f'        if root.shown == "{look}": Rectangle {{\n'
                 + group("", "\n".join(path(s, 16) for s in lft) + "\n", [("x", "root.type-l * 0.5px * root.unit"), ("y", "root.type-l * 2.5px * root.unit")], 12)
                 + group("", "\n".join(path(s, 16) for s in rgt) + "\n", [("x", "root.type-r * 0.5px * root.unit"), ("y", "root.type-r * 2.5px * root.unit")], 12)
                 + "        }\n")
parts.append("\n".join(path(s, 8) for s in lid) + "\n"
             + group("", path(glow, 12) + "\n", [("opacity", "root.still ? 1 : 0.85 + 0.15 * Math.cos(root.t / 3s * 360deg)")], 8)
             + "\n".join(path(s, 8) for s in lid_eyes) + "\n    }\n")

parts.append("""
    // Thinking: three dots; sleepy or resting: z z.
    if root.face-mood == "thinking" && !root.laptop: Rectangle {
        dots := Rectangle {
            opacity: root.still ? 1 : 0.55 + 0.45 * Math.sin(root.t / 1s * 260deg);
""" + "\n".join(path((circle(cx, 44, 5), "#FBEAF6", None, 0), 12) for cx in (150, 164, 178)) + """
        }
    }
    if (root.face-mood == "sleepy" || root.face-mood == "resting") && !root.laptop: Rectangle {
        property <float> zp: root.still ? 0.5 : Math.mod(root.t / 3s, 1);
        property <float> zq: root.still ? 0.5 : Math.mod((root.t + 2s) / 3s, 1);
        Text { x: root.width * 0.75 + self.zx; y: root.height * 0.18 - parent.zp * 14px * root.unit; property <length> zx: parent.zp * 8px * root.unit; opacity: parent.zp < 0.3 ? parent.zp / 0.3 : 1 - (parent.zp - 0.3) / 0.7; text: "z"; color: #FBEAF6; font-size: 20px * root.unit; font-weight: 900; accessible-role: none; }
        Text { x: root.width * 0.82 + self.zx; y: root.height * 0.10 - parent.zq * 14px * root.unit; property <length> zx: parent.zq * 8px * root.unit; opacity: parent.zq < 0.3 ? parent.zq / 0.3 : 1 - (parent.zq - 0.3) / 0.7; text: "z"; color: #FBEAF6; font-size: 14px * root.unit; font-weight: 900; accessible-role: none; }
    }
}
""")
OUT.write_text("".join(parts))
print(f"wrote {OUT}")
