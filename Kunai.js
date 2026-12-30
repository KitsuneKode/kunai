// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: pink; icon-glyph: play-circle;

// Kunai for iPhone, run by the free app Scriptable.
// The page beside this script is Kunai itself. This script fetches for it, keeps its files,
// and brings a newer page when there is one.

const HOME = "https://raw.githubusercontent.com/KitsuneKode/kunai/iphone-page/";
/** The public half of the key that signs every Kunai release. */
const KEY = "FRQ+w7ZnVG+h5M1CV2pUBn+WokxqtZ8eQZVfMY/7J4I=";
const files = FileManager.local();
const folder = files.joinPath(files.documentsDirectory(), "kunai");
const at = (name) => files.joinPath(folder, name);
const KEPT = new Set([
  "settings.json",
  "saved-filters.json",
  "hidden-titles.json",
  "library.sqlite",
  "cache.sqlite",
  "next.json",
]);

/** The page answers at once. This is for one the phone has already thrown away. */
const CLOSING_MS = 4_000;

if (!files.fileExists(folder)) files.createDirectory(folder, true);

/** Writes the new copy beside the old one first; Scriptable's move refuses to overwrite. */
function replace(manager, path, data) {
  const next = `${path}.new`;
  manager.write(next, data);
  if (manager.fileExists(path)) manager.remove(path);
  manager.move(next, path);
}

function keep(name, data) {
  if (!KEPT.has(name)) return replace(files, at(name), data);
  // A crash can leave .new as the only complete copy. Never write into
  // either recovery path. Verify the staged bytes before rotating files.
  const path = at(name);
  const next = path + ".new";
  const staged = path + ".writing";
  files.write(staged, data);
  if (files.read(staged)?.toBase64String() !== data.toBase64String())
    throw new Error("The phone could not save the whole file.");
  if (files.fileExists(next)) {
    if (!files.fileExists(path)) files.move(next, path);
    else files.remove(next);
  }
  files.move(staged, next);
  if (files.fileExists(path)) files.remove(path);
  files.move(next, path);
}

function kept(name) {
  const place = [at(name), at(`${name}.new`)].find((path) => files.fileExists(path));
  if (!place) return null;
  const data = files.read(place);
  if (!data) throw new Error("The phone could not read a saved file.");
  return data;
}

async function download(name) {
  const request = new Request(HOME + name);
  const data = await request.load();
  if (request.response.statusCode !== 200)
    throw new Error(`${name} answered ${request.response.statusCode}`);
  return data;
}

const bytes = (data) => Uint8Array.from(data.getBytes());

/** Reads the note beside a newer Kunai: which files belong to it. Only Kunai's own key signs one. */
function opened(note, { signedWith }) {
  const end = note.indexOf("\n");
  const says = note.slice(end + 1);
  const [key, signature] = [KEY, note.slice(0, end)].map((part) =>
    bytes(Data.fromBase64String(part)),
  );
  const parts =
    /^kunai-iphone 1\nnumber (\d+)\npage\.html ([0-9a-f]{64})\nKunai\.js ([0-9a-f]{64})\n$/.exec(
      says,
    );
  if (!parts || !signedWith(key, signature, bytes(Data.fromString(says))))
    throw new Error("This copy of Kunai is not signed by Kunai, so it was not used.");
  return { number: Number(parts[1]), pageHash: parts[2], scriptHash: parts[3] };
}

/** Fetches the page, and this script, when there is a newer one. The next start uses them. */
async function update() {
  const check = signatures();
  const { number, pageHash, scriptHash } = opened(
    (await download("kunai.signed")).toRawString(),
    check,
  );
  const savedNumber = kept("number.txt");
  const have =
    (files.fileExists(at("page.html")) || files.fileExists(at("page.html.new"))) && savedNumber
      ? Number(savedNumber.toRawString())
      : 0;
  if (number <= have) return;
  const [page, script] = [await download("page.html"), await download("Kunai.js")];
  if (check.digest(bytes(page)) !== pageHash || check.digest(bytes(script)) !== scriptHash)
    throw new Error("Kunai did not arrive whole. Open it again in a few minutes.");
  keep("page.html", page);
  const own = files.isFileStoredIniCloud(module.filename) ? FileManager.iCloud() : files;
  replace(own, module.filename, script);
  keep("number.txt", Data.fromString(String(number)));
}

/** Text that stays readable on any poster. */
function onPoster(text, strength) {
  text.textColor = new Color("#ffffff", strength);
  text.shadowColor = Color.black();
  text.shadowRadius = 6;
}

