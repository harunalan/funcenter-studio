let node_worker_threads = require("node:worker_threads");
let node_zlib = require("node:zlib");
// src/main/pdf/pdfObjects.ts
/**
* Minimal, bağımlılıksız PDF nesne okuyucu (D-023). Yalnız OKUR; hiçbir gömülü içerik (JavaScript, form eylemi,
* ek dosya, bağlantı) yorumlanmaz veya çalıştırılmaz. Güvenilmeyen girdi: tüm döngüler ve açılan veri sınırlıdır.
*/
var PdfError = class extends Error {};
var Name = class {
	v;
	constructor(v) {
		this.v = v;
	}
};
var Ref = class {
	num;
	gen;
	constructor(num, gen) {
		this.num = num;
		this.gen = gen;
	}
};
var Op = class {
	v;
	constructor(v) {
		this.v = v;
	}
};
var isName = (v, n) => v instanceof Name && (n == null || v.v === n);
var isDict = (v) => !!v && typeof v === "object" && !(v instanceof Name) && !(v instanceof Ref) && !(v instanceof Op) && !Array.isArray(v) && !Buffer.isBuffer(v) && !("raw" in v);
var isStream = (v) => !!v && typeof v === "object" && "raw" in v && "dict" in v;
var WS = /* @__PURE__ */ new Set([
	0,
	9,
	10,
	12,
	13,
	32
]);
var DELIM = /* @__PURE__ */ new Set([
	40,
	41,
	60,
	62,
	91,
	93,
	123,
	125,
	47,
	37
]);
var DEFAULT_LIMITS = {
	maxStreamBytes: 64 * 1024 ** 2,
	maxTotalInflated: 512 * 1024 ** 2,
	maxObjects: 5e5,
	maxDepth: 64
};
/** PDF sözcük çözümleyici — hem dosya gövdesi hem içerik akışları için */
var Lexer = class {
	buf;
	limits;
	pos = 0;
	constructor(buf, limits = DEFAULT_LIMITS) {
		this.buf = buf;
		this.limits = limits;
	}
	skipWs() {
		const b = this.buf;
		while (this.pos < b.length) {
			const c = b[this.pos];
			if (WS.has(c)) this.pos++;
			else if (c === 37) while (this.pos < b.length && b[this.pos] !== 10 && b[this.pos] !== 13) this.pos++;
			else break;
		}
	}
	regular() {
		const b = this.buf;
		const s = this.pos;
		while (this.pos < b.length && !WS.has(b[this.pos]) && !DELIM.has(b[this.pos])) this.pos++;
		return b.toString("latin1", s, this.pos);
	}
	literal() {
		const b = this.buf;
		this.pos++;
		const out = [];
		let depth = 1;
		while (this.pos < b.length) {
			const c = b[this.pos++];
			if (c === 92) {
				const n = b[this.pos++];
				const map = {
					110: 10,
					114: 13,
					116: 9,
					98: 8,
					102: 12,
					40: 40,
					41: 41,
					92: 92
				};
				if (n in map) out.push(map[n]);
				else if (n === 13) {
					if (b[this.pos] === 10) this.pos++;
				} else if (n === 10) {} else if (n >= 48 && n <= 55) {
					let v = n - 48;
					for (let k = 0; k < 2 && b[this.pos] >= 48 && b[this.pos] <= 55; k++) v = v * 8 + (b[this.pos++] - 48);
					out.push(v & 255);
				} else out.push(n);
			} else if (c === 40) {
				depth++;
				out.push(c);
			} else if (c === 41) {
				if (--depth === 0) break;
				out.push(c);
			} else out.push(c);
			if (out.length > this.limits.maxStreamBytes) throw new PdfError("Metin dizesi çok uzun");
		}
		return Buffer.from(out);
	}
	hex() {
		const b = this.buf;
		this.pos++;
		let s = "";
		while (this.pos < b.length && b[this.pos] !== 62) {
			const c = b[this.pos++];
			if (!WS.has(c)) s += String.fromCharCode(c);
		}
		this.pos++;
		if (s.length % 2) s += "0";
		return Buffer.from(s.replace(/[^0-9a-fA-F]/g, "0"), "hex");
	}
	name() {
		this.pos++;
		return new Name(this.regular().replace(/#([0-9a-fA-F]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16))));
	}
	/** Bir değer okur; `ops`: içerik akışında işleçleri Op olarak döndür */
	value(depth = 0, ops = false) {
		if (depth > this.limits.maxDepth) throw new PdfError("PDF yapısı çok derin");
		this.skipWs();
		const b = this.buf;
		if (this.pos >= b.length) return void 0;
		const c = b[this.pos];
		if (c === 47) return this.name();
		if (c === 40) return this.literal();
		if (c === 60) {
			if (b[this.pos + 1] === 60) {
				this.pos += 2;
				const d = {};
				for (let n = 0; n < 1e5; n++) {
					this.skipWs();
					if (b[this.pos] === 62 && b[this.pos + 1] === 62) {
						this.pos += 2;
						return d;
					}
					const k = this.value(depth + 1, ops);
					if (k === void 0) return d;
					if (!(k instanceof Name)) continue;
					const v = this.value(depth + 1, ops);
					if (v === void 0) return d;
					d[k.v] = v;
				}
				return d;
			}
			return this.hex();
		}
		if (c === 91) {
			this.pos++;
			const a = [];
			for (let n = 0; n < 1e6; n++) {
				this.skipWs();
				if (this.pos >= b.length) break;
				if (b[this.pos] === 93) {
					this.pos++;
					break;
				}
				const v = this.value(depth + 1, ops);
				if (v === void 0) break;
				a.push(v);
			}
			return a;
		}
		if (c === 93 || c === 41 || c === 62 || c === 123 || c === 125) {
			this.pos++;
			return this.value(depth, ops);
		}
		const tok = this.regular();
		if (tok === "") {
			this.pos++;
			return this.value(depth, ops);
		}
		if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(tok)) {
			const n = Number(tok);
			if (!ops && /^\d+$/.test(tok)) {
				const save = this.pos;
				this.skipWs();
				const g = this.regular();
				if (/^\d+$/.test(g)) {
					this.skipWs();
					if (this.buf[this.pos] === 82 && (this.pos + 1 >= b.length || WS.has(b[this.pos + 1]) || DELIM.has(b[this.pos + 1]))) {
						this.pos++;
						return new Ref(n, Number(g));
					}
				}
				this.pos = save;
			}
			return n;
		}
		if (tok === "true") return true;
		if (tok === "false") return false;
		if (tok === "null") return null;
		return new Op(tok);
	}
};
/** Akış verisini çözer (FlateDecode, ASCIIHex). Desteklenmeyen filtre → null (ör. görüntüler) */
function decodeStream(s, budget, limits = DEFAULT_LIMITS) {
	const f = s.dict.Filter;
	const filters = Array.isArray(f) ? f : f == null ? [] : [f];
	let data = s.raw;
	for (const x of filters) {
		if (!(x instanceof Name)) return null;
		if (x.v === "FlateDecode" || x.v === "Fl") {
			const max = Math.min(limits.maxStreamBytes, budget.left);
			if (max <= 0) throw new PdfError("PDF açılmış veri sınırı aşıldı (zip bombası olabilir)");
			try {
				data = (0, node_zlib.inflateSync)(data, { maxOutputLength: max });
			} catch (e) {
				if (e.code === "ERR_BUFFER_TOO_LARGE" || /Cannot create a Buffer larger/i.test(e.message)) throw new PdfError("PDF akışı sınırdan büyük açılıyor (zip bombası olabilir)");
				try {
					data = (0, node_zlib.inflateSync)(data, {
						maxOutputLength: max,
						finishFlush: 2
					});
				} catch {
					return null;
				}
			}
			budget.left -= data.length;
		} else if (x.v === "ASCIIHexDecode" || x.v === "AHx") data = Buffer.from(data.toString("latin1").replace(/>.*$/s, "").replace(/[^0-9a-fA-F]/g, ""), "hex");
		else return null;
	}
	return data;
}
/** Belgedeki tüm nesneleri tarar (xref'e güvenmez; bozuk xref'e dayanıklı). Sonradan gelen tanım öncekini geçersiz kılar. */
var PdfDocument = class {
	buf;
	limits;
	objects = /* @__PURE__ */ new Map();
	budget;
	trailer = {};
	constructor(buf, limits = DEFAULT_LIMITS) {
		this.buf = buf;
		this.limits = limits;
		if (buf.toString("latin1", 0, 1024).indexOf("%PDF-") < 0) throw new PdfError("Dosya bir PDF değil");
		this.budget = { left: limits.maxTotalInflated };
		const text = buf.toString("latin1");
		if (/\/Encrypt\b/.test(text.slice(-4096)) || /\/Encrypt\s/.test(text)) {
			if (text.match(/trailer\s*<<[\s\S]*?\/Encrypt/) || /\/Type\s*\/XRef[\s\S]{0,400}\/Encrypt/.test(text)) throw new PdfError("Şifreli PDF desteklenmez");
		}
		const re = /(\d{1,10})\s+(\d{1,5})\s+obj\b/g;
		let m;
		let count = 0;
		while (m = re.exec(text)) {
			if (++count > limits.maxObjects) throw new PdfError("PDF çok fazla nesne içeriyor");
			const lx = new Lexer(buf, limits);
			lx.pos = m.index + m[0].length;
			let v;
			try {
				v = lx.value();
			} catch (e) {
				if (e instanceof PdfError && /derin/.test(e.message)) throw e;
				continue;
			}
			if (v === void 0) continue;
			if (isDict(v)) {
				lx.skipWs();
				if (text.startsWith("stream", lx.pos)) {
					let start = lx.pos + 6;
					if (buf[start] === 13) start++;
					if (buf[start] === 10) start++;
					const len = v.Length;
					let end = typeof len === "number" && len >= 0 && start + len <= buf.length && text.startsWith("endstream", skipWsIdx(buf, start + len)) ? start + len : text.indexOf("endstream", start);
					if (end < 0) end = buf.length;
					v = {
						dict: v,
						raw: buf.subarray(start, end)
					};
					re.lastIndex = end;
				}
				if (isDict(v) && isName(v.Type, "XRef")) Object.assign(this.trailer, v);
				if (isStream(v) && isName(v.dict.Type, "XRef")) Object.assign(this.trailer, v.dict);
			}
			this.objects.set(Number(m[1]), v);
		}
		for (const t of text.matchAll(/trailer\s*(<<)/g)) {
			const lx = new Lexer(buf, limits);
			lx.pos = t.index + t[0].length - 2;
			const d = lx.value();
			if (isDict(d)) Object.assign(this.trailer, d);
		}
		for (const [, v] of [...this.objects]) {
			if (!isStream(v) || !isName(v.dict.Type, "ObjStm")) continue;
			const data = decodeStream(v, this.budget, limits);
			if (!data) continue;
			const n = typeof v.dict.N === "number" ? v.dict.N : 0;
			const first = typeof v.dict.First === "number" ? v.dict.First : 0;
			const lx = new Lexer(data, limits);
			const pairs = [];
			for (let i = 0; i < n && i < 1e5; i++) {
				const num = lx.value();
				const off = lx.value();
				if (typeof num !== "number" || typeof off !== "number") break;
				pairs.push([num, off]);
			}
			for (const [num, off] of pairs) {
				if (this.objects.has(num) && !isStream(this.objects.get(num))) continue;
				const ol = new Lexer(data, limits);
				ol.pos = first + off;
				try {
					const ov = ol.value();
					if (ov !== void 0 && !this.objects.has(num)) this.objects.set(num, ov);
				} catch {}
			}
		}
	}
	get(v, depth = 0) {
		if (v instanceof Ref) {
			if (depth > 32) return void 0;
			return this.get(this.objects.get(v.num), depth + 1);
		}
		return v;
	}
	dict(v) {
		const r = this.get(v);
		if (isStream(r)) return r.dict;
		return isDict(r) ? r : null;
	}
	stream(v) {
		const r = this.get(v);
		return isStream(r) ? r : null;
	}
	decode(v) {
		const s = this.stream(v);
		return s ? decodeStream(s, this.budget, this.limits) : null;
	}
	/** Sayfalar (kalıtılan Resources/MediaBox/Rotate ile) */
	pages() {
		let root = this.dict(this.trailer.Root);
		if (!root) for (const v of this.objects.values()) {
			const d = isStream(v) ? v.dict : isDict(v) ? v : null;
			if (d && isName(d.Type, "Catalog")) {
				root = d;
				break;
			}
		}
		const out = [];
		const seen = /* @__PURE__ */ new Set();
		const walk = (node, inh, depth) => {
			if (!node || depth > 64 || seen.has(node) || out.length > 5e3) return;
			seen.add(node);
			const resources = this.dict(node.Resources) ?? inh.resources;
			const mb = this.get(node.MediaBox);
			const mediaBox = Array.isArray(mb) && mb.length === 4 && mb.every((x) => typeof this.get(x) === "number") ? mb.map((x) => this.get(x)) : inh.mediaBox;
			const rot = this.get(node.Rotate);
			const rotate = typeof rot === "number" ? rot : inh.rotate;
			const kids = this.get(node.Kids);
			if (isName(node.Type, "Page") || !Array.isArray(kids)) {
				if (isName(node.Type, "Page") || node.Contents) out.push({
					dict: node,
					resources,
					mediaBox,
					rotate
				});
				return;
			}
			for (const k of kids) walk(this.dict(k), {
				resources,
				mediaBox,
				rotate
			}, depth + 1);
		};
		walk(this.dict(root?.Pages), {
			resources: {},
			mediaBox: [
				0,
				0,
				595,
				842
			],
			rotate: 0
		}, 0);
		return out;
	}
};
function skipWsIdx(buf, i) {
	while (i < buf.length && WS.has(buf[i])) i++;
	return i;
}
// src/main/pdf/pdfText.ts
/**
* PDF içerik akışından konumlu metin, (isteğe bağlı) vektör çizgileri ve görsel yerleşimlerini çıkarır. Yalnız okuma;
* JavaScript, formlar ve ekler yok sayılır. Görsel baytları ayrıca pdfImages ile (doğrulanarak) alınır.
*/
var mul = (a, b) => [
	a[0] * b[0] + a[1] * b[2],
	a[0] * b[1] + a[1] * b[3],
	a[2] * b[0] + a[3] * b[2],
	a[2] * b[1] + a[3] * b[3],
	a[4] * b[0] + a[5] * b[2] + b[4],
	a[4] * b[1] + a[5] * b[3] + b[5]
];
var ID = [
	1,
	0,
	0,
	1,
	0,
	0
];
var CP1252 = {
	128: 8364,
	130: 8218,
	131: 402,
	132: 8222,
	133: 8230,
	134: 8224,
	135: 8225,
	136: 710,
	137: 8240,
	138: 352,
	139: 8249,
	140: 338,
	142: 381,
	145: 8216,
	146: 8217,
	147: 8220,
	148: 8221,
	149: 8226,
	150: 8211,
	151: 8212,
	152: 732,
	153: 8482,
	154: 353,
	155: 8250,
	156: 339,
	158: 382,
	159: 376
};
var GLYPH = {
	space: " ",
	Idotaccent: "İ",
	dotlessi: "ı",
	Gbreve: "Ğ",
	gbreve: "ğ",
	Scedilla: "Ş",
	scedilla: "ş",
	Ccedilla: "Ç",
	ccedilla: "ç",
	Odieresis: "Ö",
	odieresis: "ö",
	Udieresis: "Ü",
	udieresis: "ü",
	bullet: "•",
	endash: "–",
	emdash: "—",
	quoteright: "’",
	quoteleft: "‘",
	Euro: "€",
	multiply: "×",
	degree: "°"
};
/** ToUnicode CMap: bfchar / bfrange */
function parseCMap(data) {
	const s = data.toString("latin1");
	const map = /* @__PURE__ */ new Map();
	const u16 = (hex) => {
		const b = Buffer.from(hex.length % 4 ? hex.padStart(Math.ceil(hex.length / 4) * 4, "0") : hex, "hex");
		let out = "";
		for (let i = 0; i + 1 < b.length; i += 2) out += String.fromCharCode(b.readUInt16BE(i));
		return out;
	};
	let twoByte = false;
	for (const r of s.matchAll(/begincodespacerange([\s\S]*?)endcodespacerange/g)) for (const p of r[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) if (p[1].length >= 4) twoByte = true;
	let n = 0;
	for (const blk of s.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const p of blk[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) {
		if (p[1].length >= 4) twoByte = true;
		map.set(parseInt(p[1], 16), u16(p[2]));
		if (++n > 2e5) break;
	}
	for (const blk of s.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) for (const p of blk[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<([0-9a-fA-F]*)>|\[([^\]]*)\])/g)) {
		const a = parseInt(p[1], 16);
		const b = parseInt(p[2], 16);
		if (p[1].length >= 4) twoByte = true;
		if (b < a || b - a > 65535) continue;
		if (p[4] != null) {
			const base = u16(p[4]);
			const last = base.charCodeAt(base.length - 1);
			for (let c = a; c <= b; c++) map.set(c, base.slice(0, -1) + String.fromCharCode(last + (c - a)));
		} else if (p[5] != null) [...p[5].matchAll(/<([0-9a-fA-F]*)>/g)].map((x) => u16(x[1])).forEach((v, i) => map.set(a + i, v));
		if ((n += b - a + 1) > 2e5) break;
	}
	return {
		map,
		twoByte
	};
}
function loadFont(doc, fd) {
	const fallback = {
		twoByte: false,
		toUnicode: null,
		width: () => 500,
		differences: null
	};
	if (!fd) return fallback;
	const tu = doc.decode(fd.ToUnicode);
	const cmap = tu ? parseCMap(tu) : null;
	if (isName(fd.Subtype, "Type0")) {
		const kids = doc.get(fd.DescendantFonts);
		const desc = Array.isArray(kids) ? doc.dict(kids[0]) : null;
		const dw = typeof doc.get(desc?.DW) === "number" ? doc.get(desc?.DW) : 1e3;
		const widths = /* @__PURE__ */ new Map();
		const w = doc.get(desc?.W);
		if (Array.isArray(w)) for (let i = 0; i < w.length && i < 2e5;) {
			const a = doc.get(w[i]);
			const b = doc.get(w[i + 1]);
			if (typeof a !== "number") break;
			if (Array.isArray(b)) {
				b.forEach((x, k) => {
					const v = doc.get(x);
					if (typeof v === "number") widths.set(a + k, v);
				});
				i += 2;
			} else {
				const v = doc.get(w[i + 2]);
				if (typeof b === "number" && typeof v === "number" && b >= a && b - a < 65536) for (let c = a; c <= b; c++) widths.set(c, v);
				i += 3;
			}
		}
		return {
			twoByte: true,
			toUnicode: cmap?.map ?? null,
			width: (c) => widths.get(c) ?? dw,
			differences: null
		};
	}
	const first = typeof doc.get(fd.FirstChar) === "number" ? doc.get(fd.FirstChar) : 0;
	const ws = doc.get(fd.Widths);
	const arr = Array.isArray(ws) ? ws.map((x) => doc.get(x)) : [];
	let differences = null;
	const enc = doc.dict(fd.Encoding);
	const diff = enc ? doc.get(enc.Differences) : null;
	if (Array.isArray(diff)) {
		differences = /* @__PURE__ */ new Map();
		let code = 0;
		for (const x of diff) {
			const v = doc.get(x);
			if (typeof v === "number") code = v;
			else if (v instanceof Name) differences.set(code++, v.v);
		}
	}
	return {
		twoByte: cmap?.twoByte ?? false,
		toUnicode: cmap?.map ?? null,
		width: (c) => {
			const v = arr[c - first];
			return typeof v === "number" ? v : 500;
		},
		differences
	};
}
function decodeText(font, bytes) {
	const codes = [];
	const text = [];
	const step = font.twoByte ? 2 : 1;
	for (let i = 0; i + step - 1 < bytes.length; i += step) {
		const code = step === 2 ? bytes.readUInt16BE(i) : bytes[i];
		codes.push(code);
		let t = font.toUnicode?.get(code);
		if (t == null) {
			const g = font.differences?.get(code);
			if (g) t = GLYPH[g] ?? (g.length === 1 ? g : /^uni[0-9A-F]{4}$/.test(g) ? String.fromCharCode(parseInt(g.slice(3), 16)) : "");
			else if (step === 1) t = String.fromCharCode(CP1252[code] ?? code);
			else t = "";
		}
		text.push(t.replace(/[\u0000-\u001f]/g, code === 9 ? " " : ""));
	}
	return {
		codes,
		text
	};
}
/** Sayfa içeriğini yorumlar. `vectors`: çizgi parçalarını da topla (plan çizimi) */
function pageContent(doc, page, opts = {}) {
	const [x0, y0, x1, y1] = page.mediaBox;
	const width = Math.abs(x1 - x0);
	const height = Math.abs(y1 - y0);
	const items = [];
	const segments = [];
	let imageCount = 0;
	const images = [];
	let ops = 0;
	const maxOps = opts.maxOps ?? 2e6;
	const fontCache = /* @__PURE__ */ new Map();
	const toTop = (x, y) => ({
		x: x - x0,
		y: y1 - y
	});
	const run = (data, resources, base, depth) => {
		if (depth > 8) return;
		const fonts = doc.dict(resources.Font) ?? {};
		const xobj = doc.dict(resources.XObject) ?? {};
		const lx = new Lexer(data);
		const stack = [];
		let gs = { ctm: base };
		let tm = ID;
		let tlm = ID;
		let font = null;
		let fs = 1;
		let tc = 0;
		let tw = 0;
		let th = 1;
		let tl = 0;
		let rise = 0;
		let operands = [];
		let path = [];
		let cur = null;
		let startPt = null;
		const pt = (x, y) => {
			const c = gs.ctm;
			return toTop(x * c[0] + y * c[2] + c[4], x * c[1] + y * c[3] + c[5]);
		};
		const line = (a, b) => {
			if (!opts.vectors || segments.length > 4e5) return;
			const p = pt(a[0], a[1]);
			const q = pt(b[0], b[1]);
			path.push(p.x, p.y, q.x, q.y);
		};
		const show = (bytes) => {
			if (!font) return;
			const { codes, text } = decodeText(font, bytes);
			const trm0 = mul(mul([
				fs * th,
				0,
				0,
				fs,
				0,
				rise
			], tm), gs.ctm);
			const start = toTop(trm0[4], trm0[5]);
			let str = "";
			for (let i = 0; i < codes.length; i++) {
				const w0 = font.width(codes[i]) / 1e3;
				const isSpace = !font.twoByte && codes[i] === 32;
				str += text[i];
				tm = mul([
					1,
					0,
					0,
					1,
					(w0 * fs + tc + (isSpace ? tw : 0)) * th,
					0
				], tm);
			}
			const trm1 = mul(mul([
				fs * th,
				0,
				0,
				fs,
				0,
				rise
			], tm), gs.ctm);
			const end = toTop(trm1[4], trm1[5]);
			const size = Math.hypot(trm0[2], trm0[3]);
			const rotated = Math.abs(trm0[1]) > Math.abs(trm0[0]) * .1;
			if (str.trim() !== "" && items.length < 3e5) items.push({
				str,
				x: start.x,
				y: start.y,
				x2: end.x,
				size,
				rotated,
				angle: Math.atan2(trm0[1], trm0[0]) * 180 / Math.PI
			});
		};
		const num = (i) => {
			const v = operands[i];
			return typeof v === "number" ? v : 0;
		};
		for (;;) {
			if (++ops > maxOps) throw new PdfError("Sayfa içeriği çok karmaşık (işlem sınırı)");
			const v = lx.value(0, true);
			if (v === void 0) break;
			if (!(v instanceof Op)) {
				if (operands.length < 1e4) operands.push(v);
				continue;
			}
			switch (v.v) {
				case "q":
					if (stack.length < 256) stack.push({ ctm: gs.ctm });
					break;
				case "Q":
					gs = stack.pop() ?? gs;
					break;
				case "cm":
					gs = { ctm: mul([
						num(0),
						num(1),
						num(2),
						num(3),
						num(4),
						num(5)
					], gs.ctm) };
					break;
				case "BT":
					tm = ID;
					tlm = ID;
					break;
				case "Tf": {
					const n = operands[0];
					fs = num(1);
					if (n instanceof Name) {
						const ref = fonts[n.v];
						if (ref !== void 0) {
							if (!fontCache.has(ref)) fontCache.set(ref, loadFont(doc, doc.dict(ref)));
							font = fontCache.get(ref);
						}
					}
					break;
				}
				case "Tc":
					tc = num(0);
					break;
				case "Tw":
					tw = num(0);
					break;
				case "Tz":
					th = num(0) / 100;
					break;
				case "TL":
					tl = num(0);
					break;
				case "Ts":
					rise = num(0);
					break;
				case "Td":
					tlm = mul([
						1,
						0,
						0,
						1,
						num(0),
						num(1)
					], tlm);
					tm = tlm;
					break;
				case "TD":
					tl = -num(1);
					tlm = mul([
						1,
						0,
						0,
						1,
						num(0),
						num(1)
					], tlm);
					tm = tlm;
					break;
				case "Tm":
					tlm = [
						num(0),
						num(1),
						num(2),
						num(3),
						num(4),
						num(5)
					];
					tm = tlm;
					break;
				case "T*":
					tlm = mul([
						1,
						0,
						0,
						1,
						0,
						-tl
					], tlm);
					tm = tlm;
					break;
				case "Tj":
					if (Buffer.isBuffer(operands[0])) show(operands[0]);
					break;
				case "'":
					tlm = mul([
						1,
						0,
						0,
						1,
						0,
						-tl
					], tlm);
					tm = tlm;
					if (Buffer.isBuffer(operands[0])) show(operands[0]);
					break;
				case "\"":
					tw = num(0);
					tc = num(1);
					tlm = mul([
						1,
						0,
						0,
						1,
						0,
						-tl
					], tlm);
					tm = tlm;
					if (Buffer.isBuffer(operands[2])) show(operands[2]);
					break;
				case "TJ": {
					const arr = operands[0];
					if (Array.isArray(arr)) {
						for (const el of arr) if (Buffer.isBuffer(el)) show(el);
						else if (typeof el === "number") tm = mul([
							1,
							0,
							0,
							1,
							-el / 1e3 * fs * th,
							0
						], tm);
					}
					break;
				}
				case "Do": {
					const n = operands[0];
					if (n instanceof Name) {
						const x = doc.stream(xobj[n.v]);
						if (x && isName(x.dict.Subtype, "Form")) {
							const data = doc.decode(xobj[n.v]);
							const mtx = doc.get(x.dict.Matrix);
							const fm = Array.isArray(mtx) && mtx.length === 6 ? mtx.map((t) => typeof doc.get(t) === "number" ? doc.get(t) : 0) : ID;
							if (data) run(data, doc.dict(x.dict.Resources) ?? resources, mul(fm, gs.ctm), depth + 1);
						} else if (x && isName(x.dict.Subtype, "Image")) {
							imageCount++;
							const cs = [
								pt(0, 0),
								pt(1, 0),
								pt(0, 1),
								pt(1, 1)
							];
							const xs = cs.map((c) => c.x);
							const ys = cs.map((c) => c.y);
							const r = xobj[n.v];
							if (images.length < 5e3) images.push({
								key: r instanceof Ref ? String(r.num) : `i${images.length}`,
								ref: r,
								x: Math.min(...xs),
								y: Math.min(...ys),
								w: Math.max(...xs) - Math.min(...xs),
								h: Math.max(...ys) - Math.min(...ys)
							});
						}
					}
					break;
				}
				case "BI": {
					const b = lx.buf;
					const idIdx = b.indexOf("ID", lx.pos, "latin1");
					if (idIdx < 0) return;
					let i = idIdx + 3;
					for (; i < b.length - 2; i++) if (b[i] === 69 && b[i + 1] === 73 && (i + 2 >= b.length || [
						0,
						9,
						10,
						12,
						13,
						32
					].includes(b[i + 2]))) break;
					lx.pos = i + 2;
					imageCount++;
					break;
				}
				case "m":
					cur = [num(0), num(1)];
					startPt = cur;
					break;
				case "l":
					if (cur) line(cur, [num(0), num(1)]);
					cur = [num(0), num(1)];
					break;
				case "c":
					if (cur) line(cur, [num(4), num(5)]);
					cur = [num(4), num(5)];
					break;
				case "v":
				case "y":
					if (cur) line(cur, [num(2), num(3)]);
					cur = [num(2), num(3)];
					break;
				case "h":
					if (cur && startPt) line(cur, startPt);
					cur = startPt;
					break;
				case "re": {
					const [x, y, w, h] = [
						num(0),
						num(1),
						num(2),
						num(3)
					];
					line([x, y], [x + w, y]);
					line([x + w, y], [x + w, y + h]);
					line([x + w, y + h], [x, y + h]);
					line([x, y + h], [x, y]);
					cur = [x, y];
					startPt = cur;
					break;
				}
				case "S":
				case "s":
				case "B":
				case "B*":
				case "b":
				case "b*":
					for (let i = 0; i + 3 < path.length; i += 4) segments.push(path.slice(i, i + 4));
					path = [];
					break;
				case "f":
				case "F":
				case "f*":
				case "n": path = [];
			}
			operands = [];
		}
	};
	const contents = doc.get(page.dict.Contents);
	const parts = Array.isArray(contents) ? contents : [contents];
	const bufs = [];
	for (const p of parts) {
		const d = doc.decode(p);
		if (d) bufs.push(d, Buffer.from("\n"));
	}
	run(Buffer.concat(bufs), page.resources, ID, 0);
	return {
		width,
		height,
		items,
		segments,
		imageCount,
		images
	};
}
// src/main/pdf/pdfImages.ts
/**
* PDF görsel nesnelerinden güvenli görsel baytları (D-028). Worker içinde çalışır; güvenilmeyen veri:
*  - DCTDecode (JPEG): baytlar olduğu gibi alınır — SOI imzası, boyut ve başlıktaki ölçü doğrulanır; CMYK atlanır.
*  - FlateDecode / filtresiz, 8 bit RGB veya gri (+ isteğe bağlı 8 bit gri SMask): ham pikseller kendi PNG kodlayıcımızla
*    PNG'ye çevrilir (yabancı biçim çözülmez). Diğer biçimler (CMYK, indeksli, 1 bit, JPX, tahminli) atlanır → null.
*/
var MAX_IMAGE_BYTES = 8 * 1024 ** 2;
var CRC = (() => {
	const t = /* @__PURE__ */ new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ c >>> 1 : c >>> 1;
		t[n] = c >>> 0;
	}
	return t;
})();
function crc32(buf) {
	let c = 0xffffffff;
	for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ c >>> 8;
	return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
	const len = Buffer.alloc(4);
	len.writeUInt32BE(data.length);
	const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(td));
	return Buffer.concat([
		len,
		td,
		crc
	]);
}
/** channels: 1 gri, 2 gri+alfa, 3 RGB, 4 RGBA — 8 bit */
function encodePng(pixels, width, height, channels) {
	const colorType = {
		1: 0,
		2: 4,
		3: 2,
		4: 6
	}[channels];
	const stride = width * channels;
	const raw = Buffer.alloc((stride + 1) * height);
	for (let y = 0; y < height; y++) {
		raw[y * (stride + 1)] = 0;
		pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
	}
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(width, 0);
	ihdr.writeUInt32BE(height, 4);
	ihdr[8] = 8;
	ihdr[9] = colorType;
	ihdr[10] = 0;
	ihdr[11] = 0;
	ihdr[12] = 0;
	return Buffer.concat([
		Buffer.from([
			137,
			80,
			78,
			71,
			13,
			10,
			26,
			10
		]),
		chunk("IHDR", ihdr),
		chunk("IDAT", (0, node_zlib.deflateSync)(raw, { level: 6 })),
		chunk("IEND", Buffer.alloc(0))
	]);
}
/** JPEG SOFn başlığından ölçü ve bileşen sayısı; tanınmazsa null */
function jpegInfo(b) {
	if (b.length < 4 || b[0] !== 255 || b[1] !== 216) return null;
	let i = 2;
	while (i + 9 < b.length) {
		if (b[i] !== 255) {
			i++;
			continue;
		}
		const m = b[i + 1];
		if (m === 216 || m === 1 || m >= 208 && m <= 215 || m === 255) {
			i += m === 255 ? 1 : 2;
			continue;
		}
		const len = b.readUInt16BE(i + 2);
		if (m >= 192 && m <= 207 && m !== 196 && m !== 200 && m !== 204) return {
			height: b.readUInt16BE(i + 5),
			width: b.readUInt16BE(i + 7),
			components: b[i + 9]
		};
		if (len < 2) return null;
		i += 2 + len;
	}
	return null;
}
var filtersOf = (doc, v) => {
	const f = doc.get(v);
	return (Array.isArray(f) ? f.map((x) => doc.get(x)) : f == null ? [] : [f]).map((x) => x instanceof Name ? x.v : "?");
};
var intOf = (doc, v) => {
	const n = doc.get(v);
	return typeof n === "number" && Number.isInteger(n) ? n : null;
};
function imageBytes(doc, ref) {
	const s = doc.stream(ref);
	if (!s || !isName(doc.get(s.dict.Subtype), "Image")) return null;
	const w = intOf(doc, s.dict.Width);
	const h = intOf(doc, s.dict.Height);
	if (!w || !h || w < 8 || h < 8 || w > 6e3 || h > 6e3 || w * h > 24e6) return null;
	const filters = filtersOf(doc, s.dict.Filter);
	const cs = doc.get(s.dict.ColorSpace);
	const csName = cs instanceof Name ? cs.v : null;
	if (filters.length === 1 && (filters[0] === "DCTDecode" || filters[0] === "DCT")) {
		const data = s.raw;
		if (data.length > MAX_IMAGE_BYTES) return null;
		const info = jpegInfo(data);
		if (!info || info.width !== w || info.height !== h || info.components === 4 || csName === "DeviceCMYK") return null;
		return {
			mime: "image/jpeg",
			data: Buffer.from(data),
			widthPx: w,
			heightPx: h
		};
	}
	if (!(filters.length === 0 || filters.length === 1 && (filters[0] === "FlateDecode" || filters[0] === "Fl"))) return null;
	if (s.dict.DecodeParms != null || s.dict.Decode != null) return null;
	if (intOf(doc, s.dict.BitsPerComponent) !== 8) return null;
	const channels = csName === "DeviceRGB" ? 3 : csName === "DeviceGray" ? 1 : 0;
	if (!channels) return null;
	const px = doc.decode(ref);
	if (!px || px.length < w * h * channels) return null;
	let out = px.subarray(0, w * h * channels);
	let ch = channels;
	const sm = doc.stream(s.dict.SMask);
	if (sm && intOf(doc, sm.dict.Width) === w && intOf(doc, sm.dict.Height) === h && intOf(doc, sm.dict.BitsPerComponent) === 8 && filtersOf(doc, sm.dict.Filter).every((x) => x === "FlateDecode" || x === "Fl") && sm.dict.DecodeParms == null) {
		const a = doc.decode(s.dict.SMask);
		if (a && a.length >= w * h) {
			const merged = Buffer.alloc(w * h * (channels + 1));
			for (let i = 0; i < w * h; i++) {
				for (let k = 0; k < channels; k++) merged[i * (channels + 1) + k] = out[i * channels + k];
				merged[i * (channels + 1) + channels] = a[i];
			}
			out = merged;
			ch = channels === 3 ? 4 : 2;
		}
	}
	return {
		mime: "image/png",
		data: encodePng(out, w, h, ch),
		widthPx: w,
		heightPx: h
	};
}
// src/main/pdf/pdfTable.ts
/** Aynı satırdaki parçaları birleştirir: küçük boşluk → bitişik, orta → boşluk, büyük → yeni hücre */
function buildLines(items) {
	const flat = items.filter((i) => !i.rotated && i.size > .5).sort((a, b) => a.y - b.y || a.x - b.x);
	const lines = [];
	for (const it of flat) {
		const tol = Math.max(1.5, it.size * .45);
		let ln = null;
		for (let k = lines.length - 1; k >= 0 && k >= lines.length - 6; k--) if (Math.abs(lines[k].y - it.y) <= tol) {
			ln = lines[k];
			break;
		}
		if (ln) ln.items.push(it);
		else lines.push({
			y: it.y,
			size: it.size,
			items: [it]
		});
	}
	return lines.map((ln) => {
		const sorted = ln.items.sort((a, b) => a.x - b.x);
		const cells = [];
		for (const it of sorted) {
			const last = cells[cells.length - 1];
			const gap = last ? it.x - last.x2 : 1e400;
			const em = Math.max(it.size, last?.size ?? 0);
			if (last && gap < em * .12) {
				last.text += it.str;
				last.x2 = Math.max(last.x2, it.x2);
			} else if (last && gap < em * .9) {
				last.text += ` ${it.str}`;
				last.x2 = Math.max(last.x2, it.x2);
			} else cells.push({
				text: it.str,
				x: it.x,
				x2: it.x2,
				y: it.y,
				size: it.size
			});
		}
		for (const c of cells) c.text = c.text.replace(/\s+/g, " ").trim();
		return {
			y: ln.y,
			cells: cells.filter((c) => c.text !== "")
		};
	}).filter((l) => l.cells.length > 0);
}
var PRICE_RE = /(?:[$€£¥￥]|USD|EUR|RMB|CNY)\s*\d/i;
/** Satırda fiyat var mı (ürün satırı ile devam satırını ayırmak için) */
var hasPrice = (l) => l.cells.some((c) => PRICE_RE.test(c.text));
/** Ürün kaydının "çapa" satırı: fiyat içerir ya da sıra numarasıyla başlar (en az 3 hücre) */
function isAnchor(l) {
	if (l.cells.some((c) => PRICE_RE.test(c.text))) return true;
	return l.cells.length >= 3 && /^\d{1,4}\b/.test(l.cells[0].text);
}
/**
* Bir ürünün bilgileri birden çok satıra yayılmışsa (ölçü üstte, fiyat ortada, güç altta), çapa satırının
* çevresindeki satırları o kayda katar. Çapaya uzak satırlar (başlık, dipnot) ayrı satır kalır.
*/
function groupRecords(lines) {
	const anchors = lines.map((l, i) => isAnchor(l) ? i : -1).filter((i) => i >= 0);
	if (anchors.length === 0) return lines;
	const ys = anchors.map((i) => lines[i].y);
	const gaps = ys.slice(1).map((y, i) => y - ys[i]).filter((g) => g > 0).sort((a, b) => a - b);
	const median = gaps[Math.floor(gaps.length / 2)] ?? 40;
	const reach = Math.max(12, median * .62);
	const merged = new Map(anchors.map((i) => [i, {
		y: lines[i].y,
		cells: [...lines[i].cells]
	}]));
	const out = anchors.map((i) => ({
		y: lines[i].y,
		line: merged.get(i)
	}));
	lines.forEach((l, i) => {
		if (merged.has(i)) return;
		let best = -1;
		let bd = 1e400;
		for (const a of anchors) {
			const d = Math.abs(lines[a].y - l.y);
			if (d < bd) {
				bd = d;
				best = a;
			}
		}
		if (best >= 0 && bd <= reach) merged.get(best).cells.push(...l.cells);
		else out.push({
			y: l.y,
			line: l
		});
	});
	return out.sort((a, b) => a.y - b.y).map((o) => o.line);
}
/**
* Sütun sınırlarını, çok hücreli satırların hücre başlangıçlarından kümeleyerek bulur ve her satırı
* aynı sütun dizisine yerleştirir. Tek hücreli satırlar (başlık, not) ilk sütuna düşer.
* Aynı sütuna düşen birden fazla hücre (çok satırlı kayıt) yukarıdan aşağıya birleştirilir.
*/
function toRows(lines) {
	const starts = [];
	for (const l of lines) if (l.cells.length >= 2) for (const c of l.cells) starts.push(c.x);
	starts.sort((a, b) => a - b);
	const cols = [];
	for (const x of starts) {
		const c = cols[cols.length - 1];
		if (c && x - c.x / c.n <= 12) {
			c.x += x;
			c.n += 1;
		} else cols.push({
			x,
			n: 1
		});
	}
	const centers = cols.filter((c) => c.n >= 2).map((c) => c.x / c.n);
	if (centers.length === 0) return lines.map((l) => [l.cells.map((c) => c.text).join(" ")]);
	return lines.map((l) => {
		const row = new Array(centers.length).fill(null);
		for (const c of [...l.cells].sort((a, b) => a.y - b.y || a.x - b.x)) {
			const mid = Math.min((c.x + c.x2) / 2, c.x + 40);
			let best = 0;
			for (let i = 0; i < centers.length; i++) if (mid >= centers[i] - 14) best = i;
			row[best] = row[best] == null ? c.text : `${row[best]} ${c.text}`;
		}
		return row;
	});
}
// src/main/pdf/pdfExtract.ts
/**
* PDF → tablo satırları ve plan çizimi (saf; worker içinde çalıştırılır).
*/
/** Toplam görsel baytı sınırı (bellek): aşılırsa kalan satırlar görselsiz kalır */
var MAX_TOTAL_IMAGE_BYTES = 120 * 1024 ** 2;
/**
* Görsel → satır eşlemesi (saf, test edilir). Logo/arka plan elenir: 3+ sayfada (veya sayfaların yarısından çoğunda) tekrar eden,
* çok küçük (< 20 pt), çok geniş/uzun (oran > 5), sayfanın %60'ından yüksek veya %70'inden geniş görseller.
* Kayıt (≥ 2 hücreli satır) ile dikey çakışması en büyük olana bağlanır; iki kayda benzer ölçüde değiyorsa belirsiz → bağlanmaz.
* Bir kayda birden çok görsel düşerse en büyüğü alınır. Döner: satır indeksi → görsel.
*/
function matchImagesToLines(lines, images, page, logoKeys) {
	const spans = lines.map((l) => {
		if (l.cells.length < 2) return null;
		return {
			top: Math.min(...l.cells.map((c) => c.y - c.size * .9)),
			bottom: Math.max(...l.cells.map((c) => c.y + c.size * .3))
		};
	});
	const out = /* @__PURE__ */ new Map();
	for (const im of images) {
		if (logoKeys.has(im.key)) continue;
		if (im.w < 20 || im.h < 20 || im.w / im.h > 5 || im.h / im.w > 5 || im.h > page.height * .6 || im.w > page.width * .7) continue;
		const scored = spans.map((sp, i) => sp ? {
			i,
			ov: Math.max(0, Math.min(sp.bottom, im.y + im.h) - Math.max(sp.top, im.y))
		} : null).filter((x) => !!x && x.ov > 0).sort((a, b) => b.ov - a.ov);
		let best = scored[0];
		if (!best) continue;
		const second = scored[1];
		if (second && second.ov >= best.ov * .6) {
			const pb = hasPrice(lines[best.i]);
			const ps = hasPrice(lines[second.i]);
			if (pb === ps) continue;
			if (ps) best = second;
		}
		const prev = out.get(best.i);
		if (!prev || prev.w * prev.h < im.w * im.h) out.set(best.i, im);
	}
	return out;
}
function extractTables(buf, maxPages = 300) {
	const doc = new PdfDocument(buf);
	const pages = doc.pages();
	if (pages.length === 0) throw new PdfError("PDF'de sayfa bulunamadı");
	if (pages.length > maxPages) throw new PdfError(`PDF çok uzun (en fazla ${maxPages} sayfa)`);
	const out = {
		pageCount: pages.length,
		pages: [],
		all: [],
		textlessPages: [],
		rowImages: []
	};
	const allLines = [];
	const perPage = [];
	pages.forEach((p, i) => {
		const c = pageContent(doc, p);
		if (c.items.reduce((a, it) => a + it.str.trim().length, 0) < 10) out.textlessPages.push(i + 1);
		const grouped = groupRecords(buildLines(c.items));
		out.pages.push(toRows(grouped));
		allLines.push(...grouped);
		perPage.push({
			grouped,
			images: c.images,
			width: c.width,
			height: c.height
		});
	});
	const pagesOf = /* @__PURE__ */ new Map();
	perPage.forEach((pg, i) => pg.images.forEach((im) => pagesOf.set(im.key, (pagesOf.get(im.key) ?? /* @__PURE__ */ new Set()).add(i))));
	const logoKeys = new Set([...pagesOf].filter(([, ps]) => ps.size >= 3 || pages.length >= 2 && ps.size > pages.length / 2).map(([k]) => k));
	const imgOf = /* @__PURE__ */ new Map();
	perPage.forEach((pg, i) => {
		for (const [li, im] of matchImagesToLines(pg.grouped, pg.images, pg, logoKeys)) imgOf.set(pg.grouped[li], {
			im,
			page: i + 1
		});
	});
	const cache = /* @__PURE__ */ new Map();
	let total = 0;
	out.all = toRows(allLines);
	out.rowImages = allLines.map((l) => {
		const m = imgOf.get(l);
		if (!m) return null;
		const k = `${m.page}:${m.im.key}`;
		if (!cache.has(k)) {
			let r = null;
			try {
				const b = total < MAX_TOTAL_IMAGE_BYTES ? imageBytes(doc, m.im.ref) : null;
				if (b) {
					total += b.data.length;
					r = {
						page: m.page,
						mime: b.mime,
						data: new Uint8Array(b.data),
						widthPx: b.widthPx,
						heightPx: b.heightPx
					};
				}
			} catch {
				r = null;
			}
			cache.set(k, r);
		}
		return cache.get(k) ?? null;
	});
	return out;
}
/** m² yazısının odasını bulurken yok sayılan kısa çizgiler (tarama, kolon işareti) ve anlaşma toleransları */
var AREA_MIN_SEG = 5;
var AREA_AGREE = .15;
var AREA_MIN_SAMPLES = 3;
var AREA_MIN_SHARE = .4;
/** Ölçü yazısı ölçeği ile m² ölçeği bu oranda farklıysa "uyumsuz" sayılır */
var AREA_CHECK_TOL = .2;
/** "2047,00 M2", "1.343,00 M2", "TERAS 92.73 M2", "24,20m2" → m² (bulunamazsa null) */
function parseAreaLabel(str) {
	const m = /(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?)\s*m(?:2|²)(?![a-z0-9])/i.exec(str);
	if (!m) return null;
	const raw = m[1];
	const v = /\.\d{3}(?:,|$)/.test(raw) ? Number(raw.replace(/\./g, "").replace(",", ".")) : Number(raw.replace(",", "."));
	return Number.isFinite(v) && v > 0 ? v : null;
}
/**
* D-037 ek · m² yazılarından ölçek: yazının ortasından dört yöne (yatay/dikey) en yakın duvar çizgisine kadar olan
* dikdörtgen odanın alanı sayılır; k = √(m² × 10⁶ / (en × boy)) mm/birim. Tek tek gürültülüdür (oda dikdörtgen
* olmayabilir, iç çizgiler ışını keser); yalnız örneklerin yeterli kısmı (±%15) aynı ölçeği veriyorsa öneri döner.
*/
function detectAreaScale(items, segments) {
	const segs = segments.filter((g) => Math.hypot(g[2] - g[0], g[3] - g[1]) >= AREA_MIN_SEG);
	const ks = [];
	for (const t of items) {
		const m2 = parseAreaLabel(t.str);
		if (m2 == null) continue;
		const a = (t.angle ?? (t.rotated ? 90 : 0)) * Math.PI / 180;
		const half = t.str.length * Math.max(t.size, .1) * .25;
		const cx = t.x + Math.cos(a) * half;
		const cy = t.y - Math.sin(a) * half;
		const ray = (dx, dy) => {
			let best = 1e400;
			for (const g of segs) {
				const [x1, y1, x2, y2] = g;
				let d;
				if (dx !== 0) {
					if (y1 === y2 || (y1 - cy) * (y2 - cy) > 0) continue;
					d = (x1 + (cy - y1) * (x2 - x1) / (y2 - y1) - cx) * dx;
				} else {
					if (x1 === x2 || (x1 - cx) * (x2 - cx) > 0) continue;
					d = (y1 + (cx - x1) * (y2 - y1) / (x2 - x1) - cy) * dy;
				}
				if (d > .01 && d < best) best = d;
			}
			return best;
		};
		const w = ray(1, 0) + ray(-1, 0);
		const h = ray(0, 1) + ray(0, -1);
		if (!Number.isFinite(w * h) || w * h <= 0) continue;
		ks.push(Math.sqrt(m2 * 1e6 / (w * h)));
	}
	if (ks.length < AREA_MIN_SAMPLES) return null;
	let best = [];
	for (const c of ks) {
		const g = ks.filter((k) => Math.abs(k / c - 1) <= AREA_AGREE);
		if (g.length > best.length) best = g;
	}
	if (best.length < AREA_MIN_SAMPLES || best.length / ks.length < AREA_MIN_SHARE) return null;
	const k = best.reduce((n, x) => n + x, 0) / best.length;
	return {
		mmPerUnit: Math.round(k * 1e4) / 1e4,
		samples: best.length,
		total: ks.length
	};
}
/** Ana alan (bina/salon) tespiti — kabul aralıkları ve duvar desteği */
var HALL_AREA_MIN = .75;
var HALL_AREA_MAX = 1.35;
/** Dikdörtgenin her kenarının en az bu kadarı duvar çizgisiyle örtülmeli (kapı/merdiven boşlukları için pay) */
var HALL_SIDE_COVER = .6;
/** Kenar adayı çizgiler: beklenen kenar uzunluğunun bu oranından uzun (kısa tarama/kolon çizgileri sayılmaz) */
var HALL_LINE_MIN = .25;
var HALL_MAX_LINES = 160;
var labelCenter = (t) => {
	const a = (t.angle ?? (t.rotated ? 90 : 0)) * Math.PI / 180;
	const half = t.str.length * Math.max(t.size, .1) * .25;
	return [t.x + Math.cos(a) * half, t.y - Math.sin(a) * half];
};
/**
* Kroki kâğıdı çoğu zaman binanın çevresini de (sokak, teras, otopark, çerçeve) içerir; oda kâğıdın tamamı olursa alan
* gerçeğin katları çıkar. PDF'te yazan toplam alan ("TOPLAM … M2") ve oda alan yazıları kullanılarak ana alan bulunur:
* duvar çizgileriyle desteklenen (her kenarın ≥%60'ı), alanı toplamın %75–135'i olan ve oda yazılarını içine alan
* dikdörtgenlerden, içindeki yazıların toplamı PDF toplamına en yakın olanı seçilir. Bulunamazsa null (kâğıt kullanılır).
* Lejant kutusundaki yazılar (toplamla aynı kutudakiler) oda sayılmaz.
*/
function detectPlanArea(items, segments, mmPerUnit) {
	if (!(mmPerUnit > 0)) return null;
	const totals = items.filter((t) => /toplam|total/i.test(t.str)).map((t) => ({
		t,
		v: parseAreaLabel(t.str)
	})).filter((x) => x.v != null);
	if (totals.length === 0) return null;
	const total = totals.reduce((a, b) => b.v > a.v ? b : a);
	const T = total.v;
	const u2m = mmPerUnit * mmPerUnit / 1e6;
	const side = Math.sqrt(T / u2m);
	const H = [];
	const V = [];
	for (const g of segments) {
		const [x1, y1, x2, y2] = g;
		const L = Math.hypot(x2 - x1, y2 - y1);
		if (L < side * .04) continue;
		if (Math.abs(y2 - y1) <= L * .01) H.push({
			c: (y1 + y2) / 2,
			a: Math.min(x1, x2),
			b: Math.max(x1, x2)
		});
		else if (Math.abs(x2 - x1) <= L * .01) V.push({
			c: (x1 + x2) / 2,
			a: Math.min(y1, y2),
			b: Math.max(y1, y2)
		});
	}
	const tol = Math.max(.6, side * .012);
	const cover = (lines, c, a, b) => {
		const iv = lines.filter((l) => Math.abs(l.c - c) <= tol && l.b > a && l.a < b).map((l) => [Math.max(a, l.a), Math.min(b, l.b)]).sort((p, q) => p[0] - q[0]);
		let sum = 0;
		let end = a;
		for (const [s, e] of iv) {
			if (e <= end) continue;
			sum += e - Math.max(s, end);
			end = e;
		}
		return b > a ? sum / (b - a) : 0;
	};
	const coords = (lines) => {
		const long = lines.filter((l) => l.b - l.a >= side * HALL_LINE_MIN).sort((p, q) => q.b - q.a - (p.b - p.a));
		const out = [];
		for (const l of long) {
			if (out.length >= HALL_MAX_LINES) break;
			if (!out.some((c) => Math.abs(c - l.c) <= tol)) out.push(l.c);
		}
		return out.sort((p, q) => p - q);
	};
	const xs = coords(V);
	const ys = coords(H);
	const [tcx, tcy] = labelCenter(total.t);
	const inLegend = (x, y) => {
		const crosses = (p, q) => [...H.map((l) => [
			l.a,
			l.c,
			l.b,
			l.c
		]), ...V.map((l) => [
			l.c,
			l.a,
			l.c,
			l.b
		])].some(([ax, ay, bx, by]) => {
			const d = (q[0] - p[0]) * (by - ay) - (q[1] - p[1]) * (bx - ax);
			if (d === 0) return false;
			const s = ((ax - p[0]) * (by - ay) - (ay - p[1]) * (bx - ax)) / d;
			const r = ((ax - p[0]) * (q[1] - p[1]) - (ay - p[1]) * (q[0] - p[0])) / d;
			return s > 0 && s < 1 && r >= 0 && r <= 1;
		});
		return Math.hypot(x - tcx, y - tcy) < side * .5 && !crosses([x, y], [tcx, tcy]);
	};
	const rooms = items.filter((t) => t !== total.t && !/toplam|total/i.test(t.str)).map((t) => ({
		v: parseAreaLabel(t.str),
		c: labelCenter(t)
	})).filter((r) => r.v != null && r.v < T && !inLegend(r.c[0], r.c[1]));
	if (rooms.length === 0) return null;
	let best = null;
	for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) {
		const w = xs[j] - xs[i];
		const hMin = T * HALL_AREA_MIN / u2m / w;
		const hMax = T * HALL_AREA_MAX / u2m / w;
		for (let k = 0; k < ys.length; k++) for (let l = k + 1; l < ys.length; l++) {
			const h = ys[l] - ys[k];
			if (h < hMin) continue;
			if (h > hMax) break;
			const [x1, x2, y1, y2] = [
				xs[i],
				xs[j],
				ys[k],
				ys[l]
			];
			const inside = rooms.filter((r) => r.c[0] > x1 && r.c[0] < x2 && r.c[1] > y1 && r.c[1] < y2);
			if (inside.length === 0) continue;
			const labelM2 = inside.reduce((n, r) => n + r.v, 0);
			const score = Math.abs(labelM2 / T - 1) + Math.abs(w * h * u2m / T - 1) * .25;
			if (best && score >= best.score) continue;
			if (cover(H, y1, x1, x2) < HALL_SIDE_COVER || cover(H, y2, x1, x2) < HALL_SIDE_COVER || cover(V, x1, y1, y2) < HALL_SIDE_COVER || cover(V, x2, y1, y2) < HALL_SIDE_COVER) continue;
			best = {
				x1,
				y1,
				x2,
				y2,
				statedM2: T,
				drawnM2: Math.round(w * h * u2m),
				labelM2: Math.round(labelM2 * 100) / 100,
				labels: inside.length,
				score
			};
		}
	}
	if (!best || Math.abs(best.labelM2 / T - 1) > .25) return null;
	const { score: _s, ...hint } = best;
	return hint;
}
/** Ölçü yazısı ve m² yazılarından tek öneri: ölçü yazısı öncelikli, m² ile kontrol edilir; ölçü yoksa m² tahmini */
function combinePlanScale(dim, area) {
	if (dim) {
		const areaCheck = area ? {
			mmPerUnit: area.mmPerUnit,
			samples: area.samples,
			agrees: Math.abs(dim.mmPerUnit / area.mmPerUnit - 1) <= AREA_CHECK_TOL
		} : null;
		return {
			...dim,
			method: "dimension",
			areaCheck
		};
	}
	if (area) return {
		mmPerUnit: area.mmPerUnit,
		sample: `${area.samples} alan yazısı`,
		samples: area.samples,
		method: "area",
		areaCheck: null
	};
	return null;
}
/** Ölçü yazısının çizgiye uzaklığı ve ortalanma toleransı; anlaşma eşiği (oran farkı) */
var DIM_MAX_OFFSET = 1.2;
var DIM_CENTER_TOL = .2;
var DIM_AGREE = .03;
/**
* D-037 · Ölçek önerisi: sayı biçimindeki yazı (ör. "720", "1250,50"), kendisine paralel bir çizginin hemen üstünde ve
* ortasındaysa o çizginin ölçüsü sayılır (cm). Örneklerin çoğunluğu (≥%60) aynı ölçeği (±%3) veriyorsa öneri döner.
*/
function detectPlanScale(items, segments) {
	const samples = [];
	for (const t of items) {
		const str = t.str.trim();
		if (!/^\d{2,5}([.,]\d{1,2})?$/.test(str)) continue;
		const cm = Number(str.replace(",", "."));
		if (!(cm > 0)) continue;
		const a = (t.angle ?? (t.rotated ? 90 : 0)) * Math.PI / 180;
		const ux = Math.cos(a);
		const uy = -Math.sin(a);
		const half = str.length * Math.max(t.size, .1) * .25;
		const cx = t.x + ux * half;
		const cy = t.y + uy * half;
		const lens = /* @__PURE__ */ new Set();
		for (const g of segments) {
			const [x1, y1, x2, y2] = g;
			const dx = x2 - x1;
			const dy = y2 - y1;
			const L = Math.hypot(dx, dy);
			if (L < 5) continue;
			if (Math.abs((dx * ux + dy * uy) / L) < .995) continue;
			if (Math.abs((cx - x1) * -uy + (cy - y1) * ux) > Math.max(DIM_MAX_OFFSET, t.size * 1.5)) continue;
			const along = ((cx - x1) * dx + (cy - y1) * dy) / (L * L);
			if (Math.abs(along - .5) > DIM_CENTER_TOL) continue;
			lens.add(Math.round(L * 100) / 100);
		}
		const ls = [...lens];
		if (ls.length === 0 || Math.max(...ls) / Math.min(...ls) > 1.01) continue;
		samples.push({
			k: cm * 10 / ls[0],
			s: str
		});
	}
	if (samples.length === 0) return null;
	const sorted = [...samples].sort((x, y) => x.k - y.k);
	const med = sorted[Math.floor(sorted.length / 2)].k;
	const agree = sorted.filter((x) => Math.abs(x.k / med - 1) <= DIM_AGREE);
	if (agree.length / samples.length < .6) return null;
	const k = agree.reduce((n, x) => n + x.k, 0) / agree.length;
	return {
		mmPerUnit: Math.round(k * 1e4) / 1e4,
		sample: agree[0].s,
		samples: agree.length
	};
}
var esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/**
* Vektör plan sayfasını (çizgiler + metin) güvenli bir SVG'ye çevirir — betik/bağlantı içermez.
* D-037: sayfa döndürmesi (/Rotate 90/180/270) uygulanır (kroki PDF görüntüleyicideki gibi yatay gelir) ve
* çizimin çevresindeki boş sayfa kenarı kırpılır (yalnız çizim alanı + küçük pay).
*/
function extractPlan(buf, pageIndex = 0) {
	const doc = new PdfDocument(buf);
	const p = doc.pages()[pageIndex];
	if (!p) throw new PdfError("Sayfa bulunamadı");
	const c = pageContent(doc, p, { vectors: true });
	if (c.segments.length < 4) throw new PdfError("Bu sayfada vektör çizim yok (plan görseli olarak PNG/JPG kullanın)");
	const pw = c.width;
	const ph = c.height;
	const rot = (Math.round((p.rotate ?? 0) / 90) * 90 % 360 + 360) % 360;
	const map = (x, y) => rot === 90 ? [ph - y, x] : rot === 180 ? [pw - x, ph - y] : rot === 270 ? [y, pw - x] : [x, y];
	const groupTf = rot === 90 ? `translate(${ph.toFixed(1)} 0) rotate(90)` : rot === 180 ? `translate(${pw.toFixed(1)} ${ph.toFixed(1)}) rotate(180)` : rot === 270 ? `translate(0 ${pw.toFixed(1)}) rotate(-90)` : "";
	let minX = 1e400;
	let minY = 1e400;
	let maxX = -1e400;
	let maxY = -1e400;
	for (const s of c.segments) for (const [x, y] of [map(s[0], s[1]), map(s[2], s[3])]) {
		if (x < minX) minX = x;
		if (y < minY) minY = y;
		if (x > maxX) maxX = x;
		if (y > maxY) maxY = y;
	}
	const W = rot === 90 || rot === 270 ? ph : pw;
	const H = rot === 90 || rot === 270 ? pw : ph;
	const pad = Math.max(maxX - minX, maxY - minY) * .02;
	minX = Math.max(0, minX - pad);
	minY = Math.max(0, minY - pad);
	maxX = Math.min(W, maxX + pad);
	maxY = Math.min(H, maxY + pad);
	if (!(maxX - minX > 10 && maxY - minY > 10)) [minX, minY, maxX, maxY] = [
		0,
		0,
		W,
		H
	];
	const w = Math.round(maxX - minX);
	const h = Math.round(maxY - minY);
	const parts = [];
	for (const s of c.segments) parts.push(`M${s[0].toFixed(1)} ${s[1].toFixed(1)}L${s[2].toFixed(1)} ${s[3].toFixed(1)}`);
	const text = c.items.slice(0, 5e3).map((t) => {
		const a = t.angle ?? (t.rotated ? 90 : 0);
		const tf = Math.abs(a) > .5 ? ` transform="rotate(${(-a).toFixed(1)} ${t.x.toFixed(1)} ${t.y.toFixed(1)})"` : "";
		return `<text x="${t.x.toFixed(1)}" y="${t.y.toFixed(1)}" font-size="${Math.max(2, t.size).toFixed(1)}"${tf}>${esc(t.str)}</text>`;
	}).join("");
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${minX.toFixed(1)} ${minY.toFixed(1)} ${w} ${h}"><rect x="${minX.toFixed(1)}" y="${minY.toFixed(1)}" width="${w}" height="${h}" fill="#fff"/><g${groupTf ? ` transform="${groupTf}"` : ""}><path d="${parts.join("")}" stroke="#111827" stroke-width="0.4" fill="none" stroke-linecap="round"/><g font-family="Arial, sans-serif" fill="#374151">${text}</g></g></svg>`;
	const scaleHint = combinePlanScale(detectPlanScale(c.items, c.segments), detectAreaScale(c.items, c.segments));
	let areaHint = null;
	const hall = scaleHint ? detectPlanArea(c.items, c.segments, scaleHint.mmPerUnit) : null;
	if (hall) {
		const [ax, ay] = map(hall.x1, hall.y1);
		const [bx, by] = map(hall.x2, hall.y2);
		const x = Math.max(0, Math.min(ax, bx) - minX);
		const y = Math.max(0, Math.min(ay, by) - minY);
		const rw = Math.min(w - x, Math.abs(bx - ax));
		const rh = Math.min(h - y, Math.abs(by - ay));
		if (rw > 0 && rh > 0) areaHint = {
			x,
			y,
			w: rw,
			h: rh,
			statedM2: hall.statedM2,
			drawnM2: hall.drawnM2
		};
	}
	return {
		width: w,
		height: h,
		svg,
		segments: c.segments.length,
		scaleHint,
		areaHint
	};
}
// src/main/pdf/pdfWorker.ts
/**
* PDF ayrıştırma iş parçacığı: güvenilmeyen PDF ana süreçten ayrı, bellek sınırlı bir worker'da işlenir.
* Ana süreç zaman aşımında worker'ı sonlandırır (SECURITY.md §2).
*/
node_worker_threads.parentPort?.on("message", (msg) => {
	try {
		const buf = Buffer.from(msg.data.buffer, msg.data.byteOffset, msg.data.byteLength);
		const result = msg.op === "tables" ? extractTables(buf) : extractPlan(buf, msg.page ?? 0);
		node_worker_threads.parentPort.postMessage({
			ok: true,
			result
		});
	} catch (e) {
		node_worker_threads.parentPort.postMessage({
			ok: false,
			message: e.message || "PDF okunamadı"
		});
	}
});
