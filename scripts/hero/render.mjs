/**
 * node scripts/hero/render.mjs          Render docs/media/Doblarr.{gif,png} + work/hero/Doblarr.mp4
 * node scripts/hero/render.mjs 0 2.8    Preview individual frames in work/hero/
 *
 * Requires npm ci, Chromium with WebGL 2 (or CHROME_PATH) and FFmpeg with libx264.
 * Adapted from ServerKit's generate-readme-hero.mjs, © 2026 Juan Denis, MIT.
 * See LICENSE-ServerKit.txt and fonts/LICENSE-IBM-PLEX.txt.
 */
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const work = join(root, 'work/hero');
const banner = join(root, 'docs/media/Doblarr');
const movie = join(work, 'Doblarr.mp4');
const duration = 12, fps = 60;
const previews = process.argv.slice(2).map(Number);
if (previews.some(t => !(t >= 0 && t < duration))) throw Error('Preview times must be in [0, 12).');
const font = name => 'url(data:font/woff2;base64,' +
    readFileSync(join(root, 'scripts/hero/fonts/ibm-plex-' + name + '.woff2')).toString('base64') + ')';
const logo = 'data:image/png;base64,' +
    readFileSync(join(root, 'ui/public/android-chrome-512x512.png')).toString('base64');
mkdirSync(work, { recursive: true });
const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    channel: !process.env.CHROME_PATH && !existsSync(chromium.executablePath()) ? 'chrome' : undefined,
    args: ['--enable-unsafe-swiftshader'],
});
try {
    const page = await browser.newPage();
    await page.evaluate(setup, { duration, fps, logo, bold: font('sans-700'), medium: font('sans-500'), mono: font('mono-500') });
    const render = async t => Buffer.from((await page.evaluate(s => window.frame(s), t)).split(',')[1], 'base64');
    if (previews.length) {
        for (const t of previews) writeFileSync(join(work, 'at-' + t + '.png'), await render(t));
    } else {
        const enc = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps),
            '-i', '-', '-c:v', 'libx264', '-crf', '15', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', movie],
        { stdio: ['pipe', 'ignore', 'inherit'] });
        const finished = once(enc, 'close');
        try {
            for (let i = 0; i < duration * fps; i++) {
                const frame = await render(i / fps);
                if (!i) {
                    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', '-', '-filter_complex',
                        'scale=1280:672:flags=lanczos,split[a][b];[a]palettegen=reserve_transparent=0[p];' +
                        '[b][p]paletteuse=dither=none', '-compression_level', '9', banner + '.png'],
                    { input: frame });
                }
                if (!enc.stdin.write(frame)) await once(enc.stdin, 'drain');
                if (i % fps === 0) console.log('Rendered second', i / fps);
            }
        } finally {
            enc.stdin.end();
        }
        if ((await finished)[0]) throw Error('MP4 encoding failed');
        execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', movie, '-filter_complex',
            'select=not(mod(n\\,4)),scale=640:336:flags=area,split[a][b];' +
            '[a]palettegen=max_colors=160[p];[b][p]paletteuse=dither=none',
            '-r', '15', '-loop', '0', banner + '.gif']);
    }
} finally {
    await browser.close();
}