/** What to go on with, for the Home Screen and the Lock Screen. A tap opens Kunai. */
async function widget() {
  const last = kept("next.json");
  const next = last
    ? JSON.parse(last.toRawString())
    : { title: "Kunai", detail: "Open it to find something to watch" };
  const card = new ListWidget();
  card.url = URLScheme.forRunningScript();
  const small = (config.widgetFamily ?? "").startsWith("accessory");
  if (!small) {
    card.backgroundColor = new Color("#0b0b0a");
    const poster = next.poster
      ? await new Request(next.poster).loadImage().catch(() => null)
      : null;
    if (poster) card.backgroundImage = poster;
    card.addSpacer();
  }
  const title = card.addText(next.title);
  title.font = Font.semiboldSystemFont(small ? 13 : 16);
  title.lineLimit = 2;
  if (!small) onPoster(title, 1);
  if (next.detail) {
    const detail = card.addText(next.detail);
    detail.font = Font.systemFont(small ? 12 : 13);
    if (!small) onPoster(detail, 0.85);
  }
  Script.setWidget(card);
}

const view = new WebView();
const page = { open: true, done: () => {} };

const say = (code) => view.evaluateJavaScript(`${code}; 0`);
const text = (value) => JSON.stringify(String(value ?? ""));

async function fetchFor(id, { url, method, headers, body, follow }) {
  const request = new Request(url);
  request.method = method;
  request.headers = headers;
  request.timeoutInterval = 30;
  if (body) request.body = Data.fromBase64String(body);
  if (!follow) request.onRedirect = () => null;
  const data = await request.load();
  const { statusCode, headers: said, url: last } = request.response;
  // Cookies are not among the headers Scriptable gives.
  const cookies = (request.response.cookies ?? []).map(({ name, value }) => `${name}=${value}`);
  const all = cookies.length > 0 ? { ...said, "set-cookie": cookies.join(", ") } : said;
  await say(
    `kunai.reply(${id}, ${statusCode}, "${data?.toBase64String() ?? ""}", ${JSON.stringify(all ?? {})}, ${text(last ?? url)})`,
  );
}

async function answer(question) {
  const { id, fetch, read, write, data, open, exportFile, pickFile, closed, here } =
    JSON.parse(question);
  // The page only wanted to know that this script still runs.
  if (here) return;
  if (closed) return page.done();
  try {
    if (fetch) return await fetchFor(id, fetch);
    if (exportFile) {
      const safeName = String(exportFile.filename ?? "kunai-library.json").replace(
        /[^a-zA-Z0-9._-]/g,
        "-",
      );
      const path = files.joinPath(files.temporaryDirectory(), safeName);
      files.writeString(path, String(exportFile.content ?? ""));
      await ShareSheet.present([path]);
      return await say(`kunai.reply(${id}, 200, "", {}, "")`);
    }
    if (pickFile) {
      const picked = await DocumentPicker.open(["public.json", "public.plain-text"]).catch(
        () => null,
      );
      const chosen = Array.isArray(picked) ? picked[0] : picked;
      if (!chosen) return await say(`kunai.reply(${id}, 204, "", {}, "")`);
      const contents = files.readString(chosen);
      return await say(
        `kunai.reply(${id}, 200, "${Data.fromString(contents).toBase64String()}", {}, "")`,
      );
    }
    if (open) {
      // Only trailers. A page must not get to open any other app.
      if (
        !/^https:\/\/(?:(?:www\.|m\.)?youtube\.com\/|youtu\.be\/|(?:www\.)?dailymotion\.com\/|dai\.ly\/|(?:www\.)?vimeo\.com\/)/.test(
          open,
        )
      )
        throw new Error("That trailer link is not from a supported site.");
      Safari.open(open);
      return await say(`kunai.reply(${id}, 200, "", {}, "")`);
    }
    const name = read ?? write;
    if (!KEPT.has(name)) throw new Error("not one of Kunai's files");
    if (read) {
      const found = kept(name);
      return await say(
        `kunai.reply(${id}, ${found ? 200 : 404}, "${found?.toBase64String() ?? ""}", {}, "")`,
      );
    }
    keep(name, Data.fromBase64String(data));
    await say(`kunai.reply(${id}, 200, "", {}, "")`);
  } catch (error) {
    if (page.open) await say(`kunai.fail(${id}, ${text(error)})`).catch(() => {});
  }
}

const pause = (time) => new Promise((done) => Timer.schedule(time, false, done));

async function listen() {
  while (page.open) {
    // A slow phone says the page is loaded before Kunai in it has started.
    const question = await view
      .evaluateJavaScript(
        "window.kunai ? kunai.next(completion) : setTimeout(completion, 100)",
        true,
      )
      .catch(() => pause(200));
    if (question) void answer(question);
  }
}

async function run() {
  if (!files.fileExists(at("page.html")) && !files.fileExists(at("page.html.new"))) await update();
  await view.loadHTML(kept("page.html").toRawString(), "https://kunai.invalid/");
  void listen();
  await view.present(true);
  // What was playing, and the place in it, still have to be written down.
  const closed = new Promise((done) => {
    page.done = done;
    Timer.schedule(CLOSING_MS, false, done);
  });
  await Promise.race([
    closed,
    say("kunai.close()").then(
      () => closed,
      () => {},
    ),
  ]);
  page.open = false;
  // Ready for the next start, without making this one wait.
  await update().catch(() => {});
}

await(config.runsInWidget ? widget() : run());
Script.complete();

function signatures(){/*! noble-ed25519 - MIT License (c) 2019 Paul Miller (paulmillr.com) */var mt=Object.freeze,L=0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffedn,Z=0x1000000000000000000000000000000014def9dea2f79cd65812631a5cf5d3edn,X=0x52036cee2b6ffe738cc740797779e89800700a4d4141d8ab75eb4dca135978a3n,z=0x216936d3cd6e53fec0a4e231fdd6dc5c692cc7609525a7b2c9562d608f25d51an,v=0x6666666666666666666666666666666666666666666666666666666666666658n,Y=L-1n,Wt=mt({p:L,n:Z,h:8n,a:Y,d:X,Gx:z,Gy:v});var wt=(t)=>t instanceof Uint8Array||ArrayBuffer.isView(t)&&t.constructor.name==="Uint8Array"&&t.BYTES_PER_ELEMENT===1,R=(t,e,n="")=>{if(wt(t)&&(e===void 0||t.length===e))return t;let o=wt(t),r=e!==void 0?` of length ${e}`:"",s=o?`length=${t.length}`:`type=${typeof t}`,c=(n?`"${n}" `:"")+"expected Uint8Array"+r+", got "+s;if(!o)throw TypeError(c);throw RangeError(c)},q=(t,e="",n)=>Uint8Array.from(R(t,n,e)),Ot=(t,e)=>t.toString(16).padStart(e,"0"),te=Array.from({length:256},(t,e)=>Ot(e,2)),_t=(t)=>{let e=[],n="";for(let o of R(t))if(e.push(te[o]),e.length===4096)n+=e.join(""),e.length=0;return n+e.join("")},Tt=(t)=>{if(typeof t!=="string")throw TypeError("hex invalid");if(t.length%2||!/^[\da-f]*$/i.test(t))throw RangeError("hex invalid");let n=new Uint8Array(t.length/2);for(let o=0,r=0;o<n.length;o++,r+=2){let s=t.charCodeAt(r),c=t.charCodeAt(r+1);n[o]=((s&15)+(s>>6)*9)*16+(c&15)+(c>>6)*9}return n},Q=(...t)=>{let e=0;for(let r of t)e+=R(r).length;let n=new Uint8Array(e),o=0;for(let r of t)n.set(r,o),o+=r.length;return n};var U=(t,e,n,o="bad number: out of range")=>{if(typeof t!=="bigint")throw TypeError(o);if(e<=t&&t<n)return t;throw RangeError(o)},J=(t,e)=>{if(typeof t!=="boolean")throw TypeError(`"${e}" expected boolean, got type=${typeof t}`);return t},x=(t,e=L)=>{if(typeof t!=="bigint"||typeof e!=="bigint")throw TypeError("mod: expected bigint");return(t%=e)>=0n?t:e+t},bt=(1n<<255n)-1n,u=(t)=>{if(t<0n)throw RangeError("negative coordinate");let e=(t>>255n)*19n+(t&bt);return e=(e>>255n)*19n+(e&bt),e%L},ee=(t)=>x(t,Z),ne=(t,e)=>{if(t===0n)throw Error("invert: expected non-zero number");if(e<=1n)throw Error("invert: expected modulus > 1, got "+e);let n=x(t,e),o=e,r=0n,s=1n;while(n!==0n){let i=o/n,l=o-n*i,a=r-s*i;o=n,n=l,r=s,s=a}if(o!==1n)throw Error("invert: does not exist");return x(r,e)},re=(t)=>{let e=tt[t];if(typeof e!=="function")throw Error("hashes."+t+" not set");return e},oe=(...t)=>R(re("sha512")(Q(...t)),64,"digest");var G=(t)=>{if(t instanceof O)return t;throw TypeError("Point expected")},Lt=2n**256n,se=2n*L;class O{static BASE;static ZERO;X;Y;Z;T;constructor(t,e,n,o){let r=Lt;if(this.X=U(t,0n,r),this.Y=U(e,0n,r),this.Z=U(n,1n,r),n===L||n===se)throw RangeError("bad point: projective Z is zero modulo p");this.T=U(o,0n,r),mt(this)}static CURVE(){return Wt}static fromAffine(t){return new O(t.x,t.y,1n,u(t.x*t.y))}static fromBytes(t,e=!1){let n=q(t,"point",32);J(e,"zip215");let o=n[31];n[31]=o&-129;let r=W(n);if(!e)U(r,0n,L);let s=u(r*r),c=x(s-1n),i=u(X*s+1n),{isValid:l,value:a}=fe(c,i);if(!l)throw Error("bad point: y not sqrt");let f=!!(o&128);if(!e&&a===0n&&f)throw Error("bad point: x==0, isLastByteOdd");if(f!==!!(a&1n))a=x(-a);return new O(a,r,1n,u(a*r))}static fromHex(t,e){return O.fromBytes(Tt(t),e)}get x(){return this.toAffine().x}get y(){return this.toAffine().y}assertValidity(){let t=Y,e=X,n=this;if(n.is0())throw Error("bad point: ZERO");let{X:o,Y:r,Z:s,T:c}=n,i=u(o*o),l=u(r*r),a=u(s*s),f=u(a*a),h=u(i*t),p=u(a*(h+l)),d=x(f+u(e*u(i*l)));if(p!==d)throw Error("bad point: equation left != right (1)");let A=u(o*r),w=u(s*c);if(A!==w)throw Error("bad point: equation left != right (2)");return this}equals(t){let{X:e,Y:n,Z:o}=this,{X:r,Y:s,Z:c}=G(t);return u(e*c)===u(r*o)&&u(n*c)===u(s*o)}is0(){return this.equals(B)}negate(){return new O(x(-this.X),this.Y,this.Z,x(-this.T))}double(){let{X:t,Y:e,Z:n}=this,o=Y,r=u(t*t),s=u(e*e),c=u(2n*n*n),i=u(o*r),l=x(t+e),a=x(u(l*l)-r-s),f=x(i+s),h=x(f-c),p=x(i-s),d=u(a*h),A=u(f*p),w=u(a*p),E=u(h*f);return new O(d,A,E,w)}add(t){let{X:e,Y:n,Z:o,T:r}=this,{X:s,Y:c,Z:i,T:l}=G(t),a=Y,f=X,h=u(e*s),p=u(n*c),d=u(u(r*f)*l),A=u(o*i),w=x(u(x(e+n)*x(s+c))-h-p),E=x(A-d),b=x(A+d),g=x(p-u(a*h)),y=u(w*E),T=u(b*g),m=u(w*g),D=u(E*b);return new O(y,T,D,m)}subtract(t){return this.add(G(t).negate())}multiply(t,e=!0){if(J(e,"safe"),!e&&t===0n)return B;if(U(t,1n,Z),!e&&this.is0())return B;if(t===1n)return this;if(this.equals(I))return xe(t).p;let n=B,o=I,r=this;for(let s=0;e?s<256:t>0n;s++){if(t&1n)n=n.add(r);else if(e)o=o.add(r);r=r.double(),t>>=1n}return n}multiplyUnsafe(t){return this.multiply(t,!1)}toAffine(){let{X:t,Y:e,Z:n}=this;if(this.equals(B))return{x:0n,y:1n};let o=ne(n,L);if(u(n*o)!==1n)throw Error("invalid inverse");return{x:u(t*o),y:u(e*o)}}toBytes(){let{x:t,y:e}=this.toAffine(),n=ce(e);return n[31]|=t&1n?128:0,n}toHex(){return _t(this.toBytes())}clearCofactor(){return this.multiply(8n,!1)}isSmallOrder(){return this.clearCofactor().is0()}isTorsionFree(){return this.multiply(Z/2n,!1).double().add(this).is0()}}var I=new O(z,v,1n,x(z*v)),B=new O(0n,1n,1n,0n);O.BASE=I;O.ZERO=B;var ce=(t)=>Tt(Ot(U(t,0n,Lt),64)).reverse(),W=(t)=>BigInt("0x"+_t(Uint8Array.from(R(t)).reverse())),_=(t,e)=>{let n=t;while(e-- >0)n=u(n*n);return n},ie=(t)=>{let e=u(t*t),n=u(e*t),o=u(_(n,2)*n),r=u(_(o,1)*t),s=u(_(r,5)*r),c=u(_(s,10)*s),i=u(_(c,20)*c),l=u(_(i,40)*i),a=u(_(l,80)*l),f=u(_(a,80)*l),h=u(_(f,10)*s);return u(_(h,2)*t)},gt=0x2b8324804fc1df0b2b4d00993dfbd7a72f431806ad2fe478c4ee1b274a0ea0b0n,fe=(t,e)=>{let n=u(e*u(e*e)),o=u(u(n*n)*e),r=ie(u(t*o)),s=u(t*u(n*r)),c=u(e*u(s*s)),i=s,l=u(s*gt),a=c===t,f=c===x(-t),h=c===x(-t*gt);if(a)s=i;if(f||h)s=l;if((x(s)&1n)===1n)s=x(-s);return{isValid:a||f,value:s}},ae=(t)=>ee(W(t));var ue=({input:t,finish:e})=>e(oe(t));var At=(t,e)=>Object.prototype.hasOwnProperty.call(t,e),le=(t,e)=>{if(At(t,e))return t[e];if(!(e in t))return;for(let n=Object.getPrototypeOf(t);n!==null;n=Object.getPrototypeOf(n)){if(!At(n,e))continue;if(n===Object.prototype)return;throw TypeError(`"${e}" option must be an own property`)}return},he=(t)=>{if(t===null||typeof t!=="object"||Array.isArray(t)||ArrayBuffer.isView(t)||Object.prototype.toString.call(t)!=="[object Object]")throw TypeError("expected valid options object");let e=le(t,"zip215");return e===void 0?!0:J(e,"zip215")},pe=(t,e,n,o)=>{t=q(t,"signature",64),e=R(e,void 0,"message"),n=q(n,"publicKey",32);let r=he(o),s=t.subarray(0,32),c=W(t.subarray(32,64)),i,l,a;try{i=O.fromBytes(n,r),l=O.fromBytes(s,r),a=I.multiply(c,!1)}catch{return{input:Uint8Array.of(),finish:()=>!1}}return{input:Q(s,n,e),finish:(p)=>{if(!r&&i.isSmallOrder())return!1;let d=ae(p);return l.add(i.multiply(d,!1)).subtract(a).clearCofactor().is0()}}};var Ut=(t,e,n,o={})=>ue(pe(t,e,n,o));var tt={sha512Async:async(t)=>{let e=globalThis?.crypto?.subtle;if(!e)throw Error("crypto.subtle must be defined, consider polyfill");return new Uint8Array(await e.digest("SHA-512",Q(t)))},sha512:void 0};var de=()=>{let t=[],e=I,n;for(let o=0;o<33;o++){n=e,t.push(n);for(let r=1;r<128;r++)n=n.add(e),t.push(n);e=n.double()}return t},ye,Et=(t,e)=>{let n=e.negate();return t?n:e},xe=(t)=>{let e=ye??=de(),n=B,o=I;for(let r=0;r<33;r++){let s=Number(t&255n);if(t>>=8n,s>128)s-=256,t+=1n;let c=r*128,i=c+Math.abs(s)-1,l=r%2!==0,a=s<0;if(s===0)o=o.add(Et(l,e[c]));else n=n.add(Et(a,e[i]))}if(t!==0n)throw Error("invalid wnaf");return{p:n,f:o}};var we=(t)=>t/4294967296|0,be=(t)=>t>>>0;function Bt(t,e,n,o){let r=we(n),s=be(n);t.setUint32(e,o?s:r,o),t.setUint32(e+4,o?r:s,o)}function Ht(t){return t instanceof Uint8Array||ArrayBuffer.isView(t)&&t.constructor.name==="Uint8Array"&&"BYTES_PER_ELEMENT"in t&&t.BYTES_PER_ELEMENT===1}var k=(t)=>t?`"${t}" `:"";function M(t,e=""){if(typeof t!=="number")throw TypeError(k(e)+"expected number, got "+typeof t);if(!Number.isSafeInteger(t)||t<0)throw RangeError(k(e)+"expected integer >= 0, got "+t);return t}function jt(t,e=""){if(typeof t!=="boolean")throw TypeError(k(e)+"expected boolean, got type="+typeof t);return t}function et(t,e,n=""){if(Ht(t)&&(e===void 0||t.length===e))return t;if(e!==void 0)M(e,"length");let o=Ht(t),r=e!==void 0?` of length ${e}`:"",s=o?`length=${t.length}`:`type=${typeof t}`,c=k(n)+"expected Uint8Array"+r+", got "+s;if(!o)throw TypeError(c);throw RangeError(c)}function nt(t,e=!0){if(e!==!0&&e!==!1)throw TypeError('"checkFinished" expected boolean, got type='+typeof e);if(t.destroyed)throw Error("hash was destroyed");if(e&&t.finished)throw Error("digest() was already called")}function It(t,e){et(t,void 0,"output");let n=e.outputLen;if(!(t.length>=n))throw RangeError('"output" expected length >= '+n)}function C(...t){for(let e=0;e<t.length;e++)t[e].fill(0)}function rt(t){return new DataView(t.buffer,t.byteOffset,t.byteLength)}function ot(t,e,n,o=!1){let r=Uint8Array.prototype,s=Object.getPrototypeOf,c=ArrayBuffer.isView,i=Object.prototype.hasOwnProperty,l=Object.getOwnPropertyDescriptor(s(r),Symbol.toStringTag).get;return Object.freeze(Object.assign((f,h)=>o&&h!==void 0||!c(f)||s(f)!==r||l.call(f)!=="Uint8Array"||i.call(f,"length")||i.call(f,"buffer")||i.call(f,"byteOffset")||i.call(f,"byteLength")||f.length>e?t(f,h):n(f,f.length),t))}function ge(t,e,n){let o=e(void 0);if(t.outputLen=o.outputLen,t.blockLen=o.blockLen,t.canXOF=o.canXOF,t.create=(r)=>e(r),n)Object.assign(t,n);return Object.freeze(t)}function st(t,e){return ge((o,r)=>{let s=t(r);try{return s.update(o).digest()}catch(c){throw s.destroy(),c}},t,e)}var ct=(t)=>({oid:Uint8Array.from([6,9,96,134,72,1,101,3,4,2,t])});class P{blockLen;outputLen;canXOF=!1;padOffset;isLE;buffer;view;finished=!1;length=0;pos=0;destroyed=!1;constructor(t,e,n,o){M(t,"blockLen"),M(e,"outputLen"),M(n,"padOffset"),jt(o,"isLE"),this.blockLen=t,this.outputLen=e,this.padOffset=n,this.isLE=o,this.buffer=new Uint8Array(t),this.view=rt(this.buffer)}update(t){nt(this),et(t);let{view:e,buffer:n,blockLen:o}=this,r=t.length,s=!1;for(let c=0;c<r;){let i=Math.min(o-this.pos,r-c);if(i===o){if(r-c<2*o&&t.byteLength-c>=o){n.set(r===o?t:t.subarray(c,c+o)),this.process(e,0),n.fill(0),c+=o,s=!0;continue}let l=rt(t);for(;o<=r-c;c+=o)this.process(l,c);s=!0;continue}if(n.set(c===0&&i===r?t:t.subarray(c,c+i),this.pos),this.pos+=i,c+=i,this.pos===o)this.process(e,0),this.pos=0,s=!0}if(this.length+=t.length,s)this.roundClean();return this}digestInto(t){nt(this),It(t,this),this.finished=!0;let{buffer:e,view:n,blockLen:o,isLE:r}=this,{pos:s}=this;if(e[s++]=128,e.fill(0,s),this.padOffset>o-s)this.process(n,0),e.fill(0);Bt(n,o-8,this.length*8,r),this.process(n,0),this.roundClean();let c=this.outputLen,i=c/4,l=this.get();if(c%4||i>l.length)throw Error("invalid outputLen");for(let a=0,f=0;a<i;a++,f+=4){let h=l[a];if(r)t[f]=h,t[f+1]=h>>>8,t[f+2]=h>>>16,t[f+3]=h>>>24;else t[f]=h>>>24,t[f+1]=h>>>16,t[f+2]=h>>>8,t[f+3]=h}}digest(){let{buffer:t,outputLen:e}=this;this.digestInto(t);let n=t.slice(0,e);return this.destroy(),n}_cloneIntoMeta(t){let{buffer:e,length:n,finished:o,destroyed:r,pos:s}=this;if(t.destroyed=r,t.finished=o,t.length=n,t.pos=s,s)t.buffer.set(e);return t}clone(){return this._cloneInto()}}function it(t,e,n){let o=0;for(let r=2,s=0;s<t.length;r++){let c=2;while(r%c)c++;if(c===r){let i=e(r)%1*4294967296|0;t[s++]=i,o=(o<<5)-o+i|0}}if(o!==n)throw Error("invalid SHA2 constants");return t}var ft=it(new Uint32Array(8),Math.sqrt,-1516613119);var at=Uint32Array.from([1779033703,4089235720,3144134277,2227873595,1013904242,4271175723,2773480762,1595750129,1359893119,2917565137,2600822924,725511199,528734635,4215389547,1541459225,327033209]);var Rt=it(new Int32Array(64),Math.cbrt,-366505483),S=new Int32Array(new ArrayBuffer(64)),ut=!1;function Mt(t,e,n){t[e]=n>>>24,t[e+1]=n>>>16,t[e+2]=n>>>8,t[e+3]=n}var Ae=new Int32Array(8);function Xt(t,e){let n=t[0],o=t[1],r=t[2],s=t[3],c=t[4],i=t[5],l=t[6],a=t[7],f=0,h=0;for(let p=0;p<64;p+=2){let d=p&15,A=e[d];if(p>=16){let b=e[d+1&15],g=e[d+14&15];A=(A+((b>>>7|b<<25)^(b>>>18|b<<14)^b>>>3)|0)+(e[d+9&15]+((g>>>17|g<<15)^(g>>>19|g<<13)^g>>>10)|0)|0,e[d]=A}f=((a+Rt[p]|0)+A|0)+(l^c&(i^l))|0,f=f+((c>>>6|c<<26)^(c>>>11|c<<21)^(c>>>25|c<<7))|0,h=((n>>>2|n<<30)^(n>>>13|n<<19)^(n>>>22|n<<10))+(n&o^r&(n^o))|0,a=l,l=i,i=c,c=s+f|0,s=r,r=o,o=n,n=f+h|0;let w=p+1&15,E=e[w];if(p>=16){let b=e[w+1&15],g=e[w+14&15];E=(E+((b>>>7|b<<25)^(b>>>18|b<<14)^b>>>3)|0)+(e[w+9&15]+((g>>>17|g<<15)^(g>>>19|g<<13)^g>>>10)|0)|0,e[w]=E}f=((a+Rt[p+1]|0)+E|0)+(l^c&(i^l))|0,f=f+((c>>>6|c<<26)^(c>>>11|c<<21)^(c>>>25|c<<7))|0,h=((n>>>2|n<<30)^(n>>>13|n<<19)^(n>>>22|n<<10))+(n&o^r&(n^o))|0,a=l,l=i,i=c,c=s+f|0,s=r,r=o,o=n,n=f+h|0}t[0]=n+t[0]|0,t[1]=o+t[1]|0,t[2]=r+t[2]|0,t[3]=s+t[3]|0,t[4]=c+t[4]|0,t[5]=i+t[5]|0,t[6]=l+t[6]|0,t[7]=a+t[7]|0}function Ee(t,e,n,o,r,s){s.set(n);for(let i=0;;i+=64){let l=Math.min(64,Math.max(0,e-i)),a=0;for(;a+4<=l;a+=4){let d=i+a;r[a>>>2]=t[d]<<24|t[d+1]<<16|t[d+2]<<8|t[d+3]}for(let d=a>>>2;d<16;d++)r[d]=0;let f=0,h=24;for(;a<l;a++,h-=8)f|=t[i+a]<<h;if(e>=i&&l<64)r[a>>>2]=f|128<<h;let p=e-i<56;if(p)r[15]=e*8;if(Xt(s,r),p)break}let c=new Uint8Array(o);for(let i=0;i<o;i+=4)Mt(c,i,s[i>>>2]);return c}function me(t,e,n,o){let r=!ut,s=r?S:new Int32Array(16),c=r?Ae:new Int32Array(8);if(r)ut=!0;try{return Ee(t,e,n,o,s,c)}finally{for(let i=0;i<16;i++)s[i]=0;for(let i=0;i<8;i++)c[i]=0;if(r)ut=!1}}function Oe(t,e){let n=t.outputLen;return ot(t,119,(o,r)=>me(o,r,e,n))}class Yt extends P{S;constructor(t,e){super(64,t,8,!1);let n=new Int32Array(8);n.set(e),this.S=n}get(){return this.S}_cloneInto(t){return(t||=new this.constructor).S.set(this.S),this._cloneIntoMeta(t)}process(t,e){for(let n=0;n<16;n++,e+=4)S[n]=t.getInt32(e,!1);Xt(this.S,S)}roundClean(){for(let t=0;t<16;t++)S[t]=0}destroy(){this.destroyed=!0,this.buffer.fill(0);for(let t=0;t<8;t++)this.S[t]=0}}class Zt extends Yt{constructor(){super(32,ft)}}var Nt=(()=>{let t=new Uint32Array(160),e=BigInt,n=e(2),o=e(3),r=e(4294967296);for(let s=2,c=0;c<160;s++){let i=2;while(s%i)i++;if(i<s)continue;let l=e(s)<<e(192),a=e(Math.ceil(Math.cbrt(s)*1099511627776))<<e(24),f;do f=a,a=(n*f+l/(f*f))/o;while(a<f);t[c++]=Number(f/r),t[c++]=Number(f%r)}return t})(),K=new Uint32Array(16),F=new Uint32Array(16),_e=new Int32Array(16),lt=!1;function $t(t,e,n){let o=t[0]|0,r=t[1]|0,s=t[2]|0,c=t[3]|0,i=t[4]|0,l=t[5]|0,a=t[6]|0,f=t[7]|0,h=t[8]|0,p=t[9]|0,d=t[10]|0,A=t[11]|0,w=t[12]|0,E=t[13]|0,b=t[14]|0,g=t[15]|0;for(let T=0;T<80;T++){let m=T&15;if(T>=16){let H=e[m+1&15],N=n[m+1&15],j=e[m+14&15],V=n[m+14&15],vt=H>>>1^N<<31^H>>>8^N<<24^H>>>7,qt=H<<31^N>>>1^H<<24^N>>>8^H<<25^N>>>7,Jt=j>>>19^V<<13^j<<3^V>>>29^j>>>6,Qt=j<<13^V>>>19^j>>>29^V<<3^j<<26^V>>>6,xt=n[m+9&15]+n[m]+(qt>>>0)+(Qt>>>0);e[m]=e[m+9&15]+e[m]+vt+Jt+(xt/4294967296|0),n[m]=xt}let D=h>>>14^p<<18^h>>>18^p<<14^h<<23^p>>>9,Kt=h<<18^p>>>14^h<<14^p>>>18^h>>>9^p<<23,ht=(g>>>0)+Nt[2*T+1]+n[m]+((E^p&(A^E))>>>0)+(Kt>>>0),pt=b+Nt[2*T]+e[m]+(w^h&(d^w))+D,Ft=o>>>28^r<<4^o<<30^r>>>2^o<<25^r>>>7,Dt=o<<4^r>>>28^o>>>2^r<<30^o>>>7^r<<25,Gt=o&s^i&(o^s),zt=r&c^l&(r^c);b=w,g=E,w=d,E=A,d=h,A=p;let dt=(f>>>0)+ht;h=a+pt+(dt/4294967296|0)|0,p=dt|0,a=i,f=l,i=s,l=c,s=o,c=r;let yt=ht+(Dt>>>0)+(zt>>>0);o=pt+Ft+Gt+(yt/4294967296|0)|0,r=yt|0}let y=(t[1]>>>0)+(r>>>0);t[0]+=o+(y/4294967296|0),t[1]=y,y=(t[3]>>>0)+(c>>>0),t[2]+=s+(y/4294967296|0),t[3]=y,y=(t[5]>>>0)+(l>>>0),t[4]+=i+(y/4294967296|0),t[5]=y,y=(t[7]>>>0)+(f>>>0),t[6]+=a+(y/4294967296|0),t[7]=y,y=(t[9]>>>0)+(p>>>0),t[8]+=h+(y/4294967296|0),t[9]=y,y=(t[11]>>>0)+(A>>>0),t[10]+=d+(y/4294967296|0),t[11]=y,y=(t[13]>>>0)+(E>>>0),t[12]+=w+(y/4294967296|0),t[13]=y,y=(t[15]>>>0)+(g>>>0),t[14]+=b+(y/4294967296|0),t[15]=y}function Vt(t,e,n){if(n+4<=e)return t[n]<<24|t[n+1]<<16|t[n+2]<<8|t[n+3];let o=0;for(let r=0;r<4&&n+r<=e;r++)o|=(n+r<e?t[n+r]:128)<<24-8*r;return o}function Te(t,e,n,o,r,s,c){r.set(n);let i=e<112?128:256;for(let a=0;a<i;a+=128){for(let f=0;f<16;f++)s[f]=Vt(t,e,a+f*8),c[f]=Vt(t,e,a+f*8+4);if(a+128===i)c[15]=e*8;$t(r,s,c)}let l=new Uint8Array(o);for(let a=0;a<o;a+=4)Mt(l,a,r[a>>>2]);return l}function Le(t,e,n,o){let r=!lt,s=r?_e:new Int32Array(16),c=r?K:new Uint32Array(16),i=r?F:new Uint32Array(16);if(r)lt=!0;try{return Te(t,e,n,o,s,c,i)}finally{if(C(s,c,i),r)lt=!1}}function Ue(t,e){let n=t.outputLen;return ot(t,239,(o,r)=>Le(o,r,e,n))}class kt extends P{S;constructor(t,e){super(128,t,16,!1),this.S=new Int32Array(e)}get(){return this.S}_cloneInto(t){return(t||=new this.constructor).S.set(this.S),this._cloneIntoMeta(t)}process(t,e){for(let n=0;n<16;n++,e+=8)K[n]=t.getUint32(e),F[n]=t.getUint32(e+4);$t(this.S,K,F)}roundClean(){C(K,F)}destroy(){this.destroyed=!0,C(this.buffer,this.S)}}class Ct extends kt{constructor(){super(64,at)}}var Pt=Oe(st(()=>new Zt,ct(1)),ft);var St=Ue(st(()=>new Ct,ct(3)),at);tt.sha512=St;var Ce=(t)=>Array.from(Pt(t),(e)=>e.toString(16).padStart(2,"0")).join(""),Pe=(t,e,n)=>Ut(e,n,t,{zip215:!1});return{digest:Ce,signedWith:Pe}}