// World units are half-resolution pixels. Every shot is a function of the same
// clock, so individual frames and motion-blur samples can be rendered out of order.
async function setup({ duration, fps, logo, bold, medium, mono }) {
    const brand = new Image();
    brand.src = logo;
    await brand.decode();
    document.fonts.add(await new FontFace('Plex', bold).load());
    document.fonts.add(await new FontFace('Medium', medium).load());
    document.fonts.add(await new FontFace('Mono', mono).load());
    const { sin, cos, PI, min, max, abs, exp, pow } = Math;
    const W = 960, H = 504, cx = W / 2, cy = H / 2;
    const tau = PI * 2;
    const mix = (a, b, p) => a + (b - a) * p;
    const ramp = (a, b, t) => min(1, max(0, (t - a) / (b - a)));
    const ease = (a, b, t) => {
        const p = ramp(a, b, t);
        return p * p * (3 - 2 * p);
    };
    const out = p => 1 - (1 - p) ** 4;
    let seed = 127;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const particles = Array.from({ length: 200 }, () => [random(), random(), random(), random()]);
    const white = '#fff8f5', coral = '#ff5a49', night = '#0d090f';
    function canvas(w = W, h = H, scale = 2) {
        const el = document.createElement('canvas');
        el.width = w * scale;
        el.height = h * scale;
        const c = el.getContext('2d');
        c.scale(scale, scale);
        return c;
    }
    const g = canvas(), film = canvas();
    function grad(paint, ...colors) {
        colors.forEach((color, i) => paint.addColorStop(i / (colors.length - 1), color));
        return paint;
    }
    function box(c, x, y, w, h, r, fill) {
        c.beginPath();
        c.roundRect(x, y, w, h, r);
        c.fillStyle = fill;
        c.fill();
    }
    function glow(c, x, y, r, rgb) {
        c.fillStyle = grad(c.createRadialGradient(x, y, 0, x, y, r), rgb, rgb.slice(0, 7) + '00');
        c.fillRect(x - r, y - r, r * 2, r * 2);
    }
    function text(c, str, x, y, size, color = white, tracking = -size * .055, face = 'Plex') {
        c.font = size + 'px ' + face;
        c.letterSpacing = tracking + 'px';
        c.textAlign = 'center';
        c.fillStyle = color;
        c.fillText(str, x, y);
    }
    function lamp(c, x, y, r, color, power) {
        box(c, x - r, y - r, r * 2, r * 2, r, color);
        c.save();
        c.globalCompositeOperation = 'lighter';
        c.globalAlpha *= power;
        glow(c, x, y, r * 6, color + '48');
        glow(c, x, y, r * 2.5, color + 'aa');
        c.restore();
    }

    // The waveform phase advances by a whole cycle across the loop boundary.
    function waves(phase) {
        g.save();
        g.globalCompositeOperation = 'lighter';
        for (const side of [-1, 1]) {
            const point = (x, k) => {
                const u = side * (x - cx) / cx;
                const a = 29 + 38 * u * u;
                return cy + side * (220 - u * u * 26 + a * sin(6 * u + phase + k * .88)
                    + 25 * k * cos(4 * u - phase) + 15 * sin(9 * u - phase));
            };
            for (let j = 0; j < 26; j++) {
                const k = j / 13 - 1, bright = j === 4 || j === 16;
                const tone = j < 10 ? '#ff365a' : '#ff8431';
                g.strokeStyle = tone + (bright ? 'ac' : '43');
                g.lineWidth = bright ? 1.4 : .8;
                g.beginPath();
                for (let x = 0; x <= W; x += 4) g.lineTo(x, point(x, k));
                g.stroke();
                const x = ((phase / tau * (3 + j % 3) + j * .618) % 1) * W;
                const y = point(x, k);
                glow(g, x, y, bright ? 32 : 12, tone + (bright ? '73' : '45'));
                lamp(g, x, y, bright ? 2 : 1, bright ? '#ffdfbc' : tone, 1);
            }
        }
        g.restore();
    }
    function title(t) {
        const phase = t * tau / duration;
        if (t < 2) t += duration;
        const slide = ease(9.86, 10.68, t);
        const size = mix(386, 170, slide);
        const x = mix(cx - 188, 148, slide), y = mix(cy - 209, 121, slide);
        // Dive into the centre bar of the app icon.
        const targetX = x + size * 219 / 512, targetY = y + size * 269 / 512;
        const dive = ramp(duration + .78, duration + 1.4, t);
        const zoom = exp(4.65 * dive ** 3);
        g.save();
        g.translate(mix(targetX, cx, ease(.04, .74, dive)), mix(targetY, cy, ease(.04, .74, dive)));
        g.rotate(.26 * dive ** 2);
        g.scale(zoom, zoom);
        g.translate(-targetX, -targetY);
        g.globalAlpha = ease(9.52, 9.89, t);
        g.fillStyle = night;
        g.fillRect(0, 0, W, H);
        g.globalAlpha *= ease(9.84, 10.74, t);
        glow(g, 139, 60, 450, '#d43a2845');
        glow(g, 793, 485, 400, '#bc164643');
        for (let i = 0; i < W; i += 18) {
            for (let j = 0; j < H; j += 18) {
                g.fillStyle = '#ffb69528';
                g.fillRect(i + 12, j + 9, 1.1, 1.1);
            }
        }
        waves(phase);
        g.fillStyle = grad(g.createRadialGradient(cx, cy, 100, cx, cy, 493), night, '#0d090fcc', '#0d090f00');
        g.fillRect(0, 0, W, H);
        const reveal = out(ramp(10.18, 10.96, t));
        g.save();
        g.beginPath();
        g.rect(x + size, 119, 610, 190);
        g.clip();
        g.globalAlpha *= reveal;
        text(g, 'Doblarr', 568 - 142 * (1 - reveal), 268, 151);
        g.restore();
        const tag = out(ramp(10.43, 11.18, t));
        g.globalAlpha *= tag;
        text(g, 'Dub movies and shows in your Plex library.', cx, 352 + 42 * (1 - tag), 38, '#ffe8e1', -1.1, 'Medium');
        text(g, 'OPEN SOURCE AI DUBBING', cx, 109 - 31 * (1 - tag), 19, '#ff9376', 3.6, 'Mono');
        g.globalAlpha = ease(9.52, 9.89, t);
        glow(g, targetX, targetY, size * 1.15, '#ff3b3245');
        g.drawImage(brand, x, y, size, size);
        g.restore();
    }

    const shots = [
        { name: 'Dialogue', action: 'Translate lines', time: 2.02, color: '#ffc375', shade: '#ff8036',
            icon: 'M3 4H21Q23 4 23 6V16Q23 18 21 18H12L6 22V18H3Q1 18 1 16V6Q1 4 3 4ZM6 9H18M6 13H13' },
        { name: 'Voices', action: 'Clone voices', time: 4.34, color: '#ff8a9d', shade: '#ff466a',
            icon: 'M8 6a4 4 0 0 1 8 0V11a4 4 0 0 1-8 0ZM4 10V11a8 8 0 0 0 16 0V10M12 19V23M8 23H16' },
        { name: 'Audio', action: 'Play in Plex', time: 6.66, color: '#ffad82', shade: '#ff5b49',
            icon: 'M2 8H6L12 3V21L6 16H2ZM16 8Q20 12 16 16M19 4Q26 12 19 20' },
    ];
    const column = 704, pitch = 404, sw = 666, sh = 282;
    function steel(c, y, h, colors) {
        return grad(c.createLinearGradient(0, y, 0, y + h), ...colors);
    }
    // A single film cell, including the optical sound track and sprocket holes.
    function strip(id) {
        const c = canvas(column, pitch), tint = shots[id]?.color ?? '#ffa06d';
        box(c, 0, 0, column, pitch, 0, '#09070b');
        box(c, 0, 4, column, pitch - 8, 0, steel(c, 4, pitch - 8,
            ['#917170', '#3d343b', '#211f29', '#14121b', '#30242b', '#916d68']));
        box(c, 0, 7, column, pitch - 14, 0, steel(c, 7, pitch - 14,
            ['#3e3540', '#18141e', '#100e16', '#1c141b', '#30232b']));
        for (let i = 0; i < 180; i++) {
            box(c, random() * column, 8 + random() * 388, random() * 185, .6, 0, '#ffddc820');
        }
        for (const y of [17, 365]) {
            for (let i = 0; i < 16; i++) {
                const x = 9 + i * 44;
                box(c, x, y, 26, 23, 4, '#f8cac665');
                box(c, x, y - 1, 26, 22, 4, '#0a080e');
                box(c, x + 1, y + 1, 24, 19, 3, steel(c, y, 20, ['#4d3c47', '#211c26', '#171216']));
                if (id >= 0) {
                    box(c, x + 1, y + 1, 24, 19, 3, tint + 'bf');
                    glow(c, x + 13, y + 10, 30, tint + '42');
                }
            }
        }
        for (let i = 0; i < 344; i++) {
            const size = 1 + random() * (1 + 4 * sin(i * .073) ** 2);
            box(c, 8 + i * 2, 352 - size, 1.3, 2 * size, 0, tint + 'aa');
        }
        const num = id < 0 ? '00' : '0' + (id + 1);
        text(c, num + '  ▶', 42, 55, 13, tint, 1, 'Mono');
        text(c, 'DOBLARR', column / 2, 55, 12, tint, 4, 'Mono');
        text(c, num + 'A', column - 38, 55, 13, tint, 1, 'Mono');
        box(c, 13, 58, 678, 289, 13, '#55444a');
        box(c, 13, 57, 678, 288, 13, '#060508');
        if (id < 0) {
            box(c, 19, 61, sw, sh, 9, steel(c, 61, sh, ['#342c38', '#171623']));
            waveform(c, column / 2, pitch / 2, 630, 154, '#ff9265a8', 1);
        }
        return c;
    }
    function waveform(c, x, y, width, height, color, p) {
        const step = width / 51;
        for (let i = -25; i <= 25; i++) {
            const h = height * (.09 + (.55 + .33 * cos(i * .47)) * cos(i * .063) ** 2 *
                (.68 + .32 * cos(1.7 * i + p * 11)));
            box(c, x + (i - .33) * step, y - h / 2, step * .66, h, step * .33, color);
        }
    }
    function face(id, reverse, progress = 0) {
        const c = canvas(sw, sh);
        const { name, action, color, shade, icon } = shots[id];
        const ink = '#1c0e17';
        box(c, 0, 0, sw, sh, 10, steel(c, 0, sh, reverse
            ? ['#ffffff', color, shade] : ['#988597', '#544656', '#3c3643']));
        box(c, 2, 2, sw - 4, sh - 4, 9, reverse
            ? grad(c.createLinearGradient(0, 0, 280, sh), color, color, shade)
            : steel(c, 0, sh, ['#352c3b', '#201a27', '#15141e']));
        c.save();
        c.clip();
        for (let i = 0; i < 22; i++) {
            c.beginPath();
            c.moveTo(-5, 159 + i * 6);
            c.bezierCurveTo(180, 323 + i * 4, 490, 351 - i * 4, 673, 133 + i * 7);
            c.strokeStyle = reverse ? '#48152c33' : color + '38';
            c.lineWidth = 1;
            c.stroke();
        }
        c.restore();
        if (!reverse) {
            const size = id === 0 ? 110 : 131;
            c.font = size + 'px Plex';
            c.letterSpacing = '-6px';
            const x = (sw - c.measureText(name).width - 132) / 2;
            glow(c, x + 54, sh / 2, 166, color + '1c');
            c.save();
            c.translate(x, 87);
            c.scale(4.5, 4.5);
            c.strokeStyle = color;
            c.lineWidth = 1.95;
            c.lineCap = c.lineJoin = 'round';
            c.stroke(new Path2D(icon));
            c.restore();
            text(c, name, sw / 2 + 66, sh / 2 + size * .34, size, white, -6);
        } else {
            text(c, action, sw / 2, id === 2 ? 126 : 138, id === 0 ? 87 : 95, ink);
            const p = out(progress);
            if (id === 0) {
                text(c, 'Hello!', 204, 207, 35, ink, 0, 'Mono');
                text(c, '¡Hola!', 462, 207, 35, ink, 0, 'Mono');
                box(c, 289, 194, 83, 4, 2, '#48152c45');
                box(c, 289, 194, 83 * p, 4, 2, ink);
                c.fillStyle = ink;
                c.fill(new Path2D('M366 185L383 196L366 207Z'));
            } else if (id === 1) {
                waveform(c, sw / 2, 201, 344, 74, ink, progress);
            } else {
                // Switch tracks while keeping both options visible.
                const change = ease(.27, .63, progress);
                box(c, 92, 170, 482, 66, 33, '#fff8f566');
                box(c, 96 + 218 * change, 174, 218 + 38 * change, 58, 29, ink);
                const labels = color => {
                    text(c, 'Original', 205, 213, 30, color, 0, 'Mono');
                    text(c, 'Spanish dub', 442, 213, 30, color, 0, 'Mono');
                };
                labels(ink);
                c.save();
                c.clip();
                labels(white);
                c.restore();
            }
        }
        return c;
    }

    // Each panel flips around its horizontal axis in front of a continuous filmstrip.
    const screen = document.createElement('canvas');
    screen.width = 2 * W;
    screen.height = 2 * H;
    const gl = screen.getContext('webgl2', { alpha: false, antialias: true });
    if (!gl) throw Error('WebGL 2 is required for the filmstrip.');
    const program = gl.createProgram();
    function shader(type, src) {
        const s = gl.createShader(type);
        gl.shaderSource(s, '#version 300 es\n' + src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
        gl.attachShader(program, s);
    }
    shader(gl.VERTEX_SHADER, `
        uniform vec3 origin, u, v, angles;
        uniform float eye;
        out vec2 uv, position;
        mat2 rotate(float a) {
            return mat2(cos(a), sin(a), -sin(a), cos(a));
        }
        void main() {
            uv = vec2(gl_VertexID & 1, gl_VertexID >> 1);
            vec3 p = origin + u * (uv.x - .5) + v * (uv.y - .5);
            position = p.xy;
            p.xz = rotate(angles.x) * p.xz;
            p.yz = rotate(angles.y) * p.yz;
            p.xy = rotate(angles.z) * p.xy;
            gl_Position = vec4(p.xy * vec2(1180./480., -1180./252.), 0., eye - p.z);
        }
    `);
    shader(gl.FRAGMENT_SHADER, `
        precision highp float;
        in vec2 uv, position;
        uniform sampler2D tex, logo;
        uniform float travel, time, light, shine;
        uniform bool wall;
        out vec4 outputColor;
        vec3 arrayColor() {
            vec2 repeatUV = (position + vec2(travel, 0.)) / vec2(704.,404.) + .5;
            vec2 index = floor(repeatUV) - vec2(4., 0.);
            vec2 cell = (fract(repeatUV) - .5) * 2.;
            vec2 p = index * vec2(7.04,4.04);
            float r = length(p);
            float pulse = time - 8.24 - .0029 * r;
            float on = smoothstep(0., .29, pulse);
            float off = smoothstep(.38, .82, pulse);
            float build = smoothstep(8.77, 9.53, time);
            float noise = fract(sin(dot(index, vec2(83.21, 17.88))) * 11234.);
            float stripe = 1. - smoothstep(.78, .93, max(abs(cell.x), abs(cell.y) * 1.2));
            vec3 tint = mix(vec3(1.,.17,.29), vec3(1.,.68,.22), noise);
            vec3 strip = texture(tex, repeatUV).rgb;
            float focus = 1. - smoothstep(100., 670., length(position));
            vec3 rgb = strip * (.22 + focus * .51);
            rgb += on * (1.-off) * tint * (.18 + .82 * stripe);
            // At full pullback each frame lights one sample of the app icon.
            vec2 coord = (p + vec2(188.,209.)) / 386.;
            vec4 pixel = textureLod(logo, clamp(coord,0.,1.), 2.);
            vec3 diode = mix(tint, pixel.rgb, build) * (.30 + stripe * .70) * (.83 + .17 * noise);
            rgb = mix(rgb, diode, pixel.a * on);
            return mix(rgb, vec3(.051,.035,.059), build * (1.-pixel.a));
        }
        void main() {
            if (wall) {
                outputColor = vec4(arrayColor(),1.);
            } else {
                vec3 rgb = texture(tex,uv).rgb;
                float d = max(0., 1. - 2.6 * abs(uv.x + uv.y * .32 - shine));
                rgb = rgb * light + vec3(1.,.88,.84) * (.09 * d*d + .07 * pow(d,18.));
                outputColor = vec4(rgb,1.-smoothstep(8.35,8.74,time));
            }
        }
    `);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const loc = Object.fromEntries(['origin', 'u', 'v', 'angles', 'eye', 'travel', 'time', 'wall', 'light', 'shine']
        .map(k => [k, gl.getUniformLocation(program, k)]));
    function texture(c, tex = gl.createTexture()) {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c.canvas);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.generateMipmap(gl.TEXTURE_2D);
        return tex;
    }
    gl.activeTexture(gl.TEXTURE1);
    texture({ canvas: brand });
    gl.uniform1i(gl.getUniformLocation(program, 'logo'), 1);
    gl.activeTexture(gl.TEXTURE0);
    const background = texture(strip(-1));
    const edgePaint = canvas(column, 24);
    box(edgePaint, 0, 0, column, 24, 0, steel(edgePaint, 0, 24, ['#d9b5b3', '#3d323b', '#140f1a']));
    const edge = texture(edgePaint);
    for (const [i, s] of shots.entries()) {
        s.strip = texture(strip(i));
        s.front = texture(face(i, false));
        s.back = texture(face(i, true, 1));
    }
    function plane(tex, center, u, v, light = 1, shine = -1) {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.uniform3fv(loc.origin, center);
        gl.uniform3fv(loc.u, u);
        gl.uniform3fv(loc.v, v);
        gl.uniform1f(loc.light, light);
        gl.uniform1f(loc.shine, shine);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    function panel(id, t, travel) {
        const s = shots[id];
        const x = id * 2 * column - travel;
        const age = t - s.time;
        const extend = ease(-.76, -.29, age) * (1 - ease(1.3, 1.77, age));
        const z = 117 * extend;
        const light = .46 + .54 * extend;
        const shine = mix(-.5, 1.85, ramp(-.55, 1.42, age));
        plane(s.strip, [x, 0, z], [column, 0, 0], [0, pitch, 0], light, shine);
        const a = ease(0, .46, age) * PI;
        const sy = sin(a), dy = cos(a), rear = dy < 0;
        const progress = ramp(.31, 1.23, age);
        if (rear && s.progress !== progress) {
            texture(face(id, true, progress), s.back);
            s.progress = progress;
        }
        const bevel = 9;
        plane(edge, [x, dy * sh / 2, z + sy * sh / 2], [sw, 0, 0],
            [0, sy * bevel * 2, -dy * bevel * 2], .7);
        plane(rear ? s.back : s.front, [x, (rear ? sy : -sy) * bevel, z + abs(dy) * bevel],
            [sw, 0, 0], [0, abs(dy) * sh, (rear ? -sy : sy) * sh],
            light * (1 - sy * .39), shine);
    }
    function filmstrip(t) {
        const first = ease(3.35, 3.99, t), second = ease(5.67, 6.31, t);
        const travel = (first + second) * column * 2;
        const fly = sin(first * PI) + sin(second * PI);
        const enter = 1 - out(ramp(1.37, 1.93, t));
        const pull = ease(8.05, 9.65, t);
        const angle = (1 - ease(8.05, 9.32, t)) * (1 - first * 2 + second * 2);
        const eye = mix(1210 + 260 * fly + 1200 * enter + 25 * sin(t * 3), 1180, pull) * pow(100, pull);
        gl.uniform3f(loc.angles, (.19 + .095 * sin(t * 3)) * angle, -.09 * angle + .11 * fly,
            angle * (.047 + .023 * cos(t * 2.5)) + .25 * enter - .28 * sin(pull * PI));
        gl.uniform1f(loc.travel, travel);
        gl.uniform1f(loc.time, t);
        gl.uniform1f(loc.eye, eye);
        gl.uniform1i(loc.wall, 1);
        plane(background, [0, 0, 0], [2 * eye, 0, 0], [0, 1.6 * eye, 0]);
        gl.uniform1i(loc.wall, 0);
        if (t < 8.74) {
            if (t > 8.35) {
                gl.enable(gl.BLEND);
                gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
            }
            for (let i = 0; i < shots.length; i++) panel(i, t, travel);
            gl.disable(gl.BLEND);
        }
        g.drawImage(screen, 0, 0, W, H);
        g.fillStyle = grad(g.createRadialGradient(cx, cy, 172, cx, cy, 551),
            '#09041100', '#09041100', '#090411a8');
        g.fillRect(0, 0, W, H);
    }
    function burst(age, color, flip = false) {
        const u = age / .63;
        if (u <= 0 || u >= 1) return;
        g.save();
        g.globalCompositeOperation = 'lighter';
        for (const [a, velocity, size, offset] of particles) {
            const p = ramp(offset * .21, 1, u);
            const r = (flip ? 205 : 32) + (150 + 496 * velocity) * (1 - (1 - p) ** 2);
            const x = cos(tau * a) * r, y = sin(tau * a) * r * .69;
            const strength = flip ? ease(142, 174, max(abs(x) * .46, abs(y))) : 1;
            if (!strength || !p) continue;
            g.save();
            g.globalAlpha = strength * (1 - p) * (.3 + .68 * velocity);
            g.translate(cx + x, cy + y);
            g.rotate(Math.atan2(y, x));
            const length = 1 + (flip ? 24 : 75) * (1 - p) ** 4 * velocity;
            g.fillStyle = size > .82 ? white : color;
            g.fillRect(-length, -size, length, size * 2 + .5);
            if (size > .82) glow(g, 0, 0, 7, color + '70');
            g.restore();
        }
        g.restore();
    }
    function draw(t) {
        if (t < 1.43) title(t);
        if (t > 1.24 && t < 1.43) {
            const radius = 12 * exp(4.1 * ramp(1.24, 1.43, t));
            g.save();
            g.beginPath();
            g.arc(cx, cy, radius, 0, tau);
            g.clip();
            filmstrip(t);
            g.fillStyle = grad(g.createRadialGradient(cx, cy, radius * .43, cx, cy, radius),
                '#ff5a4900', '#ff5a4933', '#ff9d6ac4');
            g.fillRect(0, 0, W, H);
            g.restore();
        } else if (t >= 1.43 && t < 9.89) {
            filmstrip(t);
        }
        if (t >= 9.52) title(t);
        burst(t - 1.31, '#ffac6a');
        for (const s of shots) burst(t - s.time - .23, s.color, true);
        burst(t - 9.57, coral, true);
    }
    window.frame = t => {
        const fast = [1.4, 2.25, 3.67, 4.57, 5.99, 6.89, 8.71, 9.12, 10.28]
            .some(peak => abs(t - peak) < .32);
        const samples = !fast ? 1 : (t < 1.5 || t > 8.25 && t < 9.2) ? 5 : 3;
        for (let i = 0; i < samples; i++) {
            draw(t + ((i + .5) / samples - .5) * .76 / fps);
            film.globalAlpha = 1 / (i + 1);
            film.drawImage(g.canvas, 0, 0, W, H);
        }
        return film.canvas.toDataURL();
    };
}
