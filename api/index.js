// api/_source.ts
import express2 from "express";

// server-routes.ts
import express from "express";
import crypto5 from "crypto";

// server-firebase-admin.ts
import { applicationDefault, cert, deleteApp, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import crypto from "crypto";
import fs2 from "fs";
import path2 from "path";
import { AsyncLocalStorage } from "async_hooks";

// firebase-applet-config.json
var firebase_applet_config_default = {
  projectId: "gen-lang-client-0478467927",
  appId: "1:932367651273:web:0fc6ae7cbf666fc22d1818",
  apiKey: "AIzaSyCRekiwg7u6Z-POxjKqCeaYHikz7wrDuGI",
  authDomain: "gen-lang-client-0478467927.firebaseapp.com",
  firestoreDatabaseId: "ai-studio-tscagentdashboar-4a25c7aa-a6fe-4950-9680-a3794ae11803",
  storageBucket: "gen-lang-client-0478467927.firebasestorage.app",
  messagingSenderId: "932367651273",
  measurementId: "",
  oAuthClientId: "932367651273-2nk1eauq7oo73e9osrvbe3p185i99c4e.apps.googleusercontent.com",
  recaptchaSiteKey: ""
};

// src/shared/firebase-config.ts
var firebaseConfig = {
  projectId: firebase_applet_config_default.projectId || "",
  appId: firebase_applet_config_default.appId || "",
  apiKey: firebase_applet_config_default.apiKey || "",
  authDomain: firebase_applet_config_default.authDomain || "",
  firestoreDatabaseId: firebase_applet_config_default.firestoreDatabaseId || "(default)",
  storageBucket: firebase_applet_config_default.storageBucket || "",
  messagingSenderId: firebase_applet_config_default.messagingSenderId || "",
  measurementId: firebase_applet_config_default.measurementId || "",
  oAuthClientId: firebase_applet_config_default.oAuthClientId || "",
  recaptchaSiteKey: firebase_applet_config_default.recaptchaSiteKey || ""
};

// server-pg.ts
import { neon } from "@neondatabase/serverless";

// server-db.ts
import fs from "fs";
import path from "path";
function toFirestoreValue(val) {
  if (val === null || val === void 0) return { nullValue: null };
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") {
    if (!Number.isFinite(val)) return { nullValue: null };
    if (Number.isInteger(val) && Math.abs(val) <= Number.MAX_SAFE_INTEGER) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (typeof val === "string") return { stringValue: val };
  if (val instanceof Date) return { timestampValue: val.toISOString() };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(toFirestoreValue) } };
  if (typeof val === "object") {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== void 0) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}
function fromFirestoreValue(val) {
  if (!val || typeof val !== "object") return null;
  if ("nullValue" in val) return null;
  if ("booleanValue" in val) return val.booleanValue;
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return Number(val.doubleValue);
  if ("stringValue" in val) return val.stringValue;
  if ("timestampValue" in val) return val.timestampValue;
  if ("referenceValue" in val) return val.referenceValue;
  if ("arrayValue" in val) return (val.arrayValue.values || []).map(fromFirestoreValue);
  if ("mapValue" in val) {
    const out = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) out[k] = fromFirestoreValue(v);
    return out;
  }
  return null;
}
function fromFirestoreDoc(doc) {
  if (!doc) return null;
  const out = {};
  for (const [k, v] of Object.entries(doc.fields || {})) out[k] = fromFirestoreValue(v);
  return out;
}
var MAX_WRITES_PER_COMMIT = 400;
function cleanPath(p) {
  return p.replace(/^\/+|\/+$/g, "");
}
function clone(v) {
  return v === void 0 ? v : JSON.parse(JSON.stringify(v));
}
var FirestoreError = class extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = "FirestoreError";
    this.status = status;
  }
};
var RETRYABLE = /* @__PURE__ */ new Set([408, 429, 500, 502, 503, 504]);
var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function urlPath(p) {
  return p.split("/").map((s) => encodeURIComponent(s).replace(/%40/g, "@")).join("/");
}
function fieldPathToken(key) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? key : "`" + key.replace(/[\\`]/g, "\\$&") + "`";
}
var FirestoreRestBackend = class {
  constructor(opts) {
    this.kind = "firestore";
    this.opts = opts;
  }
  get base() {
    if (this.opts.restBase) return this.opts.restBase.replace(/\/+$/, "");
    if (this.opts.emulatorHost) return `http://${this.opts.emulatorHost}/v1`;
    return "https://firestore.googleapis.com/v1";
  }
  get root() {
    if (!this.opts.projectId) {
      throw new FirestoreError(
        "The Firebase project id is empty. Put the live project's settings in firebase-applet-config.json (see firebase-config.example.json)."
      );
    }
    return `projects/${this.opts.projectId}/databases/${this.opts.databaseId || "(default)"}/documents`;
  }
  async prepare(url) {
    const headers = {};
    if (this.opts.emulatorHost) {
      headers.Authorization = "Bearer owner";
      return { url, headers, authed: true };
    }
    let token = null;
    try {
      token = this.opts.tokenProvider ? await this.opts.tokenProvider() : null;
    } catch (_e) {
      token = null;
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
      return { url, headers, authed: true };
    }
    if (this.opts.apiKey) url += (url.includes("?") ? "&" : "?") + `key=${encodeURIComponent(this.opts.apiKey)}`;
    return { url, headers, authed: false };
  }
  explain(status, payload, what, authed) {
    const err = Array.isArray(payload) ? payload[0]?.error : payload?.error;
    const code = err?.status ? ` ${err.status}` : "";
    const detail = err?.message ? `: ${err.message}` : "";
    let hint = "";
    if (status === 401 || status === 403) {
      hint = authed ? ` The server's service account may lack access: give it the "Cloud Datastore User" role on the Firebase project, and check that the project id in firebase-applet-config.json is the live project.` : " The server has no Google credentials, so it called Firestore anonymously and the security rules refused it. On Cloud Run this is automatic (service account); on a PC set GOOGLE_APPLICATION_CREDENTIALS.";
    } else if (status === 404) {
      hint = " The Firestore database was not found: create it in the Firebase console (Build > Firestore Database > Create database) and check firestoreDatabaseId in firebase-applet-config.json.";
    }
    return `Firestore ${what} failed: HTTP ${status}${code}${detail}.${hint}`;
  }
  /** One JSON request with a timeout and up to 3 tries on network errors / 5xx / 429. All calls are idempotent. */
  async call(method, urlPath2, body, what, allow404 = false) {
    const prepared = await this.prepare(`${this.base}/${urlPath2}`);
    let lastNetworkError = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(prepared.url, {
          method,
          headers: body !== void 0 ? { ...prepared.headers, "Content-Type": "application/json" } : prepared.headers,
          body: body !== void 0 ? JSON.stringify(body) : void 0,
          signal: AbortSignal.timeout(this.opts.timeoutMs ?? 2e4)
        });
        const text2 = await res.text();
        let json = null;
        try {
          json = text2 ? JSON.parse(text2) : null;
        } catch (_e) {
          json = null;
        }
        if (res.ok) return { status: res.status, json };
        if (res.status === 404 && allow404) return { status: 404, json };
        if ((res.status === 401 || res.status === 403) && this.opts.contextTokenProvider) {
          const userToken = this.opts.contextTokenProvider();
          if (userToken && prepared.headers.Authorization !== `Bearer ${userToken}`) {
            try {
              const fallbackHeaders = {
                ...prepared.headers,
                Authorization: `Bearer ${userToken}`,
                ...body !== void 0 ? { "Content-Type": "application/json" } : {}
              };
              const fbRes = await fetch(prepared.url, {
                method,
                headers: fallbackHeaders,
                body: body !== void 0 ? JSON.stringify(body) : void 0,
                signal: AbortSignal.timeout(this.opts.timeoutMs ?? 2e4)
              });
              const fbText = await fbRes.text();
              let fbJson = null;
              try {
                fbJson = fbText ? JSON.parse(fbText) : null;
              } catch (_e) {
                fbJson = null;
              }
              if (fbRes.ok) return { status: fbRes.status, json: fbJson };
              if (fbRes.status === 404 && allow404) return { status: 404, json: fbJson };
            } catch (_fallbackErr) {
            }
          }
        }
        if (RETRYABLE.has(res.status) && attempt < 2) {
          await sleep(300 * (attempt + 1));
          continue;
        }
        throw new FirestoreError(this.explain(res.status, json, what, prepared.authed), res.status);
      } catch (err) {
        if (err instanceof FirestoreError) throw err;
        lastNetworkError = err;
        if (attempt < 2) await sleep(300 * (attempt + 1));
      }
    }
    throw new FirestoreError(
      `Firestore ${what} failed: cannot reach the database (${lastNetworkError?.message || "network error"}).`
    );
  }
  async getDoc(docPath) {
    const p = cleanPath(docPath);
    const { status, json } = await this.call("GET", `${this.root}/${urlPath(p)}`, void 0, `read of ${p}`, true);
    if (status === 404) return null;
    return fromFirestoreDoc(json);
  }
  async listDocs(collectionPath, query = {}) {
    const p = cleanPath(collectionPath);
    const parts = p.split("/");
    const collectionId = parts[parts.length - 1];
    const parent = parts.slice(0, -1).join("/");
    const structuredQuery = { from: [{ collectionId }] };
    const filters = (query.where || []).map((w) => ({
      fieldFilter: { field: { fieldPath: fieldPathToken(w.field) }, op: "EQUAL", value: toFirestoreValue(w.value) }
    }));
    if (filters.length === 1) structuredQuery.where = filters[0];
    else if (filters.length > 1) structuredQuery.where = { compositeFilter: { op: "AND", filters } };
    if (query.orderBy) {
      structuredQuery.orderBy = [
        {
          field: { fieldPath: fieldPathToken(query.orderBy.field) },
          direction: query.orderBy.dir === "desc" ? "DESCENDING" : "ASCENDING"
        }
      ];
    }
    if (query.limit !== void 0) structuredQuery.limit = query.limit;
    const { json } = await this.call(
      "POST",
      `${this.root}${parent ? "/" + urlPath(parent) : ""}:runQuery`,
      { structuredQuery },
      `query of ${p}`
    );
    const docs = [];
    for (const item of Array.isArray(json) ? json : []) {
      if (!item?.document) continue;
      const docPath = String(item.document.name).split("/documents/")[1];
      docs.push({ id: docPath.split("/").pop() || "", path: docPath, data: fromFirestoreDoc(item.document) });
    }
    return docs;
  }
  async commit(writes) {
    if (writes.length === 0) return;
    if (writes.length > MAX_WRITES_PER_COMMIT) {
      throw new Error(`commit() takes at most ${MAX_WRITES_PER_COMMIT} writes, got ${writes.length}`);
    }
    const root = this.root;
    const body = {
      writes: writes.map((w) => {
        const p = cleanPath(w.path);
        if (w.op === "delete") return { delete: `${root}/${p}` };
        const fields = {};
        for (const [k, v] of Object.entries(w.data || {})) if (v !== void 0) fields[k] = toFirestoreValue(v);
        return {
          update: { name: `${root}/${p}`, fields },
          // merge = only the listed top-level fields change; without a mask the document is replaced
          ...w.merge ? { updateMask: { fieldPaths: Object.keys(fields).map(fieldPathToken) } } : {}
        };
      })
    };
    await this.call("POST", `${root}:commit`, body, `write of ${writes.length} document(s) (${writes[0].path}${writes.length > 1 ? ", ..." : ""})`);
  }
};
var LocalBackend = class {
  constructor(file) {
    this.kind = "local";
    this.docs = /* @__PURE__ */ new Map();
    this.file = file ? path.resolve(process.cwd(), file) : null;
    if (this.file && fs.existsSync(this.file)) {
      try {
        const data = JSON.parse(fs.readFileSync(this.file, "utf8"));
        for (const [k, v] of Object.entries(data)) this.docs.set(k, v);
      } catch (_e) {
      }
    }
  }
  persist() {
    if (!this.file) return;
    fs.writeFileSync(this.file, JSON.stringify(Object.fromEntries(this.docs), null, 2), "utf8");
  }
  async getDoc(docPath) {
    const v = this.docs.get(cleanPath(docPath));
    return v === void 0 ? null : clone(v);
  }
  async listDocs(collectionPath, query = {}) {
    const prefix = cleanPath(collectionPath) + "/";
    let out = [];
    for (const [k, v] of this.docs.entries()) {
      if (!k.startsWith(prefix)) continue;
      const rest = k.slice(prefix.length);
      if (rest.includes("/")) continue;
      out.push({ id: rest, path: k, data: clone(v) });
    }
    for (const w of query.where || []) out = out.filter((d) => d.data && d.data[w.field] === w.value);
    if (query.orderBy) {
      const { field, dir } = query.orderBy;
      out.sort((a, b) => {
        const va = a.data?.[field];
        const vb = b.data?.[field];
        const c = va > vb ? 1 : va < vb ? -1 : 0;
        return dir === "desc" ? -c : c;
      });
    }
    if (query.limit !== void 0) out = out.slice(0, query.limit);
    return out;
  }
  async commit(writes) {
    for (const w of writes) {
      const p = cleanPath(w.path);
      if (w.op === "delete") {
        this.docs.delete(p);
      } else if (w.merge) {
        this.docs.set(p, { ...this.docs.get(p) || {}, ...clone(w.data) });
      } else {
        this.docs.set(p, clone(w.data));
      }
    }
    this.persist();
  }
};
function querySnap(docs) {
  return { docs, empty: docs.length === 0, size: docs.length, forEach: (fn) => docs.forEach(fn) };
}
var DocRef = class {
  constructor(db, docPath) {
    this.db = db;
    this.path = cleanPath(docPath);
  }
  get id() {
    return this.path.split("/").pop() || "";
  }
  collection(sub) {
    return new CollectionRef(this.db, `${this.path}/${cleanPath(sub)}`);
  }
  async get() {
    const data = await this.db.backend().getDoc(this.path);
    return { id: this.id, exists: data !== null, data: () => data === null ? void 0 : data, ref: this };
  }
  async set(data, options) {
    await this.db.backend().commit([{ op: "set", path: this.path, data, merge: options?.merge }]);
  }
  async delete() {
    await this.db.backend().commit([{ op: "delete", path: this.path }]);
  }
};
var Query = class _Query {
  constructor(db, collectionPath, opts = {}) {
    this.db = db;
    this.collectionPath = collectionPath;
    this.opts = opts;
  }
  where(field, op, value) {
    if (op !== "==") throw new Error(`Only "==" filters are supported (got "${op}")`);
    return new _Query(this.db, this.collectionPath, {
      ...this.opts,
      where: [...this.opts.where || [], { field, value }]
    });
  }
  orderBy(field, dir = "asc") {
    return new _Query(this.db, this.collectionPath, { ...this.opts, orderBy: { field, dir } });
  }
  limit(count) {
    return new _Query(this.db, this.collectionPath, { ...this.opts, limit: count });
  }
  async get() {
    const found = await this.db.backend().listDocs(this.collectionPath, this.opts);
    return querySnap(
      found.map((d) => ({
        id: d.id,
        exists: true,
        data: () => d.data,
        ref: new DocRef(this.db, d.path)
      }))
    );
  }
};
var CollectionRef = class extends Query {
  constructor(db, collectionPath) {
    super(db, cleanPath(collectionPath));
  }
  get path() {
    return this.collectionPath;
  }
  doc(id) {
    const docId = id || Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
    return new DocRef(this.db, `${this.collectionPath}/${docId}`);
  }
  async add(data) {
    const ref2 = this.doc();
    await ref2.set(data);
    return ref2;
  }
};
var Batch = class {
  constructor(db) {
    this.db = db;
    this.writes = [];
  }
  set(ref2, data, options) {
    this.writes.push({ op: "set", path: ref2.path, data, merge: options?.merge });
    return this;
  }
  delete(ref2) {
    this.writes.push({ op: "delete", path: ref2.path });
    return this;
  }
  get size() {
    return this.writes.length;
  }
  /** Saves everything, in commits of at most 400 writes. Throws on the first failed commit. */
  async commit() {
    for (let i = 0; i < this.writes.length; i += MAX_WRITES_PER_COMMIT) {
      await this.db.backend().commit(this.writes.slice(i, i + MAX_WRITES_PER_COMMIT));
    }
    this.writes = [];
  }
};
var Db = class {
  constructor(getBackend) {
    this.getBackend = getBackend;
  }
  backend() {
    return this.getBackend();
  }
  get kind() {
    return this.getBackend().kind;
  }
  collection(collectionPath) {
    return new CollectionRef(this, collectionPath);
  }
  batch() {
    return new Batch(this);
  }
  /** Writes health/ping and reads it back. Throws with the reason when the database is not usable. */
  async healthCheck() {
    const time = (/* @__PURE__ */ new Date()).toISOString();
    await this.backend().commit([{ op: "set", path: "health/ping", data: { time } }]);
    const back = await this.backend().getDoc("health/ping");
    if (!back || back.time !== time) {
      throw new Error("Health ping verify failed: the value read back does not match the value written.");
    }
  }
};
function createDb(getBackend) {
  return new Db(getBackend);
}
function createFirestoreBackend(opts) {
  return new FirestoreRestBackend(opts);
}
function createLocalBackend(file) {
  return new LocalBackend(file);
}

// server-pg.ts
var BIG_READ_BYTES = 256 * 1024;
var logBig = (what, rows) => {
  try {
    const bytes = JSON.stringify(rows).length;
    if (bytes >= BIG_READ_BYTES) console.log(`[db-read] ${what} ${(bytes / 1024).toFixed(0)} KB`);
  } catch (_e) {
  }
};
var clean = (p) => p.replace(/^\/+|\/+$/g, "");
var parentOf = (p) => p.split("/").slice(0, -1).join("/");
var DDL = [
  `CREATE TABLE IF NOT EXISTS doc_store (
     path text PRIMARY KEY,
     parent text NOT NULL,
     id text NOT NULL,
     data jsonb NOT NULL,
     updated_at timestamptz NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS doc_store_parent_idx ON doc_store (parent)`
];
var PgDocBackend = class {
  constructor(connectionString) {
    this.kind = "postgres";
    this.ready = null;
    this.sql = neon(connectionString);
  }
  init() {
    this.ready ??= (async () => {
      for (const stmt of DDL) await this.sql.query(stmt);
    })().catch((e) => {
      this.ready = null;
      throw e;
    });
    return this.ready;
  }
  async getDoc(docPath) {
    await this.init();
    const rows = await this.sql.query("SELECT data FROM doc_store WHERE path = $1", [clean(docPath)]);
    logBig(clean(docPath), rows);
    return rows.length ? rows[0].data : null;
  }
  async listDocs(collectionPath, query = {}) {
    await this.init();
    const col = clean(collectionPath);
    const params = [col];
    let text2 = "SELECT path, id, data FROM doc_store WHERE parent = $1";
    for (const w of query.where || []) {
      params.push(w.field, JSON.stringify(w.value));
      text2 += ` AND data -> $${params.length - 1} = $${params.length}::jsonb`;
    }
    if (query.orderBy) {
      params.push(query.orderBy.field);
      text2 += ` ORDER BY data -> $${params.length} ${query.orderBy.dir === "desc" ? "DESC" : "ASC"}`;
    }
    if (query.limit !== void 0) {
      params.push(query.limit);
      text2 += ` LIMIT $${params.length}`;
    }
    const rows = await this.sql.query(text2, params);
    logBig(`${col} (${rows.length} docs)`, rows);
    return rows.map((r) => ({ id: r.id, path: r.path, data: r.data }));
  }
  async commit(writes) {
    if (writes.length > MAX_WRITES_PER_COMMIT) {
      throw new Error(`commit() takes at most ${MAX_WRITES_PER_COMMIT} writes, got ${writes.length}`);
    }
    if (!writes.length) return;
    await this.init();
    const stmts = writes.map((w) => {
      const p = clean(w.path);
      if (w.op === "delete") return this.sql.query("DELETE FROM doc_store WHERE path = $1", [p]);
      const conflict = w.merge ? "doc_store.data || EXCLUDED.data" : "EXCLUDED.data";
      return this.sql.query(
        `INSERT INTO doc_store (path, parent, id, data) VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (path) DO UPDATE SET data = ${conflict}, updated_at = now()`,
        [p, parentOf(p), p.split("/").pop(), JSON.stringify(w.data ?? {})]
      );
    });
    await this.sql.transaction(stmts);
  }
};
function createPgBackend(connectionString) {
  return new PgDocBackend(connectionString);
}

// server-env.ts
import dotenv from "dotenv";
var loaded = false;
function loadEnv() {
  if (loaded) return;
  loaded = true;
  dotenv.config({ path: [".env.local", ".env"], quiet: true });
}

// server-service-account.ts
var fallbackServiceAccount = {
  type: "service_account",
  project_id: "tsc-data-506812",
  private_key_id: "",
  private_key: "",
  client_email: "firebase-adminsdk-fbsvc@tsc-data-506812.iam.gserviceaccount.com",
  client_id: "",
  auth_uri: "https://accounts.google.com/o/oauth2/auth",
  token_uri: "https://oauth2.googleapis.com/token",
  auth_provider_x509_cert_url: "https://www.googleapis.com/oauth2/v1/certs",
  client_x509_cert_url: "https://www.googleapis.com/robot/v1/metadata/x509/firebase-adminsdk-fbsvc%40tsc-data-506812.iam.gserviceaccount.com",
  universe_domain: "googleapis.com"
};

// server-firebase-admin.ts
loadEnv();
var requestContext = new AsyncLocalStorage();
function getServiceAccountCredential() {
  let saRaw = process.env.FIREBASE_SERVICE_ACCOUNT || process.env.GCP_SERVICE_ACCOUNT;
  if (!saRaw) {
    const candidatePaths = [
      path2.resolve(process.cwd(), "service-account.json"),
      path2.resolve(process.cwd(), "..", "service-account.json"),
      path2.resolve("/app/applet", "service-account.json"),
      path2.resolve("/app", "service-account.json")
    ];
    for (const p of candidatePaths) {
      if (fs2.existsSync(p)) {
        try {
          saRaw = fs2.readFileSync(p, "utf8");
          if (saRaw) break;
        } catch (_e) {
        }
      }
    }
  }
  if (saRaw) {
    try {
      const parsed = JSON.parse(saRaw.startsWith("{") ? saRaw : Buffer.from(saRaw, "base64").toString("utf8"));
      return cert(parsed);
    } catch (_e) {
    }
  }
  if (fallbackServiceAccount && fallbackServiceAccount.private_key) {
    try {
      return cert(fallbackServiceAccount);
    } catch (_e) {
    }
  }
  return null;
}
var explicitCredential = getServiceAccountCredential();
function projectId() {
  if (fallbackServiceAccount && fallbackServiceAccount.project_id) {
    return fallbackServiceAccount.project_id;
  }
  return process.env.FIRESTORE_PROJECT_ID || firebaseConfig.projectId || process.env.GCP_PROJECT || process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || "";
}
var targetProjectId = projectId();
var defaultApp = getApps().find((a) => a.name === "[DEFAULT]");
if (defaultApp && defaultApp.options?.projectId !== targetProjectId) {
  try {
    deleteApp(defaultApp);
  } catch (_e) {
  }
}
var app = getApps().find((a) => a.name === "tsc-admin-app" || a.options?.projectId === targetProjectId);
if (!app) {
  app = initializeApp(
    explicitCredential ? { credential: explicitCredential, projectId: targetProjectId } : { projectId: targetProjectId },
    "tsc-admin-app"
  );
}
var adminAuth = getAuth(app);
var allowedProjectIds = Array.from(
  new Set(
    [
      targetProjectId,
      firebaseConfig.projectId,
      fallbackServiceAccount?.project_id,
      "ai-studio-tscagentdashboar-4a25c7aa-a6fe-4950-9680-a3794ae11803",
      process.env.FIRESTORE_PROJECT_ID,
      process.env.GCP_PROJECT
    ].filter((p) => Boolean(p))
  )
);
var clientAuth = null;
if (firebaseConfig.projectId && firebaseConfig.projectId !== targetProjectId) {
  try {
    const existing = getApps().find((a) => a.name === "client-auth-app");
    const clientApp = existing || initializeApp({ projectId: firebaseConfig.projectId }, "client-auth-app");
    clientAuth = getAuth(clientApp);
  } catch (e) {
  }
}
var cachedPublicKeys = {};
var keysExpireAt = 0;
async function getGooglePublicKeys() {
  if (Date.now() < keysExpireAt && Object.keys(cachedPublicKeys).length > 0) {
    return cachedPublicKeys;
  }
  const res = await fetch("https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com");
  const cacheControl = res.headers.get("cache-control") || "";
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAge = maxAgeMatch ? parseInt(maxAgeMatch[1], 10) : 3600;
  keysExpireAt = Date.now() + maxAge * 1e3;
  cachedPublicKeys = await res.json();
  return cachedPublicKeys;
}
async function verifyFirebaseIdToken(token) {
  try {
    return await adminAuth.verifyIdToken(token);
  } catch (err) {
    if (clientAuth) {
      try {
        return await clientAuth.verifyIdToken(token);
      } catch (_e) {
      }
    }
    const parts = token.split(".");
    if (parts.length !== 3) throw err;
    let header;
    let payload;
    try {
      header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
      payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    } catch {
      throw err;
    }
    if (!allowedProjectIds.includes(payload.aud)) {
      throw new Error(
        `Firebase ID token has incorrect "aud" claim. Expected one of [${allowedProjectIds.join(", ")}] but got "${payload.aud}".`
      );
    }
    if (payload.iss !== `https://securetoken.google.com/${payload.aud}`) {
      throw new Error(`Firebase ID token has incorrect "iss" claim: "${payload.iss}".`);
    }
    const now = Math.floor(Date.now() / 1e3);
    if (payload.exp && payload.exp < now) {
      throw new Error("Firebase ID token has expired.");
    }
    const keys = await getGooglePublicKeys();
    const certStr = keys[header.kid];
    if (!certStr) {
      throw new Error(`Firebase ID token has "kid" claim which does not correspond to a known public key.`);
    }
    const verifier = crypto.createVerify("RSA-SHA256");
    verifier.update(`${parts[0]}.${parts[1]}`);
    const valid = verifier.verify(certStr, parts[2], "base64url");
    if (!valid) {
      throw new Error("Firebase ID token signature verification failed.");
    }
    return payload;
  }
}
var credential = explicitCredential;
var tokenRetryAt = 0;
async function serviceAccountToken() {
  if (Date.now() < tokenRetryAt) return null;
  try {
    if (credential === null) {
      credential = getServiceAccountCredential() || applicationDefault();
    }
    const t = await credential.getAccessToken();
    return t?.access_token || null;
  } catch (_e) {
    credential = null;
    tokenRetryAt = Date.now() + 15e3;
    return null;
  }
}
function buildBackend() {
  loadEnv();
  const mode = (process.env.DB_MODE || "firestore").toLowerCase();
  if (mode === "local") {
    const file = process.env.DB_LOCAL_FILE;
    console.warn("[db] DB_MODE=local: using a local store, NOT Firestore. Never use this for the live app.");
    return createLocalBackend(file === "none" ? null : file || "local-db.json");
  }
  if (mode === "postgres") {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DB_MODE=postgres needs DATABASE_URL.");
    return createPgBackend(url);
  }
  if (mode !== "firestore") {
    throw new Error(`Unknown DB_MODE "${mode}". Use "firestore" (default), "postgres" or "local".`);
  }
  return createFirestoreBackend({
    projectId: projectId(),
    databaseId: firebaseConfig.firestoreDatabaseId || "(default)",
    apiKey: firebaseConfig.apiKey,
    tokenProvider: serviceAccountToken,
    contextTokenProvider: () => requestContext.getStore()?.idToken || null,
    emulatorHost: process.env.FIRESTORE_EMULATOR_HOST,
    restBase: process.env.FIRESTORE_REST_BASE
  });
}
var backend = null;
var adminDb = createDb(() => backend ??= buildBackend());

// src/shared/incentive.ts
function normalizeEmail(email) {
  if (!email || typeof email !== "string") return "";
  return email.trim().toLowerCase();
}
function roundHalfUp(x) {
  return Math.floor(x + 0.5 + 1e-9);
}
function safeNum(val) {
  if (val === null || val === void 0 || val === "") return 0;
  const n = Number(val);
  return isNaN(n) ? 0 : n;
}
function parseToISTDateString(val) {
  if (!val) return "";
  if (typeof val === "number") {
    const excelEpoch = new Date(Date.UTC(1899, 11, 30));
    const ms = Math.round(val * 86400 * 1e3);
    const d2 = new Date(excelEpoch.getTime() + ms);
    const istString = d2.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    return istString;
  }
  if (val instanceof Date) {
    return val.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  }
  const str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return str;
  }
  const d = new Date(str);
  if (!isNaN(d.getTime())) {
    return d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  }
  return str;
}
function aggregateAgent(rows, qualityRow) {
  const normalizedRows = rows.map((r) => {
    const dateStr = parseToISTDateString(r.Date);
    const calls = safeNum(r.Inbound_Calls);
    const dayBlank = r.Day === void 0 || r.Day === null || String(r.Day).trim() === "";
    const day = dayBlank && calls > 0 ? 1 : safeNum(r.Day);
    return {
      raw: r,
      date: dateStr,
      sales: safeNum(r.Sales),
      orders: safeNum(r.Count_of_Orders),
      connects: safeNum(r.Unique_Connects),
      // null when the row has no Outbound_Calls at all (older syncs), so those days are not shown as 0
      outbound: r.Outbound_Calls === void 0 || r.Outbound_Calls === null || String(r.Outbound_Calls).trim() === "" ? null : safeNum(r.Outbound_Calls),
      talkSeconds: safeNum(r.Talk_Time_Minutes) * 60,
      visitsBooked: safeNum(r.Store_Visits),
      visitsAttributed: safeNum(r.Store_Visits),
      day,
      calls,
      avgTalkSec: safeNum(r.Avg_TT_per_day)
    };
  });
  normalizedRows.sort((a, b) => a.date.localeCompare(b.date));
  const totals = {
    sales: 0,
    orders: 0,
    connects: 0,
    talkSeconds: 0,
    visitsBooked: 0,
    visitsAttributed: 0,
    activeDays: 0
  };
  const dailyMap = /* @__PURE__ */ new Map();
  let psCalls = 0;
  let psWeightedSum = 0;
  let psWeightCalls = 0;
  let psSum = 0;
  let psRows = 0;
  const ttByDate = /* @__PURE__ */ new Map();
  for (const nr of normalizedRows) {
    totals.sales += nr.sales;
    totals.orders += nr.orders;
    totals.connects += nr.connects;
    totals.talkSeconds += nr.talkSeconds;
    totals.visitsBooked += nr.visitsBooked;
    totals.visitsAttributed += nr.visitsAttributed;
    totals.activeDays += nr.day;
    psCalls += nr.calls;
    if (nr.avgTalkSec > 0) {
      psWeightedSum += nr.avgTalkSec * nr.calls;
      psWeightCalls += nr.calls;
      if (nr.day > 0) {
        psSum += nr.avgTalkSec;
        psRows += 1;
      }
      const acc = ttByDate.get(nr.date) ?? { num: 0, calls: 0, sum: 0, n: 0 };
      acc.num += nr.avgTalkSec * nr.calls;
      acc.calls += nr.calls;
      acc.sum += nr.avgTalkSec;
      acc.n += 1;
      ttByDate.set(nr.date, acc);
    }
    if (dailyMap.has(nr.date)) {
      const existing = dailyMap.get(nr.date);
      existing.sales += nr.sales;
      existing.orders += nr.orders;
      existing.connects += nr.connects;
      if (nr.outbound !== null) existing.outbound = (existing.outbound ?? 0) + nr.outbound;
      existing.talkSeconds += nr.talkSeconds;
      existing.visitsBooked += nr.visitsBooked;
      existing.visitsAttributed += nr.visitsAttributed;
      existing.day += nr.day;
      existing.calls = (existing.calls ?? 0) + nr.calls;
    } else {
      dailyMap.set(nr.date, {
        date: nr.date,
        sales: nr.sales,
        orders: nr.orders,
        connects: nr.connects,
        ...nr.outbound !== null ? { outbound: nr.outbound } : {},
        talkSeconds: nr.talkSeconds,
        visitsBooked: nr.visitsBooked,
        visitsAttributed: nr.visitsAttributed,
        day: nr.day,
        calls: nr.calls
      });
    }
  }
  totals.calls = psCalls;
  totals.ttWeightedSum = psWeightedSum;
  totals.ttWeightCalls = psWeightCalls;
  totals.ttSum = psSum;
  totals.ttRows = psRows;
  const daily = Array.from(dailyMap.values()).sort(
    (a, b) => a.date.localeCompare(b.date)
  );
  for (const entry of daily) {
    const acc = ttByDate.get(entry.date);
    if (acc) {
      const avg = acc.calls > 0 ? acc.num / acc.calls : acc.sum / acc.n;
      entry.avgTalkSec = Math.round(avg * 10) / 10;
    }
  }
  const latestRowItem = normalizedRows.length > 0 ? normalizedRows[normalizedRows.length - 1] : null;
  const latestRaw = latestRowItem ? latestRowItem.raw : {};
  const profile = {
    name: String(latestRaw.Agent_Name || "").trim(),
    officialEmail: normalizeEmail(latestRaw.Agent_Email_Official),
    personalEmail: normalizeEmail(latestRaw.Agent_Email_Personal),
    location: String(latestRaw.Agent_Location || "").trim(),
    agentTierRaw: String(latestRaw.Agent_Tier || "").trim(),
    tlOfficialEmail: normalizeEmail(latestRaw.TL_Official_Email),
    tlPersonalEmail: normalizeEmail(latestRaw.TL_Personal_Email)
  };
  const lastDataDate = latestRowItem ? latestRowItem.date : "";
  let quality = { audits: 0, score: 0 };
  if (qualityRow) {
    quality = {
      audits: safeNum(qualityRow.Total_Audits),
      score: safeNum(qualityRow.Average_Audit_Score)
    };
  }
  return {
    profile,
    totals,
    daily,
    quality,
    lastDataDate
  };
}
function metricsFromTotals(totals, quality, absentDays) {
  let avgConnects = 0;
  let avgTalkMinutes = 0;
  if (totals.activeDays > 0) {
    avgConnects = roundHalfUp(totals.connects / totals.activeDays);
    avgTalkMinutes = roundHalfUp(totals.talkSeconds / 60 / totals.activeDays);
  }
  let qualityScore = null;
  if (quality.audits > 0) {
    qualityScore = roundHalfUp(quality.score);
  }
  return {
    sales: totals.sales,
    avgConnects,
    avgTalkMinutes,
    qualityScore,
    visitsAttributed: totals.visitsAttributed,
    absentDays,
    activeDays: totals.activeDays
  };
}
function evaluateBonusBand(value, config, className) {
  if (value === null) {
    return { value: null, band: "None", amount: 0 };
  }
  let band = "None";
  if (value >= config.high) {
    band = "High";
  } else if (value >= config.mid) {
    band = "Mid";
  }
  let amount = 0;
  if (band !== "None") {
    const classAmounts = config.amounts[className] || [0, 0];
    amount = band === "High" ? classAmounts[0] : classAmounts[1];
  }
  return {
    value,
    band,
    amount
  };
}
function evaluateOp(val, op, threshold) {
  switch (op) {
    case "<":
      return val < threshold;
    case "<=":
      return val <= threshold;
    case ">":
      return val > threshold;
    case ">=":
      return val >= threshold;
    case "=":
      return val === threshold;
    default:
      return false;
  }
}
function calculateFromMetrics(metrics, plan) {
  let activeClass = { name: "NQ", abovePct: 0, rate: 0 };
  const target = Math.round(plan.target);
  const sales = Math.round(metrics.sales);
  for (const c of plan.classes) {
    const reached = plan.classMode === "slab" ? sales >= Math.round(c.minSales ?? 0) : sales * 100 > target * c.abovePct;
    if (reached) {
      activeClass = c;
    }
  }
  const achievementPct = target > 0 ? Math.round(metrics.sales / target * 1e4) / 100 : 0;
  const on = (k) => !(plan.disabled || []).includes(k);
  const ladderCfg = on("ladder") && plan.ladder && plan.ladder.steps?.length ? plan.ladder : void 0;
  const below100 = target > 0 && sales < target;
  let ladder;
  if (ladderCfg) {
    const steps = [...ladderCfg.steps].sort((a, b) => a.minPct - b.minPct);
    let stepIdx = -1;
    if (below100) steps.forEach((st, i) => {
      if (sales * 100 >= target * st.minPct) stepIdx = i;
    });
    const reached = stepIdx >= 0 ? steps[stepIdx] : null;
    const allowed = ladderCfg.combine !== "onlyNQ" || activeClass.name === "NQ";
    const amount = reached && allowed ? ladderCfg.payType === "rate" ? roundHalfUp(metrics.sales * reached.value) : Math.round(reached.value) : 0;
    ladder = { step: stepIdx + 1, minPct: reached?.minPct ?? 0, amount, below100, replacedClass: ladderCfg.combine === "replace" && below100 };
  }
  const revenueIncentiveGross = on("revenue") && !ladder?.replacedClass ? roundHalfUp(metrics.sales * activeClass.rate) : 0;
  const kickerCfg = on("kicker") ? plan.kicker : void 0;
  let kicker;
  if (kickerCfg) {
    const activeDays = metrics.activeDays ?? 0;
    const met = activeDays >= kickerCfg.minActiveDays && metrics.qualityScore !== null && metrics.qualityScore >= kickerCfg.minQuality;
    kicker = { met, activeDays, amount: met ? Math.round(kickerCfg.amount) : 0 };
  }
  const offBand = (value) => ({ value, band: "None", amount: 0 });
  const qualityBonus = on("quality") ? evaluateBonusBand(metrics.qualityScore, plan.bonuses.quality, activeClass.name) : offBand(metrics.qualityScore);
  const connectsBonus = on("connects") ? evaluateBonusBand(metrics.avgConnects, plan.bonuses.connects, activeClass.name) : offBand(metrics.avgConnects);
  const talkBonus = on("talkMinutes") ? evaluateBonusBand(metrics.avgTalkMinutes, plan.bonuses.talkMinutes, activeClass.name) : offBand(metrics.avgTalkMinutes);
  let riderTier = 0;
  let riderAmount = 0;
  const sortedVisitTiers = [...plan.visitTiers].sort((a, b) => a.min - b.min);
  for (const vt of on("visits") ? sortedVisitTiers : []) {
    if (metrics.visitsAttributed >= vt.min) {
      riderTier = vt.tier;
      riderAmount = vt.payout;
    }
  }
  const deductions = [];
  let totalDeductionsAmount = 0;
  if (on("revenue") && plan.deductionRules && plan.deductionRules.length > 0) {
    for (const rule of plan.deductionRules) {
      let metricVal = null;
      if (rule.metric === "absentDays") {
        metricVal = metrics.absentDays;
      } else if (rule.metric === "qualityScore") {
        metricVal = metrics.qualityScore;
      }
      if (metricVal === null) continue;
      if (evaluateOp(metricVal, rule.op, rule.threshold)) {
        let ruleAmount = 0;
        if (rule.type === "fixed") {
          ruleAmount = rule.value;
        } else if (rule.type === "percent") {
          ruleAmount = roundHalfUp(revenueIncentiveGross * rule.value / 100);
        }
        deductions.push({ rule, amount: ruleAmount });
        totalDeductionsAmount += ruleAmount;
      }
    }
  }
  const revenueIncentiveNet = Math.max(0, revenueIncentiveGross - totalDeductionsAmount);
  const total = revenueIncentiveNet + qualityBonus.amount + connectsBonus.amount + talkBonus.amount + riderAmount + (ladder?.amount ?? 0) + (kicker?.amount ?? 0);
  return {
    achievementPct,
    className: activeClass.name,
    rate: activeClass.rate,
    revenueIncentiveGross,
    deductions,
    revenueIncentiveNet,
    quality: qualityBonus,
    connects: connectsBonus,
    talk: talkBonus,
    rider: {
      tier: riderTier,
      amount: riderAmount
    },
    ...ladder ? { ladder } : {},
    ...kicker ? { kicker } : {},
    total
  };
}
function normalizeTierKey(value) {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}
function resolveAgentType(tierMap, rawTier) {
  const key = normalizeTierKey(rawTier);
  if (!tierMap || !key) return null;
  for (const [label, type] of Object.entries(tierMap)) {
    if (normalizeTierKey(label) === key) return type;
  }
  return null;
}
function preSalesMetricsFromTotals(totals, quality, plan) {
  const days = totals.activeDays;
  const avgCalls = days > 0 ? roundHalfUp((totals.calls ?? 0) / days) : 0;
  let avgTalkSeconds = 0;
  const weightCalls = totals.ttWeightCalls ?? 0;
  const rows = totals.ttRows ?? 0;
  if (plan.talkMethod === "weighted" && weightCalls > 0) {
    avgTalkSeconds = roundHalfUp((totals.ttWeightedSum ?? 0) / weightCalls);
  } else if (rows > 0) {
    avgTalkSeconds = roundHalfUp((totals.ttSum ?? 0) / rows);
  }
  return {
    avgCalls,
    avgTalkSeconds,
    qualityScore: quality.audits > 0 ? roundHalfUp(quality.score) : null
  };
}
function pickPreSalesTier(tiers, value) {
  let tier = 0;
  let payout = 0;
  [...tiers].sort((a, b) => a.min - b.min).forEach((t, i) => {
    if (value >= t.min) {
      tier = i + 1;
      payout = t.payout;
    }
  });
  return { tier, payout };
}
function calculatePreSales(metrics, plan) {
  const on = (k) => !(plan.disabled || []).includes(k);
  const eligible = !on("qualityGate") || metrics.qualityScore !== null && metrics.qualityScore >= plan.qualityGate;
  const none = { tier: 0, payout: 0 };
  const callsPick = on("calls") ? pickPreSalesTier(plan.calls, metrics.avgCalls) : none;
  const talkPick = on("talkSeconds") ? pickPreSalesTier(plan.talkSeconds, metrics.avgTalkSeconds) : none;
  const callsAmount = eligible ? callsPick.payout : 0;
  const talkAmount = eligible ? talkPick.payout : 0;
  return {
    achievementPct: 0,
    className: "PS",
    rate: 0,
    revenueIncentiveGross: 0,
    deductions: [],
    revenueIncentiveNet: 0,
    quality: { value: metrics.qualityScore, band: "None", amount: 0 },
    connects: { value: null, band: "None", amount: 0 },
    talk: { value: null, band: "None", amount: 0 },
    rider: { tier: 0, amount: 0 },
    total: callsAmount + talkAmount,
    preSales: {
      qualityScore: metrics.qualityScore,
      qualityGate: plan.qualityGate,
      eligible,
      calls: {
        value: metrics.avgCalls,
        tier: callsPick.tier,
        payout: callsPick.payout,
        amount: callsAmount
      },
      talk: {
        value: metrics.avgTalkSeconds,
        tier: talkPick.tier,
        payout: talkPick.payout,
        amount: talkAmount
      },
      potentialTotal: callsPick.payout + talkPick.payout
    }
  };
}

// src/shared/cycleRules.ts
var CLASS_LETTERS = "ABCDEFGH";
var MAX_CLASSES = CLASS_LETTERS.length;
var classNameAt = (i) => i === 0 ? "NQ" : CLASS_LETTERS[i - 1];
var BONUS_LABELS = {
  quality: "Quality score",
  connects: "Unique connects a day",
  talkMinutes: "Talk minutes a day"
};
var REVENUE_TYPES = [
  { key: "revenue", label: "Revenue incentive (class rate)" },
  { key: "quality", label: "Quality bonus" },
  { key: "connects", label: "Connects bonus" },
  { key: "talkMinutes", label: "Talk time bonus" },
  { key: "visits", label: "Store-visit rider" },
  { key: "ladder", label: "Achievement Ladder (below 100%)" },
  { key: "kicker", label: "Behaviour Kicker" }
];
var PRE_SALES_TYPES = [
  { key: "calls", label: "Calls incentive" },
  { key: "talkSeconds", label: "Talk time incentive" },
  { key: "qualityGate", label: "Quality gate (off: pays whatever the Quality Score)" }
];
function checkDisabled(raw, all) {
  const list = Array.isArray(raw) ? raw : [];
  return all.map((t) => t.key).filter((k) => list.includes(k));
}
var MAX_TIERS = 6;
var MAX_LOCATIONS = 10;
var MAX_DEDUCTIONS = 10;
var CYCLE_ID_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;
var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function sheetIdOf(url) {
  const m = String(url || "").match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9-_]{20,})/);
  return m ? m[1] : null;
}
var REPORT_TAB_KEYS = {
  cohortRows: "Anirban_Ref",
  cohortV2Rows: "Anirban_Cohort_Reportv2",
  companyDodRows: "Company_DOD",
  businessOverviewRows: "Business_Overview"
};
var AGENT_TAB_KEYS = ["agentsRows", "ordersRows", "visitsRows", "dialerRows", "preSalesRows", "qualityRows", "breaksRows", "targetsRows"];
function isRealDate(s) {
  if (typeof s !== "string" || !DATE_RE.test(s)) return false;
  const d = /* @__PURE__ */ new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
function num(v) {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "") return Number(v.trim());
  return NaN;
}
var Errors = class {
  constructor() {
    this.list = [];
  }
  add(msg) {
    if (!this.list.includes(msg)) this.list.push(msg);
  }
  /** A whole number between min and max, or NaN after recording the problem. */
  int(v, label, min, max) {
    const n = num(v);
    if (!Number.isFinite(n) || !Number.isInteger(n)) {
      this.add(`${label} must be a whole number.`);
      return NaN;
    }
    if (n < min || n > max) {
      this.add(`${label} must be between ${min.toLocaleString("en-IN")} and ${max.toLocaleString("en-IN")}.`);
      return NaN;
    }
    return n;
  }
  /** Any number between min and max (decimals allowed), or NaN after recording the problem. */
  dec(v, label, min, max) {
    const n = num(v);
    if (!Number.isFinite(n)) {
      this.add(`${label} must be a number.`);
      return NaN;
    }
    if (n < min || n > max) {
      this.add(`${label} must be between ${min} and ${max}.`);
      return NaN;
    }
    return n;
  }
};
function checkTiers(raw, label, unit, e, on) {
  const list = Array.isArray(raw) ? raw : [];
  if (on && list.length === 0) e.add(`${label}: add at least one step.`);
  if (list.length > MAX_TIERS) e.add(`${label}: at most ${MAX_TIERS} steps.`);
  const out = [];
  let prev = -Infinity;
  list.slice(0, MAX_TIERS).forEach((t, i) => {
    const min = e.int(t?.min, `${label}, step ${i + 1}: ${unit}`, 1, 1e6);
    const payout = e.int(t?.payout, `${label}, step ${i + 1}: payout`, 0, 1e7);
    if (Number.isFinite(min)) {
      if (min <= prev) e.add(`${label}: each step must need more ${unit} than the one before.`);
      prev = min;
    }
    out.push({ min, payout });
  });
  return out;
}
function checkBonus(raw, label, isQuality, e, classNames) {
  const max = isQuality ? 100 : 1e5;
  const high = e.dec(raw?.high, `${label}: High threshold`, 0, max);
  const mid = e.dec(raw?.mid, `${label}: Mid threshold`, 0, max);
  if (Number.isFinite(high) && Number.isFinite(mid) && mid > high) e.add(`${label}: the Mid threshold cannot be above the High threshold.`);
  const amounts = {};
  for (const c of classNames) {
    const pair = raw?.amounts?.[c];
    const h = e.int(Array.isArray(pair) ? pair[0] : void 0, `${label}, class ${c}: High amount`, 0, 1e7);
    const m = e.int(Array.isArray(pair) ? pair[1] : void 0, `${label}, class ${c}: Mid amount`, 0, 1e7);
    if (Number.isFinite(h) && Number.isFinite(m) && m > h) e.add(`${label}, class ${c}: the Mid amount cannot be above the High amount.`);
    amounts[c] = [h, m];
  }
  return { high, mid, amounts };
}
function checkDeductions(raw, label, e) {
  const list = Array.isArray(raw) ? raw : [];
  if (list.length > MAX_DEDUCTIONS) e.add(`${label}: at most ${MAX_DEDUCTIONS} deduction rules.`);
  return list.slice(0, MAX_DEDUCTIONS).map((r, i) => {
    const where = `${label}, deduction ${i + 1}`;
    const metric = r?.metric === "absentDays" || r?.metric === "qualityScore" ? r.metric : (e.add(`${where}: choose what it checks.`), "qualityScore");
    const op = ["<", "<=", ">", ">=", "="].includes(r?.op) ? r.op : (e.add(`${where}: choose a comparison.`), "<");
    const type = r?.type === "fixed" || r?.type === "percent" ? r.type : (e.add(`${where}: choose rupees or percent.`), "fixed");
    const threshold = e.dec(r?.threshold, `${where}: threshold`, 0, metric === "qualityScore" ? 100 : 366);
    const value = type === "percent" ? e.dec(r?.value, `${where}: percent`, 0, 100) : e.int(r?.value, `${where}: amount`, 0, 1e7);
    return { metric, op, threshold, type, value };
  });
}
function checkLadder(raw, label, e, on) {
  if (!raw) return void 0;
  const where = `${label}, Achievement Ladder`;
  const payType = raw.payType === "rate" ? "rate" : "fixed";
  const combine = raw.combine === "onlyNQ" || raw.combine === "stack" ? raw.combine : "replace";
  const list = Array.isArray(raw.steps) ? raw.steps : [];
  if (on && list.length === 0) e.add(`${where}: add at least one step.`);
  if (list.length > MAX_TIERS) e.add(`${where}: at most ${MAX_TIERS} steps.`);
  let prev = -Infinity;
  const steps = list.slice(0, MAX_TIERS).map((st, i) => {
    const minPct = e.dec(st?.minPct, `${where}, step ${i + 1}: achievement %`, 1, 99.99);
    if (Number.isFinite(minPct)) {
      if (minPct <= prev) e.add(`${where}: each step must need a higher achievement than the one before.`);
      prev = minPct;
    }
    const value = payType === "rate" ? e.dec(st?.value, `${where}, step ${i + 1}: rate`, 0, 0.05) : e.int(st?.value, `${where}, step ${i + 1}: amount`, 0, 1e7);
    return { minPct, value: payType === "rate" && Number.isFinite(value) ? Math.round(value * 1e6) / 1e6 : value };
  });
  return { payType, combine, steps };
}
function checkKicker(raw, label, e) {
  if (!raw) return void 0;
  const where = `${label}, Behaviour Kicker`;
  return {
    minActiveDays: e.dec(raw.minActiveDays, `${where}: minimum active days`, 0, 31),
    minQuality: e.dec(raw.minQuality, `${where}: minimum Quality Score`, 0, 100),
    amount: e.int(raw.amount, `${where}: amount`, 0, 1e7)
  };
}
function checkRevenuePlan(raw, label, e) {
  const target = e.int(raw?.target, `${label}: cycle target`, 1, 1e11);
  const classMode = raw?.classMode === "slab" ? "slab" : "achievement";
  const slab = classMode === "slab";
  const rawClasses = Array.isArray(raw?.classes) ? raw.classes : [];
  const ordered = rawClasses[0]?.name === "NQ" ? rawClasses : [{ name: "NQ" }, ...rawClasses];
  if (ordered.length < 2) e.add(`${label}: add at least one class.`);
  if (ordered.length > MAX_CLASSES + 1) e.add(`${label}: at most ${MAX_CLASSES} classes.`);
  const classes = ordered.slice(0, MAX_CLASSES + 1).map((c, i) => {
    const name = classNameAt(i);
    if (name === "NQ") return slab ? { name, abovePct: 0, rate: 0, minSales: 0 } : { name, abovePct: 0, rate: 0 };
    const rate = e.dec(c.rate, `${label}, class ${name}: rate`, 0, 0.05);
    const cleanRate = Number.isFinite(rate) ? Math.round(rate * 1e6) / 1e6 : rate;
    if (slab) {
      const minSales = e.int(c.minSales, `${label}, class ${name}: sales from (\u20B9)`, 1, 1e11);
      return { name, abovePct: 0, rate: cleanRate, minSales };
    }
    const abovePct = e.dec(c.abovePct, `${label}, class ${name}: sales above % of target`, 0.01, 1e3);
    return { name, abovePct, rate: cleanRate };
  });
  const limitOf = (c) => slab ? c.minSales ?? NaN : c.abovePct;
  for (let i = 2; i < classes.length; i++) {
    const a = classes[i - 1];
    const b = classes[i];
    if (Number.isFinite(limitOf(a)) && Number.isFinite(limitOf(b)) && limitOf(b) <= limitOf(a)) {
      e.add(`${label}: class ${b.name} must need more sales than class ${a.name}.`);
    }
  }
  const bonuses = {
    quality: checkBonus(raw?.bonuses?.quality, `${label}, ${BONUS_LABELS.quality} bonus`, true, e, classes.map((c) => c.name)),
    connects: checkBonus(raw?.bonuses?.connects, `${label}, ${BONUS_LABELS.connects} bonus`, false, e, classes.map((c) => c.name)),
    talkMinutes: checkBonus(raw?.bonuses?.talkMinutes, `${label}, ${BONUS_LABELS.talkMinutes} bonus`, false, e, classes.map((c) => c.name))
  };
  const disabled = checkDisabled(raw?.disabled, REVENUE_TYPES);
  const visitTiers = checkTiers(raw?.visitTiers, `${label}, store-visit rider`, "visits", e, !disabled.includes("visits")).map((t, i) => ({
    tier: i + 1,
    min: t.min,
    payout: t.payout
  }));
  const ladder = checkLadder(raw?.ladder, label, e, !disabled.includes("ladder"));
  const kicker = checkKicker(raw?.kicker, label, e);
  return {
    target,
    classMode,
    ...disabled.length ? { disabled } : {},
    ...ladder ? { ladder } : {},
    ...kicker ? { kicker } : {},
    classes,
    bonuses,
    visitTiers,
    deductionRules: checkDeductions(raw?.deductionRules, label, e)
  };
}
function checkPreSalesPlan(raw, e) {
  const label = "Pre Sales plan";
  const qualityGate = e.dec(raw?.qualityGate, `${label}: quality gate`, 0, 100);
  const disabled = checkDisabled(raw?.disabled, PRE_SALES_TYPES);
  const calls = checkTiers(raw?.calls, `${label}, calls a day`, "calls", e, !disabled.includes("calls"));
  const talkSeconds = checkTiers(raw?.talkSeconds, `${label}, talk seconds a call`, "seconds", e, !disabled.includes("talkSeconds"));
  const talkMethod = raw?.talkMethod === "simple" ? "simple" : "weighted";
  return { qualityGate, ...disabled.length ? { disabled } : {}, calls, talkSeconds, talkMethod };
}
function checkCycle(id, raw) {
  const e = new Errors();
  const cleanId = typeof id === "string" ? id.trim() : "";
  if (!CYCLE_ID_RE.test(cleanId)) e.add("Cycle id: 3 to 40 lower-case letters, digits or dashes, starting with a letter or digit.");
  const name = typeof raw?.name === "string" ? raw.name.trim() : "";
  if (!name) e.add("Give the cycle a name.");
  else if (name.length > 60) e.add("The name can be at most 60 characters.");
  const startDate = raw?.startDate;
  const endDate = raw?.endDate;
  if (!isRealDate(startDate)) e.add("Choose a start date.");
  if (!isRealDate(endDate)) e.add("Choose an end date.");
  if (isRealDate(startDate) && isRealDate(endDate)) {
    if (endDate < startDate) e.add("The end date cannot be before the start date.");
    else if ((Date.parse(endDate) - Date.parse(startDate)) / 864e5 > 366) e.add("A cycle can be at most one year long.");
  }
  const workingDaysPerWeek = e.int(raw?.workingDaysPerWeek, "Working days a week", 1, 7);
  const sheetUrl = typeof raw?.sheetUrl === "string" ? raw.sheetUrl.trim() : "";
  if (sheetUrl && !sheetIdOf(sheetUrl)) e.add("The Google Sheet link must look like https://docs.google.com/spreadsheets/d/...");
  const plans = {
    HO: checkRevenuePlan(raw?.plans?.HO, "HO plan", e),
    STORE: checkRevenuePlan(raw?.plans?.STORE, "Store plan", e),
    PRE_SALES: checkPreSalesPlan(raw?.plans?.PRE_SALES, e)
  };
  const locationPlans = {};
  const rawLoc = raw?.locationPlans && typeof raw.locationPlans === "object" ? raw.locationPlans : {};
  const locKeys = Object.keys(rawLoc);
  if (locKeys.length > MAX_LOCATIONS) e.add(`At most ${MAX_LOCATIONS} locations can have their own structure.`);
  const seenLoc = /* @__PURE__ */ new Set();
  for (const key of locKeys.slice(0, MAX_LOCATIONS)) {
    const loc = key.trim();
    if (!loc || loc.length > 40) {
      e.add("A location name for a separate structure is missing or too long.");
      continue;
    }
    if (seenLoc.has(loc.toLowerCase())) {
      e.add(`${loc} has two separate structures; keep one.`);
      continue;
    }
    seenLoc.add(loc.toLowerCase());
    const entry = {};
    if (rawLoc[key]?.HO) entry.HO = checkRevenuePlan(rawLoc[key].HO, `HO plan (${loc})`, e);
    if (rawLoc[key]?.STORE) entry.STORE = checkRevenuePlan(rawLoc[key].STORE, `Store plan (${loc})`, e);
    if (entry.HO || entry.STORE) locationPlans[loc] = entry;
  }
  if (e.list.length > 0) return { ok: false, errors: e.list };
  return {
    ok: true,
    id: cleanId,
    cycle: { name, startDate, endDate, workingDaysPerWeek, ...sheetUrl ? { sheetUrl } : {}, plans, ...Object.keys(locationPlans).length ? { locationPlans } : {} }
  };
}
function overlappingCycles(id, startDate, endDate, others) {
  return others.filter((o) => o.id !== id && o.startDate && o.endDate && o.startDate <= endDate && o.endDate >= startDate);
}

// src/shared/plans.ts
var standardClasses = [
  { name: "NQ", abovePct: 0, rate: 0 },
  { name: "A", abovePct: 90, rate: 15e-4 },
  { name: "B", abovePct: 100, rate: 3e-3 },
  { name: "C", abovePct: 120, rate: 45e-4 },
  { name: "D", abovePct: 160, rate: 6e-3 }
];
var standardBonuses = {
  quality: {
    high: 90,
    mid: 85,
    amounts: {
      NQ: [1e3, 800],
      A: [1300, 1e3],
      B: [1300, 1e3],
      C: [1500, 1100],
      D: [2500, 1500]
    }
  },
  connects: {
    high: 145,
    mid: 140,
    amounts: {
      NQ: [1100, 800],
      A: [1300, 900],
      B: [1300, 900],
      C: [1500, 1100],
      D: [2500, 1500]
    }
  },
  talkMinutes: {
    high: 180,
    mid: 165,
    amounts: {
      NQ: [1e3, 700],
      A: [1500, 1e3],
      B: [1500, 1e3],
      C: [1800, 1250],
      D: [3e3, 1800]
    }
  }
};
var defaultHOPlan = {
  target: 9e6,
  classes: standardClasses,
  bonuses: standardBonuses,
  visitTiers: [
    { tier: 1, min: 110, payout: 2200 },
    { tier: 2, min: 160, payout: 4e3 },
    { tier: 3, min: 200, payout: 5e3 },
    { tier: 4, min: 220, payout: 7e3 }
  ],
  deductionRules: []
};
var defaultSTOREPlan = {
  target: 13e6,
  classes: standardClasses,
  bonuses: standardBonuses,
  visitTiers: [
    { tier: 1, min: 225, payout: 2200 },
    { tier: 2, min: 290, payout: 4e3 },
    { tier: 3, min: 360, payout: 5e3 },
    { tier: 4, min: 420, payout: 7e3 }
  ],
  deductionRules: []
};
var defaultPreSalesPlan = {
  qualityGate: 85,
  calls: [
    { min: 101, payout: 500 },
    { min: 116, payout: 1e3 },
    { min: 131, payout: 2e3 }
  ],
  talkSeconds: [
    { min: 166, payout: 500 },
    { min: 181, payout: 1e3 },
    { min: 211, payout: 2e3 }
  ],
  talkMethod: "weighted"
};
var sameLocation = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();
function locationPlanOf(cycle, type, location) {
  if (!location || !cycle?.locationPlans) return void 0;
  const hit = Object.entries(cycle.locationPlans).find(([loc]) => sameLocation(loc, location));
  return hit?.[1]?.[type];
}
function isOn(plan, key) {
  return !(plan?.disabled || []).includes(key);
}
function paysIncentive(plan) {
  if ("talkSeconds" in plan) return isOn(plan, "calls") || isOn(plan, "talkSeconds");
  return REVENUE_TYPES.some((t) => isOn(plan, t.key) && (t.key !== "ladder" || plan.ladder) && (t.key !== "kicker" || plan.kicker));
}
function getPreSalesPlan(cycle) {
  return cycle?.plans?.PRE_SALES ?? defaultPreSalesPlan;
}

// src/shared/leaderboard.ts
function isTestAgentIdentifier(email, name) {
  const e = (email || "").trim().toLowerCase();
  const n = (name || "").trim().toLowerCase();
  return e === "test@thesleepcompany.in" || e === "test.agent@tsc.com" || e === "tl@tsc.com" || e.startsWith("test.") || e.startsWith("test@") || n === "testemp" || n === "test agent" || n.startsWith("test agent") || n.startsWith("demo agent");
}
function isPreSalesLocation(location) {
  return (location || "").toLowerCase().includes("pre sales");
}
function compareByRevenue(a, b) {
  return (b.sales || 0) - (a.sales || 0) || (a.name || "").localeCompare(b.name || "");
}
function rankRevenueRows(rows, location) {
  if (isPreSalesLocation(location)) return rows;
  return [...rows].sort(compareByRevenue).map((r, index) => ({ ...r, rank: index + 1 }));
}
function buildLocationRows(agents, location, includeTest) {
  if (isPreSalesLocation(location)) {
    return agents.filter(
      (a) => a.agentType === "PRE_SALES" && (includeTest || !a.isTest && !isTestAgentIdentifier(a.officialEmail, a.name))
    ).sort(
      (a, b) => (b.result?.total ?? 0) - (a.result?.total ?? 0) || (b.result?.preSales?.calls.value ?? 0) - (a.result?.preSales?.calls.value ?? 0) || (b.result?.preSales?.talk.value ?? 0) - (a.result?.preSales?.talk.value ?? 0) || a.name.localeCompare(b.name)
    ).map((a, index) => ({
      rank: index + 1,
      name: a.name,
      officialEmail: a.officialEmail,
      sales: 0,
      achievementPct: 0,
      className: "PS",
      totalIncentive: a.result?.total ?? 0,
      agentType: "PRE_SALES",
      avgCalls: a.result?.preSales?.calls.value ?? (a.totals?.activeDays ? Math.round((a.totals.calls || 0) / a.totals.activeDays) : 0),
      avgTalkSeconds: a.result?.preSales?.talk.value ?? 0,
      qualityScore: a.quality?.audits ? a.quality.score : null,
      callsTier: a.result?.preSales?.calls.tier ?? 0,
      talkTier: a.result?.preSales?.talk.tier ?? 0
    }));
  }
  const isHOLoc = location.toLowerCase() === "dighe";
  const expectedAgentType = isHOLoc ? "HO" : "STORE";
  return agents.filter(
    (a) => a.agentType === expectedAgentType && a.location.toLowerCase() === location.toLowerCase() && (includeTest || !a.isTest && !isTestAgentIdentifier(a.officialEmail, a.name))
  ).sort((a, b) => compareByRevenue({ sales: a.totals?.sales ?? 0, name: a.name }, { sales: b.totals?.sales ?? 0, name: b.name })).map((a, index) => ({
    rank: index + 1,
    name: a.name,
    officialEmail: a.officialEmail,
    sales: a.totals?.sales ?? 0,
    achievementPct: a.result?.achievementPct ?? 0,
    className: a.result?.className ?? "NQ",
    totalIncentive: a.result?.total ?? 0,
    agentType: a.agentType
  }));
}

// src/shared/revenue.ts
function cleanNum(val) {
  if (typeof val === "number") return isNaN(val) ? 0 : val;
  if (!val) return 0;
  const cleaned = String(val).replace(/[^0-9.-]/g, "");
  const parsed = parseFloat(cleaned);
  return isNaN(parsed) ? 0 : parsed;
}
function normalizeCategoryName(raw) {
  const norm4 = String(raw || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (norm4.includes("shopify")) return "shopify";
  if (norm4.includes("bfan")) return "bfan";
  if (norm4.includes("bfmp")) return "bfmp";
  if (norm4.includes("posoc") || norm4.includes("pos")) return "posoc";
  return null;
}
function buildTeamRevenue(location, cycleId, mainRows, rawRevenueRows) {
  const dailyMain = /* @__PURE__ */ new Map();
  for (const r of mainRows) {
    const loc = String(r.Agent_Location || "").trim();
    if (loc.toLowerCase() !== location.toLowerCase()) continue;
    if (loc.toLowerCase().includes("pre sales")) continue;
    const dateStr = parseToISTDateString(r.Date);
    if (!dateStr) continue;
    const dayNum = cleanNum(r.Day) || 1;
    const orders = cleanNum(r.Count_of_Orders);
    const sales = cleanNum(r.Sales);
    const existing = dailyMain.get(dateStr) || { date: dateStr, day: dayNum, orders: 0, sales: 0 };
    existing.orders += orders;
    existing.sales += Math.round(sales);
    if (dayNum > existing.day) existing.day = dayNum;
    dailyMain.set(dateStr, existing);
  }
  const parsedExplicitByDate = /* @__PURE__ */ new Map();
  if (Array.isArray(rawRevenueRows) && rawRevenueRows.length > 0) {
    for (const row of rawRevenueRows) {
      const rowLoc = String(row.Location || row.Agent_Location || row.Store || row.Team || "").trim();
      if (rowLoc && rowLoc.toLowerCase() !== location.toLowerCase()) continue;
      const dateStr = parseToISTDateString(row.Date || row.date);
      if (!dateStr) continue;
      const existing = parsedExplicitByDate.get(dateStr) || {
        shopify: { orders: 0, sales: 0 },
        bfan: { orders: 0, sales: 0 },
        bfmp: { orders: 0, sales: 0 },
        posoc: { orders: 0, sales: 0 }
      };
      const cat = normalizeCategoryName(row.Category || row.Channel || row.category);
      if (cat) {
        existing[cat].orders += cleanNum(row.Orders || row.Count_of_Orders || row.orders);
        existing[cat].sales += Math.round(cleanNum(row.Sales || row.Revenue || row.sales));
      } else {
        for (const [k, v] of Object.entries(row)) {
          const keyNorm = k.toLowerCase().replace(/[^a-z0-9]/g, "");
          const isOrders = keyNorm.includes("order");
          const isSales = keyNorm.includes("sale") || keyNorm.includes("rev");
          if (keyNorm.includes("shopify")) {
            if (isOrders) existing.shopify.orders += cleanNum(v);
            if (isSales) existing.shopify.sales += Math.round(cleanNum(v));
          } else if (keyNorm.includes("bfan")) {
            if (isOrders) existing.bfan.orders += cleanNum(v);
            if (isSales) existing.bfan.sales += Math.round(cleanNum(v));
          } else if (keyNorm.includes("bfmp")) {
            if (isOrders) existing.bfmp.orders += cleanNum(v);
            if (isSales) existing.bfmp.sales += Math.round(cleanNum(v));
          } else if (keyNorm.includes("posoc") || keyNorm.includes("pos")) {
            if (isOrders) existing.posoc.orders += cleanNum(v);
            if (isSales) existing.posoc.sales += Math.round(cleanNum(v));
          }
        }
      }
      parsedExplicitByDate.set(dateStr, existing);
    }
  }
  const dailyList = [];
  const sortedDates = Array.from(dailyMain.keys()).sort((a, b) => b.localeCompare(a));
  for (const date of sortedDates) {
    const mainDay = dailyMain.get(date);
    const explicit = parsedExplicitByDate.get(date);
    let shopifyOrders = 0;
    let shopifySales = 0;
    let bfanOrders = 0;
    let bfanSales = 0;
    let bfmpOrders = 0;
    let bfmpSales = 0;
    let posocOrders = 0;
    let posocSales = 0;
    const hasExplicit = explicit && (explicit.shopify.orders > 0 || explicit.shopify.sales > 0 || explicit.bfan.orders > 0 || explicit.bfan.sales > 0 || explicit.bfmp.orders > 0 || explicit.bfmp.sales > 0 || explicit.posoc.orders > 0 || explicit.posoc.sales > 0);
    if (hasExplicit && explicit) {
      shopifyOrders = explicit.shopify.orders;
      shopifySales = explicit.shopify.sales;
      bfanOrders = explicit.bfan.orders;
      bfanSales = explicit.bfan.sales;
      bfmpOrders = explicit.bfmp.orders;
      bfmpSales = explicit.bfmp.sales;
      posocOrders = explicit.posoc.orders;
      posocSales = explicit.posoc.sales;
      const sumOrders = shopifyOrders + bfanOrders + bfmpOrders + posocOrders;
      if (sumOrders !== mainDay.orders && mainDay.orders > 0) {
        posocOrders = Math.max(0, mainDay.orders - (shopifyOrders + bfanOrders + bfmpOrders));
      }
      const sumSales = shopifySales + bfanSales + bfmpSales + posocSales;
      if (sumSales !== mainDay.sales && mainDay.sales > 0) {
        posocSales = Math.max(0, mainDay.sales - (shopifySales + bfanSales + bfmpSales));
      }
    } else {
      shopifyOrders = 0;
      shopifySales = 0;
      bfanOrders = 0;
      bfanSales = 0;
      bfmpOrders = 0;
      bfmpSales = 0;
      posocOrders = 0;
      posocSales = 0;
    }
    dailyList.push({
      date,
      day: mainDay.day,
      totalOrders: mainDay.orders,
      totalSales: mainDay.sales,
      hasDoDSplit: Boolean(hasExplicit),
      shopify: {
        orders: shopifyOrders,
        sales: shopifySales
      },
      bfan: {
        orders: bfanOrders,
        sales: bfanSales
      },
      bfmp: {
        orders: bfmpOrders,
        sales: bfmpSales
      },
      posoc: {
        orders: posocOrders,
        sales: posocSales
      }
    });
  }
  let cycleTotalSales = 0;
  let cycleTotalOrders = 0;
  let shopifyTotalOrders = 0;
  let shopifyTotalSales = 0;
  let bfanTotalOrders = 0;
  let bfanTotalSales = 0;
  let bfmpTotalOrders = 0;
  let bfmpTotalSales = 0;
  let posocTotalOrders = 0;
  let posocTotalSales = 0;
  for (const d of dailyList) {
    cycleTotalSales += d.totalSales;
    cycleTotalOrders += d.totalOrders;
    shopifyTotalOrders += d.shopify.orders;
    shopifyTotalSales += d.shopify.sales;
    bfanTotalOrders += d.bfan.orders;
    bfanTotalSales += d.bfan.sales;
    bfmpTotalOrders += d.bfmp.orders;
    bfmpTotalSales += d.bfmp.sales;
    posocTotalOrders += d.posoc.orders;
    posocTotalSales += d.posoc.sales;
  }
  const aov = cycleTotalOrders > 0 ? Math.round(cycleTotalSales / cycleTotalOrders) : 0;
  const toCategory = (orders, sales) => ({
    orders,
    sales,
    pctOfSales: cycleTotalSales > 0 ? Number((sales / cycleTotalSales * 100).toFixed(1)) : 0
  });
  return {
    location,
    cycleId,
    totalSales: cycleTotalSales,
    totalOrders: cycleTotalOrders,
    aov,
    hasDoDSplit: dailyList.some((d) => d.hasDoDSplit),
    categories: {
      shopify: toCategory(shopifyTotalOrders, shopifyTotalSales),
      bfan: toCategory(bfanTotalOrders, bfanTotalSales),
      bfmp: toCategory(bfmpTotalOrders, bfmpTotalSales),
      posoc: toCategory(posocTotalOrders, posocTotalSales)
    },
    daily: dailyList,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}

// server-raw-data.ts
import { createHash } from "crypto";
var DEFAULT_RAW_SHEET_URL = "https://docs.google.com/spreadsheets/d/1Bg_F0Asq16F1BSwxyKF7SjFH4UUSVk6cTZ6cp9dnqb0/edit";
function parseCSV(text2) {
  const lines = text2.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const parseLine = (line) => {
    const res = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (c === "," && !inQuotes) {
        res.push(cur.trim());
        cur = "";
      } else {
        cur += c;
      }
    }
    res.push(cur.trim());
    return res;
  };
  const headers = parseLine(lines[0]);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = parseLine(lines[i]);
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = vals[idx] !== void 0 ? vals[idx] : "";
    });
    rows.push(obj);
  }
  return rows;
}
function headerKey(h) {
  return String(h ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}
function pick(row, ...names) {
  const wanted = new Set(names.map(headerKey));
  for (const [k, v] of Object.entries(row || {})) {
    if (wanted.has(headerKey(k)) && v !== void 0 && v !== null && String(v).trim() !== "") {
      return String(v).trim();
    }
  }
  return "";
}
var ORDER_VALUE_HEADERS = ["Order Value", "order_value", "Order_Value"];
var ORDER_AGENT_HEADERS = ["Agent", "Agent Email", "Agent_Email"];
var VISIT_AGENT_HEADERS = ["Agent ID", "agent_id", "Agent", "Agent Email"];
function branchOf(text2, fallback) {
  const t = text2.toLowerCase();
  if (t.includes("andheri")) return "Andheri";
  if (t.includes("bangalore") || t.includes("bengaluru")) return "Bangalore";
  if (t.includes("dighe") || /\bho\b/.test(t)) return "Dighe";
  return fallback;
}
function normalizeRawOrders(rawOrders, excludedSet) {
  return (rawOrders || []).map((o) => {
    const agentCategory = pick(o, "Agent Category");
    const val = parseFloat(pick(o, ...ORDER_VALUE_HEADERS).replace(/[^0-9.-]/g, "")) || 0;
    return {
      orderId: pick(o, "Order ID", "order_id", "Order_ID"),
      date: pick(o, "Date", "Activity Date/Order Date"),
      orderTime: pick(o, "Order Time", "order_time", "Order_Time"),
      orderValue: Math.round(val),
      orderPhone: pick(o, "Phone/Alternate Phone", "Order Phone / Alternate Phone", "Order_Phone", "phone_alternate_phone"),
      agentEmail: normalizeEmail(pick(o, ...ORDER_AGENT_HEADERS)),
      category: pick(o, "Category"),
      talkTimeCohort: pick(o, "Talk Time Cohort"),
      originalPhoneOrMarketplace: pick(
        o,
        "Original Phone/Marketplace Name",
        "Original Phone / Marketplace Name (for Alt/MP Orders)"
      ),
      consideredForOverall: true,
      consideredForAgent: true,
      agentCategory,
      // The clean sheet sends the agent's own Location; the old Raw_Revenue tab only has Agent Category
      location: branchOf(pick(o, "Location") || agentCategory, "Dighe"),
      channel: pick(o, "Channel")
    };
  }).filter((o) => !excludedSet.has(normalizeEmail(o.agentEmail)));
}
function normalizeRawVisits(rawVisits, excludedSet) {
  return (rawVisits || []).map((v, i) => {
    const visitDateTime = pick(v, "Visit Date Time", "visit_date_time");
    return {
      id: "visit_" + (i + 1),
      type: "STORE",
      date: (visitDateTime || pick(v, "Date")).split(" ")[0] || "",
      visitDateTime,
      phoneNumber: pick(v, "Phone Number", "phone_number"),
      agentEmail: normalizeEmail(pick(v, ...VISIT_AGENT_HEADERS)),
      location: branchOf(pick(v, "Location"), "Store"),
      talkTimeSeconds: parseInt(pick(v, "Talk Time (before visit)", "Talk Time before visit", "talk_time_before_visit"), 10) || 0,
      visitSource: pick(v, "Visit Source", "visit_source")
    };
  }).filter((v) => !excludedSet.has(normalizeEmail(v.agentEmail)));
}
function assertRawHeaders(tab, rows) {
  if (!rows || rows.length === 0) return;
  const keys = /* @__PURE__ */ new Set();
  for (const r of rows.slice(0, 5)) Object.keys(r || {}).forEach((k) => keys.add(headerKey(k)));
  const groups = tab === "Raw_Revenue" ? { "Order Value": ORDER_VALUE_HEADERS, Agent: ORDER_AGENT_HEADERS } : { "Agent ID": VISIT_AGENT_HEADERS };
  const missing = Object.entries(groups).filter(([, names]) => !names.some((n) => keys.has(headerKey(n)))).map(([label]) => label);
  if (missing.length > 0) {
    const found = Object.keys(rows[0] || {}).filter((k) => k.trim() !== "").slice(0, 12);
    throw new Error(
      `${tab}: missing column ${missing.join(", ")}. Row 1 of the tab must be the header row. Columns found: ${found.length ? found.map((f) => `"${f}"`).join(", ") : "(none)"}`
    );
  }
}
function buildLocationSummaries(orders) {
  const locationSummaries = {};
  const locations = ["Dighe", "Andheri", "Bangalore"];
  for (const loc of locations) {
    const locOrders = orders.filter((o) => o.location.toLowerCase() === loc.toLowerCase());
    const agentMap = /* @__PURE__ */ new Map();
    let totalOrders = 0;
    let totalRevenue = 0;
    let shopifyOrders = 0;
    let shopifyRevenue = 0;
    let altOrders = 0;
    let altRevenue = 0;
    let mpOrders = 0;
    let mpRevenue = 0;
    let posOrders = 0;
    let posRevenue = 0;
    for (const o of locOrders) {
      totalOrders++;
      totalRevenue += o.orderValue;
      const email = normalizeEmail(o.agentEmail);
      if (!agentMap.has(email)) {
        agentMap.set(email, {
          agentEmail: email,
          shopifyOrders: 0,
          shopifyRevenue: 0,
          altOrders: 0,
          altRevenue: 0,
          mpOrders: 0,
          mpRevenue: 0,
          posOrders: 0,
          posRevenue: 0,
          totalOrders: 0,
          totalRevenue: 0,
          aov: 0
        });
      }
      const ag = agentMap.get(email);
      ag.totalOrders++;
      ag.totalRevenue += o.orderValue;
      const cat = o.category.toLowerCase();
      if (cat.includes("shopify")) {
        shopifyOrders++;
        shopifyRevenue += o.orderValue;
        ag.shopifyOrders++;
        ag.shopifyRevenue += o.orderValue;
      } else if (cat.includes("another number") || cat.includes("alt")) {
        altOrders++;
        altRevenue += o.orderValue;
        ag.altOrders++;
        ag.altRevenue += o.orderValue;
      } else if (cat.includes("marketplace")) {
        mpOrders++;
        mpRevenue += o.orderValue;
        ag.mpOrders++;
        ag.mpRevenue += o.orderValue;
      } else if (cat.includes("pos")) {
        posOrders++;
        posRevenue += o.orderValue;
        ag.posOrders++;
        ag.posRevenue += o.orderValue;
      }
    }
    const rows = Array.from(agentMap.values()).map((r) => ({
      ...r,
      aov: r.totalOrders > 0 ? Math.round(r.totalRevenue / r.totalOrders) : 0
    }));
    rows.sort((a, b) => b.totalRevenue - a.totalRevenue);
    locationSummaries[loc] = {
      location: loc,
      totalOrders,
      totalRevenue,
      aov: totalOrders > 0 ? Math.round(totalRevenue / totalOrders) : 0,
      categories: {
        shopify: { orders: shopifyOrders, sales: shopifyRevenue },
        bfan: { orders: altOrders, sales: altRevenue },
        bfmp: { orders: mpOrders, sales: mpRevenue },
        posoc: { orders: posOrders, sales: posRevenue }
      },
      rows
    };
  }
  return locationSummaries;
}
function rawRecordsRef(cycleId) {
  return adminDb.collection("cycles").doc(cycleId).collection("data").doc("rawRecords");
}
function rawStatusRef(cycleId) {
  return adminDb.collection("cycles").doc(cycleId).collection("data").doc("rawRecordsStatus");
}
var RAW_RETRY_COOLDOWN_MS = 10 * 60 * 1e3;
async function recordRawSyncStatus(cycleId, status) {
  invalidateRawCache();
  try {
    await rawStatusRef(cycleId).set(status);
  } catch (e) {
    console.error("[RawData] Could not save the raw-data sync status:", e);
  }
}
async function getRawSyncStatus(cycleId) {
  try {
    const snap = await rawStatusRef(cycleId).get();
    return snap.exists ? snap.data() : null;
  } catch (_e) {
    return null;
  }
}
var RAW_CHUNK_SIZE = 1e3;
function rawChunksCol(cycleId) {
  return rawRecordsRef(cycleId).collection("chunks");
}
function chunk(rows) {
  const out = [];
  for (let i = 0; i < rows.length; i += RAW_CHUNK_SIZE) out.push(rows.slice(i, i + RAW_CHUNK_SIZE));
  return out;
}
var RAW_CACHE_TTL_MS = 3e4;
var RAW_CACHE_MAX_MS = 20 * 6e4;
var rawCache = /* @__PURE__ */ new Map();
function invalidateRawCache() {
  rawCache.clear();
}
async function saveRawRecords(cycleId, orders, visits) {
  const locationSummaries = buildLocationSummaries(orders);
  const prev = await rawRecordsRef(cycleId).get();
  const prevData = prev.exists ? prev.data() : null;
  const orderChunks = chunk(orders);
  const visitChunks = chunk(visits);
  const hashOf = (rows) => createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  const orderHashes = orderChunks.map(hashOf);
  const visitHashes = visitChunks.map(hashOf);
  const prevOrderHashes = Array.isArray(prevData?.orderHashes) ? prevData.orderHashes : [];
  const prevVisitHashes = Array.isArray(prevData?.visitHashes) ? prevData.visitHashes : [];
  const batch = adminDb.batch();
  orderChunks.forEach((rows, i) => {
    if (prevOrderHashes[i] !== orderHashes[i]) batch.set(rawChunksCol(cycleId).doc(`orders-${i}`), { rows });
  });
  visitChunks.forEach((rows, i) => {
    if (prevVisitHashes[i] !== visitHashes[i]) batch.set(rawChunksCol(cycleId).doc(`visits-${i}`), { rows });
  });
  for (let i = orderChunks.length; i < (prevData?.orderChunks || 0); i++) batch.delete(rawChunksCol(cycleId).doc(`orders-${i}`));
  for (let i = visitChunks.length; i < (prevData?.visitChunks || 0); i++) batch.delete(rawChunksCol(cycleId).doc(`visits-${i}`));
  batch.set(rawRecordsRef(cycleId), {
    orderChunks: orderChunks.length,
    visitChunks: visitChunks.length,
    orderHashes,
    visitHashes,
    ordersCount: orders.length,
    visitsCount: visits.length,
    locationSummaries,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  });
  await batch.commit();
  invalidateRawCache();
}
async function readRawRecords(cycleId) {
  const snap = await rawRecordsRef(cycleId).get();
  if (!snap.exists) return null;
  const d = snap.data();
  if (Array.isArray(d.orders) || Array.isArray(d.visits)) {
    return { orders: d.orders || [], visits: d.visits || [], locationSummaries: d.locationSummaries, updatedAt: d.updatedAt };
  }
  const read2 = async (prefix, count) => {
    const parts = await Promise.all(
      Array.from({ length: count }, (_, i) => rawChunksCol(cycleId).doc(`${prefix}-${i}`).get())
    );
    return parts.flatMap((p) => p.exists ? p.data()?.rows || [] : []);
  };
  const [orders, visits] = await Promise.all([read2("orders", d.orderChunks || 0), read2("visits", d.visitChunks || 0)]);
  return { orders, visits, locationSummaries: d.locationSummaries, updatedAt: d.updatedAt };
}
async function saveRawPayload(cycleId, rawRevenueTabRows, rawVisitRows, excludedSet) {
  try {
    assertRawHeaders("Raw_Revenue", rawRevenueTabRows);
    assertRawHeaders("Raw_Visit", rawVisitRows);
    const orders = normalizeRawOrders(rawRevenueTabRows, excludedSet);
    const visits = normalizeRawVisits(rawVisitRows, excludedSet);
    await saveRawRecords(cycleId, orders, visits);
    const result = { ordersCount: orders.length, visitsCount: visits.length };
    await recordRawSyncStatus(cycleId, { ok: true, at: (/* @__PURE__ */ new Date()).toISOString(), source: "sync-payload", ...result });
    return result;
  } catch (err) {
    const error = err?.message || String(err);
    await recordRawSyncStatus(cycleId, { ok: false, at: (/* @__PURE__ */ new Date()).toISOString(), source: "sync-payload", error });
    throw new Error(error);
  }
}
var sheetFetch = (input, init) => fetch(input, init);
async function fetchTabCsv(spreadsheetId, tab) {
  const url = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/gviz/tq?tqx=out:csv&headers=1&sheet=${encodeURIComponent(tab)}`;
  let res;
  try {
    res = await sheetFetch(url);
  } catch (err) {
    throw new Error(`${tab}: could not reach Google Sheets (${err?.message || err})`);
  }
  const contentType = res.headers.get("content-type") || "";
  if (!res.ok) {
    throw new Error(`${tab}: Google Sheets answered HTTP ${res.status}. Check the tab name and that the sheet is shared as "Anyone with the link can view".`);
  }
  if (!/csv|text\/plain/i.test(contentType)) {
    throw new Error(`${tab}: Google Sheets did not return CSV (got "${contentType || "unknown"}"). The sheet is probably not shared as "Anyone with the link can view".`);
  }
  return parseCSV(await res.text());
}
function spreadsheetIdOf(sheetUrl) {
  const match = (sheetUrl || "").match(/\/d\/([a-zA-Z0-9-_]+)/);
  return match ? match[1] : null;
}
async function syncRawSheetData(cycleId, sheetUrl = DEFAULT_RAW_SHEET_URL) {
  try {
    const excludedSet = /* @__PURE__ */ new Set();
    try {
      const excludesSnap = await adminDb.collection("cycles").doc(cycleId).collection("data").doc("excludedAgents").get();
      if (excludesSnap.exists) {
        const list = excludesSnap.data()?.list || [];
        for (const item of list) {
          if (item.active && item.agentEmail) {
            excludedSet.add(normalizeEmail(item.agentEmail));
          }
        }
      }
    } catch (e) {
      console.warn("Failed to load excluded agents in syncRawSheetData:", e);
    }
    const spreadsheetId = spreadsheetIdOf(sheetUrl);
    if (!spreadsheetId) throw new Error(`Not a Google Sheets URL: "${sheetUrl}"`);
    const [rawOrders, rawVisits] = await Promise.all([
      fetchTabCsv(spreadsheetId, "Raw_Revenue"),
      fetchTabCsv(spreadsheetId, "Raw_Visit")
    ]);
    assertRawHeaders("Raw_Revenue", rawOrders);
    assertRawHeaders("Raw_Visit", rawVisits);
    const orders = normalizeRawOrders(rawOrders, excludedSet);
    const visits = normalizeRawVisits(rawVisits, excludedSet);
    await saveRawRecords(cycleId, orders, visits);
    const result = { ordersCount: orders.length, visitsCount: visits.length };
    await recordRawSyncStatus(cycleId, { ok: true, at: (/* @__PURE__ */ new Date()).toISOString(), source: "sheet-csv", ...result });
    return result;
  } catch (err) {
    const error = err?.message || String(err);
    console.error("[RawData] Raw sheet sync failed:", error);
    await recordRawSyncStatus(cycleId, { ok: false, at: (/* @__PURE__ */ new Date()).toISOString(), source: "sheet-csv", error });
    throw new Error(error);
  }
}
async function getOrLoadRawRecords(cycleId) {
  const hit = rawCache.get(cycleId);
  const now = Date.now();
  if (hit && now - hit.at < RAW_CACHE_TTL_MS) return structuredClone(hit.value);
  if (hit && now - hit.at < RAW_CACHE_MAX_MS && hit.value.updatedAt) {
    const head = await rawRecordsRef(cycleId).get();
    if (head.exists && head.data()?.updatedAt === hit.value.updatedAt) {
      hit.value = { ...hit.value, syncStatus: await getRawSyncStatus(cycleId) };
      hit.at = now;
      return structuredClone(hit.value);
    }
  }
  const value = await getOrLoadRawRecordsUncached(cycleId);
  rawCache.set(cycleId, { at: Date.now(), value: structuredClone(value) });
  return value;
}
async function getOrLoadRawRecordsUncached(cycleId) {
  const saved = await readRawRecords(cycleId);
  const status = await getRawSyncStatus(cycleId);
  if (saved && (saved.orders.length > 0 || saved.visits.length > 0)) {
    return { ...saved, syncStatus: status };
  }
  const empty = { orders: [], visits: [], locationSummaries: {}, syncStatus: status };
  if (status?.ok && status.source === "sync-payload") {
    return empty;
  }
  if (status && !status.ok && Date.now() - new Date(status.at).getTime() < RAW_RETRY_COOLDOWN_MS) {
    return empty;
  }
  let sheetUrl;
  try {
    const cycleSnap = await adminDb.collection("cycles").doc(cycleId).get();
    sheetUrl = cycleSnap.exists ? cycleSnap.data()?.sheetUrl : void 0;
    if (!sheetUrl) {
      const configSnap = await adminDb.collection("config").doc("app").get();
      if (configSnap.exists) sheetUrl = configSnap.data()?.googleSpreadsheetUrl;
    }
  } catch (err) {
    console.warn("Failed to load config for spreadsheetUrl in getOrLoadRawRecords:", err);
  }
  try {
    await syncRawSheetData(cycleId, sheetUrl || DEFAULT_RAW_SHEET_URL);
  } catch (_err) {
    return { ...empty, syncStatus: await getRawSyncStatus(cycleId) };
  }
  const fresh = await readRawRecords(cycleId);
  return {
    orders: fresh?.orders || [],
    visits: fresh?.visits || [],
    locationSummaries: fresh?.locationSummaries || {},
    updatedAt: fresh?.updatedAt,
    syncStatus: await getRawSyncStatus(cycleId)
  };
}

// src/shared/businessOverview.ts
var ALL_TIERS = "All";
function overviewTier(agentTier, location) {
  const t = (agentTier || "").toLowerCase();
  if (/pre\s*-?\s*sales/.test(t)) return null;
  if (/store/.test(t)) return `Store Callers - ${(location || "").trim()}`;
  if (/\bho\b|head\s*office/.test(t)) return "HO Caller";
  return null;
}
var div = (a, b) => b > 0 ? a / b : null;
function computeOverview(days, quality = []) {
  const blank = () => ({ outbound: 0, connected: 0, talkSec: 0, agentDays: 0, sales: 0, orders: 0, agents: /* @__PURE__ */ new Set() });
  const acc = /* @__PURE__ */ new Map();
  const add = (key, d) => {
    const a = acc.get(key) || blank();
    a.outbound += d.outbound;
    a.connected += d.connected;
    a.talkSec += d.talkSec;
    a.agentDays += d.day;
    a.sales += d.sales;
    a.orders += d.orders;
    if (d.day > 0) a.agents.add(d.agent);
    acc.set(key, a);
  };
  for (const d of days) {
    if (!d.tier) continue;
    const month = d.date.slice(0, 7);
    add(`${month}|${d.tier}`, d);
    add(`${month}|${ALL_TIERS}`, d);
  }
  const q = /* @__PURE__ */ new Map();
  const addQ = (key, audits, score) => {
    const cur = q.get(key) || { audits: 0, weighted: 0 };
    cur.audits += audits;
    cur.weighted += audits * score;
    q.set(key, cur);
  };
  for (const item of quality) {
    if (!(item.audits > 0)) continue;
    const score = item.score > 1 ? item.score / 100 : item.score;
    if (item.tier) {
      addQ(`${item.month}|${item.tier}`, item.audits, score);
      addQ(`${item.month}|${ALL_TIERS}`, item.audits, score);
    } else {
      addQ(`${item.month}|pre-sales`, item.audits, score);
    }
  }
  const qualityOf = (month, tier) => {
    const c = q.get(`${month}|${tier}`);
    return c && c.audits > 0 ? c.weighted / c.audits : null;
  };
  const rows = [];
  for (const [key, a] of acc) {
    const [month, tier] = key.split("|");
    rows.push({
      month,
      tier,
      outbound: a.outbound,
      avgOutbound: div(a.outbound, a.agentDays),
      connected: a.connected,
      avgConnected: div(a.connected, a.agentDays),
      talkSec: Math.round(a.talkSec),
      avgTalkSec: div(a.talkSec, a.agentDays),
      revenue: Math.round(a.sales),
      avgRevenue: div(a.sales, a.agents.size),
      teamSize: a.agents.size,
      aov: div(a.sales, a.orders),
      quality: qualityOf(month, tier),
      ...tier === ALL_TIERS ? { qualityPreSales: qualityOf(month, "pre-sales") } : {},
      live: true
    });
  }
  return rows.sort((x, y) => x.month.localeCompare(y.month) || x.tier.localeCompare(y.tier));
}
function mergeOverview(history, live) {
  const byKey = /* @__PURE__ */ new Map();
  for (const r of history) byKey.set(`${r.month}|${r.tier}`, r);
  for (const r of live) byKey.set(`${r.month}|${r.tier}`, r);
  return [...byKey.values()].sort((x, y) => x.month.localeCompare(y.month) || x.tier.localeCompare(y.tier));
}

// server-clean-sheet.ts
function isCleanSheetPayload(body) {
  return Array.isArray(body?.agentsRows) && body.agentsRows.length > 0;
}
function headerKey2(h) {
  return String(h ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}
function cell(row, ...names) {
  const values = /* @__PURE__ */ new Map();
  for (const [k, v] of Object.entries(row || {})) values.set(headerKey2(k), v);
  for (const name of names) {
    const v = values.get(headerKey2(name));
    if (v !== void 0 && v !== null && String(v).trim() !== "") return v;
  }
  return "";
}
function pick2(row, ...names) {
  return String(cell(row, ...names)).trim();
}
function numberOf(text2) {
  if (text2 === "") return null;
  const n = Number(text2.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}
var pad = (n) => String(n).padStart(2, "0");
var MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function monthOf(value) {
  const text2 = String(value ?? "").trim();
  if (!text2) return null;
  let m = /^([a-z]{3})[a-z]*[-\s/]+(\d{2}|\d{4})$/i.exec(text2);
  if (m) {
    const i = MONTH_NAMES.indexOf(m[1].toLowerCase());
    if (i >= 0) return `${m[2].length === 2 ? "20" + m[2] : m[2]}-${pad(i + 1)}`;
  }
  m = /^(\d{4})-(\d{1,2})$/.exec(text2);
  if (m) return `${m[1]}-${pad(+m[2])}`;
  return sheetDateTime(value)?.day.slice(0, 7) ?? null;
}
function sheetDateTime(value) {
  if (value === void 0 || value === null || value === "") return null;
  let y, mo, d, h = 0, mi = 0, s = 0;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return null;
    const t = new Date(Date.UTC(1899, 11, 30) + Math.round(value * 86400) * 1e3);
    [y, mo, d, h, mi, s] = [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate(), t.getUTCHours(), t.getUTCMinutes(), t.getUTCSeconds()];
  } else if (value instanceof Date) {
    if (isNaN(value.getTime())) return null;
    const t = new Date(value.getTime() + 330 * 60 * 1e3);
    [y, mo, d, h, mi, s] = [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate(), t.getUTCHours(), t.getUTCMinutes(), t.getUTCSeconds()];
  } else {
    const str = String(value).trim();
    const time = "(?:[ T](\\d{1,2}):(\\d{2})(?::(\\d{2}))?)?";
    let m = new RegExp("^(\\d{4})[-/.](\\d{1,2})[-/.](\\d{1,2})" + time).exec(str);
    if (m) {
      [y, mo, d] = [+m[1], +m[2], +m[3]];
    } else {
      m = new RegExp("^(\\d{1,2})[-/.](\\d{1,2})[-/.](\\d{4})" + time).exec(str);
      if (!m) return null;
      [d, mo, y] = [+m[1], +m[2], +m[3]];
    }
    [h, mi, s] = [+(m[4] || 0), +(m[5] || 0), +(m[6] || 0)];
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const day = `${y}-${pad(mo)}-${pad(d)}`;
  return { day, time: `${day} ${pad(h)}:${pad(mi)}:${pad(s)}` };
}
function revenueBucket(category) {
  const c = category.toLowerCase();
  if (c.includes("shopify")) return "shopify";
  if (c.includes("another number") || c.includes("alternate")) return "bfan";
  if (c.includes("marketplace")) return "bfmp";
  if (c.includes("pos")) return "posoc";
  return null;
}
function dayValue(text2) {
  const t = text2.toLowerCase();
  if (t.includes("half")) return 0.5;
  if (t.includes("full")) return 1;
  return numberOf(text2) ?? 0;
}
var CREDIT_DATE_HEADERS = ["Credit_Date", "Credited_Date", "Credit Date", "Credited Date"];
var CREDIT_DATE_KEYS = new Set(CREDIT_DATE_HEADERS.map(headerKey2));
var HIDDEN_NAMES = /\btest\b|\bazma+n\b|\bsayed\s+saif\b/i;
var HIDDEN_EMAILS = /* @__PURE__ */ new Set(["riya@co.in"]);
var NO_EMAIL = /* @__PURE__ */ new Set(["", "none", "null", "na", "n/a", "-", "#n/a"]);
function listOf(items, max = 10) {
  return items.length <= max ? items.join(", ") : `${items.slice(0, max).join(", ")} and ${items.length - max} more`;
}
function buildFromCleanSheet(tabs, cycle) {
  const warnings = [];
  const inCycle = (day) => day >= cycle.startDate && day <= cycle.endDate;
  const empty = [["Orders", tabs.ordersRows], ["Visits", tabs.visitsRows], ["Dialer", tabs.dialerRows], ["PreSales", tabs.preSalesRows], ["Quality", tabs.qualityRows]].filter(([, rows]) => !rows || rows.length === 0).map(([name]) => name);
  if (empty.length) warnings.push(`Tab(s) missing or empty: ${empty.join(", ")}. Their numbers are 0 for everyone.`);
  const people = /* @__PURE__ */ new Map();
  const duplicates = [];
  for (const row of tabs.agentsRows || []) {
    const official = normalizeEmail(pick2(row, "Agent_Email_Official", "Agent_Official_Email", "Official_Email", "Agent_Email"));
    if (!official) continue;
    if (people.has(official)) {
      duplicates.push(official);
      continue;
    }
    const personal = normalizeEmail(pick2(row, "Agent_Email_Personal", "Agent_Personal_Email", "Personal_Email", "Agent_Gmail", "Gmail", "Login_Email"));
    const status = pick2(row, "Status").replace(/\s+/g, " ").trim();
    people.set(official, {
      official,
      name: pick2(row, "Agent_Name", "Name") || official,
      personal: NO_EMAIL.has(personal) ? "" : personal,
      location: pick2(row, "Agent_Location", "Location"),
      tier: pick2(row, "Agent_Tier", "Tier"),
      tlOfficial: normalizeEmail(pick2(row, "TL_Official_Email", "TL_Email_Official", "Leader_Official_Email")),
      tlPersonal: normalizeEmail(pick2(row, "TL_Personal_Email", "TL_Email_Personal", "Leader_Personal_Email", "TL_Gmail")),
      active: (status === "" || status.toLowerCase() === "active") && !HIDDEN_NAMES.test(pick2(row, "Agent_Name", "Name")) && !HIDDEN_EMAILS.has(official) && !HIDDEN_EMAILS.has(personal)
    });
  }
  if (duplicates.length) warnings.push(`Agents: ${duplicates.length} email(s) appear twice; the first row is used: ${listOf(duplicates)}`);
  const noLogin = [...people.values()].filter((p) => p.active && !p.personal).map((p) => `${p.name} (${p.official})`);
  if (noLogin.length) warnings.push(`Agents: ${noLogin.length} active agent(s) have no personal email, so they cannot sign in: ${listOf(noLogin)}`);
  const unknown = /* @__PURE__ */ new Map();
  const personOf = (email) => {
    const p = people.get(email);
    if (!p) {
      if (email) unknown.set(email, (unknown.get(email) || 0) + 1);
      return null;
    }
    return p.active ? p : null;
  };
  const totals = /* @__PURE__ */ new Map();
  const dayOf = (agent, day) => {
    if (!totals.has(agent)) totals.set(agent, /* @__PURE__ */ new Map());
    const byDay = totals.get(agent);
    if (!byDay.has(day)) {
      byDay.set(day, { orders: 0, sales: 0, visits: 0, connects: 0, outbound: 0, connectedAll: 0, talkSec: 0, day: null, calls: null, ttNum: 0, ttCalls: 0 });
    }
    return byDay.get(day);
  };
  const bad = [];
  const ordersHaveCreditDate = (tabs.ordersRows || []).slice(0, 50).some((row) => Object.keys(row || {}).some((k) => CREDIT_DATE_KEYS.has(headerKey2(k))));
  if ((tabs.ordersRows || []).length > 0 && !ordersHaveCreditDate) {
    warnings.push("Orders has no Credit_Date column, so every order counts on its order Date.");
  }
  const rawRevenueTabRows = [];
  const revenueRows = [];
  const seenOrders = /* @__PURE__ */ new Set();
  let repeatOrders = 0;
  let outOfCycleOrders = 0;
  (tabs.ordersRows || []).forEach((row, i) => {
    const p = personOf(normalizeEmail(pick2(row, "Agent", "Agent_Email", "Agent Email", "Agent_ID")));
    if (!p) return;
    const orderId = pick2(row, "Order ID", "Order_ID", "OrderID");
    const credited = sheetDateTime(cell(row, ...CREDIT_DATE_HEADERS) || cell(row, "Date", "Order Date"));
    const value = numberOf(pick2(row, "Order Value", "Order_Value"));
    if (!credited || value === null) {
      bad.push(`Orders row ${i + 2} (${orderId || "no Order ID"}): ${!credited ? "no valid date" : "Order Value is not a number"}`);
      return;
    }
    if (!inCycle(credited.day)) {
      outOfCycleOrders++;
      return;
    }
    if (orderId) {
      const key = `${p.official}|${orderId}`;
      if (seenOrders.has(key)) {
        repeatOrders++;
        return;
      }
      seenOrders.add(key);
    }
    const t = dayOf(p.official, credited.day);
    t.orders += 1;
    t.sales += value;
    const category = pick2(row, "Category");
    const bucket = revenueBucket(category);
    if (bucket) revenueRows.push({ Location: p.location, Date: credited.day, Category: bucket, Orders: 1, Sales: value });
    rawRevenueTabRows.push({
      "Order ID": orderId,
      "Order Value": value,
      Date: credited.day,
      "Order Time": sheetDateTime(cell(row, "Order Time", "Order_Time"))?.time || "",
      "Order Phone / Alternate Phone": pick2(row, "Order Phone / Alternate Phone", "Phone/Alternate Phone", "Phone"),
      Agent: p.official,
      "Talk Time Cohort": pick2(row, "Talk Time Cohort"),
      Category: category,
      "Original Phone / Marketplace Name (for Alt/MP Orders)": pick2(row, "Original Phone / Marketplace Name (for Alt/MP Orders)", "Original Phone/Marketplace Name"),
      "Agent Category": pick2(row, "Agent Category"),
      Channel: pick2(row, "Channel"),
      Location: p.location
    });
  });
  if (repeatOrders) warnings.push(`Orders: ${repeatOrders} repeated row(s) (same Order ID for the same agent) counted once.`);
  if (outOfCycleOrders) warnings.push(`Orders: ${outOfCycleOrders} order(s) credited outside ${cycle.startDate} to ${cycle.endDate} left out.`);
  const visits = [];
  (tabs.visitsRows || []).forEach((row, i) => {
    const p = personOf(normalizeEmail(pick2(row, "Agent_Email", "Agent Email", "Agent ID", "Agent")));
    if (!p) return;
    const when = sheetDateTime(cell(row, "Visit Date Time", "Visit_Date_Time", "Date"));
    if (!when) {
      bad.push(`Visits row ${i + 2}: no valid Visit Date Time`);
      return;
    }
    if (!inCycle(when.day)) return;
    visits.push({ p, when, phone: pick2(row, "Phone", "Phone Number", "Phone_Number"), row });
  });
  visits.sort((a, b) => a.when.time.localeCompare(b.when.time));
  const seenVisits = /* @__PURE__ */ new Set();
  let repeatVisits = 0;
  const rawVisitRows = [];
  for (const v of visits) {
    if (v.phone) {
      const key = `${v.p.official}|${v.phone}`;
      if (seenVisits.has(key)) {
        repeatVisits++;
        continue;
      }
      seenVisits.add(key);
    }
    dayOf(v.p.official, v.when.day).visits += 1;
    rawVisitRows.push({
      "Visit Date Time": v.when.time,
      "Phone Number": v.phone,
      "Agent Email": v.p.official,
      Location: pick2(v.row, "Location") || v.p.location,
      "Talk Time (before Visit)": numberOf(pick2(v.row, "Talk_Time_(s)", "Talk Time (before Visit)", "Talk_Time_sec")) ?? 0,
      "Visit Source": pick2(v.row, "source", "Visit Source")
    });
  }
  if (repeatVisits) warnings.push(`Visits: ${repeatVisits} repeat visit(s) by a phone number already credited to the same agent counted once.`);
  const twiceDialer = [];
  (tabs.dialerRows || []).forEach((row, i) => {
    const p = personOf(normalizeEmail(pick2(row, "Agent_ID", "Agent_Email", "Agent Email", "Agent")));
    if (!p) return;
    const when = sheetDateTime(cell(row, "Date"));
    if (!when) {
      bad.push(`Dialer row ${i + 2}: no valid Date`);
      return;
    }
    if (!inCycle(when.day)) return;
    const t = dayOf(p.official, when.day);
    if (t.day !== null) twiceDialer.push(`${p.official} ${when.day}`);
    t.connects += numberOf(pick2(row, "Total_Unique_Connected_Calls", "Unique_Connects")) ?? 0;
    t.outbound += numberOf(pick2(row, "Total_Outbound_Calls", "Outbound_Calls")) ?? 0;
    t.connectedAll += numberOf(pick2(row, "Total_Connected_Calls", "Connected_Calls")) ?? 0;
    t.talkSec += numberOf(pick2(row, "Total_Talk_Time_sec", "Talk_Time_sec")) ?? 0;
    t.day = Math.max(t.day ?? 0, dayValue(pick2(row, "Day_Type", "Day", "Active_Day_Count")));
  });
  if (twiceDialer.length) warnings.push(`Dialer: ${twiceDialer.length} agent-day(s) appear twice; their numbers are added up: ${listOf(twiceDialer)}`);
  const twicePs = [];
  (tabs.preSalesRows || []).forEach((row, i) => {
    const p = personOf(normalizeEmail(pick2(row, "Agent_ID", "Agent_Email", "Agent Email", "Agent")));
    if (!p) return;
    const when = sheetDateTime(cell(row, "Date"));
    if (!when) {
      bad.push(`PreSales row ${i + 2}: no valid Date`);
      return;
    }
    if (!inCycle(when.day)) return;
    const calls = numberOf(pick2(row, "Calls", "Inbound_Calls")) ?? 0;
    const ttText = pick2(row, "TT_Per_Call_(sec)", "TT_Per_Call", "Avg_TT_per_day");
    const tt = numberOf(ttText);
    if (ttText !== "" && tt === null) bad.push(`PreSales row ${i + 2} (${p.official}, ${when.day}): talk time '${ttText}' is not a number`);
    const t = dayOf(p.official, when.day);
    if (t.calls !== null) twicePs.push(`${p.official} ${when.day}`);
    t.calls = (t.calls ?? 0) + calls;
    if (tt !== null && tt > 0) {
      t.ttNum += tt * calls;
      t.ttCalls += calls;
    }
  });
  if (twicePs.length) warnings.push(`PreSales: ${twicePs.length} agent-day(s) appear twice; calls are added up: ${listOf(twicePs)}`);
  let breaks = null;
  if (tabs.breaksRows) {
    breaks = [];
    const twiceBreaks = [];
    const seenBreaks = /* @__PURE__ */ new Set();
    tabs.breaksRows.forEach((row, i) => {
      const p = personOf(normalizeEmail(pick2(row, "Agent_ID", "Agent_Email", "Agent Email", "Agent")));
      if (!p) return;
      const when = sheetDateTime(cell(row, "Date"));
      if (!when) {
        bad.push(`Breaks row ${i + 2}: no valid Date`);
        return;
      }
      if (!inCycle(when.day)) return;
      const k = `${p.official}|${when.day}`;
      if (seenBreaks.has(k)) {
        twiceBreaks.push(`${p.official} ${when.day}`);
        return;
      }
      seenBreaks.add(k);
      const sec = (...names) => numberOf(pick2(row, ...names)) ?? 0;
      breaks.push({
        date: when.day,
        agentEmail: p.official,
        dayType: dayValue(pick2(row, "Day_Type", "Day")) || 1,
        bio: sec("Bio_or_Misc"),
        first: sec("First_Break"),
        lunch: sec("Lunch_Break"),
        last: sec("Last_Break"),
        total: sec("Total_Break"),
        acw: sec("After_Call_Work"),
        idle: sec("Idle_Time"),
        staffed: sec("Staffed_Duration"),
        idleAcw: sec("Idle_Time_+_After_Call_Work", "Idle_Time_After_Call_Work")
      });
    });
    if (twiceBreaks.length) warnings.push(`Breaks: ${twiceBreaks.length} agent-day(s) appear twice; the first row is used: ${listOf(twiceBreaks)}`);
  }
  let targets = null;
  if (tabs.targetsRows) {
    targets = [];
    for (const row of tabs.targetsRows) {
      const managerEmail = normalizeEmail(pick2(row, "Manager_Email", "TL_Email", "Email"));
      if (!managerEmail) continue;
      const target = numberOf(pick2(row, "Total Target in Diwali Period", "Total_Target", "Target"));
      const sales = numberOf(pick2(row, "Total Sales in Diwali Period", "Total_Sales", "Sales"));
      if (target === null) {
        bad.push(`Targets: ${managerEmail} has no readable target`);
        continue;
      }
      targets.push({ managerEmail, target, sales: sales ?? 0 });
    }
  }
  if (unknown.size) {
    const names = [...unknown.entries()].map(([e, n]) => `${e} (${n})`);
    warnings.push(`${unknown.size} email(s) have data but are not in Agents, so their rows are left out: ${listOf(names)}`);
  }
  if (bad.length) warnings.push(`${bad.length} row(s) could not be read and were left out: ${listOf(bad)}`);
  const mainRows = [];
  for (const p of people.values()) {
    if (!p.active) continue;
    const profile = {
      Agent_Name: p.name,
      Agent_Email_Official: p.official,
      Agent_Email_Personal: p.personal,
      Agent_Location: p.location,
      Agent_Tier: p.tier,
      TL_Official_Email: p.tlOfficial,
      TL_Personal_Email: p.tlPersonal
    };
    const byDay = totals.get(p.official);
    if (!byDay || byDay.size === 0) {
      mainRows.push({ ...profile, Date: cycle.startDate, Count_of_Orders: "", Sales: "", Unique_Connects: "", Outbound_Calls: "", Talk_Time_Minutes: "", Store_Visits: "", Day: 0, Inbound_Calls: "", Avg_TT_per_day: "" });
      continue;
    }
    for (const day of [...byDay.keys()].sort()) {
      const t = byDay.get(day);
      mainRows.push({
        ...profile,
        Date: day,
        Count_of_Orders: t.orders,
        Sales: t.sales,
        Average_Order_Value: t.orders > 0 ? Math.round(t.sales / t.orders) : 0,
        Unique_Connects: t.connects,
        Outbound_Calls: t.outbound,
        Talk_Time_Minutes: t.talkSec / 60,
        Store_Visits: t.visits,
        // Blank Day + calls = one Pre Sales worked day; otherwise only a Dialer row makes a worked day
        Day: t.day ?? (t.calls ? "" : 0),
        Inbound_Calls: t.calls ?? "",
        Avg_TT_per_day: t.ttCalls > 0 ? t.ttNum / t.ttCalls : ""
      });
    }
  }
  const cycleMonths = /* @__PURE__ */ new Set();
  for (let d = cycle.startDate.slice(0, 7); d <= cycle.endDate.slice(0, 7); ) {
    cycleMonths.add(d);
    const [y, m] = d.split("-").map(Number);
    d = m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`;
  }
  const allQuality = (tabs.qualityRows || []).map((row) => ({
    month: monthOf(cell(row, "Month")) || cycle.startDate.slice(0, 7),
    email: normalizeEmail(pick2(row, "Agent_Email", "Agent_Email_Official", "Email")),
    audits: numberOf(pick2(row, "Total_Audits", "Audits")) ?? 0,
    score: numberOf(pick2(row, "Average_Score", "Average_Audit_Score", "Score")) ?? 0
  })).filter((q) => q.email);
  const cycleQuality = /* @__PURE__ */ new Map();
  for (const q of allQuality) {
    if (!cycleMonths.has(q.month)) continue;
    const cur = cycleQuality.get(q.email) || { audits: 0, weighted: 0 };
    cur.audits += q.audits;
    cur.weighted += q.audits * q.score;
    cycleQuality.set(q.email, cur);
  }
  const qualityRows = [...cycleQuality.entries()].map(([email, c]) => ({
    Agent_Email_Official: email,
    Total_Audits: c.audits,
    Average_Audit_Score: c.audits > 0 ? c.weighted / c.audits : 0
  }));
  const leaderMappingRows = [...people.values()].filter((p) => p.active).map((p) => ({
    Agent_Email_Official: p.official,
    Agent_Email_Personal: p.personal,
    TL_Official_Email: p.tlOfficial,
    TL_Personal_Email: p.tlPersonal,
    Status: "Active"
  }));
  const excludedAgentsRows = [...people.values()].filter((p) => !p.active).map((p) => ({ Agent_Email_Official: p.official, Reason: "Status in Agents is not Active", Excluded_Since: "", Active_Exclusion: "TRUE" }));
  const overviewDays = [];
  for (const p of people.values()) {
    if (!p.active) continue;
    const tier = overviewTier(p.tier, p.location);
    for (const [day, t] of totals.get(p.official) || []) {
      overviewDays.push({ agent: p.official, tier, date: day, day: t.day ?? 0, outbound: t.outbound, connected: t.connectedAll, talkSec: t.talkSec, sales: t.sales, orders: t.orders });
    }
  }
  const overviewQuality = allQuality.flatMap((q) => {
    const p = people.get(q.email);
    return p?.active ? [{ month: q.month, tier: overviewTier(p.tier, p.location), audits: q.audits, score: q.score }] : [];
  });
  const overviewLive = computeOverview(overviewDays, overviewQuality);
  return { mainRows, qualityRows, revenueRows, leaderMappingRows, excludedAgentsRows, rawRevenueTabRows, rawVisitRows, breaks, targets, warnings, overviewLive };
}

// server-team-ops.ts
var CHUNK = 1e3;
var TTL_MS = 3e4;
var MAX_AGE_MS = 20 * 6e4;
var cache = /* @__PURE__ */ new Map();
var headRef = (cycleId) => adminDb.collection("cycles").doc(cycleId).collection("data").doc("teamOps");
var chunksCol = (cycleId) => headRef(cycleId).collection("chunks");
function invalidateTeamOpsCache() {
  cache.clear();
}
async function saveTeamOps(cycleId, breaks, targets) {
  if (breaks === null && targets === null) return;
  const prev = await headRef(cycleId).get();
  const prevData = prev.exists ? prev.data() : {};
  const batch = adminDb.batch();
  const head = {
    breakChunks: prevData.breakChunks || 0,
    breaksCount: prevData.breaksCount || 0,
    targets: prevData.targets || [],
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  if (breaks !== null) {
    const parts = [];
    for (let i = 0; i < breaks.length; i += CHUNK) parts.push(breaks.slice(i, i + CHUNK));
    parts.forEach((rows, i) => batch.set(chunksCol(cycleId).doc(`breaks-${i}`), { rows }));
    for (let i = parts.length; i < (prevData.breakChunks || 0); i++) batch.delete(chunksCol(cycleId).doc(`breaks-${i}`));
    head.breakChunks = parts.length;
    head.breaksCount = breaks.length;
  }
  if (targets !== null) head.targets = targets;
  batch.set(headRef(cycleId), head);
  await batch.commit();
  invalidateTeamOpsCache();
}
async function loadTeamOps(cycleId) {
  const hit = cache.get(cycleId);
  if (hit && Date.now() - hit.at < TTL_MS) return structuredClone(hit.value);
  const snap = await headRef(cycleId).get();
  if (hit && Date.now() - hit.at < MAX_AGE_MS && snap.exists && hit.value.updatedAt && snap.data()?.updatedAt === hit.value.updatedAt) {
    hit.at = Date.now();
    return structuredClone(hit.value);
  }
  let value = { breaks: [], targets: [], updatedAt: null };
  if (snap.exists) {
    const d = snap.data();
    const parts = await Promise.all(
      Array.from({ length: d.breakChunks || 0 }, (_, i) => chunksCol(cycleId).doc(`breaks-${i}`).get())
    );
    value = {
      breaks: parts.flatMap((p) => p.exists ? p.data()?.rows || [] : []),
      targets: d.targets || [],
      updatedAt: d.updatedAt || null
    };
  }
  cache.set(cycleId, { at: Date.now(), value: structuredClone(value) });
  return value;
}

// server-business-overview.ts
function headerKey3(h) {
  return String(h ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}
function num2(row, ...names) {
  const values = /* @__PURE__ */ new Map();
  for (const [k, v] of Object.entries(row || {})) values.set(headerKey3(k), v);
  for (const n of names) {
    const v = values.get(headerKey3(n));
    if (v === void 0 || v === null || String(v).trim() === "") continue;
    const x = Number(String(v).replace(/[,%\s]/g, ""));
    if (Number.isFinite(x)) return x;
  }
  return null;
}
function text(row, ...names) {
  const values = /* @__PURE__ */ new Map();
  for (const [k, v] of Object.entries(row || {})) values.set(headerKey3(k), v);
  for (const n of names) {
    const v = values.get(headerKey3(n));
    if (v !== void 0 && v !== null && String(v).trim() !== "") return String(v).trim();
  }
  return "";
}
function parseBusinessOverviewRows(rows) {
  const out = [];
  let skipped = 0;
  for (const row of rows || []) {
    const monthCell = Object.entries(row || {}).find(([k]) => headerKey3(k) === "month")?.[1];
    const month = monthOf(monthCell);
    const tier = text(row, "Tier");
    if (!month || !tier) {
      skipped++;
      continue;
    }
    const revenue = num2(row, "Revenue") ?? 0;
    const teamSize = num2(row, "Active_Team_Size") ?? 0;
    const quality = num2(row, "Quality_Score");
    const pre = num2(row, "Quality_Score_Pre_Sales");
    out.push({
      month,
      tier,
      outbound: num2(row, "Outbound_Calls") ?? 0,
      avgOutbound: num2(row, "Avg_Outbound_Calls_Per_Agent_Day"),
      connected: num2(row, "Connected_Calls") ?? 0,
      avgConnected: num2(row, "Avg_Connected_Calls_Per_Agent_Day"),
      talkSec: num2(row, "Talk_Time_Sec") ?? 0,
      avgTalkSec: num2(row, "Avg_Talk_Time_Sec"),
      revenue,
      // Average revenue per agent is always Total Revenue / Active Team Size (the typed column is only a fallback)
      avgRevenue: teamSize > 0 ? revenue / teamSize : num2(row, "Avg_Revenue_Per_Agent"),
      teamSize,
      aov: num2(row, "AOV"),
      quality: quality === null ? null : quality > 1 ? quality / 100 : quality,
      ...pre !== null ? { qualityPreSales: pre > 1 ? pre / 100 : pre } : {}
    });
  }
  return { rows: out, skipped };
}
var ref = () => adminDb.collection("privateReports").doc("businessOverview");
async function read() {
  const snap = await ref().get();
  return snap.exists ? snap.data() || {} : {};
}
async function saveBusinessOverview(history, live) {
  const old = await read();
  await ref().set({
    history: history ?? old.history ?? [],
    live: live ?? old.live ?? [],
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  });
}
async function loadBusinessOverview() {
  const s = await read();
  return mergeOverview(s.history || [], s.live || []);
}

// server-cohort-report.ts
import crypto2 from "crypto";

// src/shared/cohortReport.ts
var COHORT_REPORT_VIEWERS = ["anirban.tsc@gmail.com", "anirban@thesleepcompany.in", "agha.h489@gmail.com"];
function projectionPeriodOf(tabName) {
  const base = String(tabName || "").trim().replace(/_?projection$/i, "").replace(/^projection_?/i, "").replace(/_/g, " ").trim();
  if (!base) return "Diwali";
  const m = /^([A-Za-z]+)\s*(\d{4})$/.exec(base);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}` : base;
}

// server-cohort-report.ts
var CHUNK2 = 2e3;
var headRefOf = (name) => adminDb.collection("privateReports").doc(name);
var chunksColOf = (name) => headRefOf(name).collection("chunks");
function canSeeCohortReport(email) {
  const list = process.env.COHORT_REPORT_VIEWERS ? process.env.COHORT_REPORT_VIEWERS.split(",").map((e) => normalizeEmail(e)).filter(Boolean) : COHORT_REPORT_VIEWERS;
  const me = normalizeEmail(email);
  return Boolean(me) && list.includes(me);
}
function headerKey4(h) {
  return String(h ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}
function pick3(row, ...names) {
  const values = /* @__PURE__ */ new Map();
  for (const [k, v] of Object.entries(row || {})) values.set(headerKey4(k), v);
  for (const n of names) {
    const v = values.get(headerKey4(n));
    if (v !== void 0 && v !== null && String(v).trim() !== "") return String(v).trim();
  }
  return "";
}
function parseCohortRows(rows) {
  const out = [];
  let skipped = 0;
  for (const row of rows || []) {
    const dateCell = Object.entries(row || {}).find(([k]) => headerKey4(k) === "date")?.[1];
    const m = /^(\d{4})-(\d{2})/.exec(sheetDateTime(dateCell)?.day || "");
    const day = Number(pick3(row, "Day_Number", "Day"));
    const orders = Number(pick3(row, "Order_Count", "Orders").replace(/,/g, ""));
    const sales = Number(pick3(row, "Sales", "Revenue").replace(/,/g, ""));
    const category = pick3(row, "Sale_Category", "Category");
    const cohort = pick3(row, "TT_Cohort", "Talk Time Cohort");
    if (!m || !Number.isFinite(day) || day < 1 || !Number.isFinite(orders) || !Number.isFinite(sales) || !category || !cohort) {
      skipped++;
      continue;
    }
    out.push({ month: `${m[1]}-${m[2].padStart(2, "0")}`, date: sheetDateTime(dateCell).day, label: pick3(row, "Month") || `${m[1]}-${m[2]}`, day, category, cohort, orders, sales });
  }
  return { rows: out, skipped };
}
function parseCompanyDodRows(rows) {
  const byDate = /* @__PURE__ */ new Map();
  let skipped = 0;
  for (const row of rows || []) {
    const dateCell = Object.entries(row || {}).find(([k]) => headerKey4(k) === "date")?.[1];
    const date = sheetDateTime(dateCell)?.day;
    const sales = Number(pick3(row, "sales", "Revenue").replace(/,/g, ""));
    const orders = Number(pick3(row, "order_id", "Orders", "Order_Count").replace(/,/g, "") || "0");
    const main = pick3(row, "Main_Channel", "Main Channel").toLowerCase();
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(orders) || !Number.isFinite(sales)) {
      skipped++;
      continue;
    }
    const day = byDate.get(date) || { date, orders: 0, sales: 0, retail: 0, marketplace: 0, website: 0 };
    day.orders += orders;
    day.sales += sales;
    if (main === "retail") day.retail = (day.retail || 0) + sales;
    else if (main === "marketplace") day.marketplace = (day.marketplace || 0) + sales;
    else if (main === "website") day.website = (day.website || 0) + sales;
    byDate.set(date, day);
  }
  return { rows: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)), skipped };
}
var companyRef = () => adminDb.collection("privateReports").doc("companyDod");
async function saveCompanyDod(rows) {
  await companyRef().set({ rows, count: rows.length, updatedAt: (/* @__PURE__ */ new Date()).toISOString() });
}
async function loadCompanyDod() {
  const snap = await companyRef().get();
  return snap.exists ? snap.data()?.rows || [] : [];
}
async function saveRowsOf(name, rows) {
  const hash = crypto2.createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  const prev = await headRefOf(name).get();
  const prevData = prev.exists ? prev.data() : {};
  if (prevData?.hash === hash) return;
  const prevChunks = prevData?.chunks || 0;
  const parts = [];
  for (let i = 0; i < rows.length; i += CHUNK2) parts.push(rows.slice(i, i + CHUNK2));
  const batch = adminDb.batch();
  parts.forEach((p, i) => batch.set(chunksColOf(name).doc(`rows-${i}`), { rows: p }));
  for (let i = parts.length; i < prevChunks; i++) batch.delete(chunksColOf(name).doc(`rows-${i}`));
  batch.set(headRefOf(name), { chunks: parts.length, count: rows.length, hash, updatedAt: (/* @__PURE__ */ new Date()).toISOString() });
  await batch.commit();
}
async function loadRowsOf(name) {
  const head = await headRefOf(name).get();
  if (!head.exists) return { rows: [], updatedAt: null };
  const d = head.data();
  const parts = await Promise.all(Array.from({ length: d.chunks || 0 }, (_, i) => chunksColOf(name).doc(`rows-${i}`).get()));
  return { rows: parts.flatMap((p) => p.exists ? p.data()?.rows || [] : []), updatedAt: d.updatedAt || null };
}
var saveCohortRows = (rows) => saveRowsOf("cohort", rows);
var loadCohortRows = () => loadRowsOf("cohort");
var saveCohortV2Rows = (rows) => saveRowsOf("cohortV2", rows);
var loadCohortV2Rows = () => loadRowsOf("cohortV2");
async function cohortReportStatus() {
  const head = await headRefOf("cohort").get();
  const d = head.exists ? head.data() : {};
  return { count: d.count || 0, updatedAt: d.updatedAt || null };
}
function parseDiwaliRows(rows) {
  const out = [];
  let skipped = 0;
  const n = (row, ...names) => {
    const s = pick3(row, ...names).replace(/[,%\s]/g, "");
    const x = Number(s);
    return s !== "" && Number.isFinite(x) ? x : 0;
  };
  for (const row of rows || []) {
    const dateCell = Object.entries(row || {}).find(([k]) => headerKey4(k) === "date")?.[1];
    const date = sheetDateTime(dateCell)?.day;
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      skipped++;
      continue;
    }
    const sp = pick3(row, "Sale_Percentage", "Sale Percentage");
    const spn = Number(sp.replace(/[,%\s]/g, ""));
    out.push({
      period: projectionPeriodOf(pick3(row, "Projection_Tab") || "Diwali_Projection"),
      date,
      dow: pick3(row, "DoW"),
      weekFlag: pick3(row, "Week_Flag"),
      salePct: sp !== "" && Number.isFinite(spn) ? spn > 1 ? spn / 100 : spn : null,
      projection: n(row, "Company_Projection"),
      actual: n(row, "Company_Actual"),
      attributed: n(row, "Attributed_Revenue"),
      threeMin: n(row, "3_min_Revenue", "3_Minute_Revenue")
    });
  }
  return { rows: out.sort((a, b) => a.date.localeCompare(b.date) || String(a.period).localeCompare(String(b.period))), skipped };
}
var diwaliRef = () => adminDb.collection("privateReports").doc("diwali");
async function saveDiwali(rows) {
  const periodOf2 = (d) => d.period || "Diwali";
  const incoming = new Set(rows.map(periodOf2));
  const kept = (await loadDiwali()).filter((d) => !incoming.has(periodOf2(d)));
  const merged = [...kept, ...rows].sort((a, b) => a.date.localeCompare(b.date) || periodOf2(a).localeCompare(periodOf2(b)));
  await diwaliRef().set({ rows: merged, count: merged.length, updatedAt: (/* @__PURE__ */ new Date()).toISOString() });
}
var mainQualityRef = () => adminDb.collection("privateReports").doc("mainQuality");
async function saveMainQuality(rows) {
  await mainQualityRef().set({ rows, count: rows.length, updatedAt: (/* @__PURE__ */ new Date()).toISOString() });
}
async function loadMainQuality() {
  const snap = await mainQualityRef().get();
  const data = snap.exists ? snap.data() : null;
  return { rows: Array.isArray(data?.rows) ? data.rows : [], updatedAt: data?.updatedAt || null };
}
async function loadDiwali() {
  const snap = await diwaliRef().get();
  return snap.exists ? snap.data()?.rows || [] : [];
}

// server-import.ts
var REQUIRED_MAIN_HEADERS = [
  "Date",
  "Agent_Name",
  "Agent_Email_Official",
  "Agent_Email_Personal",
  "Agent_Location",
  "Agent_Tier",
  "Count_of_Orders",
  "Sales",
  "Unique_Connects",
  "Talk_Time_Minutes",
  "Store_Visits",
  "Day"
];
var REQUIRED_QUALITY_HEADERS = [
  "Agent_Email_Official",
  "Total_Audits",
  "Average_Audit_Score"
];
function canonicalizeMainHeader(rawHeader) {
  const clean2 = String(rawHeader || "").trim();
  const normalized = clean2.toLowerCase().replace(/[\s_\-\(\)\[\]\.\/\\]+/g, "");
  if (normalized === "talktimemins" || normalized === "talktimemin" || normalized === "talktimeminutes" || normalized === "talkminutes" || normalized === "talkmins" || normalized === "talkdurationmins" || normalized === "talkdurationminutes" || normalized === "totaltalktimemins" || normalized === "totaltalktimeminutes" || normalized === "talktimem" || normalized === "talktimeseconds" || normalized === "talktime" || normalized === "talkseconds" || normalized === "talktimesec" || normalized === "talktimesecs" || normalized === "talkduration" || normalized === "talkdurationseconds" || normalized === "totaltalktime" || normalized === "totaltalktimeseconds" || normalized === "talktimeinmins") {
    return "Talk_Time_Minutes";
  }
  if (normalized === "tlpersonalemail" || normalized === "tlemailpersonal" || normalized === "tlpersonal" || normalized === "tlemail" || normalized === "teamleaderpersonalemail" || normalized === "teamleaderemail" || normalized === "teamleaderpersonal" || normalized === "tlgmail" || normalized === "tlpersonalmail") {
    return "TL_Personal_Email";
  }
  if (normalized === "tlofficialemail" || normalized === "tlemailofficial" || normalized === "tlofficial" || normalized === "teamleaderofficialemail" || normalized === "teamleaderofficial") {
    return "TL_Official_Email";
  }
  if (normalized === "storevisits" || normalized === "visits" || normalized === "storevisitsattributed" || normalized === "visitsattributed" || normalized === "attributedstorevisits" || normalized === "attributedvisits" || normalized === "storevisitsbooked" || normalized === "visitsbooked" || normalized === "bookedstorevisits" || normalized === "bookedvisits") {
    return "Store_Visits";
  }
  if (normalized === "agentname" || normalized === "name" || normalized === "agent") {
    return "Agent_Name";
  }
  if (normalized === "agentemailofficial" || normalized === "agentofficialemail" || normalized === "officialemail" || normalized === "workemail" || normalized === "companyemail" || normalized === "agentemail") {
    return "Agent_Email_Official";
  }
  if (normalized === "agentemailpersonal" || normalized === "agentpersonalemail" || normalized === "personalemail" || normalized === "gmail" || normalized === "loginemail") {
    return "Agent_Email_Personal";
  }
  if (normalized === "agentlocation" || normalized === "location" || normalized === "branch" || normalized === "city") {
    return "Agent_Location";
  }
  if (normalized === "agenttier" || normalized === "tier" || normalized === "lob" || normalized === "category" || normalized === "role") {
    return "Agent_Tier";
  }
  if (normalized === "countoforders" || normalized === "orders" || normalized === "ordercount" || normalized === "totalorders") {
    return "Count_of_Orders";
  }
  if (normalized === "sales" || normalized === "revenue" || normalized === "netsales" || normalized === "totalsales" || normalized === "turnover") {
    return "Sales";
  }
  if (normalized === "averageordervalue" || normalized === "aov" || normalized === "avgordervalue") {
    return "Average_Order_Value";
  }
  if (normalized === "outboundcalls" || normalized === "totaloutboundcalls" || normalized === "outbound") {
    return "Outbound_Calls";
  }
  if (normalized === "uniqueconnects" || normalized === "connects" || normalized === "totalconnects" || normalized === "callsconnected") {
    return "Unique_Connects";
  }
  if (normalized === "day" || normalized === "workingday" || normalized === "active" || normalized === "workedday" || normalized === "activedays") {
    return "Day";
  }
  if (normalized === "month") {
    return "Month";
  }
  if (normalized === "date") {
    return "Date";
  }
  if (normalized === "inboundcalls" || normalized === "calls" || normalized === "totalcalls" || normalized === "dailycalls") {
    return "Inbound_Calls";
  }
  if (normalized === "avgttperday" || normalized === "avgtt" || normalized === "averagett" || normalized === "avgttsec" || normalized === "talktimepercall" || normalized === "averagetalktime" || normalized === "avgttseconds") {
    return "Avg_TT_per_day";
  }
  return clean2;
}
function headerKey5(h) {
  return String(h ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}
function pickColumn(row, ...names) {
  const values = /* @__PURE__ */ new Map();
  for (const [k, v] of Object.entries(row || {})) values.set(headerKey5(k), v);
  for (const name of names) {
    const v = values.get(headerKey5(name));
    if (v !== void 0 && v !== null && String(v).trim() !== "") return String(v).trim();
  }
  return "";
}
function normalizeRawMainRow(row) {
  const normalized = {};
  for (const [k, v] of Object.entries(row)) {
    const canonical = canonicalizeMainHeader(k);
    normalized[canonical] = v;
  }
  if (normalized.Store_Visits === void 0) {
    normalized.Store_Visits = 0;
  }
  if (normalized.TL_Personal_Email === void 0) {
    normalized.TL_Personal_Email = "";
  }
  if (normalized.TL_Official_Email === void 0) {
    normalized.TL_Official_Email = "";
  }
  const rawTalk = normalized["Talk_Time_Minutes"];
  if (rawTalk !== void 0) {
    normalized["Talk_Time_Minutes"] = typeof rawTalk === "number" ? rawTalk : parseFloat(String(rawTalk).replace(/[^0-9.-]+/g, "")) || 0;
  } else {
    normalized["Talk_Time_Minutes"] = 0;
  }
  if (normalized.Month === void 0 && normalized.Date) {
    const d = new Date(normalized.Date);
    normalized.Month = !isNaN(d.getTime()) ? d.toLocaleString("en-US", { month: "short", year: "2-digit" }) : "";
  }
  if (normalized.Average_Order_Value === void 0) {
    const s = Number(normalized.Sales) || 0;
    const o = Number(normalized.Count_of_Orders) || 0;
    normalized.Average_Order_Value = o > 0 ? Math.round(s / o) : 0;
  }
  return normalized;
}
function canonicalizeQualityHeader(rawHeader) {
  const clean2 = String(rawHeader || "").trim();
  const normalized = clean2.toLowerCase().replace(/[\s_\-\(\)\[\]\.\/\\]+/g, "");
  if (normalized === "agentemailofficial" || normalized === "agentofficialemail" || normalized === "officialemail" || normalized === "agentemail" || normalized === "email") {
    return "Agent_Email_Official";
  }
  if (normalized === "totalaudits" || normalized === "audits" || normalized === "auditcount" || normalized === "countofaudits") {
    return "Total_Audits";
  }
  if (normalized === "averageauditscore" || normalized === "auditscore" || normalized === "avgscore" || normalized === "qualityscore" || normalized === "score" || normalized === "avgauditscore") {
    return "Average_Audit_Score";
  }
  return clean2;
}
function normalizeRawQualityRow(row) {
  const normalized = {};
  for (const [k, v] of Object.entries(row)) {
    const canonical = canonicalizeQualityHeader(k);
    normalized[canonical] = v;
  }
  return normalized;
}
var PRE_SALES_HEADERS = ["Inbound_Calls", "Avg_TT_per_day"];
var DEFAULT_SUPER_ADMIN = "agha.h489@gmail.com";
function envEmails(name) {
  loadEnv();
  return (process.env[name] || "").split(/[,;\s]+/).map(normalizeEmail).filter(Boolean);
}
function defaultTierMap() {
  return {
    "HO Callers": "HO",
    "Store Callers": "STORE",
    PreSales: "PRE_SALES",
    "Pre Sales": "PRE_SALES",
    "Dighe (Pre Sales)": "PRE_SALES"
  };
}
function defaultAppConfig() {
  const superAdmins = envEmails("SUPER_ADMIN_EMAILS");
  const managers = envEmails("MANAGER_EMAILS");
  return {
    superAdmins: superAdmins.length > 0 ? superAdmins : [DEFAULT_SUPER_ADMIN],
    managers,
    activeCycleId: "diwali-2026",
    tierMap: defaultTierMap(),
    locations: ["Dighe (Pre Sales)", "Dighe", "Andheri", "Bangalore"],
    testMode: true,
    googleSpreadsheetUrl: "https://docs.google.com/spreadsheets/d/1cyAdyup2UontNJecjnZYdS4ndBq8qZtX9JJ5qiuq8mk/edit?usp=sharing",
    legacyManagerMigrated: true
  };
}
var LEGACY_CODE_MANAGER = "snehatsc@gmail.com";
var CACHE_TTL_MS = 6e4;
var AGENTS_MAX_AGE_MS = 30 * 6e4;
var seedCache = null;
var agentsCache = /* @__PURE__ */ new Map();
function newDataVersion() {
  return Date.now();
}
function stableJson(v) {
  return JSON.stringify(v, (_k, val) => {
    if (val && typeof val === "object" && !Array.isArray(val)) {
      const out = {};
      for (const k of Object.keys(val).sort()) if (val[k] !== void 0) out[k] = val[k];
      return out;
    }
    return val;
  });
}
function sameAgentRecord(stored, next) {
  if (!stored || !next) return false;
  const { updatedAt: _a, ...a } = stored;
  const { updatedAt: _b, ...b } = next;
  return stableJson(a) === stableJson(b);
}
function accessAlreadyHolds(stored, patch) {
  if (!stored) return false;
  return Object.entries(patch).every(([k, v]) => v === void 0 || stableJson(stored[k]) === stableJson(v));
}
function invalidateReadCache() {
  seedCache = null;
  agentsCache.clear();
}
async function ensureSeedData() {
  if (seedCache && Date.now() - seedCache.at < CACHE_TTL_MS) {
    return structuredClone(seedCache.value);
  }
  const value = await ensureSeedDataUncached();
  seedCache = { at: Date.now(), value: structuredClone(value) };
  return value;
}
async function ensureSeedDataUncached() {
  let appConfig = defaultAppConfig();
  try {
    const configRef = adminDb.collection("config").doc("app");
    const configSnap = await configRef.get();
    if (!configSnap.exists) {
      await configRef.set(appConfig);
    } else {
      appConfig = configSnap.data();
      const patch = {};
      if (!Array.isArray(appConfig.superAdmins) || appConfig.superAdmins.length === 0) {
        appConfig.superAdmins = defaultAppConfig().superAdmins;
        patch.superAdmins = appConfig.superAdmins;
      }
      if (!Array.isArray(appConfig.managers)) {
        appConfig.managers = [];
        patch.managers = appConfig.managers;
      }
      if (!appConfig.legacyManagerMigrated) {
        if (!appConfig.managers.map(normalizeEmail).includes(LEGACY_CODE_MANAGER)) {
          appConfig.managers = [...appConfig.managers, LEGACY_CODE_MANAGER];
          patch.managers = appConfig.managers;
        }
        appConfig.legacyManagerMigrated = true;
        patch.legacyManagerMigrated = true;
      }
      if (!appConfig.activeCycleId) {
        appConfig.activeCycleId = "diwali-2026";
        patch.activeCycleId = appConfig.activeCycleId;
      }
      if (!Array.isArray(appConfig.locations) || appConfig.locations.length === 0) {
        appConfig.locations = ["Dighe (Pre Sales)", "Dighe", "Andheri", "Bangalore"];
        patch.locations = appConfig.locations;
      } else if (!appConfig.locations.includes("Dighe (Pre Sales)")) {
        appConfig.locations.unshift("Dighe (Pre Sales)");
        patch.locations = appConfig.locations;
      }
      if (!appConfig.tierMap) {
        appConfig.tierMap = defaultTierMap();
        patch.tierMap = appConfig.tierMap;
      }
      if (!Object.values(appConfig.tierMap).includes("PRE_SALES")) {
        appConfig.tierMap["PreSales"] = "PRE_SALES";
        appConfig.tierMap["Pre Sales"] = "PRE_SALES";
        patch.tierMap = appConfig.tierMap;
      }
      if (!appConfig.googleSpreadsheetUrl) {
        appConfig.googleSpreadsheetUrl = "https://docs.google.com/spreadsheets/d/1cyAdyup2UontNJecjnZYdS4ndBq8qZtX9JJ5qiuq8mk/edit?usp=sharing";
        patch.googleSpreadsheetUrl = appConfig.googleSpreadsheetUrl;
      }
      if (Object.keys(patch).length > 0) {
        await configRef.set(patch, { merge: true });
      }
    }
  } catch (err) {
    console.warn("[ensureSeedData] Firestore read/write for config/app not accessible:", err?.message || err);
    throw err;
  }
  let cycle = {
    name: "Diwali 2026",
    startDate: "2026-10-01",
    endDate: "2026-11-30",
    status: "active",
    workingDaysPerWeek: 6,
    plans: {
      HO: defaultHOPlan,
      STORE: defaultSTOREPlan,
      PRE_SALES: defaultPreSalesPlan
    }
  };
  try {
    const cycleRef = adminDb.collection("cycles").doc(appConfig.activeCycleId || "diwali-2026");
    const cycleSnap = await cycleRef.get();
    if (!cycleSnap.exists) {
      await cycleRef.set(cycle);
    } else {
      cycle = cycleSnap.data();
      if (cycle.plans && !cycle.plans.PRE_SALES) {
        cycle.plans.PRE_SALES = defaultPreSalesPlan;
        await cycleRef.set({ plans: cycle.plans }, { merge: true });
      }
    }
  } catch (err) {
    console.warn("[ensureSeedData] Firestore read/write for active cycle not accessible:", err?.message || err);
    throw err;
  }
  return { appConfig, cycle };
}
async function loadAgents(cycleId) {
  const { appConfig } = await ensureSeedData();
  const version = appConfig.dataVersion;
  const hit = agentsCache.get(cycleId);
  if (hit && hit.version === version && Date.now() - hit.at < AGENTS_MAX_AGE_MS) return structuredClone(hit.value);
  const snap = await adminDb.collection("cycles").doc(cycleId).collection("agents").get();
  const agents = snap.docs.map((d) => d.data());
  agentsCache.set(cycleId, { at: Date.now(), version, value: structuredClone(agents) });
  return agents;
}
function buildLeaderboardDocs(agents, appConfig) {
  const updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  return appConfig.locations.map((location) => ({
    location,
    updatedAt,
    rows: buildLocationRows(agents, location, Boolean(appConfig.testMode))
  }));
}
async function rebuildLeaderboards(appConfig) {
  const cycleId = appConfig.activeCycleId;
  const agents = await loadAgents(cycleId);
  const col = adminDb.collection("cycles").doc(cycleId).collection("leaderboards");
  const batch = adminDb.batch();
  for (const doc of buildLeaderboardDocs(agents, appConfig)) {
    batch.set(col.doc(doc.location), doc);
  }
  await batch.commit();
}
async function clearTestData(appConfig) {
  const cycleId = appConfig.activeCycleId;
  const [allAgentsSnap, allAccessSnap, logsSnap] = await Promise.all([
    adminDb.collection("cycles").doc(cycleId).collection("agents").get(),
    adminDb.collection("access").get(),
    adminDb.collection("syncLogs").where("source", "==", "test").get()
  ]);
  const batch = adminDb.batch();
  let deletedAgents = 0;
  allAgentsSnap.forEach((d) => {
    const data = d.data();
    if (data.isTest || isTestAgentIdentifier(d.id, data.name) || isTestAgentIdentifier(data.officialEmail, data.name)) {
      batch.delete(d.ref);
      deletedAgents++;
    }
  });
  let deletedAccess = 0;
  allAccessSnap.forEach((d) => {
    const data = d.data();
    if (data.isTest || isTestAgentIdentifier(d.id, data.name) || isTestAgentIdentifier(data.officialEmail, data.name)) {
      batch.delete(d.ref);
      deletedAccess++;
    }
  });
  logsSnap.forEach((d) => batch.delete(d.ref));
  batch.set(adminDb.collection("config").doc("app"), { dataVersion: newDataVersion() }, { merge: true });
  await batch.commit();
  await rebuildLeaderboards(appConfig);
  return {
    deletedAgents,
    deletedAccess,
    deletedSyncLogs: logsSnap.size
  };
}
async function processImport(source, mainRows, qualityRows = [], options = {}) {
  const startedAt = options.startedAt ?? Date.now();
  const warnings = [...options.extraWarnings || []];
  const revenueRows = options.revenueRows || [];
  let rawData;
  try {
    if (!Array.isArray(mainRows) || mainRows.length === 0) {
      const err = "No data rows found in MainSheet";
      await logSync(source, "error", 0, 0, "", [err], err);
      return { result: "error", warnings: [err], error: err };
    }
    const normalizedMainRows = mainRows.map(normalizeRawMainRow);
    const normalizedQualityRows = (qualityRows || []).map(normalizeRawQualityRow);
    const sampleMain = normalizedMainRows[0] || {};
    const mainKeys = Object.keys(sampleMain);
    const missingMain = REQUIRED_MAIN_HEADERS.filter((h) => !mainKeys.includes(h));
    if (missingMain.length > 0) {
      const err = `Missing MainSheet headers: ${missingMain.join(", ")}`;
      await logSync(source, "error", 0, 0, "", [err], err);
      return { result: "error", warnings: [err], error: err };
    }
    const preSalesColumnsMissing = PRE_SALES_HEADERS.filter((h) => !mainKeys.includes(h));
    let preSalesColumnsWarned = false;
    if (normalizedQualityRows && normalizedQualityRows.length > 0) {
      const sampleQuality = normalizedQualityRows[0] || {};
      const qualityKeys = Object.keys(sampleQuality);
      const missingQuality = REQUIRED_QUALITY_HEADERS.filter(
        (h) => !qualityKeys.includes(h)
      );
      if (missingQuality.length > 0) {
        const err = `Missing Quality headers: ${missingQuality.join(", ")}`;
        await logSync(source, "error", 0, 0, "", [err], err);
        return { result: "error", warnings: [err], error: err };
      }
    }
    const { appConfig, cycle } = await ensureSeedData();
    const cycleId = appConfig.activeCycleId;
    const startDate = cycle.startDate;
    const endDate = cycle.endDate;
    const excludedEmails = /* @__PURE__ */ new Set();
    let excludedAgentsList = [];
    try {
      const excludesSnap = await adminDb.collection("cycles").doc(cycleId).collection("data").doc("excludedAgents").get();
      if (excludesSnap.exists) {
        const data = excludesSnap.data();
        if (Array.isArray(data?.list)) {
          data.list.forEach((item) => {
            if (item.active && item.agentEmail) {
              excludedEmails.add(normalizeEmail(item.agentEmail));
            }
            excludedAgentsList.push(item);
          });
        }
      }
    } catch (e) {
      console.warn("Failed to load existing excluded agents:", e);
    }
    if (options.excludedAgentsRows && (options.excludedAgentsRows.length > 0 || options.replaceExcludedAgents)) {
      excludedEmails.clear();
      excludedAgentsList = [];
      for (const row of options.excludedAgentsRows) {
        const rawEmail = row["Agent_Email_Official"] || row["agentofficialemail"] || row["Agent Email Official"] || "";
        const email = normalizeEmail(rawEmail);
        if (!email) continue;
        const activeVal = String(row["Active_Exclusion"] || row["activeexclusion"] || row["Active Exclusion"] || "").trim().toLowerCase();
        const active = activeVal === "true" || activeVal === "yes" || activeVal === "1";
        excludedAgentsList.push({
          agentEmail: email,
          reason: row["Reason"] || row["reason"] || "",
          excludedSince: row["Excluded_Since"] || row["excludedsince"] || "",
          active
        });
        if (active) {
          excludedEmails.add(email);
        }
      }
      await adminDb.collection("cycles").doc(cycleId).collection("data").doc("excludedAgents").set({
        list: excludedAgentsList,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      });
    }
    const hasRawPayload = options.rawFromPayloadOnly || options.rawVisitRows && options.rawVisitRows.length > 0 || options.rawRevenueTabRows && options.rawRevenueTabRows.length > 0;
    try {
      if (hasRawPayload) {
        rawData = await saveRawPayload(cycleId, options.rawRevenueTabRows || [], options.rawVisitRows || [], excludedEmails);
      } else {
        const rawSheetUrl = cycle.sheetUrl || appConfig.googleSpreadsheetUrl || DEFAULT_RAW_SHEET_URL;
        console.log("[Import] No raw rows in payload. Syncing raw sheet directly from", rawSheetUrl);
        rawData = await syncRawSheetData(cycleId, rawSheetUrl);
      }
    } catch (err) {
      const reason = err?.message || String(err);
      rawData = { ordersCount: 0, visitsCount: 0, error: reason };
      warnings.push(`Raw data (Raw_Revenue / Raw_Visit) not saved: ${reason}`);
    }
    const leaderMappingDict = /* @__PURE__ */ new Map();
    const rawMappings = options.leaderMappingRows || [];
    for (const row of rawMappings) {
      const official = normalizeEmail(
        pickColumn(row, "Agent_Email_Official", "Agent_Official_Email", "Official_Email", "Agent_Official_Mail", "Agent_Email")
      );
      if (!official) continue;
      const personal = normalizeEmail(
        pickColumn(row, "Agent_Email_Personal", "Agent_Personal_Email", "Personal_Email", "Agent_Gmail_Mail", "Agent_Gmail", "Gmail", "Login_Email")
      );
      const tlOfficial = normalizeEmail(
        pickColumn(row, "TL_Official_Email", "TL_Email_Official", "Leader_Official_Mail", "Leader_Official_Email", "Team_Leader_Official_Email")
      );
      const tlPersonal = normalizeEmail(
        pickColumn(row, "TL_Personal_Email", "TL_Email_Personal", "Leader_Gmail_Mail", "Leader_Personal_Email", "TL_Gmail", "Team_Leader_Personal_Email")
      );
      const status = pickColumn(row, "Status") || "Active";
      leaderMappingDict.set(official, {
        personalEmail: personal,
        tlOfficialEmail: tlOfficial,
        tlPersonalEmail: tlPersonal,
        status
      });
    }
    if (source === "test" && !appConfig.testMode) {
      const err = "Test mode is off. Demo users can only be created while test mode is on (Admin tab > Go live / test mode).";
      await logSync(source, "error", 0, 0, "", [err], err);
      return { result: "error", warnings: [err], error: err };
    }
    const qualityMap = /* @__PURE__ */ new Map();
    if (normalizedQualityRows) {
      for (const q of normalizedQualityRows) {
        const email = normalizeEmail(q.Agent_Email_Official);
        if (email) {
          qualityMap.set(email, q);
        }
      }
    }
    const groupedByAgent = /* @__PURE__ */ new Map();
    const validMainRows = [];
    let validRowCount = 0;
    for (const r of normalizedMainRows) {
      const istDate = parseToISTDateString(r.Date);
      if (!istDate || istDate < startDate || istDate > endDate) {
        continue;
      }
      const officialEmail = normalizeEmail(r.Agent_Email_Official);
      if (!officialEmail) {
        continue;
      }
      validRowCount++;
      validMainRows.push(r);
      if (!groupedByAgent.has(officialEmail)) {
        groupedByAgent.set(officialEmail, []);
      }
      groupedByAgent.get(officialEmail).push(r);
    }
    if (groupedByAgent.size === 0) {
      const warningMsg = `No rows matched cycle date range (${startDate} to ${endDate}).`;
      warnings.push(warningMsg);
      await logSync(source, "ok", validRowCount, 0, "", warnings);
      return {
        result: "ok",
        rows: validRowCount,
        agents: 0,
        lastDataDate: "",
        warnings,
        rawData
      };
    }
    const existingAgentsSnap = await adminDb.collection("cycles").doc(cycleId).collection("agents").get();
    const existingAgentData = /* @__PURE__ */ new Map();
    existingAgentsSnap.forEach((doc) => {
      existingAgentData.set(doc.id, doc.data());
    });
    const updatedAgents = [];
    let overallLastDate = "";
    const agentAccessEntries = [];
    const tlAccessEntries = [];
    const knownTlAccessSnap = await adminDb.collection("access").get();
    const tlOfficialToPersonal = /* @__PURE__ */ new Map();
    const existingAccess = /* @__PURE__ */ new Map();
    knownTlAccessSnap.forEach((d) => {
      const data = d.data();
      existingAccess.set(d.id, data);
      if (data?.role === "tl" && data.officialEmail) {
        tlOfficialToPersonal.set(normalizeEmail(data.officialEmail), d.id);
      }
    });
    const emailsToDelete = /* @__PURE__ */ new Set();
    for (const email of existingAgentData.keys()) {
      if (excludedEmails.has(normalizeEmail(email))) emailsToDelete.add(email);
    }
    const removedFromSheet = [];
    if (options.agentsInSheet && options.agentsInSheet.size > 0) {
      for (const [email, data] of existingAgentData.entries()) {
        if (options.agentsInSheet.has(normalizeEmail(email))) continue;
        if (data?.isTest || isTestAgentIdentifier(email, data?.name) || isTestAgentIdentifier(data?.officialEmail, data?.name)) continue;
        if (!emailsToDelete.has(email)) removedFromSheet.push(data?.name || email);
        emailsToDelete.add(email);
      }
    }
    if (removedFromSheet.length) {
      warnings.push(`${removedFromSheet.length} agent(s) no longer in the Agents tab were removed: ${removedFromSheet.slice(0, 20).join(", ")}${removedFromSheet.length > 20 ? ", ..." : ""}`);
    }
    for (const [officialEmail, agentRows] of groupedByAgent.entries()) {
      if (excludedEmails.has(officialEmail)) {
        emailsToDelete.add(officialEmail);
        continue;
      }
      const qualityRow = qualityMap.get(officialEmail) || null;
      const aggregated = aggregateAgent(agentRows, qualityRow);
      const lmInfo = leaderMappingDict.get(officialEmail);
      if (lmInfo) {
        if (lmInfo.personalEmail) {
          const fromMain = normalizeEmail(aggregated.profile.personalEmail);
          if (fromMain && fromMain !== lmInfo.personalEmail) {
            warnings.push(
              `Agent ${aggregated.profile.name} (${officialEmail}): MainSheet has Gmail '${fromMain}' but Leader_Mapping has '${lmInfo.personalEmail}'. Using Leader_Mapping.`
            );
          }
          aggregated.profile.personalEmail = lmInfo.personalEmail;
        }
        if (lmInfo.tlOfficialEmail && !aggregated.profile.tlOfficialEmail) {
          aggregated.profile.tlOfficialEmail = lmInfo.tlOfficialEmail;
        }
        if (lmInfo.tlPersonalEmail && !aggregated.profile.tlPersonalEmail) {
          aggregated.profile.tlPersonalEmail = lmInfo.tlPersonalEmail;
        }
      }
      if (aggregated.lastDataDate > overallLastDate) {
        overallLastDate = aggregated.lastDataDate;
      }
      let mappedType = resolveAgentType(appConfig.tierMap, aggregated.profile.agentTierRaw);
      const rawLoc = aggregated.profile.location.trim();
      if (!mappedType && rawLoc.toLowerCase().includes("pre sales")) {
        mappedType = "PRE_SALES";
      }
      if (!mappedType) {
        warnings.push(
          `Agent ${aggregated.profile.name} (${officialEmail}): Unknown tier '${aggregated.profile.agentTierRaw}'. Skipped.`
        );
        continue;
      }
      let loc = rawLoc;
      if (mappedType === "PRE_SALES" && (loc.toLowerCase() === "dighe" || loc.toLowerCase().includes("pre sales"))) {
        loc = "Dighe (Pre Sales)";
        aggregated.profile.location = loc;
      }
      if (!appConfig.locations.includes(loc)) {
        const match = appConfig.locations.find((l) => l.toLowerCase() === loc.toLowerCase());
        if (match) {
          loc = match;
          aggregated.profile.location = loc;
        } else {
          warnings.push(
            `Agent ${aggregated.profile.name} (${officialEmail}): Unknown location '${aggregated.profile.location}'. Skipped.`
          );
          continue;
        }
      }
      const existing = existingAgentData.get(officialEmail);
      const absentDays = existing && existing.absentDays !== void 0 ? existing.absentDays : null;
      const agentIsTest = source === "test" || agentRows.some((r) => r.isTest) || isTestAgentIdentifier(officialEmail, aggregated.profile.name);
      let result;
      if (mappedType === "PRE_SALES") {
        if (preSalesColumnsMissing.length > 0 && !preSalesColumnsWarned) {
          warnings.push(
            `MainSheet is missing Pre Sales columns: ${preSalesColumnsMissing.join(", ")}. Pre Sales incentives stay at 0 until they are added.`
          );
          preSalesColumnsWarned = true;
        }
        if ((aggregated.totals.calls ?? 0) === 0 && aggregated.totals.activeDays > 0) {
          warnings.push(
            `Agent ${aggregated.profile.name} (${officialEmail}): Pre Sales agent has no Inbound_Calls in this cycle.`
          );
        }
        const psPlan = getPreSalesPlan(cycle);
        result = calculatePreSales(
          preSalesMetricsFromTotals(aggregated.totals, aggregated.quality, psPlan),
          psPlan
        );
      } else {
        const plan = locationPlanOf(cycle, mappedType, aggregated.profile.location) ?? cycle.plans[mappedType];
        if (!plan) {
          warnings.push(
            `Agent ${aggregated.profile.name} (${officialEmail}): No plan found for tier '${mappedType}'. Skipped.`
          );
          continue;
        }
        const metrics = metricsFromTotals(aggregated.totals, aggregated.quality, absentDays);
        result = calculateFromMetrics(metrics, plan);
      }
      let effectiveTlPersonalEmail = aggregated.profile.tlPersonalEmail;
      if (!effectiveTlPersonalEmail && aggregated.profile.tlOfficialEmail) {
        effectiveTlPersonalEmail = tlOfficialToPersonal.get(normalizeEmail(aggregated.profile.tlOfficialEmail)) || "";
      }
      const agentRecord = {
        name: aggregated.profile.name,
        officialEmail,
        personalEmail: aggregated.profile.personalEmail,
        location: aggregated.profile.location,
        agentType: mappedType,
        tlOfficialEmail: aggregated.profile.tlOfficialEmail,
        tlPersonalEmail: effectiveTlPersonalEmail,
        totals: aggregated.totals,
        daily: aggregated.daily,
        quality: aggregated.quality,
        absentDays,
        lastDataDate: aggregated.lastDataDate,
        result,
        isTest: agentIsTest,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      updatedAgents.push(agentRecord);
      if (agentRecord.personalEmail) {
        agentAccessEntries.push({
          email: agentRecord.personalEmail,
          doc: {
            role: "agent",
            officialEmail,
            name: agentRecord.name,
            location: agentRecord.location,
            isTest: agentIsTest
          }
        });
      }
      if (agentRecord.tlPersonalEmail) {
        tlAccessEntries.push({
          email: agentRecord.tlPersonalEmail,
          doc: {
            role: "tl",
            officialEmail: agentRecord.tlOfficialEmail,
            name: "Team Leader",
            location: agentRecord.location,
            isTest: agentIsTest
          }
        });
      }
    }
    const notInMain = Array.from(leaderMappingDict.entries()).filter(([official, info]) => !groupedByAgent.has(official) && !excludedEmails.has(official) && !/inactive|left|exit/i.test(info.status)).map(([official, info]) => info.personalEmail ? `${official} (${info.personalEmail})` : official);
    if (notInMain.length > 0) {
      warnings.push(
        `${notInMain.length} agent(s) in Leader_Mapping have no MainSheet rows between ${startDate} and ${endDate}, so they cannot sign in yet: ${notInMain.slice(0, 20).join(", ")}${notInMain.length > 20 ? ", ..." : ""}`
      );
    }
    const batch = adminDb.batch();
    const agentsCollection = adminDb.collection("cycles").doc(cycleId).collection("agents");
    for (const agent of updatedAgents) {
      if (sameAgentRecord(existingAgentData.get(agent.officialEmail), agent)) continue;
      batch.set(agentsCollection.doc(agent.officialEmail), agent);
    }
    for (const email of emailsToDelete) {
      batch.delete(agentsCollection.doc(email));
    }
    for (const entry of agentAccessEntries) {
      if (accessAlreadyHolds(existingAccess.get(entry.email), entry.doc)) continue;
      batch.set(adminDb.collection("access").doc(entry.email), entry.doc, { merge: true });
    }
    const tlMap = /* @__PURE__ */ new Map();
    for (const entry of tlAccessEntries) {
      const existing = tlMap.get(entry.email);
      if (!existing) {
        tlMap.set(entry.email, entry.doc);
      } else {
        if (existing.location.includes("(") && !entry.doc.location.includes("(")) {
          tlMap.set(entry.email, entry.doc);
        }
      }
    }
    for (const [email, doc] of tlMap.entries()) {
      if (accessAlreadyHolds(existingAccess.get(email), doc)) continue;
      batch.set(adminDb.collection("access").doc(email), doc, { merge: true });
    }
    const allAgentsMap = /* @__PURE__ */ new Map();
    existingAgentData.forEach((data, email) => {
      if (!excludedEmails.has(normalizeEmail(email))) {
        allAgentsMap.set(email, data);
      }
    });
    for (const agent of updatedAgents) {
      if (!excludedEmails.has(normalizeEmail(agent.officialEmail))) {
        allAgentsMap.set(agent.officialEmail, agent);
      }
    }
    for (const email of emailsToDelete) {
      allAgentsMap.delete(email);
    }
    const leaderboardCollection = adminDb.collection("cycles").doc(cycleId).collection("leaderboards");
    for (const doc of buildLeaderboardDocs(Array.from(allAgentsMap.values()), appConfig)) {
      batch.set(leaderboardCollection.doc(doc.location), doc);
    }
    const teamRevenueCollection = adminDb.collection("cycles").doc(cycleId).collection("teamRevenue");
    const filteredMainRows = validMainRows.filter((r) => !excludedEmails.has(normalizeEmail(r.Agent_Email_Official)));
    for (const loc of ["Dighe", "Andheri", "Bangalore"]) {
      const revDoc = buildTeamRevenue(loc, cycleId, filteredMainRows, revenueRows);
      batch.set(teamRevenueCollection.doc(loc), revDoc);
    }
    const syncLogRef = adminDb.collection("syncLogs").doc();
    const syncLogDoc = {
      time: (/* @__PURE__ */ new Date()).toISOString(),
      source,
      result: "ok",
      rows: validRowCount,
      agents: updatedAgents.length,
      lastDataDate: overallLastDate,
      warnings
    };
    batch.set(syncLogRef, syncLogDoc);
    batch.set(adminDb.collection("config").doc("app"), { dataVersion: newDataVersion() }, { merge: true });
    await batch.commit();
    console.log(`[Sync] data saved after ${Date.now() - startedAt} ms`);
    console.log(`[Sync] finished after ${Date.now() - startedAt} ms`);
    return {
      result: "ok",
      rows: validRowCount,
      agents: updatedAgents.length,
      lastDataDate: overallLastDate,
      warnings,
      rawData
    };
  } catch (err) {
    const errorMsg = err?.message || String(err);
    warnings.push(errorMsg);
    await logSync(source, "error", 0, 0, "", warnings, errorMsg);
    return {
      result: "error",
      warnings,
      error: errorMsg
    };
  }
}
async function saveReportTabs(tabs, warnings) {
  const saved = [];
  const jobs = [
    {
      tab: "Anirban_Ref",
      rows: tabs.cohortRows,
      run: async (rows) => {
        const p = parseCohortRows(rows);
        await saveCohortRows(p.rows);
        return { count: p.rows.length, skipped: p.skipped };
      }
    },
    {
      tab: "Anirban_Cohort_Reportv2",
      rows: tabs.cohortV2Rows,
      run: async (rows) => {
        const p = parseCohortRows(rows);
        await saveCohortV2Rows(p.rows);
        return { count: p.rows.length, skipped: p.skipped };
      }
    },
    {
      tab: "Company_DOD",
      rows: tabs.companyDodRows,
      run: async (rows) => {
        const p = parseCompanyDodRows(rows);
        await saveCompanyDod(p.rows);
        return { count: p.rows.length, skipped: p.skipped };
      }
    },
    {
      tab: "Projection tabs",
      rows: tabs.diwaliRows,
      run: async (rows) => {
        const p = parseDiwaliRows(rows);
        await saveDiwali(p.rows);
        return { count: p.rows.length, skipped: p.skipped };
      }
    }
  ];
  for (const job of jobs) {
    if (!job.rows) continue;
    try {
      const r = await job.run(job.rows);
      saved.push(`${job.tab} (${r.count} rows)`);
      if (r.skipped) warnings.push(`${job.tab}: ${r.skipped} row(s) could not be read and were left out.`);
    } catch (err) {
      warnings.push(`${job.tab} not saved: ${err?.message || String(err)}`);
    }
  }
  return saved;
}
async function processReportTabs(tabs) {
  const warnings = [];
  const saved = await saveReportTabs(tabs, warnings);
  if (Array.isArray(tabs.qualityRows)) {
    try {
      await saveMainQuality(tabs.qualityRows);
      saved.push(`Quality (${tabs.qualityRows.length} rows)`);
    } catch (err) {
      warnings.push(`Quality not saved: ${err?.message || String(err)}`);
    }
  }
  if (tabs.businessOverviewRows) {
    try {
      const parsed = parseBusinessOverviewRows(tabs.businessOverviewRows);
      await saveBusinessOverview(parsed.rows, null);
      saved.push(`Business_Overview (${parsed.rows.length} rows)`);
      if (parsed.skipped) warnings.push(`Business_Overview: ${parsed.skipped} row(s) had no Month or Tier and were left out.`);
    } catch (err) {
      warnings.push(`Business Overview not saved: ${err?.message || String(err)}`);
    }
  }
  return { result: "ok", partial: true, rows: 0, agents: 0, lastDataDate: "", saved, warnings };
}
async function processCleanSheetImport(source, tabs) {
  const startedAt = Date.now();
  const { appConfig, cycle } = await ensureSeedData();
  const activeCycleId = appConfig.activeCycleId;
  const built = buildFromCleanSheet(tabs, cycle);
  const early = [];
  try {
    await saveTeamOps(activeCycleId, built.breaks, built.targets);
  } catch (err) {
    early.push(`Breaks / Targets not saved: ${err?.message || String(err)}`);
  }
  await saveReportTabs(tabs, early);
  try {
    const parsed = tabs.businessOverviewRows ? parseBusinessOverviewRows(tabs.businessOverviewRows) : null;
    await saveBusinessOverview(parsed ? parsed.rows : null, built.overviewLive);
    if (parsed?.skipped) early.push(`Business_Overview: ${parsed.skipped} row(s) had no Month or Tier and were left out.`);
  } catch (err) {
    early.push(`Business Overview not saved: ${err?.message || String(err)}`);
  }
  return processImport(source, built.mainRows, built.qualityRows, {
    startedAt,
    revenueRows: built.revenueRows,
    leaderMappingRows: built.leaderMappingRows,
    excludedAgentsRows: built.excludedAgentsRows,
    replaceExcludedAgents: true,
    rawVisitRows: built.rawVisitRows,
    rawRevenueTabRows: built.rawRevenueTabRows,
    rawFromPayloadOnly: true,
    extraWarnings: [...built.warnings, ...early],
    agentsInSheet: new Set(built.leaderMappingRows.map((r) => normalizeEmail(r.Agent_Email_Official)).concat(built.excludedAgentsRows.map((r) => normalizeEmail(r.Agent_Email_Official))).filter(Boolean))
  }).then(async (done) => {
    if (done.result === "ok" && source !== "test") {
      try {
        await adminDb.collection("cycles").doc(activeCycleId).set({ agentsTabSyncedAt: (/* @__PURE__ */ new Date()).toISOString() }, { merge: true });
      } catch (err) {
        console.error("[sync] could not mark the Agents tab as synced:", err?.message || err);
      }
    }
    return done;
  });
}
async function logSync(source, result, rows, agents, lastDataDate, warnings, error) {
  try {
    await adminDb.collection("syncLogs").add({
      time: (/* @__PURE__ */ new Date()).toISOString(),
      source,
      result,
      rows,
      agents,
      lastDataDate,
      warnings,
      ...error ? { error } : {}
    });
  } catch (e) {
    console.error("Failed to write sync log:", e);
  }
}

// server-readiness.ts
function todayIST() {
  return new Date(Date.now() + 5.5 * 60 * 60 * 1e3).toISOString().split("T")[0];
}
function daysBetween(fromDate, toDate) {
  const a = (/* @__PURE__ */ new Date(fromDate + "T00:00:00Z")).getTime();
  const b = (/* @__PURE__ */ new Date(toDate + "T00:00:00Z")).getTime();
  return Math.round((b - a) / 864e5);
}
async function buildReadiness() {
  const { appConfig, cycle } = await ensureSeedData();
  const checks = [];
  const add = (id, label, status, detail) => checks.push({ id, label, status, detail });
  if (adminDb.kind === "local") {
    add(
      "database",
      "Database",
      "fail",
      "The server is using a local file (DB_MODE=local), not Firestore. Nothing is shared with the browser. Remove DB_MODE before going live."
    );
  } else {
    try {
      await adminDb.healthCheck();
      add("database", "Database", "ok", `The server can write to and read from ${adminDb.kind === "postgres" ? "Postgres (Neon)" : "Firestore"}.`);
    } catch (err) {
      add("database", "Database", "fail", err?.message || String(err));
    }
  }
  const syncKey = process.env.SYNC_KEY || "";
  if (!syncKey) {
    add("sync-key", "Sync key", "fail", "SYNC_KEY is not set on the server, so the Google Sheet cannot sync. Add it in the AI Studio secrets.");
  } else if (syncKey.length < 16) {
    add("sync-key", "Sync key", "warn", `SYNC_KEY is set but short (${syncKey.length} characters). Use 24 or more random characters, different from the test key.`);
  } else {
    add("sync-key", "Sync key", "ok", "SYNC_KEY is set on the server. The Apps Script must use the same value.");
  }
  if (appConfig.testMode) {
    add("mode", "Mode", "warn", "TEST MODE is on: demo users are visible to everyone and the demo tools are open. Switch to Live before real agents log in.");
  } else {
    add("mode", "Mode", "ok", "LIVE: demo users are hidden from everyone except the Super Admin.");
  }
  add(
    "super-admins",
    "Super Admins",
    appConfig.superAdmins.length > 0 ? "ok" : "fail",
    `${appConfig.superAdmins.length} Super Admin account(s).`
  );
  add(
    "managers",
    "Managers",
    appConfig.managers.length > 0 ? "ok" : "warn",
    appConfig.managers.length > 0 ? `${appConfig.managers.length} Manager account(s).` : "No Managers yet. Add their personal Gmail addresses under Roles & access."
  );
  const agents = await loadAgents(appConfig.activeCycleId);
  const real = agents.filter((a) => !a.isTest);
  const demo = agents.filter((a) => a.isTest);
  const realByType = { HO: 0, STORE: 0, PRE_SALES: 0 };
  for (const a of real) realByType[a.agentType] = (realByType[a.agentType] || 0) + 1;
  add(
    "agents",
    "Real agents",
    real.length > 0 ? "ok" : "warn",
    real.length > 0 ? `${real.length} real agent(s): ${realByType.HO} HO, ${realByType.STORE} Store, ${realByType.PRE_SALES} Pre Sales.` : "No real agents loaded yet. Run Sync Now from the Google Sheet (Incentive App menu)."
  );
  if (demo.length > 0) {
    add(
      "demo-users",
      "Demo users",
      appConfig.testMode ? "ok" : "warn",
      appConfig.testMode ? `${demo.length} demo user(s) stored.` : `${demo.length} demo user(s) are still stored. Only the Super Admin sees them. Switch to test mode and use Clear Test Data to remove them.`
    );
  }
  const logsSnap = await adminDb.collection("syncLogs").orderBy("time", "desc").limit(30).get();
  const logs = logsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const lastSync = logs[0] || null;
  const lastRealSync = logs.find((l) => l.source !== "test") || null;
  if (!lastRealSync) {
    add("sync", "Last sync from the sheet", "warn", "No sync from the Google Sheet or an Excel import yet.");
  } else if (lastRealSync.result === "error") {
    add("sync", "Last sync from the sheet", "fail", `The last sync failed: ${lastRealSync.error || "unknown error"}`);
  } else {
    const stale = lastRealSync.lastDataDate && daysBetween(lastRealSync.lastDataDate, todayIST()) > 2;
    add(
      "sync",
      "Last sync from the sheet",
      stale ? "warn" : "ok",
      `${new Date(lastRealSync.time).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST, ${lastRealSync.agents ?? 0} agents, data up to ${lastRealSync.lastDataDate || "n/a"}${stale ? " (more than 2 days old)" : ""}.`
    );
    const psWarning = (lastRealSync.warnings || []).find((w) => /missing Pre Sales columns/i.test(w));
    if (psWarning) add("pre-sales-columns", "Pre Sales columns", "warn", psWarning);
    const otherWarnings = (lastRealSync.warnings || []).filter((w) => w !== psWarning);
    if (otherWarnings.length > 0) {
      add("sync-warnings", "Sync warnings", "warn", otherWarnings.slice(0, 3).join(" | ") + (otherWarnings.length > 3 ? ` (+${otherWarnings.length - 3} more)` : ""));
    }
  }
  return {
    checks,
    facts: {
      storage: adminDb.kind,
      testMode: Boolean(appConfig.testMode),
      cycle: {
        id: appConfig.activeCycleId,
        name: cycle.name,
        startDate: cycle.startDate,
        endDate: cycle.endDate,
        status: cycle.status
      },
      realAgents: real.length,
      demoAgents: demo.length,
      realByType,
      lastSync,
      lastRealSync
    }
  };
}

// server-scope.ts
function isAgentOfTl(agent, tlUserEmail, tlAccess) {
  const tlPersonal = normalizeEmail(tlUserEmail);
  const tlOfficial = normalizeEmail(tlAccess?.officialEmail);
  const agentTlPersonal = normalizeEmail(agent.tlPersonalEmail);
  const agentTlOfficial = normalizeEmail(agent.tlOfficialEmail);
  if (tlPersonal && agentTlPersonal && agentTlPersonal === tlPersonal) {
    return true;
  }
  if (tlOfficial && agentTlOfficial && agentTlOfficial === tlOfficial) {
    return true;
  }
  if (tlPersonal && agentTlOfficial && agentTlOfficial === tlPersonal) {
    return true;
  }
  if (tlOfficial && agentTlPersonal && agentTlPersonal === tlOfficial) {
    return true;
  }
  if (!agentTlPersonal && !agentTlOfficial && tlAccess?.location) {
    const tlLoc = tlAccess.location.trim().toLowerCase();
    const agLoc = (agent.location || "").trim().toLowerCase();
    if (tlLoc === agLoc) return true;
    if (tlLoc === "dighe" && agLoc === "dighe (pre sales)") return true;
  }
  return false;
}

// server-roster-db.ts
import { neon as neon2 } from "@neondatabase/serverless";
import path3 from "path";
function neonQueryable(connectionString) {
  const sql = neon2(connectionString);
  return {
    async query(text2, params) {
      return await sql.query(text2, params ?? []);
    },
    async batch(stmts) {
      if (!stmts.length) return [];
      return await sql.transaction(stmts.map((s) => sql.query(s.text, s.params ?? [])));
    }
  };
}
var override = null;
var cached = null;
function getRosterDb() {
  if (override) return override;
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  if (!cached || cached.url !== url) cached = { url, db: neonQueryable(url) };
  return cached.db;
}
var MIGRATIONS_DIR = path3.resolve(process.cwd(), "db", "migrations");

// src/utils/csv.ts
function csvCell(v) {
  if (v === null || v === void 0) return "";
  let s = typeof v === "number" ? Number.isFinite(v) ? String(v) : "" : String(v);
  if (typeof v === "string" && /^[=+@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function toCsv(rows) {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}

// src/shared/roster.ts
var KIND_LABEL = { WO: "Weekly off", PL: "Planned leave", OH: "Optional holiday" };
var kindWithArticle = (k) => k === "PL" ? "planned leave" : k === "OH" ? "an optional holiday" : "a weekly off";
var kindPlural = (k) => k === "PL" ? "planned leave days" : k === "OH" ? "optional holidays" : "weekly offs";
var isRosterKind = (v) => v === "WO" || v === "PL" || v === "OH";
var OH_PER_YEAR = 4;
var OH_DAYS_AHEAD = 365;
var ROSTER_RULES = {
  /** Agents may change a day until this hour (IST) of the day before. */
  agentCutoffHour: 18,
  /** WOs: this many days from today, a rolling window (owner, 9 Dec). */
  woDaysAhead: 30,
  /** A pay cycle runs from this day of one month to the day before it in the next. */
  payCycleStartDay: 25,
  /** PL: this many days from today. */
  plDaysAhead: 60,
  /** Weekdays a WO may be taken on (Monday to Friday), used for the default limit. */
  weekdaysPerWeek: 5
};
var IST_OFFSET_MS = 330 * 6e4;
var DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
function isDay(value) {
  return typeof value === "string" && DAY_RE.test(value) && !Number.isNaN(Date.parse(value + "T00:00:00Z")) && (/* @__PURE__ */ new Date(value + "T00:00:00Z")).toISOString().slice(0, 10) === value;
}
function istDay(ms) {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}
function addDays(day, n) {
  return new Date(Date.parse(day + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
}
function dayOfWeek(day) {
  return ((/* @__PURE__ */ new Date(day + "T00:00:00Z")).getUTCDay() + 6) % 7;
}
var weekStart = (day) => addDays(day, -dayOfWeek(day));
var weekEnd = (day) => addDays(weekStart(day), 6);
var isWeekend = (day) => dayOfWeek(day) >= 5;
function istMidnightMs(day) {
  return Date.parse(day + "T00:00:00Z") - IST_OFFSET_MS;
}
var WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function dayLabel(day) {
  const [, m, d] = day.split("-").map(Number);
  return `${WEEKDAYS[dayOfWeek(day)]} ${d} ${MONTHS[m - 1]}`;
}
var LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function monthFirst(day, n = 0) {
  const [y, m] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
}
function periodOf(view, day, offset = 0) {
  if (view === "month") {
    const from2 = monthFirst(day, offset);
    const to2 = addDays(monthFirst(from2, 1), -1);
    const [y, m] = from2.split("-").map(Number);
    return { from: from2, to: to2, label: `${LONG_MONTHS[m - 1]} ${y}` };
  }
  const start = ROSTER_RULES.payCycleStartDay;
  const startMonth = monthFirst(day, (Number(day.slice(8)) >= start ? 0 : -1) + offset);
  const from = addDays(startMonth, start - 1);
  const to = addDays(monthFirst(startMonth, 1), start - 2);
  const part = (d) => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
  const fromYear = from.slice(0, 4) === to.slice(0, 4) ? "" : ` ${from.slice(0, 4)}`;
  return { from, to, label: `${part(from)}${fromYear} \u2013 ${part(to)} ${to.slice(0, 4)}` };
}
var ALLOWANCE_FROM = "2026-11-25";
var ALLOWANCE = {
  WO: { limit: 13, cycles: 3 },
  PL: { limit: 4, cycles: 2 },
  OH: { limit: OH_PER_YEAR, cycles: 0 }
  // per calendar year, see allowanceBlock
};
var monthIndex = (day) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
function allowanceBlock(kind, day) {
  if (!isDay(day)) return null;
  if (kind === "OH") {
    const y = day.slice(0, 4);
    return { kind, from: `${y}-01-01`, to: `${y}-12-31`, limit: OH_PER_YEAR, label: y };
  }
  if (day < ALLOWANCE_FROM) return null;
  const { cycles, limit } = ALLOWANCE[kind];
  const sinceStart = monthIndex(periodOf("cycle", day).from) - monthIndex(ALLOWANCE_FROM);
  const first = Math.floor(sinceStart / cycles) * cycles;
  const from = periodOf("cycle", ALLOWANCE_FROM, first).from;
  const to = periodOf("cycle", ALLOWANCE_FROM, first + cycles - 1).to;
  const part = (d) => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
  return { kind, from, to, limit, label: `${part(from)}${from.slice(0, 4) === to.slice(0, 4) ? "" : ` ${from.slice(0, 4)}`} \u2013 ${part(to)} ${to.slice(0, 4)}` };
}
function allowanceBlocks(kind, from, to) {
  const out = [];
  let d = kind !== "OH" && from < ALLOWANCE_FROM ? ALLOWANCE_FROM : from;
  while (d <= to) {
    const b = allowanceBlock(kind, d);
    if (!b) break;
    out.push(b);
    d = addDays(b.to, 1);
  }
  return out;
}
function historyStart(today) {
  const month = periodOf("month", today, -1).from;
  const cycle = periodOf("cycle", today, -1).from;
  return month < cycle ? month : cycle;
}
function lastBookableDay(kind, today) {
  return addDays(today, kind === "OH" ? OH_DAYS_AHEAD : kind === "PL" ? ROSTER_RULES.plDaysAhead : ROSTER_RULES.woDaysAhead);
}
function cutoffMs(day, role) {
  if (role === "manager" || role === "superAdmin") return Infinity;
  const midnight = istMidnightMs(day);
  return role === "tl" ? midnight : midnight - (24 - ROSTER_RULES.agentCutoffHour) * 36e5;
}
function canChangeDay(day, role, nowMs) {
  return day >= istDay(nowMs) && nowMs < cutoffMs(day, role);
}
function firstChangeableDay(role, nowMs) {
  let d = istDay(nowMs);
  for (let i = 0; i < 4; i++, d = addDays(d, 1)) if (canChangeDay(d, role, nowMs)) return d;
  return d;
}
function dayProblem(kind, day, role, nowMs) {
  if (!isDay(day)) return "Pick a valid date.";
  const today = istDay(nowMs);
  if (day < today) return "That day has already passed.";
  const last = lastBookableDay(kind, today);
  if (day > last && kind === "OH") return `Optional holidays can only be requested up to ${dayLabel(last)}.`;
  if (day > last) return kind === "PL" ? `Planned leave can only be requested up to ${dayLabel(last)}.` : `Weekly offs can only be set up to ${dayLabel(last)}.`;
  if (!canChangeDay(day, role, nowMs)) {
    return role === "tl" ? `Changes for ${dayLabel(day)} have closed (${dayLabel(day)} has started).` : `Changes for ${dayLabel(day)} closed at ${ROSTER_RULES.agentCutoffHour}:00 on the day before. Ask your TL.`;
  }
  return null;
}
function defaultWeekdayLimit(teamSize) {
  return teamSize > 0 ? Math.ceil(teamSize / ROSTER_RULES.weekdaysPerWeek) : 0;
}
function effectiveLimit(day, dateLimit, allDaysLimit, teamSize) {
  if (dateLimit !== null && dateLimit !== void 0) return { limit: dateLimit, source: "date" };
  if (allDaysLimit !== null && allDaysLimit !== void 0) return { limit: allDaysLimit, source: "all" };
  if (isWeekend(day)) return { limit: null, source: "none" };
  return { limit: defaultWeekdayLimit(teamSize), source: "default" };
}
function bookingOutcome(kind, day, weekWoCount) {
  const weekend = isWeekend(day);
  if (kind === "OH") return { status: "pending", needsApproval: true, enforceLimit: false, why: "An optional holiday always needs your TL's approval." };
  if (kind === "PL") return { status: "pending", needsApproval: true, enforceLimit: !weekend, why: "Planned leave always needs your TL's approval." };
  if (weekend) return { status: "pending", needsApproval: true, enforceLimit: false, why: "A Saturday or Sunday off needs your TL's approval." };
  if (weekWoCount >= 1) return { status: "pending", needsApproval: true, enforceLimit: true, why: "A change, or a second weekly off in the same week, needs your TL's approval." };
  return { status: "approved", needsApproval: false, enforceLimit: true, why: "Confirmed: your first weekly off of the week. Any change after this needs your TL." };
}
var norm = (s) => String(s ?? "").trim().toLowerCase();
function teamKeyOf(agent) {
  return norm(agent.tlOfficialEmail) || norm(agent.tlPersonalEmail) || `loc:${norm(agent.location)}`;
}
var ATTENDANCE_FROM = "2026-11-25";
var HALF_DAY_FROM_SEC = 4.5 * 3600;
var PRESENT_FROM_SEC = 8.5 * 3600;
function attendanceMark(staffedSec) {
  if (staffedSec >= PRESENT_FROM_SEC) return "P";
  if (staffedSec >= HALF_DAY_FROM_SEC) return "HD";
  return "A";
}
function durationText(sec) {
  const m = Math.max(0, Math.round(sec / 60));
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}
var isAttendanceMark = (v) => v === "P" || v === "HD" || v === "A" || v === "UPL";
function isStaffCorrectionDay(day, role, nowMs) {
  return role !== "agent" && isDay(day) && day >= ATTENDANCE_FROM && day < firstChangeableDay(role, nowMs);
}
var SHIFT_TIMES = ["09:30", "10:00", "10:30", "11:00", "11:30", "12:00"];
var isShiftTime = (v) => typeof v === "string" && SHIFT_TIMES.includes(v);
function shiftLabel(t) {
  const m = /^(\d{2}):(\d{2})$/.exec(t);
  if (!m) return t;
  const h = Number(m[1]);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12).padStart(2, "0")}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}
var hasShifts = (agentType) => agentType === "STORE" || agentType === "PRE_SALES";
var SHIFT_MAX_DAYS = 62;
function feasibilityWarning(teamSize, weekdayLimits) {
  const capacity = weekdayLimits.reduce((a, b) => a + b, 0);
  if (teamSize > 0 && capacity < teamSize) {
    return `${teamSize} agents, but the limits allow only ${capacity} weekday weekly offs this week. Raise a limit or some agents cannot get a WO.`;
  }
  return void 0;
}
var ROSTER_SWAP = {
  /** An agent may send at most this many swap requests in a week. */
  maxRequestsPerWeek: 2,
  /** A swap request lapses after this long if nobody finishes it. */
  expiryHours: 72
};
var normLoc = (s) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
var sameWeek = (a, b) => weekStart(a) === weekStart(b);
function swapEligible(a, b) {
  return Boolean(a.agentType) && a.agentType === b.agentType && normLoc(a.location) === normLoc(b.location) && teamKeyOf(a) === teamKeyOf(b);
}
function swapExpiryMs(dayA, dayB, nowMs) {
  return Math.min(cutoffMs(dayA, "agent"), cutoffMs(dayB, "agent"), nowMs + ROSTER_SWAP.expiryHours * 36e5);
}

// server-roster.ts
import crypto4 from "crypto";

// server-totp.ts
import crypto3 from "crypto";
var TOTP_STEP_SECONDS = 30;
var TOTP_MAX_FAILURES = 5;
var TOTP_LOCK_MINUTES = 15;
var BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = value << 8 | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[value >>> bits - 5 & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE32[value << 5 - bits & 31];
  return out;
}
function base32Decode(text2) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of text2.toUpperCase().replace(/[\s=]/g, "")) {
    const n = BASE32.indexOf(ch);
    if (n < 0) throw new Error("not base32");
    value = value << 5 | n;
    bits += 5;
    if (bits >= 8) {
      out.push(value >>> bits - 8 & 255);
      bits -= 8;
    }
    value &= (1 << bits) - 1;
  }
  return Buffer.from(out);
}
var totpStep = (ms) => Math.floor(ms / 1e3 / TOTP_STEP_SECONDS);
function totpCode(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = crypto3.createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(offset) & 2147483647) % 1e6).padStart(6, "0");
}
function matchTotp(secret, code, ms) {
  if (!/^\d{6}$/.test(code)) return null;
  const now = totpStep(ms);
  for (const step of [now, now - 1, now + 1]) {
    if (crypto3.timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code))) return step;
  }
  return null;
}
var newTotpSecret = () => base32Encode(crypto3.randomBytes(20));
function otpauthUrl(secret, account, issuer = "TSC Roster") {
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${TOTP_STEP_SECONDS}`;
}
var encKey = () => {
  const raw = (process.env.TOTP_ENC_KEY || "").trim();
  return raw.length >= 32 ? crypto3.createHash("sha256").update(raw).digest() : null;
};
var totpConfigured = () => encKey() !== null;
function encryptSecret(secret, owner) {
  const iv = crypto3.randomBytes(12);
  const cipher = crypto3.createCipheriv("aes-256-gcm", encKey(), iv);
  cipher.setAAD(Buffer.from(owner));
  const body = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((b) => b.toString("base64")).join(".");
}
function decryptSecret(stored, owner) {
  try {
    const [iv, tag, body] = stored.split(".").map((p) => Buffer.from(p, "base64"));
    const decipher = crypto3.createDecipheriv("aes-256-gcm", encKey(), iv, { authTagLength: 16 });
    decipher.setAAD(Buffer.from(owner));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
  } catch (_err) {
    return null;
  }
}

// server-push.ts
import * as webpush from "web-push";
var senderOverride = null;
var pushPublicKey = () => (process.env.VAPID_PUBLIC_KEY || "").trim();
var pushConfigured = () => Boolean(pushPublicKey() && (process.env.VAPID_PRIVATE_KEY || "").trim());
var vapidSet = "";
var realSender = async (target, payload) => {
  const key = pushPublicKey() + "|" + (process.env.VAPID_PRIVATE_KEY || "").trim();
  if (vapidSet !== key) {
    webpush.setVapidDetails((process.env.VAPID_SUBJECT || "https://tsc-agent-dashboard.vercel.app").trim(), pushPublicKey(), (process.env.VAPID_PRIVATE_KEY || "").trim());
    vapidSet = key;
  }
  await webpush.sendNotification({ endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } }, JSON.stringify(payload), { TTL: 6 * 3600, urgency: "high" });
};
var send = (target, payload) => (senderOverride ?? realSender)(target, payload);
async function sendToDetailed(db, sub, payload) {
  try {
    await send(sub, payload);
    await db.query(`UPDATE push_subscription SET failed_count = 0 WHERE id = $1::bigint AND failed_count <> 0`, [sub.id]);
    return { ok: true };
  } catch (err) {
    const status = Number(err?.statusCode ?? err?.status);
    if (status === 404 || status === 410) {
      await db.query(`DELETE FROM push_subscription WHERE id = $1::bigint`, [sub.id]);
    } else {
      await db.query(`UPDATE push_subscription SET failed_count = failed_count + 1 WHERE id = $1::bigint`, [sub.id]);
      await db.query(`DELETE FROM push_subscription WHERE id = $1::bigint AND failed_count >= 8`, [sub.id]);
    }
    return { ok: false, error: `${status || "error"}${err?.body ? ": " + String(err.body).slice(0, 120) : err?.message ? ": " + String(err.message).slice(0, 120) : ""}` };
  }
}
var sendTo = async (db, sub, payload) => (await sendToDetailed(db, sub, payload)).ok;
async function dispatchPendingPushes(db, budgetMs = 4e3) {
  if (!pushConfigured() && !senderOverride) return 0;
  const work = async () => {
    const claimed = await db.query(
      `UPDATE app_notification SET pushed_at = now()
       WHERE pushed_at IS NULL AND created_at > now() - interval '1 hour'
       RETURNING id, recipient, kind, title, body`
    );
    if (!claimed.length) return 0;
    const recipients = [...new Set(claimed.map((n) => String(n.recipient)))];
    const subs = await db.query(
      `SELECT id::int AS id, endpoint, p256dh, auth, keys FROM push_subscription WHERE keys && $1::text[]`,
      [recipients]
    );
    let sent = 0;
    const jobs = [];
    for (const sub of subs) {
      const mine = claimed.filter((n) => sub.keys.includes(String(n.recipient))).sort((a, b) => Number(a.id) - Number(b.id));
      if (!mine.length) continue;
      const payloads = mine.length <= 3 ? mine.map((n) => ({ title: String(n.title), body: String(n.body || ""), kind: String(n.kind), url: "/" })) : [{ title: `${mine.length} new roster updates`, body: "Open the Roster tab to see them.", kind: "summary", url: "/" }];
      jobs.push(
        (async () => {
          for (const p of payloads) {
            if (await sendTo(db, sub, p)) sent++;
            else break;
          }
        })()
      );
    }
    await Promise.all(jobs);
    return sent;
  };
  try {
    return await Promise.race([work(), new Promise((resolve) => setTimeout(() => resolve(0), budgetMs))]);
  } catch (err) {
    console.error("[push] dispatch failed:", err?.message || err);
    return 0;
  }
}
async function broadcastPush(db, payload, budgetMs = 4e3) {
  if (!pushConfigured() && !senderOverride) return 0;
  const work = async () => {
    const subs = await db.query(`SELECT id::int AS id, endpoint, p256dh, auth FROM push_subscription`);
    const results = await Promise.all(subs.map((s) => sendTo(db, s, payload)));
    return results.filter(Boolean).length;
  };
  try {
    return await Promise.race([work(), new Promise((resolve) => setTimeout(() => resolve(0), budgetMs))]);
  } catch (err) {
    console.error("[push] broadcast failed:", err?.message || err);
    return 0;
  }
}
async function sendTestPush(db, loginEmail) {
  return (await sendPushToLogin(db, loginEmail, { title: "Notifications are on", body: "You will get roster updates here.", kind: "test", url: "/" })).reached;
}
async function listDevices(db, loginEmail) {
  const rows = await db.query(
    `SELECT id::int AS id, user_agent, created_at, last_seen_at, failed_count FROM push_subscription WHERE login_email = $1::text ORDER BY last_seen_at DESC`,
    [loginEmail]
  );
  return rows.map((r) => ({ id: Number(r.id), userAgent: String(r.user_agent || ""), createdAt: String(r.created_at), lastSeenAt: String(r.last_seen_at), failedCount: Number(r.failed_count || 0) }));
}
async function sendPushToLogin(db, loginEmail, payload) {
  const subs = await db.query(`SELECT id::int AS id, endpoint, p256dh, auth FROM push_subscription WHERE login_email = $1::text`, [loginEmail]);
  const devices = [];
  for (const s of subs) {
    const r = await sendToDetailed(db, s, payload);
    devices.push({ id: Number(s.id), ...r });
  }
  return { reached: devices.filter((d) => d.ok).length, devices };
}

// server-roster.ts
var RosterError = class extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
};
var clock = () => Date.now();
var norm2 = (s) => normalizeEmail(s);
var isTestAgent = (a) => Boolean(a.isTest) || isTestAgentIdentifier(a.officialEmail, a.name);
function pilotAllows(appConfig, actor) {
  const cfg = appConfig.roster;
  if (!cfg?.enabled) return false;
  if (actor.role === "manager" || actor.role === "superAdmin") return true;
  const pilot = new Set((cfg.pilotTeams || []).map(norm2).filter(Boolean));
  if (pilot.size === 0) return true;
  if (actor.role === "agent" && actor.agent) {
    return [norm2(actor.agent.tlOfficialEmail), norm2(actor.agent.tlPersonalEmail), teamKeyOf(actor.agent)].some((k) => k && pilot.has(k));
  }
  if (actor.role === "tl") {
    if ([norm2(actor.login), norm2(actor.officialEmail)].some((k) => k && pilot.has(k))) return true;
    return actor.members.some((m) => [norm2(m.tlOfficialEmail), norm2(m.tlPersonalEmail)].some((k) => k && pilot.has(k)));
  }
  return false;
}
function registerRosterRoutes(api, ctx) {
  const route = (fn) => (req, res, next) => {
    if (req.method !== "GET" && pushConfigured()) {
      const answer = res.json.bind(res);
      res.json = ((body) => {
        const db = getRosterDb();
        (db ? dispatchPendingPushes(db) : Promise.resolve(0)).finally(() => answer(body));
        return res;
      });
    }
    fn(req, res).catch((err) => {
      if (err instanceof RosterError) return res.status(err.status).json({ error: err.message, code: err.code });
      if (err && typeof err.status === "number" && err.message) return res.status(err.status).json({ error: err.message });
      next(err);
    });
  };
  const needDb = () => {
    const db = getRosterDb();
    if (!db) throw new RosterError(503, "ROSTER_DB_UNAVAILABLE", "Rostering is temporarily unavailable.");
    return db;
  };
  async function resolveActor(req, opts = {}) {
    const user = await ctx.authenticate(req);
    const { appConfig } = await ctx.ensureSeedData();
    const identity = await ctx.identify(user.email, appConfig);
    if (!identity) {
      if (opts.requireEnabled === false) return null;
      throw new RosterError(403, "FORBIDDEN", "Access denied.");
    }
    const cycleId = appConfig.activeCycleId;
    const excluded = await ctx.getExcludedEmails(cycleId);
    const everyone = (await ctx.loadAgents(cycleId)).filter((a) => !excluded.has(norm2(a.officialEmail)));
    if (ctx.loadCarryOverAgents) {
      const have = new Set(everyone.map((a) => norm2(a.officialEmail)));
      for (const a of await ctx.loadCarryOverAgents(appConfig, istDay(clock()))) {
        if (!have.has(norm2(a.officialEmail))) everyone.push(a);
      }
    }
    let visible = everyone;
    if (!appConfig.testMode && identity.role !== "superAdmin") visible = visible.filter((a) => !isTestAgent(a));
    const role = identity.role;
    const base = { login: user.email, name: user.name || identity.access?.name || user.email, role, everyone, appConfig };
    if (role === "agent") {
      const mine = norm2(identity.access?.officialEmail);
      const agent = everyone.find((a) => norm2(a.officialEmail) === mine);
      if (!agent) {
        if (opts.requireEnabled === false) return null;
        throw new RosterError(403, "FORBIDDEN", "Your agent record was not found.");
      }
      return { ...base, agent, members: [agent], teamKeys: [teamKeyOf(agent)], inboxKeys: [norm2(agent.officialEmail)] };
    }
    if (role === "tl") {
      const members = visible.filter((a) => isAgentOfTl(a, user.email, identity.access));
      const keys2 = [...new Set(members.map(teamKeyOf))];
      const ownKey = norm2(identity.access?.officialEmail) || norm2(user.email);
      return { ...base, members, teamKeys: keys2.length ? keys2 : [ownKey], inboxKeys: [.../* @__PURE__ */ new Set([...keys2, ownKey, norm2(user.email)])] };
    }
    const keys = [...new Set(visible.map(teamKeyOf))];
    return { ...base, members: visible, teamKeys: keys, inboxKeys: [] };
  }
  async function actorOrRefuse(req) {
    const actor = await resolveActor(req);
    const officialEmail = actor.agent?.officialEmail;
    if (!pilotAllows(actor.appConfig, { role: actor.role, agent: actor.agent, login: actor.login, officialEmail, members: actor.members })) {
      throw new RosterError(404, "ROSTER_OFF", "Rostering is not switched on.");
    }
    return actor;
  }
  const isStaff = (a) => a.role !== "agent";
  const teamSizeOf = (actor, key, isTest) => actor.everyone.filter((a) => teamKeyOf(a) === key && isTestAgent(a) === isTest).length;
  const nameOf = (actor) => {
    const m = /* @__PURE__ */ new Map();
    for (const a of actor.everyone) m.set(norm2(a.officialEmail), a.name);
    return (email) => m.get(norm2(email)) || email;
  };
  const ENTRY_COLS = `e.id::text AS id, e.agent_email, e.day::text AS day, e.kind, e.status, e.needs_approval, e.team_key, e.source, e.reason,
    e.over_limit, e.created_by, to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at, e.decided_by,
    to_char(e.decided_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS decided_at, e.decision_note, e.is_test,
    (e.cancel_requested_at IS NOT NULL AND e.status = 'approved') AS cancel_requested, e.cancel_note`;
  const COUNTS_AS_HAD = `(e.status IN ('pending','approved') OR e.source = 'swap' OR EXISTS (
    SELECT 1 FROM roster_audit a WHERE a.agent_email = e.agent_email AND a.entry_id = e.id
    AND (a.action = 'approve' OR (a.action = 'book' AND a.detail->>'status' = 'approved'))))`;
  const toEntry = (row, name) => ({
    id: row.id,
    agentEmail: row.agent_email,
    agentName: name(row.agent_email),
    day: row.day,
    kind: row.kind,
    status: row.status,
    needsApproval: Boolean(row.needs_approval),
    cancelRequested: Boolean(row.cancel_requested),
    cancelNote: row.cancel_note ?? null,
    source: row.source,
    reason: row.reason,
    overLimit: Boolean(row.over_limit),
    createdBy: row.created_by,
    createdAt: row.created_at,
    decidedBy: row.decided_by,
    decidedAt: row.decided_at,
    decisionNote: row.decision_note
  });
  async function getEntry(db, id) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const rows = await db.query(`SELECT ${ENTRY_COLS} FROM roster_entry e WHERE e.id = $1::uuid`, [id]);
    return rows[0] ?? null;
  }
  async function getEntryByRequest(db, requestId) {
    const rows = await db.query(`SELECT ${ENTRY_COLS} FROM roster_entry e WHERE e.request_id = $1`, [requestId]);
    return rows[0] ?? null;
  }
  const clean2 = (value, max, field) => {
    if (value === void 0 || value === null || value === "") return null;
    const s = String(value).replace(/[\u0000-\u001f\u007f]/g, " ").trim();
    if (s.length > max) throw new RosterError(400, "BAD_REQUEST", `${field} can be at most ${max} characters.`);
    return s || null;
  };
  let lastExpiry = 0;
  async function expireOverdue(db, nowMs) {
    if (nowMs - lastExpiry < 6e4 && nowMs >= lastExpiry) return;
    lastExpiry = nowMs;
    const today = istDay(nowMs);
    await db.batch([
      { text: `UPDATE roster_entry SET status = 'expired', updated_at = now() WHERE status = 'pending' AND day <= $1::date`, params: [today] },
      {
        text: `INSERT INTO app_notification (recipient, kind, title, body, entry_id)
               SELECT agent_email, 'expired', 'Not approved in time', 'Your request for ' || day::text || ' was not approved before the day started.', id
               FROM roster_entry WHERE status = 'expired' AND updated_at = now()`
      },
      {
        text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail)
               SELECT 'system', 'system', 'expire', id, agent_email, team_key, day, '{}'::jsonb
               FROM roster_entry WHERE status = 'expired' AND updated_at = now()`
      },
      // A cancellation nobody decided before the day started: the day off stays
      { text: `UPDATE roster_entry SET cancel_requested_at = NULL, updated_at = now() WHERE status = 'approved' AND cancel_requested_at IS NOT NULL AND day <= $1::date`, params: [today] },
      {
        text: `INSERT INTO app_notification (recipient, kind, title, body, entry_id)
               SELECT agent_email, 'expired', 'Cancellation not approved in time', 'Your day off on ' || day::text || ' stays as it was.', id
               FROM roster_entry WHERE status = 'approved' AND updated_at = now() AND day <= $1::date`,
        params: [today]
      },
      // A swap request nobody finished before it lapsed
      { text: `UPDATE roster_swap SET status = 'expired', updated_at = now() WHERE status IN ('awaiting_partner','awaiting_tl') AND expires_at <= $1::timestamptz`, params: [new Date(nowMs).toISOString()] },
      {
        text: `INSERT INTO app_notification (recipient, kind, title, body)
               SELECT requester_email, 'swap_expired', 'Swap request expired', 'The swap of ' || requester_day::text || ' and ' || partner_day::text || ' was not finished in time.' FROM roster_swap WHERE status = 'expired' AND updated_at = now()`
      },
      {
        text: `INSERT INTO app_notification (recipient, kind, title, body)
               SELECT partner_email, 'swap_expired', 'Swap request expired', 'The swap of ' || requester_day::text || ' and ' || partner_day::text || ' was not finished in time.' FROM roster_swap WHERE status = 'expired' AND updated_at = now()`
      },
      {
        text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail)
               SELECT 'system', 'system', 'swap_expire', requester_entry, requester_email, team_key, requester_day, jsonb_build_object('swapId', id::text)
               FROM roster_swap WHERE status = 'expired' AND updated_at = now()`
      }
    ]);
  }
  async function dayInfos(db, actor, teamKey, isTest, from, to, teamSize, viewerRole, nowMs) {
    const [limitRows, usedRows] = await Promise.all([
      db.query(`SELECT day::text AS day, max_inactive FROM roster_limit WHERE team_key = $1 AND (day IS NULL OR day BETWEEN $2::date AND $3::date)`, [teamKey, from, to]),
      db.query(
        `SELECT day::text AS day,
                count(*) FILTER (WHERE kind <> 'OH' AND (status = 'approved' OR (status = 'pending' AND extract(isodow FROM day) <= 5)))::int AS n,
                count(*) FILTER (WHERE status = 'pending')::int AS pending
         FROM roster_entry
         WHERE team_key = $1 AND is_test = $2::boolean AND status IN ('pending','approved') AND day BETWEEN $3::date AND $4::date GROUP BY day`,
        [teamKey, isTest, from, to]
      )
    ]);
    const allDays = limitRows.find((r) => r.day === null)?.max_inactive ?? null;
    const byDay = new Map(limitRows.filter((r) => r.day !== null).map((r) => [r.day, r.max_inactive]));
    const used = new Map(usedRows.map((r) => [r.day, r.n]));
    const pendingBy = new Map(usedRows.map((r) => [r.day, r.pending]));
    const out = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const { limit, source } = effectiveLimit(d, byDay.has(d) ? byDay.get(d) : null, allDays, teamSize);
      const u = used.get(d) ?? 0;
      out.push({ day: d, weekend: isWeekend(d), limit, limitSource: source, used: u, pending: pendingBy.get(d) ?? 0, left: limit === null ? null : Math.max(0, limit - u), locked: !canChangeDay(d, viewerRole, nowMs), overBooked: limit !== null && u > limit });
    }
    return out;
  }
  async function unreadCount(db, keys) {
    if (!keys.length) return 0;
    const rows = await db.query(`SELECT count(*)::int AS n FROM app_notification WHERE recipient = ANY($1::text[]) AND read_at IS NULL`, [keys]);
    return rows[0]?.n ?? 0;
  }
  async function attendanceFor(db, agents, from, to) {
    const empty = { marks: [], workedOff: [] };
    if (!ctx.loadBreakDays || !agents.length) return empty;
    const start = from > ATTENDANCE_FROM ? from : ATTENDANCE_FROM;
    const today = istDay(clock());
    const yesterday = addDays(today, -1);
    const end = to < yesterday ? to : yesterday;
    const fixEnd = to < today ? to : today;
    if (start > fixEnd) return empty;
    const { rows, covered } = await ctx.loadBreakDays(ATTENDANCE_FROM, end);
    const emails = agents.map((a) => norm2(a.officialEmail));
    const want = new Set(emails);
    const staffed = /* @__PURE__ */ new Map();
    const firstSeen = /* @__PURE__ */ new Map();
    for (const r of rows) {
      if (!want.has(r.agentEmail)) continue;
      staffed.set(`${r.agentEmail}|${r.date}`, r.staffed);
      if (r.staffed > 0 && (!firstSeen.has(r.agentEmail) || r.date < firstSeen.get(r.agentEmail))) firstSeen.set(r.agentEmail, r.date);
    }
    const offRows = await db.query(
      `SELECT e.id::text AS id, e.agent_email, e.day::text AS day, e.kind, e.status FROM roster_entry e WHERE e.agent_email = ANY($1::text[]) AND e.status IN ('pending','approved') AND e.day BETWEEN $2::date AND $3::date`,
      [emails, start, fixEnd]
    );
    const fixRows = await attendanceFixReady(db) ? await db.query(`SELECT agent_email, day::text AS day, mark, reason, set_by FROM roster_attendance_override WHERE agent_email = ANY($1::text[]) AND day BETWEEN $2::date AND $3::date`, [emails, start, fixEnd]) : [];
    const fixes = new Map(fixRows.map((r) => [`${r.agent_email}|${r.day}`, r]));
    const off = new Map(offRows.map((r) => [`${r.agent_email}|${r.day}`, r]));
    const nameBy = new Map(agents.map((a) => [norm2(a.officialEmail), a.name]));
    const marks = [];
    const workedOff = [];
    for (const span of covered) {
      const f = span.from > start ? span.from : start;
      const t = span.to < end ? span.to : end;
      for (let d = f; d <= t; d = addDays(d, 1)) {
        for (const email of emails) {
          const first = firstSeen.get(email);
          if (!first || d < first) continue;
          const sec = staffed.get(`${email}|${d}`) ?? 0;
          const o = off.get(`${email}|${d}`);
          if (o) {
            if (o.status === "approved" && sec >= HALF_DAY_FROM_SEC) workedOff.push({ agentEmail: email, agentName: nameBy.get(email) || email, day: d, kind: o.kind, entryId: o.id, staffed: sec });
            continue;
          }
          const computed = sec > 0 ? attendanceMark(sec) : "UPL";
          const fix = fixes.get(`${email}|${d}`);
          fixes.delete(`${email}|${d}`);
          marks.push(fix ? { agentEmail: email, day: d, mark: fix.mark, staffed: sec, corrected: { computed, by: fix.set_by, reason: fix.reason } } : { agentEmail: email, day: d, mark: computed, staffed: sec });
        }
      }
    }
    for (const fix of fixes.values()) {
      if (off.has(`${fix.agent_email}|${fix.day}`)) continue;
      marks.push({ agentEmail: fix.agent_email, day: fix.day, mark: fix.mark, staffed: staffed.get(`${fix.agent_email}|${fix.day}`) ?? 0, corrected: { computed: null, by: fix.set_by, reason: fix.reason } });
    }
    marks.sort((a, b) => a.day.localeCompare(b.day) || a.agentEmail.localeCompare(b.agentEmail));
    return { marks, workedOff: workedOff.sort((a, b) => a.day.localeCompare(b.day) || a.agentName.localeCompare(b.agentName)) };
  }
  async function allowancesFor(db, emails, from, to) {
    const blocks = [...allowanceBlocks("WO", from, to), ...allowanceBlocks("PL", from, to), ...allowanceBlocks("OH", from, to)];
    const out = /* @__PURE__ */ new Map();
    if (!blocks.length || !emails.length) return out;
    const lo = blocks.reduce((m, b) => b.from < m ? b.from : m, blocks[0].from);
    const hi = blocks.reduce((m, b) => b.to > m ? b.to : m, blocks[0].to);
    const rows = await db.query(
      `SELECT agent_email, kind, day::text AS day FROM roster_entry WHERE agent_email = ANY($1::text[]) AND status IN ('pending','approved') AND day BETWEEN $2::date AND $3::date`,
      [emails, lo, hi]
    );
    for (const e of emails) {
      out.set(e, blocks.map((b) => ({ ...b, used: rows.filter((r) => r.agent_email === e && r.kind === b.kind && r.day >= b.from && r.day <= b.to).length })));
    }
    return out;
  }
  const holidaysFrom = (appConfig, day) => (appConfig.optionalHolidays || []).filter((h) => h.date >= `${day.slice(0, 4)}-01-01`).sort((a, b) => a.date.localeCompare(b.date));
  async function attendanceFixReady(db) {
    const rows = await db.query(`SELECT to_regclass('roster_attendance_override') IS NOT NULL AS ok`);
    return Boolean(rows[0]?.ok);
  }
  const inScope = (actor, agentEmail, teamKey) => {
    if (actor.role === "manager" || actor.role === "superAdmin") return true;
    if (actor.role === "agent") return norm2(actor.agent?.officialEmail) === norm2(agentEmail);
    return actor.members.some((m) => norm2(m.officialEmail) === norm2(agentEmail)) || (teamKey ? actor.teamKeys.includes(teamKey) : false);
  };
  api.get(
    "/api/roster/status",
    route(async (req, res) => {
      const actor = await resolveActor(req, { requireEnabled: false });
      const body = { enabled: false };
      if (!actor) return res.json(body);
      const allowed = pilotAllows(actor.appConfig, { role: actor.role, agent: actor.agent, login: actor.login, officialEmail: actor.agent?.officialEmail, members: actor.members });
      if (!allowed) return res.json(body);
      const db = getRosterDb();
      if (!db) return res.json({ enabled: true, unavailable: true, role: actor.role });
      let badge = 0;
      try {
        if (isStaff(actor)) {
          if (actor.teamKeys.length) {
            const p = await db.query(`SELECT count(*)::int AS n FROM roster_entry WHERE (status = 'pending' OR (status = 'approved' AND cancel_requested_at IS NOT NULL)) AND team_key = ANY($1::text[]) AND day > $2::date`, [actor.teamKeys, istDay(clock())]);
            badge = p[0]?.n ?? 0;
            const sw = await db.query(`SELECT count(*)::int AS n FROM roster_swap WHERE status = 'awaiting_tl' AND team_key = ANY($1::text[])`, [actor.teamKeys]);
            badge += sw[0]?.n ?? 0;
          }
        } else {
          badge = await unreadCount(db, actor.inboxKeys);
        }
      } catch (_err) {
        badge = 0;
      }
      return res.json({ enabled: true, role: actor.role, badge });
    })
  );
  api.get(
    "/api/roster/me",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      const nowMs = clock();
      await expireOverdue(db, nowMs);
      let agent = actor.agent;
      if (isStaff(actor)) {
        const wanted = norm2(String(req.query.agent ?? ""));
        agent = actor.members.find((m) => norm2(m.officialEmail) === wanted);
        if (!agent) throw new RosterError(404, "NOT_FOUND", "Agent not found.");
      }
      if (!agent) throw new RosterError(403, "FORBIDDEN", "No agent record.");
      const today = istDay(nowMs);
      const from = weekStart(historyStart(today));
      const woLast = lastBookableDay("WO", today);
      const plLast = lastBookableDay("PL", today);
      const key = teamKeyOf(agent);
      const test = isTestAgent(agent);
      const viewerRole = isStaff(actor) ? actor.role : "agent";
      const name = nameOf(actor);
      const [entryRows, days, unread, hadRows] = await Promise.all([
        db.query(`SELECT ${ENTRY_COLS} FROM roster_entry e WHERE e.agent_email = $1 AND e.day BETWEEN $2::date AND $3::date ORDER BY e.day, e.created_at`, [norm2(agent.officialEmail), from, plLast]),
        dayInfos(db, actor, key, test, from, plLast, teamSizeOf(actor, key, test), viewerRole, nowMs),
        unreadCount(db, actor.inboxKeys),
        db.query(`SELECT e.day::text AS day FROM roster_entry e WHERE e.agent_email = $1::text AND e.kind = 'WO' AND e.day BETWEEN $2::date AND $3::date AND ${COUNTS_AS_HAD}`, [norm2(agent.officialEmail), weekStart(from), weekEnd(woLast)])
      ]);
      const entries = entryRows.map((r) => toEntry(r, name));
      const shifts = hasShifts(agent.agentType) && await shiftsReady(db) ? (await db.query(`SELECT day::text AS day, start_time FROM roster_shift WHERE agent_email = $1::text AND day BETWEEN $2::date AND $3::date ORDER BY day`, [norm2(agent.officialEmail), from, plLast])).map((r) => ({ day: r.day, start: r.start_time })) : void 0;
      const attendance = (await attendanceFor(db, [agent], from, plLast)).marks;
      const allowances = (await allowancesFor(db, [norm2(agent.officialEmail)], today, plLast)).get(norm2(agent.officialEmail));
      const weeks = [];
      for (let w = from; w <= woLast; w = addDays(w, 7)) {
        weeks.push({ weekStart: w, woCount: entries.filter((e) => e.kind === "WO" && (e.status === "pending" || e.status === "approved") && e.day >= w && e.day <= weekEnd(w)).length, hadWo: hadRows.some((r) => r.day >= w && r.day <= weekEnd(w)) });
      }
      const body = {
        swapByCode: await totpReady(db),
        today,
        firstDay: firstChangeableDay(viewerRole, nowMs),
        woLastDay: woLast,
        plLastDay: plLast,
        agentName: agent.name,
        agentEmail: norm2(agent.officialEmail),
        teamSize: teamSizeOf(actor, key, test),
        entries,
        days,
        weeks,
        unread,
        shifts,
        attendance: attendance.length ? attendance : void 0,
        allowances,
        holidays: holidaysFrom(actor.appConfig, today)
      };
      return res.json(body);
    })
  );
  api.post(
    "/api/roster/entries",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      const nowMs = clock();
      const body = req.body || {};
      const kind = body.kind;
      const day = String(body.day ?? "");
      if (!isRosterKind(kind)) throw new RosterError(400, "BAD_REQUEST", "kind must be WO, PL or OH.");
      if (!isDay(day)) throw new RosterError(400, "BAD_REQUEST", "Pick a valid date.");
      const requestId = String(body.requestId ?? "");
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(requestId)) throw new RosterError(400, "BAD_REQUEST", "requestId is required (8 to 64 letters, digits, - or _).");
      const reason = clean2(body.reason, 300, "The note");
      let target = actor.agent;
      if (isStaff(actor)) {
        const wanted = norm2(String(body.agentEmail ?? ""));
        target = actor.members.find((m) => norm2(m.officialEmail) === wanted);
        if (!target) throw new RosterError(404, "NOT_FOUND", "Agent not found.");
        if ((actor.role === "manager" || actor.role === "superAdmin") && !reason) throw new RosterError(400, "NOTE_REQUIRED", "Say why you are changing this on the agent's behalf.");
      }
      if (!target) throw new RosterError(403, "FORBIDDEN", "No agent record.");
      const correction = isStaff(actor) && isStaffCorrectionDay(day, actor.role, nowMs);
      if (correction && !reason) throw new RosterError(400, "NOTE_REQUIRED", "Say why you are correcting a past day.");
      const problem = correction ? null : dayProblem(kind, day, actor.role, nowMs);
      if (problem) throw new RosterError(409, "WINDOW", problem);
      if (kind === "OH" && !(actor.appConfig.optionalHolidays || []).some((h) => h.date === day)) {
        throw new RosterError(409, "NOT_HOLIDAY", `${dayLabel(day)} is not one of the optional holidays. Pick a listed holiday.`);
      }
      const email = norm2(target.officialEmail);
      const key = teamKeyOf(target);
      const test = isTestAgent(target);
      const weekend = isWeekend(day);
      const override2 = isStaff(actor) && body.override === true;
      if (override2 && !reason) throw new RosterError(400, "NOTE_REQUIRED", "Give a reason for going over the limit.");
      const forceApproved = isStaff(actor);
      const enforce = kind === "OH" || correction ? false : forceApproved ? !override2 : !weekend;
      const defaultCap = weekend ? null : defaultWeekdayLimit(teamSizeOf(actor, key, test));
      const source = actor.role === "agent" ? "self" : actor.role === "tl" ? "tl" : "manager";
      const block = allowanceBlock(kind, day);
      const allowLimit = block && (actor.role === "agent" || kind === "OH") ? block.limit : null;
      const stmts = [
        { text: `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, params: [`roster:agentweek:${email}:${weekStart(day)}`] },
        { text: `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, params: [`roster:teamday:${key}:${day}`] },
        { text: `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, params: [`roster:allowance:${email}:${kind}`] },
        {
          text: `WITH cap AS (
                   SELECT COALESCE(
                     (SELECT max_inactive FROM roster_limit WHERE team_key = $6::text AND day = $2::date),
                     (SELECT max_inactive FROM roster_limit WHERE team_key = $6::text AND day IS NULL),
                     $14::int) AS n),
                 used AS (
                   SELECT count(*)::int AS n FROM roster_entry
                   WHERE team_key = $6::text AND day = $2::date AND is_test = $11::boolean AND kind <> 'OH'
                     AND (status = 'approved' OR (status = 'pending' AND extract(isodow FROM day) <= 5))),
                 week AS (
                   SELECT count(*)::int AS n FROM roster_entry
                   WHERE agent_email = $1::text AND kind = 'WO' AND status IN ('pending','approved') AND day BETWEEN $12::date AND $13::date),
                 had AS (
                   SELECT count(*)::int AS n FROM roster_entry e
                   WHERE e.agent_email = $1::text AND e.kind = 'WO' AND e.day BETWEEN $12::date AND $13::date AND ${COUNTS_AS_HAD}),
                 allow AS (
                   SELECT count(*)::int AS n FROM roster_entry
                   WHERE agent_email = $1::text AND kind = $3::text AND status IN ('pending','approved') AND day BETWEEN $19::date AND $20::date),
                 ins AS (
                   INSERT INTO roster_entry (agent_email, day, kind, status, needs_approval, team_key, agent_type, location, source, reason,
                                             over_limit, created_by, request_id, is_test, decided_by, decided_at)
                   SELECT $1::text, $2::date, $3::text,
                          CASE WHEN NOT $16::boolean AND ($3::text IN ('PL','OH') OR extract(isodow FROM $2::date) > 5 OR (SELECT n FROM had) >= 1) THEN 'pending' ELSE 'approved' END,
                          (NOT $16::boolean AND ($3::text IN ('PL','OH') OR extract(isodow FROM $2::date) > 5 OR (SELECT n FROM had) >= 1)),
                          $6::text, $7::text, $8::text, $4::text, $9::text,
                          ($3::text <> 'OH' AND (SELECT n FROM cap) IS NOT NULL AND (SELECT n FROM used) >= (SELECT n FROM cap)),
                          $5::text, $10::text, $11::boolean,
                          CASE WHEN $16::boolean THEN $5::text END, CASE WHEN $16::boolean THEN now() END
                   WHERE (NOT $15::boolean OR (SELECT n FROM cap) IS NULL OR (SELECT n FROM used) < (SELECT n FROM cap))
                     AND ($17::int IS NULL OR $3::text <> 'WO' OR (SELECT n FROM week) < $17::int)
                     AND ($18::int IS NULL OR (SELECT n FROM allow) < $18::int)
                   ON CONFLICT DO NOTHING
                   RETURNING id)
                 SELECT (SELECT n FROM cap) AS cap, (SELECT n FROM used) AS used, (SELECT n FROM had) AS had_wo, (SELECT n FROM allow) AS allow_used, (SELECT count(*)::int FROM ins) AS inserted`,
          params: [email, day, kind, source, actor.login, key, target.agentType, norm2(target.location) ? target.location : "", reason, requestId, test, weekStart(day), weekEnd(day), defaultCap, enforce, forceApproved, null, allowLimit, block?.from ?? null, block?.to ?? null]
        },
        {
          text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail, note)
                 SELECT $2::text, $3::text, 'book', id, agent_email, team_key, day,
                        jsonb_build_object('kind', kind, 'status', status, 'source', source, 'overLimit', over_limit), $4::text
                 FROM roster_entry WHERE request_id = $1::text AND created_at = now()`,
          params: [requestId, actor.login, actor.role, reason]
        }
      ];
      const outcome = bookingOutcome(kind, day, 0);
      const who = target.name;
      stmts.push({
        text: `INSERT INTO app_notification (recipient, kind, title, body, entry_id)
               SELECT $2::text, CASE WHEN e.status = 'pending' THEN 'approval_needed' ELSE 'booked' END,
                      CASE WHEN e.status = 'pending' THEN $3::text ELSE $4::text END,
                      $5::text || ' on ' || $6::text || CASE WHEN e.over_limit THEN ' (over the limit)' ELSE '' END ||
                      CASE WHEN e.status = 'pending' THEN '. Needs approval: ' || COALESCE(NULLIF(concat_ws('; ',
                        CASE WHEN e.kind = 'PL' THEN 'planned leave' END,
                        CASE WHEN e.kind = 'WO' AND $7::boolean THEN 'weekend day off' END,
                        CASE WHEN e.kind = 'WO' AND other.n > 0 THEN
                          'already has ' || other.n::text || CASE WHEN other.n = 1 THEN ' weekly off' ELSE ' weekly offs' END || ' that week (' || other.days || ')' END
                      ), ''), 'a change to the weekly off for that week') ELSE '' END,
                      e.id
               FROM roster_entry e
               CROSS JOIN LATERAL (
                 SELECT count(*)::int AS n,
                        string_agg(to_char(o.day, 'Dy FMDD Mon') || CASE WHEN o.status = 'pending' THEN ', not yet approved' ELSE '' END, '; ' ORDER BY o.day) AS days
                 FROM roster_entry o
                 WHERE o.agent_email = e.agent_email AND o.id <> e.id AND o.kind = 'WO' AND o.status IN ('pending','approved')
                   AND o.day BETWEEN $8::date AND $9::date) other
               WHERE e.request_id = $1::text AND e.created_at = now() AND e.source = 'self'`,
        params: [requestId, key, `${who} needs your approval`, `${who} booked a day off`, KIND_LABEL[kind], dayLabel(day), weekend, weekStart(day), weekEnd(day)]
      });
      if (isStaff(actor)) {
        stmts.push({
          text: `INSERT INTO app_notification (recipient, kind, title, body, entry_id)
                 SELECT agent_email, 'set_by_staff', $2::text, $3::text, id FROM roster_entry WHERE request_id = $1::text AND created_at = now()`,
          params: [requestId, "Your roster was updated", `${actor.name} set ${kindWithArticle(kind)} for you on ${dayLabel(day)}.`]
        });
      }
      const results = await db.batch(stmts);
      const info = results[3][0] || {};
      const row = await getEntryByRequest(db, requestId);
      const name = nameOf(actor);
      if (info.inserted === 1 && row) {
        return res.json({ entry: toEntry(row, name), message: forceApproved ? "Saved." : bookingOutcome(kind, day, info.had_wo ?? 0).why });
      }
      if (row) {
        if (norm2(row.agent_email) === email) return res.json({ entry: toEntry(row, name), replayed: true });
        throw new RosterError(409, "REQUEST_REUSED", "That request id was already used.");
      }
      const active = await db.query(`SELECT kind FROM roster_entry WHERE agent_email = $1 AND day = $2::date AND status IN ('pending','approved')`, [email, day]);
      if (active.length) throw new RosterError(409, "ALREADY_BOOKED", `${isStaff(actor) ? who + " already has" : "You already have"} ${kindWithArticle(active[0].kind)} on ${dayLabel(day)}.`);
      if (allowLimit !== null && block && (info.allow_used ?? 0) >= allowLimit) {
        if (kind === "OH") {
          throw new RosterError(409, "ALLOWANCE", `${isStaff(actor) ? `${who} has` : "You have"} already used all ${allowLimit} optional holidays for ${block.label}.`);
        }
        throw new RosterError(409, "ALLOWANCE", `You have used all ${allowLimit} ${kindPlural(kind)} for ${block.label}. Ask your TL if you need another.`);
      }
      if (enforce && info.cap !== null && info.cap !== void 0 && info.used >= info.cap) {
        throw new RosterError(409, "LIMIT_REACHED", `The team's limit for ${dayLabel(day)} is ${info.cap} and ${info.used} are already off. Pick another day, or ask your TL.`);
      }
      void outcome;
      throw new RosterError(409, "NOT_ALLOWED", "That could not be saved.");
    })
  );
  async function changeStatus(db, entry, actor, to, from, note, notify, onlyIfCancelAsked = false) {
    const stmts = [
      { text: `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, params: [`roster:teamday:${entry.team_key}:${entry.day}`] },
      {
        text: `UPDATE roster_entry SET status = $2::text, decided_by = $3::text, decided_at = now(), decision_note = $4::text, updated_at = now()
               WHERE id = $1::uuid AND status = ANY($5::text[])${onlyIfCancelAsked ? " AND cancel_requested_at IS NOT NULL" : ""} RETURNING id::text AS id`,
        params: [entry.id, to, actor.login, note, from]
      },
      {
        text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail, note)
               SELECT $2::text, $3::text, $4::text, id, agent_email, team_key, day, jsonb_build_object('from', $5::text, 'kind', kind), $6::text
               FROM roster_entry WHERE id = $1::uuid AND status = $7::text AND updated_at = now()`,
        params: [entry.id, actor.login, actor.role, to === "cancelled" ? "cancel" : to === "rejected" ? "reject" : "revoke", entry.status, note, to]
      }
    ];
    if (notify) {
      stmts.push({
        text: `INSERT INTO app_notification (recipient, kind, title, body, entry_id)
               SELECT $2::text, $3::text, $4::text, $5::text, id FROM roster_entry WHERE id = $1::uuid AND status = $6::text AND updated_at = now()`,
        params: [entry.id, notify.recipient, notify.kind, notify.title, notify.body, to]
      });
    }
    if (to === "cancelled" || to === "revoked") {
      const reason = "A weekly off in this swap was withdrawn.";
      stmts.push({
        text: `UPDATE roster_swap SET status = 'cancelled', fail_reason = $2::text, updated_at = now()
               WHERE status IN ('awaiting_partner','awaiting_tl') AND (requester_entry = $1::uuid OR partner_entry = $1::uuid)
                 AND EXISTS (SELECT 1 FROM roster_entry WHERE id = $1::uuid AND status IN ('cancelled','revoked') AND updated_at = now())`,
        params: [entry.id, reason]
      });
      for (const col of ["requester_email", "partner_email"]) {
        stmts.push({
          text: `INSERT INTO app_notification (recipient, kind, title, body)
                 SELECT ${col}, 'swap_cancelled', 'Swap cancelled', 'A weekly off in your swap (' || requester_day::text || ' and ' || partner_day::text || ') was withdrawn, so the swap was cancelled.'
                 FROM roster_swap WHERE status = 'cancelled' AND fail_reason = $1::text AND updated_at = now()`,
          params: [reason]
        });
      }
    }
    const results = await db.batch(stmts);
    return results[1].length === 1;
  }
  async function askToCancel(db, entry, actor, note, who) {
    const what = KIND_LABEL[entry.kind].toLowerCase();
    const asked = `status = 'approved' AND cancel_requested_at IS NOT NULL AND updated_at = now()`;
    await db.batch([
      { text: `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, params: [`roster:teamday:${entry.team_key}:${entry.day}`] },
      { text: `UPDATE roster_entry SET cancel_requested_at = now(), cancel_note = $2::text, updated_at = now() WHERE id = $1::uuid AND status = 'approved' AND cancel_requested_at IS NULL`, params: [entry.id, note] },
      {
        text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail, note)
               SELECT $2::text, $3::text, 'cancel_request', id, agent_email, team_key, day, jsonb_build_object('kind', kind), $4::text
               FROM roster_entry WHERE id = $1::uuid AND ${asked}`,
        params: [entry.id, actor.login, actor.role, note]
      },
      {
        text: `INSERT INTO app_notification (recipient, kind, title, body, entry_id)
               SELECT team_key, 'approval_needed', $2::text, $3::text, id FROM roster_entry WHERE id = $1::uuid AND ${asked}`,
        params: [entry.id, `${who} wants to cancel a ${what}`, `${dayLabel(entry.day)}. Needs approval: cancelling a confirmed ${what}.`]
      }
    ]);
  }
  api.post(
    "/api/roster/entries/:id/cancel-withdraw",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      const entry = await getEntry(db, String(req.params.id));
      if (!entry || !inScope(actor, entry.agent_email, entry.team_key)) throw new RosterError(404, "NOT_FOUND", "Entry not found.");
      if (actor.role !== "agent") throw new RosterError(403, "FORBIDDEN", "Only the agent can withdraw their request.");
      const results = await db.batch([
        { text: `UPDATE roster_entry SET cancel_requested_at = NULL, updated_at = now() WHERE id = $1::uuid AND status = 'approved' AND cancel_requested_at IS NOT NULL RETURNING id::text AS id`, params: [entry.id] },
        {
          text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail)
                 SELECT $2::text, 'agent', 'cancel_withdraw', id, agent_email, team_key, day, '{}'::jsonb FROM roster_entry WHERE id = $1::uuid AND status = 'approved' AND updated_at = now()`,
          params: [entry.id, actor.login]
        }
      ]);
      if (results[0].length !== 1) throw new RosterError(409, "STATE", "There is no cancellation waiting for this day.");
      return res.json({ entry: toEntry(await getEntry(db, entry.id), nameOf(actor)) });
    })
  );
  api.post(
    "/api/roster/entries/:id/cancel-decision",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, "FORBIDDEN", "Only a TL or manager can approve or reject.");
      const db = needDb();
      const nowMs = clock();
      await expireOverdue(db, nowMs);
      const entry = await getEntry(db, String(req.params.id));
      if (!entry || !inScope(actor, entry.agent_email, entry.team_key)) throw new RosterError(404, "NOT_FOUND", "Entry not found.");
      if (!entry.cancel_requested) throw new RosterError(409, "STATE", "There is no cancellation waiting for this day.");
      if (!canChangeDay(entry.day, actor.role, nowMs)) throw new RosterError(409, "CUTOFF", `${dayLabel(entry.day)} has started, so this can no longer be decided.`);
      const decision = String(req.body?.decision ?? "");
      const note = clean2(req.body?.note, 300, "The note");
      const label = KIND_LABEL[entry.kind].toLowerCase();
      if (decision === "approve") {
        const changed = await changeStatus(db, entry, actor, "cancelled", ["approved"], note, {
          recipient: entry.agent_email,
          kind: "approved",
          title: "Cancellation approved",
          body: `Your ${label} on ${dayLabel(entry.day)} is cancelled.`
        }, true);
        if (!changed) throw new RosterError(409, "STATE", "This request changed. Reload and try again.");
      } else if (decision === "reject") {
        if (!note) throw new RosterError(400, "NOTE_REQUIRED", "Say why you are rejecting this.");
        const results = await db.batch([
          { text: `UPDATE roster_entry SET cancel_requested_at = NULL, decided_by = $2::text, decided_at = now(), decision_note = $3::text, updated_at = now() WHERE id = $1::uuid AND status = 'approved' AND cancel_requested_at IS NOT NULL RETURNING id::text AS id`, params: [entry.id, actor.login, note] },
          {
            text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail, note)
                   SELECT $2::text, $3::text, 'cancel_reject', id, agent_email, team_key, day, '{}'::jsonb, $4::text FROM roster_entry WHERE id = $1::uuid AND status = 'approved' AND updated_at = now()`,
            params: [entry.id, actor.login, actor.role, note]
          },
          {
            text: `INSERT INTO app_notification (recipient, kind, title, body, entry_id)
                   SELECT agent_email, 'rejected', 'Cancellation not approved', $2::text, id FROM roster_entry WHERE id = $1::uuid AND status = 'approved' AND updated_at = now()`,
            params: [entry.id, `Your ${label} on ${dayLabel(entry.day)} stays: ${note}`]
          }
        ]);
        if (results[0].length !== 1) throw new RosterError(409, "STATE", "This request changed. Reload and try again.");
      } else {
        throw new RosterError(400, "BAD_REQUEST", "decision must be approve or reject.");
      }
      return res.json({ entry: toEntry(await getEntry(db, entry.id), nameOf(actor)) });
    })
  );
  api.post(
    "/api/roster/entries/:id/cancel",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      const nowMs = clock();
      const entry = await getEntry(db, String(req.params.id));
      if (!entry || !inScope(actor, entry.agent_email, entry.team_key)) throw new RosterError(404, "NOT_FOUND", "Entry not found.");
      if (entry.status !== "pending" && entry.status !== "approved") throw new RosterError(409, "STATE", "This entry is no longer active.");
      if (!canChangeDay(entry.day, actor.role, nowMs)) throw new RosterError(409, "CUTOFF", `Changes for ${dayLabel(entry.day)} have closed. Ask your TL.`);
      const note = clean2(req.body?.note, 300, "The note");
      if (actor.role === "agent") {
        const inSwap = await db.query(`SELECT 1 FROM roster_swap WHERE status IN ('awaiting_partner','awaiting_tl') AND (requester_entry = $1::uuid OR partner_entry = $1::uuid)`, [entry.id]);
        if (inSwap.length) throw new RosterError(409, "SWAP_OPEN", "This day is part of a swap request. Cancel the swap request first.");
      } else if ((actor.role === "manager" || actor.role === "superAdmin") && !note) {
        throw new RosterError(400, "NOTE_REQUIRED", "Say why you are cancelling this for the agent.");
      }
      const name = nameOf(actor);
      if (actor.role === "agent" && entry.status === "approved") {
        if (!entry.cancel_requested) await askToCancel(db, entry, actor, note, name(entry.agent_email));
        const fresh = await getEntry(db, entry.id);
        if (!fresh.cancel_requested) throw new RosterError(409, "STATE", "This entry changed. Reload and try again.");
        return res.json({ entry: toEntry(fresh, name), message: "Sent to your TL. The day stays off until they approve the cancellation." });
      }
      const notify = actor.role === "agent" ? null : { recipient: entry.agent_email, kind: "cancelled_by_staff", title: "Your roster was updated", body: `${actor.name} cancelled your ${KIND_LABEL[entry.kind].toLowerCase()} on ${dayLabel(entry.day)}.` };
      const changed = await changeStatus(db, entry, actor, "cancelled", ["pending", "approved"], note, notify);
      if (!changed) throw new RosterError(409, "STATE", "This entry changed. Reload and try again.");
      return res.json({ entry: toEntry(await getEntry(db, entry.id), name) });
    })
  );
  api.post(
    "/api/roster/entries/:id/decision",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, "FORBIDDEN", "Only a TL or manager can approve or reject.");
      const db = needDb();
      const nowMs = clock();
      const entry = await getEntry(db, String(req.params.id));
      if (!entry || !inScope(actor, entry.agent_email, entry.team_key)) throw new RosterError(404, "NOT_FOUND", "Entry not found.");
      if (entry.status !== "pending") throw new RosterError(409, "STATE", "This request has already been decided.");
      if (!canChangeDay(entry.day, actor.role, nowMs)) throw new RosterError(409, "CUTOFF", `${dayLabel(entry.day)} has started, so this can no longer be decided.`);
      const decision = String(req.body?.decision ?? "");
      const note = clean2(req.body?.note, 300, "The note");
      const name = nameOf(actor);
      const label = KIND_LABEL[entry.kind].toLowerCase();
      if (decision === "reject") {
        if (!note) throw new RosterError(400, "NOTE_REQUIRED", "Say why you are rejecting this.");
        const changed = await changeStatus(db, entry, actor, "rejected", ["pending"], note, {
          recipient: entry.agent_email,
          kind: "rejected",
          title: "Request not approved",
          body: `Your ${label} on ${dayLabel(entry.day)} was not approved: ${note}`
        });
        if (!changed) throw new RosterError(409, "STATE", "This request has already been decided.");
        return res.json({ entry: toEntry(await getEntry(db, entry.id), name) });
      }
      if (decision !== "approve") throw new RosterError(400, "BAD_REQUEST", "decision must be approve or reject.");
      const override2 = req.body?.override === true;
      if (override2 && !note) throw new RosterError(400, "NOTE_REQUIRED", "Give a reason for approving over the limit.");
      const target = actor.everyone.find((a) => norm2(a.officialEmail) === norm2(entry.agent_email));
      const size = target ? teamSizeOf(actor, entry.team_key, Boolean(entry.is_test)) : 0;
      const defaultCap = isWeekend(entry.day) ? null : defaultWeekdayLimit(size);
      const results = await db.batch([
        { text: `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, params: [`roster:teamday:${entry.team_key}:${entry.day}`] },
        {
          text: `WITH cap AS (
                   SELECT COALESCE(
                     (SELECT max_inactive FROM roster_limit WHERE team_key = $2::text AND day = $3::date),
                     (SELECT max_inactive FROM roster_limit WHERE team_key = $2::text AND day IS NULL),
                     $4::int) AS n),
                 used AS (
                   SELECT count(*)::int AS n FROM roster_entry
                   WHERE team_key = $2::text AND day = $3::date AND is_test = $5::boolean AND id <> $1::uuid AND kind <> 'OH'
                     AND (status = 'approved' OR (status = 'pending' AND extract(isodow FROM day) <= 5))),
                 upd AS (
                   UPDATE roster_entry SET status = 'approved', decided_by = $6::text, decided_at = now(), decision_note = $7::text,
                          over_limit = over_limit OR (kind <> 'OH' AND $8::boolean AND (SELECT n FROM cap) IS NOT NULL AND (SELECT n FROM used) >= (SELECT n FROM cap)),
                          updated_at = now()
                   WHERE id = $1::uuid AND status = 'pending'
                     AND ($8::boolean OR kind = 'OH' OR (SELECT n FROM cap) IS NULL OR (SELECT n FROM used) < (SELECT n FROM cap))
                   RETURNING id)
                 SELECT (SELECT n FROM cap) AS cap, (SELECT n FROM used) AS used, (SELECT count(*)::int FROM upd) AS changed`,
          params: [entry.id, entry.team_key, entry.day, defaultCap, Boolean(entry.is_test), actor.login, note, override2]
        },
        {
          text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail, note)
                 SELECT $2::text, $3::text, 'approve', id, agent_email, team_key, day, jsonb_build_object('kind', kind, 'overLimit', over_limit), $4::text
                 FROM roster_entry WHERE id = $1::uuid AND status = 'approved' AND updated_at = now()`,
          params: [entry.id, actor.login, actor.role, note]
        },
        {
          text: `INSERT INTO app_notification (recipient, kind, title, body, entry_id)
                 SELECT agent_email, 'approved', 'Request approved', $2::text, id FROM roster_entry WHERE id = $1::uuid AND status = 'approved' AND updated_at = now()`,
          params: [entry.id, `Your ${label} on ${dayLabel(entry.day)} was approved.`]
        }
      ]);
      const info = results[1][0] || {};
      if (info.changed !== 1) {
        const fresh = await getEntry(db, entry.id);
        if (fresh && fresh.status !== "pending") throw new RosterError(409, "STATE", "This request has already been decided.");
        throw new RosterError(409, "LIMIT_REACHED", `Approving this would put ${(info.used ?? 0) + 1} off against a limit of ${info.cap} on ${dayLabel(entry.day)}. Approve over the limit with a reason, or reject.`);
      }
      return res.json({ entry: toEntry(await getEntry(db, entry.id), name) });
    })
  );
  api.post(
    "/api/roster/entries/:id/revoke",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, "FORBIDDEN", "Only a TL or manager can revoke.");
      const db = needDb();
      const nowMs = clock();
      const entry = await getEntry(db, String(req.params.id));
      if (!entry || !inScope(actor, entry.agent_email, entry.team_key)) throw new RosterError(404, "NOT_FOUND", "Entry not found.");
      if (entry.status !== "approved") throw new RosterError(409, "STATE", "Only an approved entry can be revoked.");
      if (!canChangeDay(entry.day, actor.role, nowMs) && !isStaffCorrectionDay(entry.day, actor.role, nowMs)) {
        throw new RosterError(409, "CUTOFF", `${dayLabel(entry.day)} has started, so this can no longer be changed.`);
      }
      const note = clean2(req.body?.note, 300, "The note");
      if (!note) throw new RosterError(400, "NOTE_REQUIRED", "Say why you are revoking this.");
      const label = KIND_LABEL[entry.kind].toLowerCase();
      const changed = await changeStatus(db, entry, actor, "revoked", ["approved"], note, {
        recipient: entry.agent_email,
        kind: "revoked",
        title: "Day off withdrawn",
        body: `Your ${label} on ${dayLabel(entry.day)} was withdrawn: ${note}`
      });
      if (!changed) throw new RosterError(409, "STATE", "This entry changed. Reload and try again.");
      return res.json({ entry: toEntry(await getEntry(db, entry.id), nameOf(actor)) });
    })
  );
  api.put(
    "/api/roster/attendance",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, "FORBIDDEN", "Only a TL or manager can correct attendance.");
      const db = needDb();
      if (!await attendanceFixReady(db)) throw new RosterError(503, "ATTENDANCE_FIX_OFF", "Attendance corrections are not set up yet (the database update has not run).");
      const nowMs = clock();
      const email = norm2(req.body?.agentEmail);
      const day = String(req.body?.day ?? "");
      const mark = req.body?.mark ?? null;
      const agent = actor.members.find((m) => norm2(m.officialEmail) === email);
      if (!agent || !inScope(actor, email)) throw new RosterError(404, "NOT_FOUND", "Agent not found.");
      if (!isDay(day)) throw new RosterError(400, "BAD_REQUEST", "Pick a valid date.");
      if (!isStaffCorrectionDay(day, actor.role, nowMs)) throw new RosterError(409, "WINDOW", `Attendance can be corrected for past days from ${dayLabel(ATTENDANCE_FROM)} only.`);
      if (mark !== null && !isAttendanceMark(mark)) throw new RosterError(400, "BAD_MARK", "The mark is P, HD, A or UPL.");
      const reason = clean2(req.body?.reason, 300, "The reason");
      if (!reason) throw new RosterError(400, "NOTE_REQUIRED", "Say why you are correcting this day.");
      const off = await db.query(`SELECT kind FROM roster_entry WHERE agent_email = $1::text AND day = $2::date AND status IN ('pending','approved')`, [email, day]);
      if (off.length) throw new RosterError(409, "DAY_OFF", `${agent.name} has ${kindWithArticle(off[0].kind)} that day. Withdraw it first to give the day a mark.`);
      const text2 = mark ? `${actor.name} marked ${dayLabel(day)} as ${mark} on your attendance: ${reason}` : `${actor.name} set ${dayLabel(day)} back to the mark from your staffed time: ${reason}`;
      await db.batch([
        mark ? {
          text: `INSERT INTO roster_attendance_override (agent_email, day, mark, reason, team_key, set_by) VALUES ($1::text, $2::date, $3::text, $4::text, $5::text, $6::text)
                     ON CONFLICT (agent_email, day) DO UPDATE SET mark = EXCLUDED.mark, reason = EXCLUDED.reason, team_key = EXCLUDED.team_key, set_by = EXCLUDED.set_by, set_at = now()`,
          params: [email, day, mark, reason, teamKeyOf(agent), actor.login]
        } : { text: `DELETE FROM roster_attendance_override WHERE agent_email = $1::text AND day = $2::date`, params: [email, day] },
        {
          text: `INSERT INTO roster_audit (actor, actor_role, action, agent_email, team_key, day, detail, note) VALUES ($1::text, $2::text, 'attendance_set', $3::text, $4::text, $5::date, $6::jsonb, $7::text)`,
          params: [actor.login, actor.role, email, teamKeyOf(agent), day, JSON.stringify({ mark }), reason]
        },
        { text: `INSERT INTO app_notification (recipient, kind, title, body) VALUES ($1::text, 'attendance', 'Attendance corrected', $2::text)`, params: [email, text2] }
      ]);
      const marks = (await attendanceFor(db, [agent], day, day)).marks;
      return res.json({ day, mark: marks.find((m) => m.day === day) ?? null });
    })
  );
  api.post(
    "/api/roster/attendance/query",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (actor.role !== "agent" || !actor.agent) throw new RosterError(403, "FORBIDDEN", "Only an agent can ask about their own day.");
      const db = needDb();
      const day = String(req.body?.day ?? "");
      const today = istDay(clock());
      if (!isDay(day) || day < ATTENDANCE_FROM || day >= today) throw new RosterError(409, "WINDOW", `You can ask about past days from ${dayLabel(ATTENDANCE_FROM)}.`);
      const note = clean2(req.body?.note, 300, "The note");
      if (!note) throw new RosterError(400, "NOTE_REQUIRED", "Say what is wrong with the day.");
      const email = norm2(actor.agent.officialEmail);
      const asked = await db.query(`SELECT 1 FROM roster_audit WHERE action = 'attendance_query' AND agent_email = $1::text AND day = $2::date LIMIT 1`, [email, day]);
      if (asked.length) throw new RosterError(409, "ALREADY_ASKED", `You have already asked your TL about ${dayLabel(day)}.`);
      const mark = (await attendanceFor(db, [actor.agent], day, day)).marks.find((m) => m.day === day);
      const key = teamKeyOf(actor.agent);
      const now = mark ? `${mark.mark}${mark.staffed ? `, staffed ${durationText(mark.staffed)}` : ""}` : "a day off";
      await db.batch([
        {
          text: `INSERT INTO app_notification (recipient, kind, title, body) VALUES ($1::text, 'attendance_query', $2::text, $3::text)`,
          params: [key, `${actor.agent.name} asks you to check ${dayLabel(day)}`, `Now ${now}. "${note}" Open the day in the team grid to correct it.`]
        },
        {
          text: `INSERT INTO roster_audit (actor, actor_role, action, agent_email, team_key, day, detail, note) VALUES ($1::text, 'agent', 'attendance_query', $2::text, $3::text, $4::date, $5::jsonb, $6::text)`,
          params: [actor.login, email, key, day, JSON.stringify({ mark: mark?.mark ?? null }), note]
        }
      ]);
      return res.json({ ok: true, message: "Sent to your TL. They can correct the day if it is wrong." });
    })
  );
  api.get(
    "/api/roster/team",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, "FORBIDDEN", "Staff only.");
      const db = needDb();
      const nowMs = clock();
      await expireOverdue(db, nowMs);
      const today = istDay(nowMs);
      const from = isDay(req.query.from) ? String(req.query.from) : weekStart(today);
      let to = isDay(req.query.to) ? String(req.query.to) : lastBookableDay("WO", today);
      const maxTo = addDays(from, 69);
      if (to > maxTo) to = maxTo;
      if (to < from) throw new RosterError(400, "BAD_REQUEST", "to must not be before from.");
      const keys = actor.teamKeys;
      const wantedKey = String(req.query.team ?? "").trim().toLowerCase();
      const key = wantedKey && keys.includes(wantedKey) ? wantedKey : keys[0] || "";
      if (actor.role === "tl" && wantedKey && !keys.includes(wantedKey)) throw new RosterError(403, "FORBIDDEN", "That is not your team.");
      const agents = actor.members.filter((m) => teamKeyOf(m) === key);
      const test = agents.length ? isTestAgent(agents[0]) : false;
      const size = agents.filter((a) => isTestAgent(a) === test).length;
      const name = nameOf(actor);
      const [entryRows, days, limitRow, pendingRow, unread] = await Promise.all([
        db.query(`SELECT ${ENTRY_COLS} FROM roster_entry e WHERE e.team_key = $1 AND e.day BETWEEN $2::date AND $3::date ORDER BY e.day, e.created_at`, [key, weekStart(from), weekEnd(to)]),
        dayInfos(db, actor, key, test, from, to, size, actor.role, nowMs),
        db.query(`SELECT max_inactive FROM roster_limit WHERE team_key = $1 AND day IS NULL`, [key]),
        db.query(`SELECT count(*)::int AS n FROM roster_entry WHERE team_key = $1 AND (status = 'pending' OR (status = 'approved' AND cancel_requested_at IS NOT NULL))`, [key]),
        unreadCount(db, actor.inboxKeys)
      ]);
      const entries = entryRows.map((r) => toEntry(r, name));
      const noWo = [];
      for (let w = weekStart(from); w <= to; w = addDays(w, 7)) {
        if (weekEnd(w) < today || w > lastBookableDay("WO", today)) continue;
        const have = new Set(entries.filter((e) => e.kind === "WO" && (e.status === "pending" || e.status === "approved") && e.day >= w && e.day <= weekEnd(w)).map((e) => norm2(e.agentEmail)));
        noWo.push({ weekStart: w, agents: agents.filter((a) => !have.has(norm2(a.officialEmail))).map((a) => a.name) });
      }
      let feasibility;
      for (let w = weekStart(from); w <= to && !feasibility; w = addDays(w, 7)) {
        const limits = days.filter((d) => d.day >= w && d.day <= addDays(w, 4) && d.day >= today).map((d) => d.limit ?? 0);
        if (limits.length === 5) feasibility = feasibilityWarning(size, limits);
      }
      const att = await attendanceFor(db, agents, from, to);
      const worked = from > ATTENDANCE_FROM ? (await attendanceFor(db, agents, ATTENDANCE_FROM, to)).workedOff : att.workedOff;
      const body = {
        today,
        teamKeys: keys,
        teamSize: size,
        agents: agents.map((a) => ({ email: norm2(a.officialEmail), name: a.name, agentType: a.agentType, location: a.location })),
        entries,
        days,
        allDaysLimit: limitRow[0]?.max_inactive ?? null,
        pending: pendingRow[0]?.n ?? 0,
        noWo,
        feasibility,
        unread,
        attendance: att.marks,
        workedOff: worked,
        // The blocks of the days shown and of the booking window
        allowances: Object.fromEntries(await allowancesFor(db, agents.map((a) => norm2(a.officialEmail)), from < today ? from : today, lastBookableDay("PL", today) > to ? lastBookableDay("PL", today) : to)),
        holidays: holidaysFrom(actor.appConfig, from < today ? from : today)
      };
      return res.json({ ...body, teamKey: key });
    })
  );
  const limitKeys = (actor, team) => {
    const wanted = String(team ?? "").trim().toLowerCase();
    if (actor.role === "tl") {
      if (wanted && !actor.teamKeys.includes(wanted)) throw new RosterError(403, "FORBIDDEN", "That is not your team.");
      return wanted ? [wanted] : actor.teamKeys;
    }
    if (!wanted) throw new RosterError(400, "BAD_REQUEST", "Say which team.");
    if (!actor.teamKeys.includes(wanted)) throw new RosterError(404, "NOT_FOUND", "Team not found.");
    return [wanted];
  };
  api.put(
    "/api/roster/limits",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, "FORBIDDEN", "Only a TL or manager can set limits.");
      const db = needDb();
      const nowMs = clock();
      const keys = limitKeys(actor, req.body?.team);
      const max = Number(req.body?.maxInactive);
      if (!Number.isInteger(max) || max < 0 || max > 200) throw new RosterError(400, "BAD_REQUEST", "The limit must be a whole number from 0 to 200.");
      const day = req.body?.day === null || req.body?.day === void 0 || req.body?.day === "" ? null : String(req.body.day);
      if (day !== null) {
        if (!isDay(day)) throw new RosterError(400, "BAD_REQUEST", "Pick a valid date.");
        if (day < istDay(nowMs)) throw new RosterError(409, "WINDOW", "That day has already passed.");
        if (day > addDays(istDay(nowMs), 120)) throw new RosterError(409, "WINDOW", "That is too far ahead.");
      }
      const note = clean2(req.body?.note, 200, "The note");
      const stmts = [];
      for (const key of keys) {
        stmts.push({
          text: day === null ? `INSERT INTO roster_limit (team_key, day, max_inactive, note, set_by) VALUES ($1::text, NULL, $2::int, $3::text, $4::text)
               ON CONFLICT (team_key) WHERE day IS NULL DO UPDATE SET max_inactive = EXCLUDED.max_inactive, note = EXCLUDED.note, set_by = EXCLUDED.set_by, set_at = now()` : `INSERT INTO roster_limit (team_key, day, max_inactive, note, set_by) VALUES ($1::text, $5::date, $2::int, $3::text, $4::text)
               ON CONFLICT (team_key, day) WHERE day IS NOT NULL DO UPDATE SET max_inactive = EXCLUDED.max_inactive, note = EXCLUDED.note, set_by = EXCLUDED.set_by, set_at = now()`,
          params: day === null ? [key, max, note, actor.login] : [key, max, note, actor.login, day]
        });
        stmts.push({
          text: `INSERT INTO roster_audit (actor, actor_role, action, team_key, day, detail, note) VALUES ($1::text, $2::text, 'limit_set', $3::text, $4::date, jsonb_build_object('maxInactive', $5::int), $6::text)`,
          params: [actor.login, actor.role, key, day, max, note]
        });
      }
      await db.batch(stmts);
      return res.json({ ok: true, teamKeys: keys, day, maxInactive: max });
    })
  );
  api.delete(
    "/api/roster/limits",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, "FORBIDDEN", "Only a TL or manager can change limits.");
      const db = needDb();
      const keys = limitKeys(actor, req.query.team);
      const day = req.query.day ? String(req.query.day) : null;
      if (day !== null && !isDay(day)) throw new RosterError(400, "BAD_REQUEST", "Pick a valid date.");
      const stmts = [];
      for (const key of keys) {
        stmts.push({ text: day === null ? `DELETE FROM roster_limit WHERE team_key = $1::text AND day IS NULL` : `DELETE FROM roster_limit WHERE team_key = $1::text AND day = $2::date`, params: day === null ? [key] : [key, day] });
        stmts.push({ text: `INSERT INTO roster_audit (actor, actor_role, action, team_key, day) VALUES ($1::text, $2::text, 'limit_clear', $3::text, $4::date)`, params: [actor.login, actor.role, key, day] });
      }
      await db.batch(stmts);
      return res.json({ ok: true });
    })
  );
  api.get(
    "/api/roster/approvals",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, "FORBIDDEN", "Staff only.");
      const db = needDb();
      const nowMs = clock();
      await expireOverdue(db, nowMs);
      const keys = actor.teamKeys;
      const rows = keys.length ? await db.query(`SELECT ${ENTRY_COLS} FROM roster_entry e WHERE (e.status = 'pending' OR (e.status = 'approved' AND e.cancel_requested_at IS NOT NULL)) AND e.team_key = ANY($1::text[]) ORDER BY COALESCE(e.cancel_requested_at, e.created_at)`, [keys]) : [];
      const name = nameOf(actor);
      const entries = rows.map((r) => toEntry(r, name));
      const loads = {};
      for (const key of new Set(rows.map((r) => r.team_key))) {
        const mine = rows.filter((r) => r.team_key === key);
        const lo = mine.reduce((m, r) => r.day < m ? r.day : m, mine[0].day);
        const hi = mine.reduce((m, r) => r.day > m ? r.day : m, mine[0].day);
        const test = Boolean(mine[0].is_test);
        const infos = await dayInfos(db, actor, key, test, lo, hi, teamSizeOf(actor, key, test), actor.role, nowMs);
        for (const r of mine) {
          const info = infos.find((i) => i.day === r.day);
          if (info) loads[r.id] = { used: info.used, limit: info.limit };
        }
      }
      return res.json({ entries, loads, count: entries.length, unread: await unreadCount(db, actor.inboxKeys) });
    })
  );
  const auditQuery = async (db, actor, from, to, agent, limit) => {
    const params = [from, to];
    let where = `a.day BETWEEN $1::date AND $2::date OR (a.day IS NULL AND a.at >= $1::date)`;
    where = `(${where})`;
    if (actor.role === "tl") {
      params.push(actor.teamKeys);
      where += ` AND a.team_key = ANY($${params.length}::text[])`;
    }
    if (agent) {
      params.push(agent);
      where += ` AND a.agent_email = $${params.length}::text`;
    }
    params.push(limit);
    return db.query(
      `SELECT a.id, to_char(a.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at, a.actor, a.actor_role, a.action, a.agent_email, a.team_key, a.day::text AS day, a.detail, a.note
       FROM roster_audit a WHERE ${where} ORDER BY a.at DESC, a.id DESC LIMIT $${params.length}::int`,
      params
    );
  };
  api.get(
    "/api/roster/audit",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, "FORBIDDEN", "Staff only.");
      const db = needDb();
      const today = istDay(clock());
      const from = isDay(req.query.from) ? String(req.query.from) : addDays(today, -30);
      const to = isDay(req.query.to) ? String(req.query.to) : addDays(today, 70);
      const agent = norm2(String(req.query.agent ?? ""));
      if (agent && !inScope(actor, agent)) throw new RosterError(404, "NOT_FOUND", "Agent not found.");
      const rows = await auditQuery(db, actor, from, to, agent, 300);
      const name = nameOf(actor);
      return res.json({ items: rows.map((r) => ({ id: Number(r.id), at: r.at, actor: r.actor, actorRole: r.actor_role, action: r.action, agentEmail: r.agent_email, agentName: r.agent_email ? name(r.agent_email) : null, teamKey: r.team_key, day: r.day, detail: r.detail, note: r.note })) });
    })
  );
  api.get(
    "/api/roster/export",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, "FORBIDDEN", "Staff only.");
      const db = needDb();
      const today = istDay(clock());
      const from = isDay(req.query.from) ? String(req.query.from) : weekStart(today);
      const to = isDay(req.query.to) ? String(req.query.to) : lastBookableDay("PL", today);
      const keys = actor.role === "tl" ? actor.teamKeys : actor.teamKeys;
      const rows = keys.length ? await db.query(`SELECT ${ENTRY_COLS} FROM roster_entry e WHERE e.team_key = ANY($1::text[]) AND e.day BETWEEN $2::date AND $3::date AND e.status = 'approved' ORDER BY e.day, e.agent_email`, [keys, from, to]) : [];
      const name = nameOf(actor);
      const csv = toCsv([
        ["Date", "Agent", "Official Email", "Type", "Status", "Source", "Note", "Decided By", "Decision Note"],
        ...rows.map((r) => [r.day, name(r.agent_email), r.agent_email, KIND_LABEL[r.kind] || r.kind, r.status, r.source, r.reason || "", r.decided_by || "", r.decision_note || ""])
      ]);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      return res.send(csv);
    })
  );
  async function shiftsReady(db) {
    const rows = await db.query(`SELECT to_regclass('roster_shift') IS NOT NULL AS ok`);
    return Boolean(rows[0]?.ok);
  }
  const requireShifts = async (db) => {
    if (!await shiftsReady(db)) throw new RosterError(503, "SHIFTS_OFF", "Shift times are not set up yet (the database update has not run).");
  };
  const shiftTeam = (actor, wanted) => {
    const keys = actor.teamKeys;
    const w = String(wanted ?? "").trim().toLowerCase();
    if (w && !keys.includes(w)) throw new RosterError(actor.role === "tl" ? 403 : 404, actor.role === "tl" ? "FORBIDDEN" : "NOT_FOUND", actor.role === "tl" ? "That is not your team." : "Team not found.");
    return w || keys[0] || "";
  };
  const shiftRange = (q, today) => {
    const from = isDay(q.from) ? String(q.from) : weekStart(today);
    const to = isDay(q.to) ? String(q.to) : weekEnd(from);
    if (to < from) throw new RosterError(400, "BAD_REQUEST", "to must not be before from.");
    if (addDays(from, SHIFT_MAX_DAYS - 1) < to) throw new RosterError(400, "BAD_REQUEST", `At most ${SHIFT_MAX_DAYS} days at a time.`);
    return { from, to };
  };
  api.get(
    "/api/roster/shifts",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, "FORBIDDEN", "Staff only.");
      const db = needDb();
      await requireShifts(db);
      const nowMs = clock();
      const today = istDay(nowMs);
      const { from, to } = shiftRange(req.query, today);
      const key = shiftTeam(actor, req.query.team);
      const agents = actor.members.filter((m) => teamKeyOf(m) === key && hasShifts(m.agentType));
      const emails = agents.map((a) => norm2(a.officialEmail));
      const [shiftRows, offRows] = emails.length ? await Promise.all([
        db.query(`SELECT agent_email, day::text AS day, start_time FROM roster_shift WHERE agent_email = ANY($1::text[]) AND day BETWEEN $2::date AND $3::date ORDER BY day, agent_email`, [emails, from, to]),
        db.query(`SELECT agent_email, day::text AS day, kind, status FROM roster_entry WHERE agent_email = ANY($1::text[]) AND status IN ('pending','approved') AND day BETWEEN $2::date AND $3::date`, [emails, from, to])
      ]) : [[], []];
      const body = {
        today,
        from,
        to,
        teamKey: key,
        teamKeys: actor.teamKeys,
        agents: agents.map((a) => ({ email: norm2(a.officialEmail), name: a.name, agentType: a.agentType })).sort((a, b) => a.name.localeCompare(b.name)),
        shifts: shiftRows.map((r) => ({ agentEmail: r.agent_email, day: r.day, start: r.start_time })),
        offs: offRows.map((r) => ({ agentEmail: r.agent_email, day: r.day, kind: r.kind, status: r.status })),
        firstDay: firstChangeableDay(actor.role, nowMs)
      };
      return res.json(body);
    })
  );
  api.put(
    "/api/roster/shifts",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, "FORBIDDEN", "Only a TL or manager can set shift times.");
      const db = needDb();
      await requireShifts(db);
      const nowMs = clock();
      const items = Array.isArray(req.body?.items) ? req.body.items : null;
      if (!items || items.length === 0) throw new RosterError(400, "BAD_REQUEST", "Nothing to save.");
      if (items.length > 1e3) throw new RosterError(400, "BAD_REQUEST", "At most 1000 days at a time.");
      const byEmail = new Map(actor.members.map((m) => [norm2(m.officialEmail), m]));
      const clean3 = [];
      const seen = /* @__PURE__ */ new Set();
      for (const it of items) {
        const email = norm2(it?.agentEmail);
        const day = String(it?.day ?? "");
        const start = it?.start === null || it?.start === "" ? null : it?.start;
        const agent = byEmail.get(email);
        if (!agent || !inScope(actor, email)) throw new RosterError(404, "NOT_FOUND", `Agent not found: ${email || "(none)"}.`);
        if (!hasShifts(agent.agentType)) throw new RosterError(400, "NOT_SHIFT_AGENT", `${agent.name} is not a Store or Pre Sales caller, so has no shift times.`);
        if (!isDay(day)) throw new RosterError(400, "BAD_REQUEST", "Each item needs a day (YYYY-MM-DD).");
        if (start !== null && !isShiftTime(start)) throw new RosterError(400, "BAD_SHIFT", "A shift starts at 09:30, 10:00, 10:30, 11:00, 11:30 or 12:00.");
        const k = `${email}|${day}`;
        if (seen.has(k)) throw new RosterError(400, "BAD_REQUEST", `${agent.name}, ${dayLabel(day)} is listed twice.`);
        seen.add(k);
        clean3.push({ email, day, start, agent });
      }
      const emails = [...new Set(clean3.map((c) => c.email))];
      const days = clean3.map((c) => c.day).sort();
      const offRows = await db.query(
        `SELECT agent_email, day::text AS day, kind FROM roster_entry WHERE agent_email = ANY($1::text[]) AND status IN ('pending','approved') AND day BETWEEN $2::date AND $3::date`,
        [emails, days[0], days[days.length - 1]]
      );
      const off = new Map(offRows.map((r) => [`${r.agent_email}|${r.day}`, r.kind]));
      const skipped = [];
      const stmts = [];
      const changed = /* @__PURE__ */ new Map();
      let saved = 0;
      let cleared = 0;
      for (const c of clean3) {
        if (!canChangeDay(c.day, actor.role, nowMs)) {
          skipped.push({ agentEmail: c.email, day: c.day, reason: "This day can no longer be changed." });
          continue;
        }
        const offKind = off.get(`${c.email}|${c.day}`);
        if (c.start !== null && offKind) {
          skipped.push({ agentEmail: c.email, day: c.day, reason: offKind === "PL" ? "On planned leave." : offKind === "OH" ? "Optional holiday." : "Weekly off." });
          continue;
        }
        if (c.start === null) {
          stmts.push({ text: `DELETE FROM roster_shift WHERE agent_email = $1::text AND day = $2::date`, params: [c.email, c.day] });
          cleared++;
        } else {
          stmts.push({
            text: `INSERT INTO roster_shift (agent_email, day, start_time, team_key, is_test, set_by) VALUES ($1::text, $2::date, $3::text, $4::text, $5::boolean, $6::text)
                   ON CONFLICT (agent_email, day) DO UPDATE SET start_time = EXCLUDED.start_time, team_key = EXCLUDED.team_key, set_by = EXCLUDED.set_by, set_at = now()`,
            params: [c.email, c.day, c.start, teamKeyOf(c.agent), isTestAgent(c.agent), actor.login]
          });
          saved++;
        }
        const ch = changed.get(c.email) || { agent: c.agent, days: [] };
        ch.days.push(c.day);
        changed.set(c.email, ch);
      }
      for (const [email, ch] of changed) {
        const ds = ch.days.sort();
        const span = ds[0] === ds[ds.length - 1] ? dayLabel(ds[0]) : `${dayLabel(ds[0])} to ${dayLabel(ds[ds.length - 1])}`;
        stmts.push({
          text: `INSERT INTO app_notification (recipient, kind, title, body) VALUES ($1::text, 'shift', 'Shift times updated', $2::text)`,
          params: [email, `${actor.name} updated your shift times for ${span}. See your Roster tab.`]
        });
        stmts.push({
          text: `INSERT INTO roster_audit (actor, actor_role, action, agent_email, team_key, day, detail) VALUES ($1::text, $2::text, 'shift_set', $3::text, $4::text, $5::date, $6::jsonb)`,
          params: [actor.login, actor.role, email, teamKeyOf(ch.agent), ds[0], JSON.stringify({ days: ds.length, from: ds[0], to: ds[ds.length - 1] })]
        });
      }
      if (stmts.length) await db.batch(stmts);
      const body = { saved, cleared, skipped };
      return res.json(body);
    })
  );
  api.get(
    "/api/roster/export-grid",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, "FORBIDDEN", "Staff only.");
      const db = needDb();
      const today = istDay(clock());
      const { from, to } = shiftRange(req.query, today);
      const wanted = String(req.query.team ?? "").trim().toLowerCase();
      const keys = wanted ? [shiftTeam(actor, wanted)] : actor.teamKeys;
      const agents = actor.members.filter((m) => keys.includes(teamKeyOf(m))).sort((a, b) => a.name.localeCompare(b.name));
      const emails = agents.map((a) => norm2(a.officialEmail));
      const ready = await shiftsReady(db);
      const [offRows, shiftRows] = emails.length ? await Promise.all([
        db.query(`SELECT agent_email, day::text AS day, kind FROM roster_entry WHERE agent_email = ANY($1::text[]) AND status = 'approved' AND day BETWEEN $2::date AND $3::date`, [emails, from, to]),
        ready ? db.query(`SELECT agent_email, day::text AS day, start_time FROM roster_shift WHERE agent_email = ANY($1::text[]) AND day BETWEEN $2::date AND $3::date`, [emails, from, to]) : Promise.resolve([])
      ]) : [[], []];
      const cell2 = /* @__PURE__ */ new Map();
      for (const r of shiftRows) cell2.set(`${r.agent_email}|${r.day}`, shiftLabel(r.start_time));
      for (const m of (await attendanceFor(db, agents, from, to)).marks) cell2.set(`${m.agentEmail}|${m.day}`, m.mark);
      for (const r of offRows) cell2.set(`${r.agent_email}|${r.day}`, r.kind);
      const dates = [];
      for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
      const csv = toCsv([
        ["Name", ...dates.map((d) => `${dayLabel(d)} ${d.slice(0, 4)}`)],
        ...agents.map((a) => [a.name, ...dates.map((d) => cell2.get(`${norm2(a.officialEmail)}|${d}`) || "")])
      ]);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      return res.send(csv);
    })
  );
  const SWAP_COLS = `s.id::text AS id, s.requester_email, s.partner_email, s.requester_entry::text AS requester_entry, s.partner_entry::text AS partner_entry,
    s.requester_day::text AS requester_day, s.partner_day::text AS partner_day, s.team_key, s.is_test, s.status, s.note, s.decision_note, s.fail_reason,
    to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at, to_char(s.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS expires_at`;
  const toSwap = (row, name) => ({
    id: row.id,
    requesterEmail: row.requester_email,
    requesterName: name(row.requester_email),
    partnerEmail: row.partner_email,
    partnerName: name(row.partner_email),
    requesterDay: row.requester_day,
    partnerDay: row.partner_day,
    requesterEntryId: row.requester_entry,
    partnerEntryId: row.partner_entry,
    status: row.status,
    note: row.note,
    decisionNote: row.decision_note,
    failReason: row.fail_reason,
    createdAt: row.created_at,
    expiresAt: row.expires_at
  });
  async function getSwap(db, id) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const rows = await db.query(`SELECT ${SWAP_COLS} FROM roster_swap s WHERE s.id = $1::uuid`, [id]);
    return rows[0] ?? null;
  }
  const isOpenSwap = (status) => status === "awaiting_partner" || status === "awaiting_tl";
  const iso2 = (ms) => new Date(ms).toISOString();
  const myEmail = (actor) => norm2(actor.agent?.officialEmail);
  const lockDays = (team, a, b) => [a, b].sort().map((d) => ({ text: `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, params: [`roster:teamday:${team}:${d}`] }));
  const swapInScope = (actor, s) => actor.role === "agent" ? myEmail(actor) === s.requester_email || myEmail(actor) === s.partner_email : inScope(actor, s.requester_email, s.team_key);
  async function notifyBoth(db, swapId, kind, title, body) {
    await db.batch([
      { text: `INSERT INTO app_notification (recipient, kind, title, body) SELECT requester_email, $2::text, $3::text, $4::text FROM roster_swap WHERE id = $1::uuid`, params: [swapId, kind, title, body] },
      { text: `INSERT INTO app_notification (recipient, kind, title, body) SELECT partner_email, $2::text, $3::text, $4::text FROM roster_swap WHERE id = $1::uuid`, params: [swapId, kind, title, body] }
    ]);
  }
  async function totpReady(db) {
    if (!totpConfigured()) return false;
    const rows = await db.query(`SELECT to_regclass('roster_totp') IS NOT NULL AS ok`);
    return Boolean(rows[0]?.ok);
  }
  async function enrolledAmong(db, emails) {
    if (!emails.length) return /* @__PURE__ */ new Set();
    const rows = await db.query(`SELECT agent_email FROM roster_totp WHERE agent_email = ANY($1::text[]) AND confirmed_at IS NOT NULL`, [emails]);
    return new Set(rows.map((r) => r.agent_email));
  }
  async function useCode(db, email, code, nowMs, whose, confirming = false) {
    const row = (await db.query(`SELECT secret_enc, confirmed_at FROM roster_totp WHERE agent_email = $1::text`, [email]))[0];
    if (!row || !confirming && !row.confirmed_at) throw new RosterError(409, "NO_CODE", `${whose} not set up Google Authenticator yet.`);
    const secret = decryptSecret(row.secret_enc, email);
    if (!secret) throw new RosterError(409, "NO_CODE", "The saved code can no longer be read. Ask your TL to reset it, then set it up again.");
    const attempt = await db.query(
      `UPDATE roster_totp SET failed_count = CASE WHEN failed_count + 1 >= $2::int THEN 0 ELSE failed_count + 1 END,
              locked_until = CASE WHEN failed_count + 1 >= $2::int THEN $3::timestamptz ELSE NULL END, updated_at = now()
       WHERE agent_email = $1::text AND (locked_until IS NULL OR locked_until <= $4::timestamptz) RETURNING agent_email`,
      [email, TOTP_MAX_FAILURES, iso2(nowMs + TOTP_LOCK_MINUTES * 6e4), iso2(nowMs)]
    );
    if (!attempt.length) throw new RosterError(429, "CODE_LOCKED", `Too many wrong codes. Try again in ${TOTP_LOCK_MINUTES} minutes.`);
    const step = matchTotp(secret, code, nowMs);
    if (step === null) throw new RosterError(400, "BAD_CODE", "That code is not right. Use the 6 digits showing in Google Authenticator now.");
    const used = await db.query(
      `UPDATE roster_totp SET last_step = $2::bigint, failed_count = 0, locked_until = NULL, confirmed_at = COALESCE(confirmed_at, now()), updated_at = now()
       WHERE agent_email = $1::text AND last_step < $2::bigint RETURNING agent_email`,
      [email, step]
    );
    if (!used.length) throw new RosterError(409, "CODE_USED", "That code was already used. Wait for the next one.");
  }
  const requireTotp = async (db) => {
    if (!await totpReady(db)) throw new RosterError(404, "TOTP_OFF", "Authenticator codes are not switched on.");
  };
  api.get(
    "/api/roster/totp",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      if (!await totpReady(db)) return res.json({ available: false });
      if (actor.role === "agent") {
        const me = myEmail(actor);
        return res.json({ available: true, enrolled: (await enrolledAmong(db, [me])).has(me) });
      }
      const have = await enrolledAmong(db, actor.members.map((m) => norm2(m.officialEmail)));
      const agents = actor.members.filter((m) => have.has(norm2(m.officialEmail))).map((m) => ({ email: norm2(m.officialEmail), name: m.name }));
      return res.json({ available: true, agents });
    })
  );
  api.post(
    "/api/roster/totp/setup",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (actor.role !== "agent" || !actor.agent) throw new RosterError(403, "FORBIDDEN", "Only an agent can set up their own code.");
      const db = needDb();
      await requireTotp(db);
      const me = myEmail(actor);
      const secret = newTotpSecret();
      const rows = await db.query(
        `INSERT INTO roster_totp (agent_email, secret_enc) VALUES ($1::text, $2::text)
         ON CONFLICT (agent_email) DO UPDATE SET secret_enc = EXCLUDED.secret_enc, last_step = 0, updated_at = now() WHERE roster_totp.confirmed_at IS NULL
         RETURNING agent_email`,
        [me, encryptSecret(secret, me)]
      );
      if (!rows.length) throw new RosterError(409, "ALREADY_SET_UP", "Your code is already set up. If you changed phones, ask your TL to reset it.");
      res.setHeader("Cache-Control", "no-store");
      return res.json({ secret, url: otpauthUrl(secret, actor.agent.name) });
    })
  );
  api.post(
    "/api/roster/totp/confirm",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (actor.role !== "agent" || !actor.agent) throw new RosterError(403, "FORBIDDEN", "Only an agent can set up their own code.");
      const db = needDb();
      await requireTotp(db);
      const me = myEmail(actor);
      await useCode(db, me, String(req.body?.code ?? "").replace(/\s/g, ""), clock(), "You have", true);
      await db.query(`INSERT INTO roster_audit (actor, actor_role, action, agent_email, team_key) VALUES ($1::text, 'agent', 'totp_setup', $2::text, $3::text)`, [actor.login, me, teamKeyOf(actor.agent)]);
      return res.json({ ok: true });
    })
  );
  api.post(
    "/api/roster/totp/reset",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, "FORBIDDEN", "Only a TL or manager can reset a code.");
      const db = needDb();
      await requireTotp(db);
      const wanted = norm2(String(req.body?.agentEmail ?? ""));
      const agent = actor.members.find((m) => norm2(m.officialEmail) === wanted);
      if (!agent) throw new RosterError(404, "NOT_FOUND", "Agent not found.");
      const key = teamKeyOf(agent);
      await db.batch([
        { text: `DELETE FROM roster_totp WHERE agent_email = $1::text`, params: [wanted] },
        { text: `INSERT INTO roster_audit (actor, actor_role, action, agent_email, team_key) VALUES ($1::text, $2::text, 'totp_reset', $3::text, $4::text)`, params: [actor.login, actor.role, wanted, key] },
        { text: `INSERT INTO app_notification (recipient, kind, title, body) VALUES ($1::text, 'totp_reset', 'Your swap code was reset', $2::text)`, params: [wanted, `${actor.name} reset it. Open Roster to set it up again.`] }
      ]);
      return res.json({ ok: true });
    })
  );
  function tradeStmts(swapId, actor, note) {
    const entryCols = `agent_email, day, kind, status, needs_approval, team_key, agent_type, location, source, swap_id, created_by, request_id, is_test, decided_by, decided_at`;
    const create = (who, day, suffix) => ({
      text: `INSERT INTO roster_entry (${entryCols})
             SELECT s.${who}_email, s.${day}, 'WO', 'approved', false, s.team_key, s.agent_type, s.location, 'swap', s.id, $2::text, 'swap-' || s.id::text || '-${suffix}', s.is_test, $2::text, now()
             FROM roster_swap s WHERE s.id = $1::uuid AND s.status = 'applied' AND s.updated_at = now()`,
      params: [swapId, actor.login]
    });
    return [
      {
        text: `UPDATE roster_entry SET status = 'cancelled', swap_id = $1::uuid, decided_by = $2::text, decided_at = now(), decision_note = 'Swapped', updated_at = now()
               WHERE id IN (SELECT requester_entry FROM roster_swap WHERE id = $1::uuid AND status = 'applied' AND updated_at = now()
                            UNION SELECT partner_entry FROM roster_swap WHERE id = $1::uuid AND status = 'applied' AND updated_at = now())`,
        params: [swapId, actor.login]
      },
      create("requester", "partner_day", "r"),
      create("partner", "requester_day", "p"),
      {
        text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail, note)
               SELECT $2::text, $3::text, 'swap_apply', requester_entry, requester_email, team_key, requester_day,
                      jsonb_build_object('swapId', id::text, 'partner', partner_email, 'partnerDay', partner_day::text), $4::text
               FROM roster_swap WHERE id = $1::uuid AND status = 'applied' AND updated_at = now()`,
        params: [swapId, actor.login, actor.role, note]
      }
    ];
  }
  function colleaguesFor(actor) {
    const me = actor.agent;
    const seen = /* @__PURE__ */ new Set();
    return actor.everyone.filter((a) => {
      const email = norm2(a.officialEmail);
      if (!email || email === myEmail(actor) || seen.has(email)) return false;
      seen.add(email);
      return swapEligible(me, a) && isTestAgent(a) === isTestAgent(me);
    }).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }
  function myWoOrRefuse(actor, mine) {
    if (!mine || norm2(mine.agent_email) !== myEmail(actor)) throw new RosterError(404, "NOT_FOUND", "Your weekly off was not found.");
  }
  function readPartner(actor, mine, body) {
    const partnerEmail = norm2(String(body.partnerEmail ?? ""));
    const partnerDay = String(body.partnerDay ?? "").trim();
    const partner = colleaguesFor(actor).find((a) => norm2(a.officialEmail) === partnerEmail);
    if (!partner) throw new RosterError(409, "NOT_ELIGIBLE", "You can only swap with an agent of the same caller type, location and team leader.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(partnerDay) || Number.isNaN(Date.parse(`${partnerDay}T00:00:00Z`))) {
      throw new RosterError(400, "BAD_REQUEST", "Enter the day of your colleague's weekly off. Your TL can tell you.");
    }
    if (partnerDay === mine.day) throw new RosterError(409, "NOT_ELIGIBLE", "Pick a weekly off on a different day.");
    if (!sameWeek(mine.day, partnerDay)) throw new RosterError(409, "NOT_ELIGIBLE", "Both weekly offs must be in the same week.");
    return { partnerEmail, partnerDay, partner };
  }
  async function partnerWoOn(db, mine, partnerEmail, partnerDay) {
    const rows = await db.query(
      `SELECT ${ENTRY_COLS} FROM roster_entry e
       WHERE e.agent_email = $1::text AND e.day = $2::date AND e.kind = 'WO' AND e.status = 'approved' AND e.team_key = $3::text
       LIMIT 1`,
      [partnerEmail, partnerDay, mine.team_key]
    );
    return rows[0] ?? null;
  }
  const noMatch = (partnerName, partnerDay) => new RosterError(409, "NO_MATCH", `${partnerName} has no confirmed weekly off on ${dayLabel(partnerDay)} that can be swapped. Check the day with your TL.`);
  function checkSwapPair(actor, mine, theirs, nowMs) {
    if (!mine || norm2(mine.agent_email) !== myEmail(actor)) throw new RosterError(404, "NOT_FOUND", "Your weekly off was not found.");
    if (!theirs || theirs.agent_email === mine.agent_email) throw new RosterError(404, "NOT_FOUND", "That colleague's weekly off was not found.");
    for (const e of [mine, theirs]) {
      if (e.kind !== "WO" || e.status !== "approved") throw new RosterError(409, "NOT_ALLOWED", "Only confirmed weekly offs can be swapped.");
      if (e.cancel_requested) throw new RosterError(409, "NOT_ALLOWED", "A cancellation is waiting for the TL on one of these days, so it cannot be swapped.");
      if (!canChangeDay(e.day, "agent", nowMs)) throw new RosterError(409, "CUTOFF", `Changes for ${dayLabel(e.day)} have closed. Ask your TL.`);
    }
    const partner = actor.everyone.find((a) => norm2(a.officialEmail) === theirs.agent_email);
    if (!partner || !swapEligible(actor.agent, partner) || mine.team_key !== theirs.team_key || Boolean(mine.is_test) !== Boolean(theirs.is_test)) {
      throw new RosterError(409, "NOT_ELIGIBLE", "You can only swap with an agent of the same caller type, location and team leader.");
    }
    if (!sameWeek(mine.day, theirs.day)) throw new RosterError(409, "NOT_ELIGIBLE", "Both weekly offs must be in the same week.");
    if (mine.day === theirs.day) throw new RosterError(409, "NOT_ELIGIBLE", "Pick a weekly off on a different day.");
    return partner;
  }
  async function checkSwapAllowance(db, actor, nowMs, counted) {
    const ws = istMidnightMs(weekStart(istDay(nowMs)));
    const [open, recent] = await Promise.all([
      db.query(`SELECT count(*)::int AS n FROM roster_swap WHERE requester_email = $1::text AND status IN ('awaiting_partner','awaiting_tl')`, [myEmail(actor)]),
      db.query(`SELECT count(*)::int AS n FROM roster_audit WHERE actor = $1::text AND action = $3::text AND at >= $2::timestamptz`, [actor.login, iso2(ws), counted])
    ]);
    if ((open[0]?.n ?? 0) >= 1) throw new RosterError(409, "SWAP_OPEN", "You already have a swap request waiting. Cancel it or wait for the answer.");
    if ((recent[0]?.n ?? 0) >= ROSTER_SWAP.maxRequestsPerWeek) {
      throw new RosterError(409, "CHURN_LIMIT", `You have ${counted === "swap_apply" ? "made" : "sent"} ${ROSTER_SWAP.maxRequestsPerWeek} swap${counted === "swap_apply" ? "s" : " requests"} this week. Ask your TL.`);
    }
  }
  api.get(
    "/api/roster/swap-candidates",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (actor.role !== "agent" || !actor.agent) throw new RosterError(403, "FORBIDDEN", "Only an agent can ask for a swap.");
      const db = needDb();
      const nowMs = clock();
      const mine = await getEntry(db, String(req.query.entryId ?? ""));
      if (!mine || norm2(mine.agent_email) !== myEmail(actor)) throw new RosterError(404, "NOT_FOUND", "Entry not found.");
      if (mine.kind !== "WO" || mine.status !== "approved") throw new RosterError(409, "NOT_ALLOWED", "Only a confirmed weekly off can be swapped.");
      if (!canChangeDay(mine.day, "agent", nowMs)) throw new RosterError(409, "CUTOFF", `Changes for ${dayLabel(mine.day)} have closed. Ask your TL.`);
      const colleagues = colleaguesFor(actor).map((a) => ({ agentEmail: norm2(a.officialEmail), agentName: a.name }));
      return res.json({ myDay: mine.day, colleagues });
    })
  );
  api.get(
    "/api/roster/swaps",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      await expireOverdue(db, clock());
      const name = nameOf(actor);
      let rows;
      if (actor.role === "agent") {
        rows = await db.query(
          `SELECT ${SWAP_COLS} FROM roster_swap s WHERE s.requester_email = $1::text OR s.partner_email = $1::text
           ORDER BY (s.status IN ('awaiting_partner','awaiting_tl')) DESC, s.created_at DESC LIMIT 20`,
          [myEmail(actor)]
        );
      } else {
        rows = actor.teamKeys.length ? await db.query(
          `SELECT ${SWAP_COLS} FROM roster_swap s WHERE s.team_key = ANY($1::text[])
               ORDER BY (s.status = 'awaiting_tl') DESC, (s.status = 'awaiting_partner') DESC, s.created_at DESC LIMIT 40`,
          [actor.teamKeys]
        ) : [];
      }
      const items = rows.map((r) => toSwap(r, name));
      const count = actor.role === "agent" ? items.filter((s) => s.status === "awaiting_partner" && s.partnerEmail === myEmail(actor)).length : items.filter((s) => s.status === "awaiting_tl").length;
      return res.json({ items, count });
    })
  );
  api.post(
    "/api/roster/swaps",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (actor.role !== "agent" || !actor.agent) throw new RosterError(403, "FORBIDDEN", "Only an agent can ask for a swap.");
      const db = needDb();
      const nowMs = clock();
      const body = req.body || {};
      const requestId = String(body.requestId ?? "");
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(requestId)) throw new RosterError(400, "BAD_REQUEST", "requestId is required (8 to 64 letters, digits, - or _).");
      const note = clean2(body.note, 300, "The note");
      if (await totpReady(db)) throw new RosterError(409, "USE_CODE", "Swaps are now confirmed with your colleague's authenticator code. Use WO Swap.");
      const mine = await getEntry(db, String(body.myEntryId ?? ""));
      myWoOrRefuse(actor, mine);
      const typed = readPartner(actor, mine, body);
      await checkSwapAllowance(db, actor, nowMs, "swap_request");
      const theirs = await partnerWoOn(db, mine, typed.partnerEmail, typed.partnerDay);
      if (!theirs) {
        await db.query(
          `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail)
           VALUES ($1::text, 'agent', 'swap_request', $2::uuid, $3::text, $4::text, $5::date, jsonb_build_object('noMatch', true, 'partner', $6::text, 'partnerDay', $7::text))`,
          [actor.login, mine.id, myEmail(actor), mine.team_key, mine.day, typed.partnerEmail, typed.partnerDay]
        );
        throw noMatch(typed.partner.name, typed.partnerDay);
      }
      const partner = checkSwapPair(actor, mine, theirs, nowMs);
      const expires = swapExpiryMs(mine.day, theirs.day, nowMs);
      const requesterName = actor.agent.name;
      const results = await db.batch([
        ...lockDays(mine.team_key, mine.day, theirs.day),
        {
          text: `INSERT INTO roster_swap (requester_email, partner_email, requester_entry, partner_entry, requester_day, partner_day, team_key, agent_type, location, is_test,
                                         status, note, expires_at, created_by, request_id)
                 SELECT $1::text, $2::text, $3::uuid, $4::uuid, $5::date, $6::date, $7::text, $8::text, $9::text, $10::boolean, 'awaiting_partner', $11::text, $12::timestamptz, $13::text, $14::text
                 WHERE (SELECT count(*) FROM roster_entry WHERE id = $3::uuid AND agent_email = $1::text AND kind = 'WO' AND status = 'approved' AND cancel_requested_at IS NULL AND day = $5::date) = 1
                   AND (SELECT count(*) FROM roster_entry WHERE id = $4::uuid AND agent_email = $2::text AND kind = 'WO' AND status = 'approved' AND cancel_requested_at IS NULL AND day = $6::date) = 1
                   AND NOT EXISTS (SELECT 1 FROM roster_swap s WHERE s.status IN ('awaiting_partner','awaiting_tl')
                                   AND (s.requester_entry IN ($3::uuid, $4::uuid) OR s.partner_entry IN ($3::uuid, $4::uuid)))
                   AND NOT EXISTS (SELECT 1 FROM roster_entry WHERE agent_email = $1::text AND day = $6::date AND status IN ('pending','approved') AND id <> $3::uuid)
                   AND NOT EXISTS (SELECT 1 FROM roster_entry WHERE agent_email = $2::text AND day = $5::date AND status IN ('pending','approved') AND id <> $4::uuid)
                 ON CONFLICT DO NOTHING
                 RETURNING id::text AS id`,
          params: [myEmail(actor), theirs.agent_email, mine.id, theirs.id, mine.day, theirs.day, mine.team_key, partner.agentType, partner.location, Boolean(mine.is_test), note, iso2(expires), actor.login, requestId]
        },
        {
          text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail, note)
                 SELECT $2::text, 'agent', 'swap_request', requester_entry, requester_email, team_key, requester_day,
                        jsonb_build_object('swapId', id::text, 'partner', partner_email, 'partnerDay', partner_day::text), $3::text
                 FROM roster_swap WHERE request_id = $1::text AND created_at = now()`,
          params: [requestId, actor.login, note]
        },
        {
          text: `INSERT INTO app_notification (recipient, kind, title, body)
                 SELECT partner_email, 'swap_request', $2::text, $3::text FROM roster_swap WHERE request_id = $1::text AND created_at = now()`,
          params: [requestId, `${requesterName} wants to swap weekly offs`, `They give up ${dayLabel(mine.day)} and would take your ${dayLabel(theirs.day)}. Open Roster to accept or decline.`]
        }
      ]);
      const inserted = results[2][0];
      const name = nameOf(actor);
      const row = (await db.query(`SELECT ${SWAP_COLS} FROM roster_swap s WHERE s.request_id = $1::text`, [requestId]))[0];
      if (inserted && row) return res.json({ swap: toSwap(row, name) });
      if (row) {
        if (row.requester_email === myEmail(actor)) return res.json({ swap: toSwap(row, name), replayed: true });
        throw new RosterError(409, "REQUEST_REUSED", "That request id was already used.");
      }
      throw new RosterError(409, "SWAP_STALE", "One of the weekly offs changed or is already in another swap. Reload and try again.");
    })
  );
  api.get(
    "/api/roster/swap-options",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (actor.role !== "agent" || !actor.agent) throw new RosterError(403, "FORBIDDEN", "Only an agent can ask for a swap.");
      const db = needDb();
      await requireTotp(db);
      const nowMs = clock();
      await expireOverdue(db, nowMs);
      const mineRows = await db.query(
        `SELECT ${ENTRY_COLS} FROM roster_entry e
         WHERE e.agent_email = $1::text AND e.kind = 'WO' AND e.status = 'approved' AND e.cancel_requested_at IS NULL AND e.day >= $2::date
           AND NOT EXISTS (SELECT 1 FROM roster_swap s WHERE s.status IN ('awaiting_partner','awaiting_tl') AND (s.requester_entry = e.id OR s.partner_entry = e.id))
         ORDER BY e.day`,
        [myEmail(actor), istDay(nowMs)]
      );
      const mine = mineRows.filter((m) => canChangeDay(m.day, "agent", nowMs)).map((m) => ({ entryId: m.id, day: m.day }));
      const people = colleaguesFor(actor);
      const ready = await enrolledAmong(db, people.map((a) => norm2(a.officialEmail)));
      const colleagues = people.map((a) => ({ agentEmail: norm2(a.officialEmail), agentName: a.name, ready: ready.has(norm2(a.officialEmail)) }));
      const out = { mine, colleagues };
      return res.json(out);
    })
  );
  api.post(
    "/api/roster/swaps/with-code",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (actor.role !== "agent" || !actor.agent) throw new RosterError(403, "FORBIDDEN", "Only an agent can ask for a swap.");
      const db = needDb();
      await requireTotp(db);
      const nowMs = clock();
      await expireOverdue(db, nowMs);
      const body = req.body || {};
      const requestId = String(body.requestId ?? "");
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(requestId)) throw new RosterError(400, "BAD_REQUEST", "requestId is required (8 to 64 letters, digits, - or _).");
      const code = String(body.code ?? "").replace(/\s/g, "");
      if (!/^\d{6}$/.test(code)) throw new RosterError(400, "BAD_CODE", "Enter the 6-digit code.");
      const name = nameOf(actor);
      const byRequest = async () => (await db.query(`SELECT ${SWAP_COLS} FROM roster_swap s WHERE s.request_id = $1::text`, [requestId]))[0];
      const before = await byRequest();
      if (before) {
        if (before.requester_email === myEmail(actor)) return res.json({ swap: toSwap(before, name), replayed: true });
        throw new RosterError(409, "REQUEST_REUSED", "That request id was already used.");
      }
      const mine = await getEntry(db, String(body.myEntryId ?? ""));
      myWoOrRefuse(actor, mine);
      const typed = readPartner(actor, mine, body);
      await checkSwapAllowance(db, actor, nowMs, "swap_request");
      await useCode(db, typed.partnerEmail, code, nowMs, `${typed.partner.name} has`);
      const theirs = await partnerWoOn(db, mine, typed.partnerEmail, typed.partnerDay);
      if (!theirs) throw noMatch(typed.partner.name, typed.partnerDay);
      const partner = checkSwapPair(actor, mine, theirs, nowMs);
      const swapId = crypto4.randomUUID();
      const locks = lockDays(mine.team_key, mine.day, theirs.day);
      const tell = (column, kind, title, text2) => ({
        text: `INSERT INTO app_notification (recipient, kind, title, body) SELECT ${column}, $2::text, $3::text, $4::text FROM roster_swap WHERE id = $1::uuid AND status = 'awaiting_tl' AND created_at = now()`,
        params: [swapId, kind, title, text2]
      });
      const waiting = [
        {
          text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail)
                 SELECT $2::text, 'agent', 'swap_request', requester_entry, requester_email, team_key, requester_day,
                        jsonb_build_object('swapId', id::text, 'partner', partner_email, 'partnerDay', partner_day::text, 'byCode', true)
                 FROM roster_swap WHERE id = $1::uuid AND status = 'awaiting_tl' AND created_at = now()`,
          params: [swapId, actor.login]
        },
        tell("team_key", "swap_approval_needed", `${actor.agent.name} and ${partner.name} want to swap weekly offs`, `${dayLabel(mine.day)} and ${dayLabel(theirs.day)}. Needs approval: weekly off swap, agreed with ${partner.name}'s code. Open Roster to approve.`),
        tell("requester_email", "swap_accepted", "Swap waiting for your TL", `Your weekly off stays on ${dayLabel(mine.day)} until your TL approves.`),
        tell("partner_email", "swap_accepted", `${actor.agent.name} asked to swap weekly offs with you`, `Your code was used. Your weekly off stays on ${dayLabel(theirs.day)} until your TL approves. If you did not agree, tell your TL.`)
      ];
      const results = await db.batch([
        ...locks,
        {
          text: `INSERT INTO roster_swap (id, requester_email, partner_email, requester_entry, partner_entry, requester_day, partner_day, team_key, agent_type, location, is_test,
                                         status, partner_confirmed_at, decided_by, decided_at, decision_note, expires_at, created_by, request_id)
                 SELECT $14::uuid, $1::text, $2::text, $3::uuid, $4::uuid, $5::date, $6::date, $7::text, $8::text, $9::text, $10::boolean,
                        'awaiting_tl', now(), NULL, NULL, NULL, $11::timestamptz, $12::text, $13::text
                 WHERE (SELECT count(*) FROM roster_entry WHERE id = $3::uuid AND agent_email = $1::text AND kind = 'WO' AND status = 'approved' AND cancel_requested_at IS NULL AND day = $5::date) = 1
                   AND (SELECT count(*) FROM roster_entry WHERE id = $4::uuid AND agent_email = $2::text AND kind = 'WO' AND status = 'approved' AND cancel_requested_at IS NULL AND day = $6::date) = 1
                   AND NOT EXISTS (SELECT 1 FROM roster_swap s WHERE s.status IN ('awaiting_partner','awaiting_tl')
                                   AND (s.requester_entry IN ($3::uuid, $4::uuid) OR s.partner_entry IN ($3::uuid, $4::uuid)))
                   AND NOT EXISTS (SELECT 1 FROM roster_entry WHERE agent_email = $1::text AND day = $6::date AND status IN ('pending','approved') AND id <> $3::uuid)
                   AND NOT EXISTS (SELECT 1 FROM roster_entry WHERE agent_email = $2::text AND day = $5::date AND status IN ('pending','approved') AND id <> $4::uuid)
                 ON CONFLICT DO NOTHING
                 RETURNING id::text AS id`,
          params: [myEmail(actor), theirs.agent_email, mine.id, theirs.id, mine.day, theirs.day, mine.team_key, partner.agentType, partner.location, Boolean(mine.is_test), iso2(swapExpiryMs(mine.day, theirs.day, nowMs)), actor.login, requestId, swapId]
        },
        ...waiting
      ]);
      if (!results[locks.length][0]) throw new RosterError(409, "SWAP_STALE", "One of the weekly offs changed or is already in another swap. Reload and try again.");
      return res.json({ swap: toSwap(await getSwap(db, swapId), name) });
    })
  );
  async function loadSwapFor(db, actor, id) {
    const s = await getSwap(db, id);
    if (!s || !swapInScope(actor, s)) throw new RosterError(404, "NOT_FOUND", "Swap not found.");
    return s;
  }
  api.post(
    "/api/roster/swaps/:id/accept",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      const nowMs = clock();
      const s = await loadSwapFor(db, actor, String(req.params.id));
      if (actor.role !== "agent" || s.partner_email !== myEmail(actor)) throw new RosterError(403, "FORBIDDEN", "Only the colleague who was asked can accept.");
      if (s.status !== "awaiting_partner") throw new RosterError(409, "STATE", "This swap is no longer waiting for you.");
      if (Date.parse(s.expires_at) <= nowMs) throw new RosterError(409, "EXPIRED", "This swap request has expired.");
      const name = nameOf(actor);
      const results = await db.batch([
        {
          text: `UPDATE roster_swap SET status = 'awaiting_tl', partner_confirmed_at = now(), updated_at = now()
                 WHERE id = $1::uuid AND status = 'awaiting_partner' AND partner_email = $2::text AND expires_at > $3::timestamptz RETURNING id::text AS id`,
          params: [s.id, myEmail(actor), iso2(nowMs)]
        },
        {
          text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail)
                 SELECT $2::text, 'agent', 'swap_accept', partner_entry, partner_email, team_key, partner_day, jsonb_build_object('swapId', id::text)
                 FROM roster_swap WHERE id = $1::uuid AND status = 'awaiting_tl' AND updated_at = now()`,
          params: [s.id, actor.login]
        },
        {
          text: `INSERT INTO app_notification (recipient, kind, title, body)
                 SELECT team_key, 'swap_approval_needed', $2::text, $3::text FROM roster_swap WHERE id = $1::uuid AND status = 'awaiting_tl' AND updated_at = now()`,
          params: [s.id, `${name(s.requester_email)} and ${name(s.partner_email)} want to swap weekly offs`, `${dayLabel(s.requester_day)} and ${dayLabel(s.partner_day)}. Both agreed. Open Roster to approve.`]
        },
        {
          text: `INSERT INTO app_notification (recipient, kind, title, body)
                 SELECT requester_email, 'swap_accepted', $2::text, $3::text FROM roster_swap WHERE id = $1::uuid AND status = 'awaiting_tl' AND updated_at = now()`,
          params: [s.id, `${name(s.partner_email)} accepted your swap`, "It now waits for your TL to approve."]
        }
      ]);
      if (results[0].length !== 1) throw new RosterError(409, "STATE", "This swap changed. Reload and try again.");
      return res.json({ swap: toSwap(await getSwap(db, s.id), name) });
    })
  );
  async function closeSwap(db, s, actor, to, note, notify) {
    const action = to === "declined" ? "swap_decline" : to === "cancelled" ? "swap_cancel" : "swap_reject";
    const stmts = [
      {
        text: `UPDATE roster_swap SET status = $2::text, decided_by = $3::text, decided_at = now(), decision_note = $4::text, updated_at = now()
               WHERE id = $1::uuid AND status IN ('awaiting_partner','awaiting_tl') RETURNING id::text AS id`,
        params: [s.id, to, actor.login, note]
      },
      {
        text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail, note)
               SELECT $2::text, $3::text, $4::text, requester_entry, requester_email, team_key, requester_day, jsonb_build_object('swapId', id::text), $5::text
               FROM roster_swap WHERE id = $1::uuid AND status = $6::text AND updated_at = now()`,
        params: [s.id, actor.login, actor.role, action, note, to]
      }
    ];
    for (const n of notify) {
      stmts.push({
        text: `INSERT INTO app_notification (recipient, kind, title, body)
               SELECT ${n.to === "requester" ? "requester_email" : "partner_email"}, $2::text, $3::text, $4::text FROM roster_swap WHERE id = $1::uuid AND status = $5::text AND updated_at = now()`,
        params: [s.id, n.kind, n.title, n.body, to]
      });
    }
    const results = await db.batch(stmts);
    return results[0].length === 1;
  }
  api.post(
    "/api/roster/swaps/:id/decline",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      const s = await loadSwapFor(db, actor, String(req.params.id));
      if (actor.role !== "agent" || s.partner_email !== myEmail(actor)) throw new RosterError(403, "FORBIDDEN", "Only the colleague who was asked can decline.");
      if (s.status !== "awaiting_partner") throw new RosterError(409, "STATE", "This swap is no longer waiting for you.");
      const name = nameOf(actor);
      const ok = await closeSwap(db, s, actor, "declined", clean2(req.body?.note, 300, "The note"), [
        { to: "requester", kind: "swap_declined", title: `${name(s.partner_email)} declined your swap`, body: `Your weekly off on ${dayLabel(s.requester_day)} stays as it is.` }
      ]);
      if (!ok) throw new RosterError(409, "STATE", "This swap changed. Reload and try again.");
      return res.json({ swap: toSwap(await getSwap(db, s.id), name) });
    })
  );
  api.post(
    "/api/roster/swaps/:id/cancel",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      const s = await loadSwapFor(db, actor, String(req.params.id));
      if (actor.role !== "agent" || s.requester_email !== myEmail(actor)) throw new RosterError(403, "FORBIDDEN", "Only the agent who asked can cancel the request.");
      if (!isOpenSwap(s.status)) throw new RosterError(409, "STATE", "This swap is already closed.");
      const name = nameOf(actor);
      const ok = await closeSwap(db, s, actor, "cancelled", null, [
        { to: "partner", kind: "swap_cancelled", title: `${name(s.requester_email)} cancelled the swap request`, body: `Your weekly off on ${dayLabel(s.partner_day)} stays as it is.` }
      ]);
      if (!ok) throw new RosterError(409, "STATE", "This swap changed. Reload and try again.");
      return res.json({ swap: toSwap(await getSwap(db, s.id), name) });
    })
  );
  api.post(
    "/api/roster/swaps/:id/decision",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      if (!isStaff(actor)) throw new RosterError(403, "FORBIDDEN", "Only a TL or manager can approve or reject a swap.");
      const db = needDb();
      const nowMs = clock();
      const s = await loadSwapFor(db, actor, String(req.params.id));
      if (s.status !== "awaiting_tl") throw new RosterError(409, "STATE", s.status === "awaiting_partner" ? "The colleague has not accepted yet." : "This swap has already been decided.");
      if (!canChangeDay(s.requester_day, actor.role, nowMs) || !canChangeDay(s.partner_day, actor.role, nowMs)) {
        throw new RosterError(409, "CUTOFF", "One of the days has started, so this swap can no longer be decided.");
      }
      if (Date.parse(s.expires_at) <= nowMs) throw new RosterError(409, "EXPIRED", "This swap request has expired.");
      const decision = String(req.body?.decision ?? "");
      const note = clean2(req.body?.note, 300, "The note");
      const name = nameOf(actor);
      const when = `${dayLabel(s.requester_day)} and ${dayLabel(s.partner_day)}`;
      if (decision === "reject") {
        if (!note) throw new RosterError(400, "NOTE_REQUIRED", "Say why you are rejecting this swap.");
        const ok = await closeSwap(db, s, actor, "rejected", note, [
          { to: "requester", kind: "swap_rejected", title: "Swap not approved", body: `Your swap (${when}) was not approved: ${note}` },
          { to: "partner", kind: "swap_rejected", title: "Swap not approved", body: `The swap (${when}) was not approved: ${note}` }
        ]);
        if (!ok) throw new RosterError(409, "STATE", "This swap has already been decided.");
        return res.json({ swap: toSwap(await getSwap(db, s.id), name) });
      }
      if (decision !== "approve") throw new RosterError(400, "BAD_REQUEST", "decision must be approve or reject.");
      const results = await db.batch([
        ...lockDays(s.team_key, s.requester_day, s.partner_day),
        {
          text: `UPDATE roster_swap s SET status = 'applied', decided_by = $2::text, decided_at = now(), decision_note = $3::text, updated_at = now()
                 WHERE s.id = $1::uuid AND s.status = 'awaiting_tl' AND s.expires_at > $4::timestamptz
                   AND (SELECT count(*) FROM roster_entry e WHERE e.id = s.requester_entry AND e.agent_email = s.requester_email AND e.kind = 'WO' AND e.status = 'approved' AND e.cancel_requested_at IS NULL AND e.day = s.requester_day) = 1
                   AND (SELECT count(*) FROM roster_entry e WHERE e.id = s.partner_entry AND e.agent_email = s.partner_email AND e.kind = 'WO' AND e.status = 'approved' AND e.cancel_requested_at IS NULL AND e.day = s.partner_day) = 1
                   AND NOT EXISTS (SELECT 1 FROM roster_entry e WHERE e.agent_email = s.requester_email AND e.day = s.partner_day AND e.status IN ('pending','approved') AND e.id <> s.requester_entry)
                   AND NOT EXISTS (SELECT 1 FROM roster_entry e WHERE e.agent_email = s.partner_email AND e.day = s.requester_day AND e.status IN ('pending','approved') AND e.id <> s.partner_entry)
                 RETURNING s.id::text AS id`,
          params: [s.id, actor.login, note, iso2(nowMs)]
        },
        ...tradeStmts(s.id, actor, note),
        {
          text: `INSERT INTO app_notification (recipient, kind, title, body)
                 SELECT requester_email, 'swap_applied', 'Swap approved', 'Your weekly off is now on ' || partner_day::text || '.' FROM roster_swap WHERE id = $1::uuid AND status = 'applied' AND updated_at = now()`,
          params: [s.id]
        },
        {
          text: `INSERT INTO app_notification (recipient, kind, title, body)
                 SELECT partner_email, 'swap_applied', 'Swap approved', 'Your weekly off is now on ' || requester_day::text || '.' FROM roster_swap WHERE id = $1::uuid AND status = 'applied' AND updated_at = now()`,
          params: [s.id]
        }
      ]);
      if (results[lockDays(s.team_key, s.requester_day, s.partner_day).length][0] === void 0) {
        const stale = "One of the weekly offs changed after the request was made, so the swap could not be applied.";
        await db.batch([
          { text: `UPDATE roster_swap SET status = 'failed', fail_reason = $2::text, updated_at = now() WHERE id = $1::uuid AND status = 'awaiting_tl'`, params: [s.id, stale] },
          {
            text: `INSERT INTO roster_audit (actor, actor_role, action, entry_id, agent_email, team_key, day, detail, note)
                   SELECT $2::text, $3::text, 'swap_fail', requester_entry, requester_email, team_key, requester_day, jsonb_build_object('swapId', id::text), $4::text
                   FROM roster_swap WHERE id = $1::uuid AND status = 'failed' AND updated_at = now()`,
            params: [s.id, actor.login, actor.role, stale]
          }
        ]);
        const fresh = await getSwap(db, s.id);
        if (fresh?.status === "failed") {
          await notifyBoth(db, s.id, "swap_failed", "Swap could not be applied", `${when}: ${stale}`);
          throw new RosterError(409, "SWAP_STALE", stale);
        }
        throw new RosterError(409, "STATE", "This swap has already been decided.");
      }
      return res.json({ swap: toSwap(await getSwap(db, s.id), name) });
    })
  );
  api.get(
    "/api/notifications",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      if (!actor.inboxKeys.length) return res.json({ items: [], unread: 0 });
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
      const rows = await db.query(
        `SELECT id, kind, title, body, entry_id::text AS entry_id, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at, read_at IS NOT NULL AS read
         FROM app_notification WHERE recipient = ANY($1::text[]) ORDER BY created_at DESC, id DESC LIMIT $2::int`,
        [actor.inboxKeys, limit]
      );
      const items = rows.map((r) => ({ id: Number(r.id), kind: r.kind, title: r.title, body: r.body, entryId: r.entry_id, createdAt: r.created_at, read: Boolean(r.read) }));
      return res.json({ items, unread: await unreadCount(db, actor.inboxKeys) });
    })
  );
  api.get(
    "/api/push/config",
    route(async (req, res) => {
      await ctx.authenticate(req);
      return res.json({ enabled: pushConfigured(), publicKey: pushConfigured() ? pushPublicKey() : "" });
    })
  );
  api.post(
    "/api/push/subscribe",
    route(async (req, res) => {
      const actor = await resolveActor(req);
      const db = needDb();
      const sub = req.body?.subscription;
      const endpoint = String(sub?.endpoint || "");
      const p256dh = String(sub?.keys?.p256dh || "");
      const auth = String(sub?.keys?.auth || "");
      if (!endpoint.startsWith("https://") || endpoint.length > 2048 || !p256dh || !auth || p256dh.length > 200 || auth.length > 100) {
        throw new RosterError(400, "BAD_SUBSCRIPTION", "That notification address is not valid.");
      }
      await db.query(
        `INSERT INTO push_subscription (endpoint, p256dh, auth, login_email, keys, user_agent)
         VALUES ($1::text, $2::text, $3::text, $4::text, $5::text[], $6::text)
         ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, login_email = EXCLUDED.login_email,
           keys = EXCLUDED.keys, user_agent = EXCLUDED.user_agent, failed_count = 0, last_seen_at = now()`,
        [endpoint, p256dh, auth, norm2(actor.login), actor.inboxKeys, String(req.headers["user-agent"] || "").slice(0, 200)]
      );
      return res.json({ ok: true, receives: actor.inboxKeys.length > 0 });
    })
  );
  api.post(
    "/api/push/unsubscribe",
    route(async (req, res) => {
      const actor = await resolveActor(req);
      const db = needDb();
      await db.query(`DELETE FROM push_subscription WHERE endpoint = $1::text AND login_email = $2::text`, [String(req.body?.endpoint || ""), norm2(actor.login)]);
      return res.json({ ok: true });
    })
  );
  api.post(
    "/api/push/test",
    route(async (req, res) => {
      const actor = await resolveActor(req);
      const db = needDb();
      if (!pushConfigured()) throw new RosterError(503, "PUSH_OFF", "Notifications are not set up on the server yet.");
      return res.json({ ok: true, reached: await sendTestPush(db, norm2(actor.login)) });
    })
  );
  api.get(
    "/api/admin/push/status",
    route(async (req, res) => {
      const actor = await resolveActor(req);
      if (actor.role !== "superAdmin") throw new RosterError(403, "FORBIDDEN", "Super Admin only.");
      const db = needDb();
      return res.json({ configured: pushConfigured(), devices: await listDevices(db, norm2(actor.login)) });
    })
  );
  api.post(
    "/api/admin/push/test",
    route(async (req, res) => {
      const actor = await resolveActor(req);
      if (actor.role !== "superAdmin") throw new RosterError(403, "FORBIDDEN", "Super Admin only.");
      const db = needDb();
      if (!pushConfigured()) throw new RosterError(503, "PUSH_OFF", "Notifications are not set up on the server yet. Add the VAPID keys in Vercel and redeploy.");
      const title = String(req.body?.title || "").trim().slice(0, 80) || "Test notification";
      const body = String(req.body?.body || "").trim().slice(0, 200) || "This is a test from the Super Admin panel.";
      const out = await sendPushToLogin(db, norm2(actor.login), { title, body, kind: "test", url: "/" });
      return res.json({ ok: true, ...out });
    })
  );
  api.post(
    "/api/notifications/read",
    route(async (req, res) => {
      const actor = await actorOrRefuse(req);
      const db = needDb();
      if (!actor.inboxKeys.length) return res.json({ ok: true });
      const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Number.isInteger) : null;
      await db.query(
        ids ? `UPDATE app_notification SET read_at = now() WHERE recipient = ANY($1::text[]) AND read_at IS NULL AND id = ANY($2::bigint[])` : `UPDATE app_notification SET read_at = now() WHERE recipient = ANY($1::text[]) AND read_at IS NULL`,
        ids ? [actor.inboxKeys, ids] : [actor.inboxKeys]
      );
      return res.json({ ok: true });
    })
  );
}

// src/shared/trainings.ts
function inPktAudience(aud, a) {
  const email = String(a.officialEmail || "").toLowerCase().trim();
  if ((aud?.agents || []).some((x) => String(x).toLowerCase().trim() === email)) return true;
  const types = aud?.types || [];
  const locs = (aud?.locations || []).map((l) => String(l).toLowerCase().trim());
  return types.includes(String(a.agentType)) && (!locs.length || locs.includes(String(a.location || "").toLowerCase().trim()));
}
var PKT_MAX_SELECTED = 500;
var PKT_LIMITS = { maxQuestions: 200, maxDurationMin: 240, maxTopic: 120, maxQuestion: 1e3, maxOption: 300, maxFileBytes: 1e6 };
var PKT_COLUMNS = ["Question_Number", "Question", "Question_Type", "MCQ_O1", "MCQ_O2", "MCQ_O3", "MCQ_O4", "MCQ_Ans", "PG_ANS_Keywords", "Passing_Marks"];
var PKT_TEMPLATE_CSV = [
  PKT_COLUMNS.join(","),
  "1,Which mattress layer adapts to body shape?,MCQ,Memory foam,Spring coil,Coir,Latex,1,,3",
  "2,What is the trial period on our mattresses?,MCQ,30 nights,60 nights,100 nights,365 nights,3,,",
  '3,Explain the SmartGRID technology to a customer.,Paragraph,,,,,,"grid, pressure, support",',
  "4,Which product is best for back pain?,MCQ,Smart Ortho,Smart Lite,Pillow,Recliner,Smart Ortho,,"
].join("\n");
function parseCsv(text2) {
  const rows = [];
  let row = [];
  let cell2 = "";
  let quoted = false;
  const s = text2.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cell2 += '"';
          i++;
        } else quoted = false;
      } else cell2 += c;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell2);
      cell2 = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell2);
      rows.push(row);
      row = [];
      cell2 = "";
    } else cell2 += c;
  }
  if (cell2 !== "" || row.length) {
    row.push(cell2);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim() !== ""));
}
var headerKey6 = (h) => h.toLowerCase().replace(/[^a-z0-9]/g, "");
var HEADER_ALIASES = {
  Question_Number: ["questionnumber", "questionno", "qno", "qnumber", "srno", "no", "number"],
  Question: ["question", "questiontext"],
  Question_Type: ["questiontype", "type"],
  MCQ_O1: ["mcqo1", "option1", "o1", "mcqoption1"],
  MCQ_O2: ["mcqo2", "option2", "o2", "mcqoption2"],
  MCQ_O3: ["mcqo3", "option3", "o3", "mcqoption3"],
  MCQ_O4: ["mcqo4", "option4", "o4", "mcqoption4"],
  MCQ_Ans: ["mcqans", "mcqanswer", "answer", "correctoption", "correctanswer"],
  PG_ANS_Keywords: ["pgsanskeywords", "pganskeywords", "keywords", "paragraphkeywords", "pgkeywords"],
  Passing_Marks: ["passingmarks", "passmarks", "passing"]
};
var typeOf = (raw) => {
  const k = headerKey6(raw);
  if (["mcq", "mcqquestion", "multiplechoice", "mcqs"].includes(k)) return "MCQ";
  if (["paragraph", "paragraphquestion", "para", "pg", "pgquestion", "text", "descriptive"].includes(k)) return "PARA";
  return null;
};
var normText = (s) => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
function parsePktCsv(text2) {
  const errors = [];
  if (!text2 || !text2.trim()) return { ok: false, errors: ["The file is empty. Download the template, fill it in and save it as CSV."] };
  if (text2.length > PKT_LIMITS.maxFileBytes) return { ok: false, errors: ["The file is too large (over 1 MB). A PKT file only needs the question rows."] };
  if (/^PK\u0003\u0004/.test(text2)) return { ok: false, errors: ['This is an Excel file (.xlsx). In Excel: File > Save As > "CSV UTF-8 (Comma delimited)", then upload that file.'] };
  const rows = parseCsv(text2);
  if (rows.length < 2) return { ok: false, errors: ["The file has a header row but no questions. Add one row per question under the header."] };
  const header = rows[0].map(headerKey6);
  const col = {};
  for (const [name, aliases] of Object.entries(HEADER_ALIASES)) {
    const idx = header.findIndex((h) => h === headerKey6(name) || aliases.includes(h));
    if (idx >= 0) col[name] = idx;
  }
  const missing = ["Question_Number", "Question", "Question_Type"].filter((c) => col[c] === void 0);
  if (missing.length) {
    return {
      ok: false,
      errors: [`The first row must be the column names. Missing: ${missing.join(", ")}. Found: ${rows[0].map((h) => h.trim()).filter(Boolean).join(", ") || "(nothing)"}. Copy the header row from the template.`]
    };
  }
  const get = (r, name) => col[name] === void 0 ? "" : String(r[col[name]] ?? "").trim();
  const questions = [];
  const seen = /* @__PURE__ */ new Set();
  let passing = null;
  rows.slice(1).forEach((r, i) => {
    const line = i + 2;
    const where = `Row ${line}`;
    const qRaw = get(r, "Question_Number");
    const qNo = Number(qRaw);
    if (!/^\d+$/.test(qRaw) || qNo < 1) {
      errors.push(`${where}: Question_Number is "${qRaw || "(empty)"}". Use a whole number: 1, 2, 3...`);
      return;
    }
    if (seen.has(qNo)) errors.push(`${where}: question number ${qNo} is used twice. Each question needs its own number.`);
    seen.add(qNo);
    const at = `${where} (question ${qNo})`;
    const question = get(r, "Question");
    if (!question) errors.push(`${at}: the Question column is empty.`);
    else if (question.length > PKT_LIMITS.maxQuestion) errors.push(`${at}: the question is longer than ${PKT_LIMITS.maxQuestion} characters.`);
    const kind = typeOf(get(r, "Question_Type"));
    if (!kind) {
      errors.push(`${at}: Question_Type is "${get(r, "Question_Type") || "(empty)"}". Write MCQ or Paragraph.`);
      return;
    }
    const pm = get(r, "Passing_Marks");
    if (pm !== "") {
      const n = Number(pm);
      if (!/^\d+$/.test(pm)) errors.push(`${at}: Passing_Marks is "${pm}". Use a whole number, e.g. 7.`);
      else if (passing !== null && passing !== n) errors.push(`${at}: Passing_Marks is ${n} here but ${passing} on an earlier row. Write it once (on the first row is enough).`);
      else passing = n;
    }
    if (kind === "MCQ") {
      const options = ["MCQ_O1", "MCQ_O2", "MCQ_O3", "MCQ_O4"].map((c) => get(r, c));
      const empty = options.map((o, k2) => o ? null : `MCQ_O${k2 + 1}`).filter(Boolean);
      if (empty.length) errors.push(`${at}: an MCQ needs all 4 options. Empty: ${empty.join(", ")}.`);
      if (options.some((o) => o.length > PKT_LIMITS.maxOption)) errors.push(`${at}: an option is longer than ${PKT_LIMITS.maxOption} characters.`);
      const ans = get(r, "MCQ_Ans");
      let answer = null;
      const k = headerKey6(ans);
      if (/^[1-4]$/.test(k)) answer = Number(k);
      else if (/^(o|mcqo|option)[1-4]$/.test(k)) answer = Number(k.slice(-1));
      else if (/^[a-d]$/.test(k)) answer = "abcd".indexOf(k) + 1;
      else if (ans) {
        const hit = options.findIndex((o) => o && normText(o) === normText(ans));
        if (hit >= 0) answer = hit + 1;
      }
      if (!answer) errors.push(`${at}: MCQ_Ans is "${ans || "(empty)"}". Write the right option's number (1, 2, 3 or 4) or copy the option's text exactly.`);
      questions.push({ qNo, kind, question, options, answer, keywords: [] });
    } else {
      const keywords = get(r, "PG_ANS_Keywords").split(",").map((x) => normText(x)).filter(Boolean);
      if (!keywords.length) errors.push(`${at}: a Paragraph question needs keywords in PG_ANS_Keywords, separated by commas (e.g. grid, pressure, support).`);
      questions.push({ qNo, kind, question, options: [], answer: null, keywords: [...new Set(keywords)] });
    }
  });
  if (questions.length > PKT_LIMITS.maxQuestions) errors.push(`The file has ${questions.length} questions; at most ${PKT_LIMITS.maxQuestions} are allowed in one PKT.`);
  if (passing === null) errors.push("Passing_Marks is missing. Write the marks needed to pass (a whole number) in the Passing_Marks column of the first question row.");
  else {
    const rowsInFile = rows.length - 1;
    if (passing > rowsInFile) errors.push(`Passing_Marks is ${passing}, but the file has only ${rowsInFile} question(s), 1 mark each. It cannot be more than ${rowsInFile}.`);
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, pkt: { questions: questions.sort((a, b) => a.qNo - b.qNo), passingMarks: passing } };
}
function checkPktMeta(m, today) {
  const e = [];
  const isDay2 = (d2) => typeof d2 === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d2) && !Number.isNaN(Date.parse(d2 + "T00:00:00Z"));
  const topic = String(m.topic ?? "").trim();
  if (!topic) e.push("Give the PKT a topic.");
  else if (topic.length > PKT_LIMITS.maxTopic) e.push(`The topic can be at most ${PKT_LIMITS.maxTopic} characters.`);
  if (!isDay2(m.pktDate)) e.push("Pick the PKT date (the first day agents can take it).");
  if (!isDay2(m.dueDate)) e.push("Pick the due date (the last day agents can take it).");
  if (isDay2(m.pktDate) && isDay2(m.dueDate) && m.dueDate < m.pktDate) e.push("The due date cannot be before the PKT date.");
  if (isDay2(m.dueDate) && m.dueDate < today) e.push("The due date has already passed.");
  const d = Number(m.durationMin);
  if (!Number.isInteger(d) || d < 1 || d > PKT_LIMITS.maxDurationMin) e.push(`The duration is in minutes, from 1 to ${PKT_LIMITS.maxDurationMin}.`);
  const types = m.audience?.types || [];
  const agents = m.audience?.agents || [];
  if (!types.length && !agents.length) e.push("Choose who takes it: tick a group of agents (HO, Store or Pre Sales), or select agents.");
  if (agents.length > PKT_MAX_SELECTED) e.push(`At most ${PKT_MAX_SELECTED} selected agents.`);
  return e;
}
function markAnswer(q, given) {
  if (q.kind === "MCQ") return Number(given) === q.answer ? 1 : 0;
  const text2 = normText(String(given ?? ""));
  if (!text2) return 0;
  return q.keywords.every((k) => text2.includes(normText(k))) ? 1 : 0;
}
var PKT_REMINDER_HOURS = 6;
var pktAgentType = (t) => t === "HO" || t === "STORE" || t === "PRE_SALES" ? t : null;

// server-trainings.ts
var TrainingError = class extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
};
var norm3 = (s) => normalizeEmail(s);
var isTestAgent2 = (a) => Boolean(a.isTest) || isTestAgentIdentifier(a.officialEmail, a.name);
var iso = (v) => v ? new Date(v).toISOString() : null;
var GRACE_MS = 2e4;
var START_REPLAY_MS = 2 * 6e4;
var clock2 = () => Date.now();
var tick = null;
async function pktReminderTick(appConfig) {
  try {
    await tick?.(appConfig);
  } catch (err) {
    console.error("[trainings] reminders failed:", err?.message || err);
  }
}
function registerTrainingRoutes(api, ctx) {
  const route = (fn) => (req, res, next) => {
    fn(req, res).catch((err) => {
      if (err instanceof TrainingError) return res.status(err.status).json({ error: err.message, errors: err.details });
      if (err && typeof err.status === "number" && err.message) return res.status(err.status).json({ error: err.message });
      next(err);
    });
  };
  const needDb = async () => {
    const db = getRosterDb();
    if (!db) throw new TrainingError(503, "Trainings are temporarily unavailable.");
    const ok = (await db.query(`SELECT to_regclass('training_pkt') IS NOT NULL AS ok`))[0]?.ok;
    if (!ok) throw new TrainingError(503, "Trainings are not set up yet (the database update has not run).");
    return db;
  };
  async function who(req) {
    const user = await ctx.authenticate(req);
    const { appConfig } = await ctx.ensureSeedData();
    const identity = await ctx.identify(user.email, appConfig);
    const listed = (appConfig.trainers || []).map(norm3).includes(norm3(user.email));
    const trainer = listed || identity?.role === "superAdmin";
    if (!identity && !trainer) throw new TrainingError(403, "Access denied.");
    const cycleId = appConfig.activeCycleId;
    const excluded = await ctx.getExcludedEmails(cycleId);
    let everyone = (await ctx.loadAgents(cycleId)).filter((a) => !excluded.has(norm3(a.officialEmail)));
    if (!appConfig.testMode) everyone = everyone.filter((a) => !isTestAgent2(a));
    const role = identity?.role || "trainer";
    const base = { email: norm3(user.email), name: user.name || identity?.access?.name || user.email, role, trainer, everyone, appConfig };
    if (role === "agent") {
      const agent = everyone.find((a) => norm3(a.officialEmail) === norm3(identity?.access?.officialEmail));
      if (!agent) throw new TrainingError(403, "Your agent record was not found.");
      return { ...base, agent, members: [agent] };
    }
    if (role === "tl") return { ...base, members: everyone.filter((a) => isAgentOfTl(a, user.email, identity?.access)) };
    return { ...base, members: everyone };
  }
  const assigned = (pkt, a) => inPktAudience(pkt.audience, { officialEmail: norm3(a.officialEmail), agentType: a.agentType, location: a.location });
  const cleanSelected = (w, raw) => {
    const known = new Map(w.everyone.map((a) => [norm3(a.officialEmail), a]));
    const list = [...new Set((Array.isArray(raw) ? raw : []).map((e) => norm3(e)).filter(Boolean))];
    const unknown = list.filter((e) => !known.has(e));
    if (unknown.length) throw new TrainingError(400, `Not found among the agents: ${unknown.slice(0, 10).join(", ")}.`);
    if (list.length > PKT_MAX_SELECTED) throw new TrainingError(400, `At most ${PKT_MAX_SELECTED} selected agents.`);
    return list;
  };
  const header = (p) => ({
    id: Number(p.id),
    topic: p.topic,
    pktDate: p.pkt_date,
    dueDate: p.due_date,
    durationMin: p.duration_min,
    questionCount: p.question_count,
    passingMarks: p.passing_marks
  });
  const PKT_COLS = `id, topic, pkt_date::text AS pkt_date, due_date::text AS due_date, duration_min, passing_marks, question_count, audience, status, created_by, created_at`;
  const ATT_COLS = `pkt_id, agent_email, started_at, ends_at, submitted_at, submit_reason, answers, score, passed`;
  async function finish(db, pktId, email, reason, extra) {
    const qs = await db.query(`SELECT q_no, kind, answer, keywords FROM training_question WHERE pkt_id = $1`, [pktId]);
    const att = (await db.query(`SELECT ${ATT_COLS} FROM training_attempt WHERE pkt_id = $1 AND agent_email = $2`, [pktId, email]))[0];
    if (!att || att.submitted_at) return null;
    const answers = { ...att.answers || {}, ...extra || {} };
    const score = qs.reduce((s, q) => s + markAnswer({ kind: q.kind, answer: q.answer, keywords: q.keywords || [] }, answers[String(q.q_no)]), 0);
    const pkt = (await db.query(`SELECT passing_marks FROM training_pkt WHERE id = $1`, [pktId]))[0];
    const rows = await db.query(
      `UPDATE training_attempt SET submitted_at = now(), submit_reason = $3, answers = $4::jsonb, score = $5, passed = $6
       WHERE pkt_id = $1 AND agent_email = $2 AND submitted_at IS NULL RETURNING ${ATT_COLS}`,
      [pktId, email, reason, JSON.stringify(answers), score, score >= Number(pkt?.passing_marks ?? 0)]
    );
    return rows[0] ?? null;
  }
  async function finishOverdue(db, rows, nowMs) {
    for (const a of rows) {
      if (!a.submitted_at && new Date(a.ends_at).getTime() + GRACE_MS < nowMs) {
        const done = await finish(db, Number(a.pkt_id), a.agent_email, "time_up");
        if (done) Object.assign(a, done);
      }
    }
  }
  const statusOf = (p, att, today) => {
    if (att?.submitted_at) return "completed";
    if (att) return "in_progress";
    if (p.status === "withdrawn") return "withdrawn";
    if (today < p.pkt_date) return "upcoming";
    if (today > p.due_date) return "missed";
    return "open";
  };
  let lastRun = 0;
  tick = async (appConfig) => {
    const nowMs = clock2();
    if (nowMs - lastRun < 10 * 6e4 && nowMs >= lastRun) return;
    lastRun = nowMs;
    const db = getRosterDb();
    if (!db) return;
    if (!(await db.query(`SELECT to_regclass('training_pkt') IS NOT NULL AS ok`))[0]?.ok) return;
    const today = istDay(nowMs);
    const pkts = await db.query(`SELECT ${PKT_COLS} FROM training_pkt WHERE status = 'active' AND pkt_date <= $1::date AND due_date >= $1::date`, [today]);
    if (!pkts.length) return;
    const ids = pkts.map((p) => Number(p.id));
    const started = new Set((await db.query(`SELECT pkt_id, agent_email FROM training_attempt WHERE pkt_id = ANY($1::bigint[])`, [ids])).map((r) => `${r.pkt_id}|${r.agent_email}`));
    const last = new Map((await db.query(`SELECT agent_email, last_sent_at FROM training_reminder`)).map((r) => [r.agent_email, new Date(r.last_sent_at).getTime()]));
    const cycleId = appConfig.activeCycleId;
    const excluded = await ctx.getExcludedEmails(cycleId);
    let agents = (await ctx.loadAgents(cycleId)).filter((a) => !excluded.has(norm3(a.officialEmail)));
    if (!appConfig.testMode) agents = agents.filter((a) => !isTestAgent2(a));
    const stmts = [];
    for (const a of agents) {
      const email = norm3(a.officialEmail);
      const due = pkts.filter((p) => assigned(p, a) && !started.has(`${p.id}|${email}`));
      if (!due.length) continue;
      const sent = last.get(email);
      if (sent !== void 0 && nowMs - sent < PKT_REMINDER_HOURS * 36e5) continue;
      const list = due.map((p) => `PKT ${p.id} "${p.topic}" (due ${p.due_date})`).join("; ");
      stmts.push({
        text: `INSERT INTO app_notification (recipient, kind, title, body) VALUES ($1::text, 'pkt_reminder', $2::text, $3::text)`,
        params: [email, due.length === 1 ? "A PKT is waiting for you" : `${due.length} PKTs are waiting for you`, `Please complete ${list} in the Trainings tab.`]
      });
      stmts.push({
        text: `INSERT INTO training_reminder (agent_email, last_sent_at) VALUES ($1::text, $2::timestamptz) ON CONFLICT (agent_email) DO UPDATE SET last_sent_at = EXCLUDED.last_sent_at`,
        params: [email, new Date(nowMs).toISOString()]
      });
    }
    if (stmts.length) {
      await db.batch(stmts);
      if (pushConfigured()) await dispatchPendingPushes(db);
    }
  };
  api.get(
    "/api/trainings/status",
    route(async (req, res) => {
      const w = await who(req);
      await pktReminderTick(w.appConfig);
      const db = getRosterDb();
      let pending = 0;
      if (w.agent && db && (await db.query(`SELECT to_regclass('training_pkt') IS NOT NULL AS ok`))[0]?.ok) {
        const today = istDay(clock2());
        const pkts = await db.query(`SELECT ${PKT_COLS} FROM training_pkt WHERE status = 'active' AND pkt_date <= $1::date AND due_date >= $1::date`, [today]);
        const done = new Set((await db.query(`SELECT pkt_id FROM training_attempt WHERE agent_email = $1`, [norm3(w.agent.officialEmail)])).map((r) => String(r.pkt_id)));
        pending = pkts.filter((p) => assigned(p, w.agent) && !done.has(String(p.id))).length;
      }
      return res.json({ trainer: w.trainer, role: w.role, pending });
    })
  );
  api.get(
    "/api/trainings/me",
    route(async (req, res) => {
      const w = await who(req);
      if (!w.agent) throw new TrainingError(403, "Only agents take PKTs.");
      const db = await needDb();
      const nowMs = clock2();
      const today = istDay(nowMs);
      const email = norm3(w.agent.officialEmail);
      const atts = await db.query(`SELECT ${ATT_COLS} FROM training_attempt WHERE agent_email = $1`, [email]);
      await finishOverdue(db, atts, nowMs);
      const byPkt = new Map(atts.map((a) => [String(a.pkt_id), a]));
      const pkts = await db.query(`SELECT ${PKT_COLS} FROM training_pkt ORDER BY id DESC`);
      const items = pkts.filter((p) => assigned(p, w.agent) && (p.status === "active" || byPkt.has(String(p.id)))).map((p) => {
        const a = byPkt.get(String(p.id));
        return { ...header(p), status: statusOf(p, a, today), score: a?.score ?? void 0, passed: a?.passed ?? void 0, submittedAt: iso(a?.submitted_at), submitReason: a?.submit_reason ?? null };
      });
      await pktReminderTick(w.appConfig);
      return res.json({ today, agent: email, items });
    })
  );
  api.post(
    "/api/trainings/:id/start",
    route(async (req, res) => {
      const w = await who(req);
      if (!w.agent) throw new TrainingError(403, "Only agents take PKTs.");
      const db = await needDb();
      const id = Number(req.params.id);
      const nowMs = clock2();
      const today = istDay(nowMs);
      const p = (await db.query(`SELECT ${PKT_COLS} FROM training_pkt WHERE id = $1`, [id]))[0];
      if (!p || p.status !== "active" || !assigned(p, w.agent)) throw new TrainingError(404, "PKT not found.");
      if (today < p.pkt_date) throw new TrainingError(409, `This PKT opens on ${p.pkt_date}.`);
      if (today > p.due_date) throw new TrainingError(409, "The due date of this PKT has passed.");
      const email = norm3(w.agent.officialEmail);
      const qs = await db.query(`SELECT q_no, kind, question, options FROM training_question WHERE pkt_id = $1 ORDER BY q_no`, [id]);
      if (qs.length !== Number(p.question_count)) throw new TrainingError(409, "This PKT is not complete. Ask your trainer to upload it again.");
      let ends = new Date(nowMs + p.duration_min * 6e4).toISOString();
      const ins = await db.query(
        `INSERT INTO training_attempt (pkt_id, agent_email, started_at, ends_at) VALUES ($1, $2, $3::timestamptz, $4::timestamptz) ON CONFLICT DO NOTHING RETURNING pkt_id`,
        [id, email, new Date(nowMs).toISOString(), ends]
      );
      if (!ins.length) {
        const att = (await db.query(`SELECT ${ATT_COLS} FROM training_attempt WHERE pkt_id = $1 AND agent_email = $2`, [id, email]))[0];
        const lost = att && !att.submitted_at && nowMs - new Date(att.started_at).getTime() <= START_REPLAY_MS && new Date(att.ends_at).getTime() > nowMs && Object.keys(att.answers || {}).length === 0;
        if (!lost) throw new TrainingError(409, "You have already taken this PKT. It cannot be taken again.");
        ends = iso(att.ends_at);
      }
      const body = {
        agent: email,
        pkt: header(p),
        questions: qs.map((q) => ({ qNo: q.q_no, kind: q.kind, question: q.question, options: q.kind === "MCQ" ? q.options : [] })),
        endsAt: ends,
        answers: {}
      };
      res.setHeader("Cache-Control", "no-store");
      return res.json(body);
    })
  );
  const cleanAnswers = (raw) => {
    const out = {};
    if (!raw || typeof raw !== "object") return out;
    for (const [k, v] of Object.entries(raw)) {
      if (!/^\d{1,4}$/.test(k)) continue;
      out[k] = String(v ?? "").slice(0, 5e3);
    }
    return out;
  };
  api.put(
    "/api/trainings/:id/answers",
    route(async (req, res) => {
      const w = await who(req);
      if (!w.agent) throw new TrainingError(403, "Only agents take PKTs.");
      const db = await needDb();
      const id = Number(req.params.id);
      const email = norm3(w.agent.officialEmail);
      const rows = await db.query(
        `UPDATE training_attempt SET answers = answers || $3::jsonb WHERE pkt_id = $1 AND agent_email = $2 AND submitted_at IS NULL AND ends_at + interval '20 seconds' >= $4::timestamptz RETURNING pkt_id`,
        [id, email, JSON.stringify(cleanAnswers(req.body?.answers)), new Date(clock2()).toISOString()]
      );
      if (!rows.length) throw new TrainingError(409, "This PKT has ended.");
      return res.json({ ok: true });
    })
  );
  api.post(
    "/api/trainings/:id/submit",
    route(async (req, res) => {
      const w = await who(req);
      if (!w.agent) throw new TrainingError(403, "Only agents take PKTs.");
      const db = await needDb();
      const id = Number(req.params.id);
      const email = norm3(w.agent.officialEmail);
      if (req.body?.agent && norm3(req.body.agent) !== email) throw new TrainingError(403, "These answers belong to another agent.");
      const readAttempt = async () => (await db.query(`SELECT ${ATT_COLS} FROM training_attempt WHERE pkt_id = $1 AND agent_email = $2`, [id, email]))[0];
      const att = await readAttempt();
      if (!att) throw new TrainingError(404, "You have not started this PKT.");
      const late = new Date(att.ends_at).getTime() + GRACE_MS < clock2();
      const asked = req.body?.reason === "left_page" ? "left_page" : req.body?.reason === "time_up" ? "time_up" : "submitted";
      const done = await finish(db, id, email, late ? "time_up" : asked, late ? void 0 : cleanAnswers(req.body?.answers)) || await readAttempt();
      const p = (await db.query(`SELECT ${PKT_COLS} FROM training_pkt WHERE id = $1`, [id]))[0];
      return res.json({ score: done.score, total: p?.question_count, passingMarks: p?.passing_marks, passed: done.passed, reason: done.submit_reason });
    })
  );
  const staffOnly = (w) => {
    if (w.role === "agent") throw new TrainingError(403, "Staff only.");
  };
  api.get(
    "/api/trainings/pkts",
    route(async (req, res) => {
      const w = await who(req);
      staffOnly(w);
      const db = await needDb();
      const nowMs = clock2();
      const pkts = await db.query(`SELECT ${PKT_COLS} FROM training_pkt ORDER BY id DESC`);
      const atts = await db.query(`SELECT ${ATT_COLS} FROM training_attempt`);
      await finishOverdue(db, atts, nowMs);
      const mine = new Set(w.members.map((a) => norm3(a.officialEmail)));
      const items = pkts.map((p) => {
        const people = w.members.filter((a) => assigned(p, a));
        const ats = atts.filter((a) => String(a.pkt_id) === String(p.id) && mine.has(a.agent_email));
        return {
          ...header(p),
          status: p.status,
          audience: p.audience,
          createdBy: p.created_by,
          createdAt: iso(p.created_at),
          assigned: people.length,
          completed: ats.filter((a) => a.submitted_at).length,
          passed: ats.filter((a) => a.passed).length,
          inProgress: ats.filter((a) => !a.submitted_at).length
        };
      });
      return res.json({
        items,
        trainer: w.trainer,
        locations: [...new Set(w.everyone.map((a) => a.location).filter(Boolean))].sort(),
        // for the trainer's "selected agents" picker
        agents: w.trainer ? w.everyone.map((a) => ({ email: norm3(a.officialEmail), name: a.name, agentType: a.agentType, location: a.location })).sort((x, y) => x.name.localeCompare(y.name)) : []
      });
    })
  );
  api.post(
    "/api/trainings/pkts",
    route(async (req, res) => {
      const w = await who(req);
      if (!w.trainer) throw new TrainingError(403, "Only a trainer can upload a PKT.");
      const db = await needDb();
      const b = req.body || {};
      const meta = {
        topic: String(b.topic ?? "").trim(),
        pktDate: String(b.pktDate ?? ""),
        dueDate: String(b.dueDate ?? ""),
        durationMin: Number(b.durationMin),
        audience: {
          types: [...new Set((Array.isArray(b.audience?.types) ? b.audience.types : []).map(pktAgentType).filter(Boolean))],
          locations: [...new Set((Array.isArray(b.audience?.locations) ? b.audience.locations : []).map((l) => String(l).trim()).filter(Boolean))],
          agents: cleanSelected(w, b.audience?.agents)
        }
      };
      const metaErrors = checkPktMeta(meta, istDay(clock2()));
      const parsed = parsePktCsv(String(b.csv ?? ""));
      const errors = [...metaErrors, ...parsed.ok ? [] : parsed.errors];
      if (errors.length || !parsed.ok) throw new TrainingError(400, `The PKT was not saved. Fix ${errors.length === 1 ? "this" : `these ${errors.length} things`} and upload again.`, errors);
      const qs = parsed.pkt.questions;
      const same = `p.status = 'active' AND p.created_by = $8::text AND p.topic = $1::text AND p.pkt_date = $2::date AND p.due_date = $3::date
             AND p.duration_min = $4::int AND p.passing_marks = $5::int AND p.question_count = $6::int AND p.audience = $7::jsonb
             AND NOT EXISTS (
               SELECT 1 FROM q LEFT JOIN training_question t ON t.pkt_id = p.id AND t.q_no = q.q_no
               WHERE ROW(t.kind, t.question, t.options, t.answer, t.keywords) IS DISTINCT FROM ROW(q.kind, q.question, q.options, q.answer, q.keywords))`;
      const q = `q AS (SELECT * FROM jsonb_to_recordset($9::jsonb) AS x(q_no int, kind text, question text, options jsonb, answer int, keywords jsonb))`;
      const params = [
        meta.topic,
        meta.pktDate,
        meta.dueDate,
        meta.durationMin,
        parsed.pkt.passingMarks,
        qs.length,
        JSON.stringify(meta.audience),
        w.email,
        JSON.stringify(qs.map((x) => ({ q_no: x.qNo, kind: x.kind, question: x.question, options: x.options, answer: x.answer, keywords: x.keywords })))
      ];
      const [, added, saved] = await db.batch([
        { text: `SELECT pg_advisory_xact_lock(hashtext('training_pkt_upload'))` },
        {
          text: `WITH ${q},
             ins AS (
               INSERT INTO training_pkt (topic, pkt_date, due_date, duration_min, passing_marks, question_count, audience, created_by)
               SELECT $1::text, $2::date, $3::date, $4::int, $5::int, $6::int, $7::jsonb, $8::text
               WHERE NOT EXISTS (SELECT 1 FROM training_pkt p WHERE ${same})
               RETURNING id),
             put AS (
               INSERT INTO training_question (pkt_id, q_no, kind, question, options, answer, keywords)
               SELECT ins.id, q.q_no, q.kind, q.question, q.options, q.answer, q.keywords FROM ins, q
               RETURNING q_no)
             SELECT id FROM ins`,
          params
        },
        { text: `WITH ${q} SELECT ${PKT_COLS} FROM training_pkt p WHERE ${same} ORDER BY id DESC LIMIT 1`, params }
      ]);
      const pkt = saved[0];
      const mcq = qs.filter((x) => x.kind === "MCQ").length;
      if (!added.length) return res.json({ pkt: header(pkt), mcq, paragraph: qs.length - mcq, already: true });
      console.log(`[trainings] PKT ${pkt.id} "${meta.topic}" uploaded by ${w.email} (${qs.length} questions)`);
      const audienceEmails = w.everyone.filter((a) => assigned(pkt, a)).map((a) => norm3(a.officialEmail));
      if (audienceEmails.length) await db.query(`DELETE FROM training_reminder WHERE agent_email = ANY($1::text[])`, [audienceEmails]);
      lastRun = 0;
      return res.json({ pkt: header(pkt), mcq, paragraph: qs.length - mcq });
    })
  );
  api.post(
    "/api/trainings/pkts/:id/agents",
    route(async (req, res) => {
      const w = await who(req);
      if (!w.trainer) throw new TrainingError(403, "Only a trainer can give a PKT to agents.");
      const db = await needDb();
      const add = cleanSelected(w, req.body?.agents);
      if (!add.length) throw new TrainingError(400, "Select at least one agent.");
      const p = (await db.query(`SELECT ${PKT_COLS} FROM training_pkt WHERE id = $1`, [Number(req.params.id)]))[0];
      if (!p || p.status !== "active") throw new TrainingError(404, "PKT not found or withdrawn.");
      if (p.due_date < istDay(clock2())) throw new TrainingError(409, "The due date of this PKT has passed. Upload it again with new dates.");
      const before = new Set((p.audience?.agents || []).map(norm3));
      const fresh = add.filter((e) => !before.has(e));
      const audience = { ...p.audience, agents: [...before, ...fresh] };
      if (audience.agents.length > PKT_MAX_SELECTED) throw new TrainingError(400, `At most ${PKT_MAX_SELECTED} selected agents on one PKT.`);
      await db.query(`UPDATE training_pkt SET audience = $2::jsonb WHERE id = $1`, [p.id, JSON.stringify(audience)]);
      if (fresh.length) await db.query(`DELETE FROM training_reminder WHERE agent_email = ANY($1::text[])`, [fresh]);
      lastRun = 0;
      console.log(`[trainings] PKT ${p.id}: ${fresh.length} agent(s) added by ${w.email}`);
      return res.json({ added: fresh.length, already: add.length - fresh.length });
    })
  );
  api.post(
    "/api/trainings/pkts/:id/withdraw",
    route(async (req, res) => {
      const w = await who(req);
      if (!w.trainer) throw new TrainingError(403, "Only a trainer can withdraw a PKT.");
      const db = await needDb();
      const rows = await db.query(`UPDATE training_pkt SET status = 'withdrawn' WHERE id = $1 AND status = 'active' RETURNING id`, [Number(req.params.id)]);
      if (!rows.length) throw new TrainingError(404, "PKT not found or already withdrawn.");
      return res.json({ ok: true });
    })
  );
  api.get(
    "/api/trainings/pkts/:id/drilldown",
    route(async (req, res) => {
      const w = await who(req);
      staffOnly(w);
      const db = await needDb();
      const nowMs = clock2();
      const today = istDay(nowMs);
      const p = (await db.query(`SELECT ${PKT_COLS} FROM training_pkt WHERE id = $1`, [Number(req.params.id)]))[0];
      if (!p) throw new TrainingError(404, "PKT not found.");
      const atts = await db.query(`SELECT ${ATT_COLS} FROM training_attempt WHERE pkt_id = $1`, [p.id]);
      await finishOverdue(db, atts, nowMs);
      const byEmail = new Map(atts.map((a) => [a.agent_email, a]));
      const tlName = (a) => a.tlOfficialEmail || a.tlPersonalEmail || "";
      const people = w.members.filter((a) => assigned(p, a) || byEmail.has(norm3(a.officialEmail)));
      const rows = people.map((a) => {
        const at = byEmail.get(norm3(a.officialEmail));
        const score = at?.submitted_at ? Number(at.score) : null;
        return {
          agentEmail: norm3(a.officialEmail),
          agentName: a.name,
          agentType: a.agentType,
          location: a.location,
          tl: tlName(a),
          status: statusOf(p, at, today),
          score,
          total: p.question_count,
          pct: score === null ? null : Math.round(score / p.question_count * 1e3) / 10,
          passed: at?.submitted_at ? Boolean(at.passed) : null,
          startedAt: iso(at?.started_at),
          submittedAt: iso(at?.submitted_at),
          submitReason: at?.submit_reason ?? null
        };
      }).sort((x, y) => x.agentName.localeCompare(y.agentName));
      return res.json({ pkt: { ...header(p), status: p.status, audience: p.audience }, rows });
    })
  );
  api.get(
    "/api/trainings/pkts/:id/answers",
    route(async (req, res) => {
      const w = await who(req);
      staffOnly(w);
      const db = await needDb();
      const email = norm3(String(req.query.agent ?? ""));
      if (!w.members.some((a) => norm3(a.officialEmail) === email)) throw new TrainingError(404, "Agent not found.");
      const id = Number(req.params.id);
      const at = (await db.query(`SELECT ${ATT_COLS} FROM training_attempt WHERE pkt_id = $1 AND agent_email = $2`, [id, email]))[0];
      if (!at || !at.submitted_at) throw new TrainingError(404, "This agent has not finished the PKT.");
      const qs = await db.query(`SELECT q_no, kind, question, options, answer, keywords FROM training_question WHERE pkt_id = $1 ORDER BY q_no`, [id]);
      const items = qs.map((q) => {
        const given = at.answers?.[String(q.q_no)] ?? "";
        return { qNo: q.q_no, kind: q.kind, question: q.question, options: q.options, answer: q.answer, keywords: q.keywords, given, mark: markAnswer({ kind: q.kind, answer: q.answer, keywords: q.keywords || [] }, given) };
      });
      return res.json({ items, score: at.score, passed: at.passed, reason: at.submit_reason });
    })
  );
}

// server-login-tracker.ts
var DEFAULT_LOGIN_TRACKER_CONFIG = {
  enabled: true,
  amWindowMinutes: 30,
  // 30 min in AM (12:00 AM - 11:59 AM)
  pmWindowMinutes: 30,
  // 30 min in PM (12:00 PM - 11:59 PM)
  timezone: "Asia/Kolkata"
};
function getWindowInfo(now = /* @__PURE__ */ new Date(), config) {
  const tz = config?.timezone || DEFAULT_LOGIN_TRACKER_CONFIG.timezone || "Asia/Kolkata";
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  });
  const parts = formatter.formatToParts(now);
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  const year = map.year;
  const month = map.month;
  const day = map.day;
  const hour = parseInt(map.hour || "0", 10);
  const minute = parseInt(map.minute || "0", 10);
  const second = parseInt(map.second || "0", 10);
  const dateKey = `${year}-${month}-${day}`;
  const isAm = hour < 12;
  const windowId = isAm ? "AM" : "PM";
  const amLimit = config?.amWindowMinutes !== void 0 ? config.amWindowMinutes : DEFAULT_LOGIN_TRACKER_CONFIG.amWindowMinutes;
  const pmLimit = config?.pmWindowMinutes !== void 0 ? config.pmWindowMinutes : DEFAULT_LOGIN_TRACKER_CONFIG.pmWindowMinutes;
  const windowLimitMinutes = isAm ? amLimit : pmLimit;
  const windowLimitSeconds = Math.max(1, windowLimitMinutes * 60);
  const endHour = isAm ? 12 : 24;
  const secondsUntilWindowEnd = Math.max(0, endHour * 3600 - (hour * 3600 + minute * 60 + second));
  const nextWindowOpensAt = isAm ? "12:00 PM IST" : "12:00 AM IST";
  return {
    dateKey,
    windowId,
    isAm,
    hour,
    minute,
    second,
    windowLimitMinutes,
    windowLimitSeconds,
    secondsUntilWindowEnd,
    nextWindowOpensAt
  };
}
var ACTIVITY_CACHE_MS = 3 * 6e4;
var PERSIST_EVERY_MS = 2 * 6e4;
var LOW_REMAINING_SECONDS = 150;
var activityCache = /* @__PURE__ */ new Map();
async function readActivity(docId, nowMs) {
  const hit = activityCache.get(docId);
  if (hit && nowMs - hit.at < ACTIVITY_CACHE_MS) return hit;
  const snap = await adminDb.collection("loginActivity").doc(docId).get();
  const entry = { at: nowMs, persistedAt: nowMs, data: snap.exists ? snap.data() : null };
  activityCache.set(docId, entry);
  return entry;
}
async function checkAgentAllowance(agentEmail, config, now = /* @__PURE__ */ new Date()) {
  const isEnabled = config?.enabled !== false;
  const windowInfo = getWindowInfo(now, config);
  if (!isEnabled) {
    return {
      enabled: false,
      windowId: windowInfo.windowId,
      dateKey: windowInfo.dateKey,
      remainingSeconds: 86400,
      windowLimitMinutes: windowInfo.windowLimitMinutes,
      usedSeconds: 0,
      secondsUntilWindowEnd: windowInfo.secondsUntilWindowEnd,
      allowed: true,
      nextWindowOpensAt: windowInfo.nextWindowOpensAt
    };
  }
  const cleanEmail = normalizeEmail(agentEmail);
  const docId = `${cleanEmail}_${windowInfo.dateKey}`;
  const data = (await readActivity(docId, now.getTime())).data;
  const usedSeconds = windowInfo.isAm ? data?.amSecondsUsed || 0 : data?.pmSecondsUsed || 0;
  const remainingSeconds = Math.max(0, windowInfo.windowLimitSeconds - usedSeconds);
  const allowed = remainingSeconds > 0;
  let reason = void 0;
  if (!allowed) {
    const windowLabel = windowInfo.isAm ? "AM window (12:00 AM \u2013 11:59 AM)" : "PM window (12:00 PM \u2013 11:59 PM)";
    reason = `Time Limit Exceeded: You have used your ${windowInfo.windowLimitMinutes}-minute access limit for the ${windowLabel}. Your next access window opens at ${windowInfo.nextWindowOpensAt}.`;
  }
  return {
    enabled: true,
    windowId: windowInfo.windowId,
    dateKey: windowInfo.dateKey,
    remainingSeconds,
    windowLimitMinutes: windowInfo.windowLimitMinutes,
    usedSeconds,
    secondsUntilWindowEnd: windowInfo.secondsUntilWindowEnd,
    allowed,
    reason,
    nextWindowOpensAt: windowInfo.nextWindowOpensAt
  };
}
async function recordAgentHeartbeat(agentEmail, config, now = /* @__PURE__ */ new Date()) {
  const isEnabled = config?.enabled !== false;
  const windowInfo = getWindowInfo(now, config);
  if (!isEnabled) {
    return {
      enabled: false,
      windowId: windowInfo.windowId,
      dateKey: windowInfo.dateKey,
      remainingSeconds: 86400,
      windowLimitMinutes: windowInfo.windowLimitMinutes,
      usedSeconds: 0,
      secondsUntilWindowEnd: windowInfo.secondsUntilWindowEnd,
      allowed: true,
      nextWindowOpensAt: windowInfo.nextWindowOpensAt
    };
  }
  const cleanEmail = normalizeEmail(agentEmail);
  const docId = `${cleanEmail}_${windowInfo.dateKey}`;
  const docRef = adminDb.collection("loginActivity").doc(docId);
  const nowMs = now.getTime();
  const cached2 = await readActivity(docId, nowMs);
  const data = cached2.data;
  const lastTime = data?.lastHeartbeatTime;
  const lastWindow = data?.lastWindow;
  let delta = 0;
  if (lastTime && lastWindow === windowInfo.windowId) {
    const diffMs = nowMs - lastTime;
    if (diffMs > 0 && diffMs <= 1e5) {
      delta = Math.min(75, Math.max(1, Math.round(diffMs / 1e3)));
    } else {
      delta = 1;
    }
  } else {
    delta = 1;
  }
  const prevAm = data?.amSecondsUsed || 0;
  const prevPm = data?.pmSecondsUsed || 0;
  const newAm = windowInfo.isAm ? prevAm + delta : prevAm;
  const newPm = !windowInfo.isAm ? prevPm + delta : prevPm;
  const currentUsed = windowInfo.isAm ? newAm : newPm;
  const remainingSeconds = Math.max(0, windowInfo.windowLimitSeconds - currentUsed);
  const allowed = remainingSeconds > 0;
  const next = {
    agentEmail: cleanEmail,
    date: windowInfo.dateKey,
    amSecondsUsed: newAm,
    pmSecondsUsed: newPm,
    lastHeartbeatTime: nowMs,
    lastWindow: windowInfo.windowId,
    updatedAt: now.toISOString()
  };
  const neverSaved = !data;
  const windowChanged = Boolean(lastWindow) && lastWindow !== windowInfo.windowId;
  const due = nowMs - cached2.persistedAt >= PERSIST_EVERY_MS;
  const persist = neverSaved || windowChanged || due || remainingSeconds <= LOW_REMAINING_SECONDS;
  activityCache.set(docId, { at: nowMs, persistedAt: persist ? nowMs : cached2.persistedAt, data: { ...data, ...next } });
  if (persist) await docRef.set(next, { merge: true });
  let reason = void 0;
  if (!allowed) {
    const windowLabel = windowInfo.isAm ? "AM window (12:00 AM \u2013 11:59 AM)" : "PM window (12:00 PM \u2013 11:59 PM)";
    reason = `Time Limit Exceeded: You have completed your ${windowInfo.windowLimitMinutes}-minute access limit for the ${windowLabel}. Your next access window opens at ${windowInfo.nextWindowOpensAt}.`;
  }
  return {
    enabled: true,
    windowId: windowInfo.windowId,
    dateKey: windowInfo.dateKey,
    remainingSeconds,
    windowLimitMinutes: windowInfo.windowLimitMinutes,
    usedSeconds: currentUsed,
    secondsUntilWindowEnd: windowInfo.secondsUntilWindowEnd,
    allowed,
    reason,
    nextWindowOpensAt: windowInfo.nextWindowOpensAt
  };
}
async function resetAgentLoginUsage(agentEmail, dateKey, now = /* @__PURE__ */ new Date()) {
  const windowInfo = getWindowInfo(now);
  const targetDateKey = dateKey || windowInfo.dateKey;
  const cleanEmail = normalizeEmail(agentEmail);
  const docId = `${cleanEmail}_${targetDateKey}`;
  activityCache.delete(docId);
  await adminDb.collection("loginActivity").doc(docId).set(
    {
      agentEmail: cleanEmail,
      date: targetDateKey,
      amSecondsUsed: 0,
      pmSecondsUsed: 0,
      lastHeartbeatTime: void 0,
      lastWindow: void 0,
      updatedAt: now.toISOString(),
      resetByAdminAt: now.toISOString()
    },
    { merge: true }
  );
}
async function getTodayLoginActivities(dateKey, now = /* @__PURE__ */ new Date()) {
  const windowInfo = getWindowInfo(now);
  const targetDateKey = dateKey || windowInfo.dateKey;
  const snap = await adminDb.collection("loginActivity").where("date", "==", targetDateKey).get();
  return snap.docs.map((d) => d.data());
}

// server-routes.ts
var HttpError = class extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
};
var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function includesEmail(list, email) {
  return (list || []).map(normalizeEmail).includes(email);
}
function sameSecret(a, b) {
  const ha = crypto5.createHash("sha256").update(a).digest();
  const hb = crypto5.createHash("sha256").update(b).digest();
  return crypto5.timingSafeEqual(ha, hb);
}
var ROUTE_CACHE_TTL_MS = 12e4;
var excludedCache = /* @__PURE__ */ new Map();
var accessCache = /* @__PURE__ */ new Map();
function clearRouteCache() {
  excludedCache.clear();
  accessCache.clear();
}
async function loadCarryOverAgents(appConfig, todayIst) {
  try {
    const cycles = await adminDb.collection("cycles").get();
    let active = null;
    const others = [];
    cycles.forEach((d) => {
      const c = d.data() || {};
      if (d.id === appConfig.activeCycleId) active = c;
      else if (c.endDate) others.push({ id: d.id, endDate: String(c.endDate).slice(0, 10) });
    });
    const start = active?.startDate ? String(active.startDate).slice(0, 10) : "";
    if (!start || todayIst < start) return [];
    if (active?.agentsTabSyncedAt) return [];
    const days = (Date.parse(todayIst) - Date.parse(start)) / 864e5;
    if (days > 14) return [];
    const prev = others.filter((o) => o.endDate < start).sort((a, b) => a.endDate < b.endDate ? 1 : -1)[0];
    if (!prev) return [];
    const excluded = await getExcludedEmails(prev.id);
    return (await loadAgents(prev.id)).filter((a) => !excluded.has(normalizeEmail(a.officialEmail)));
  } catch {
    return [];
  }
}
async function getExcludedEmails(cycleId) {
  const hit = excludedCache.get(cycleId);
  if (hit && Date.now() - hit.at < ROUTE_CACHE_TTL_MS) return new Set(hit.value);
  const value = await loadExcludedEmails(cycleId);
  excludedCache.set(cycleId, { at: Date.now(), value: new Set(value) });
  return value;
}
async function loadExcludedEmails(cycleId) {
  const excludesSet = /* @__PURE__ */ new Set();
  try {
    const snap = await adminDb.collection("cycles").doc(cycleId).collection("data").doc("excludedAgents").get();
    if (snap.exists) {
      const list = snap.data()?.list || [];
      for (const item of list) {
        if (item.active && item.agentEmail) {
          excludesSet.add(normalizeEmail(item.agentEmail));
        }
      }
    }
  } catch (e) {
    console.warn("Failed to load excluded agents:", e);
  }
  return excludesSet;
}
function cleanEmailList(value, field) {
  if (!Array.isArray(value)) throw new HttpError(400, `${field} must be a list of email addresses`);
  const out = [];
  for (const item of value) {
    const email = normalizeEmail(item);
    if (!email) continue;
    if (!EMAIL_RE.test(email)) throw new HttpError(400, `"${item}" is not a valid email address`);
    if (!out.includes(email)) out.push(email);
  }
  return out;
}
function publicConfig(appConfig) {
  return {
    activeCycleId: appConfig.activeCycleId,
    testMode: Boolean(appConfig.testMode)
  };
}
function createApiApp(options = {}) {
  loadEnv();
  const api = express();
  api.disable("x-powered-by");
  const verify = options.verifyIdToken ?? ((t) => verifyFirebaseIdToken(t));
  const slowMs = Number(process.env.SLOW_API_MS) > 0 ? Number(process.env.SLOW_API_MS) : 1500;
  api.use("/api", (req, res, next) => {
    const started = process.hrtime.bigint();
    const elapsedMs = () => Number(process.hrtime.bigint() - started) / 1e6;
    const writeHead = res.writeHead.bind(res);
    res.writeHead = (...args) => {
      if (!res.headersSent) res.setHeader("Server-Timing", `app;dur=${Math.round(elapsedMs())}`);
      return writeHead(...args);
    };
    res.on("finish", () => {
      const ms = elapsedMs();
      if (ms >= slowMs) console.warn(`[slow] ${req.method} ${req.originalUrl.split("?")[0]} took ${Math.round(ms)} ms (status ${res.statusCode})`);
    });
    next();
  });
  api.use("/api", express.json({ limit: "50mb" }));
  api.use(["/api/sync", "/api/import", "/api/clear-test", "/api/admin"], (req, res, next) => {
    if (req.method === "GET") return next();
    const clear = () => {
      invalidateReadCache();
      invalidateRawCache();
      clearRouteCache();
    };
    clear();
    res.on("finish", clear);
    next();
  });
  api.use("/api", (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : void 0;
    if (token) {
      requestContext.run({ idToken: token }, () => next());
    } else {
      next();
    }
  });
  const route = (fn) => (req, res, next) => {
    fn(req, res).catch(next);
  };
  async function authenticate(req) {
    const header = req.headers.authorization;
    if (!header || !header.startsWith("Bearer ")) {
      throw new HttpError(401, "Unauthorized: Missing or invalid Authorization header");
    }
    let decoded;
    try {
      decoded = await verify(header.slice("Bearer ".length).trim());
    } catch (err) {
      throw new HttpError(401, `Invalid ID token: ${err?.message || "could not be verified"}`);
    }
    const email = normalizeEmail(decoded.email);
    if (!email) throw new HttpError(403, "Forbidden: No email associated with token");
    if (decoded.email_verified !== true) throw new HttpError(403, "Forbidden: The email address is not verified");
    return { email, name: decoded.name || email };
  }
  async function identify(email, appConfig) {
    const normalized = normalizeEmail(email);
    if (includesEmail(appConfig.superAdmins, email)) return { role: "superAdmin" };
    if (includesEmail(appConfig.managers, email)) return { role: "manager" };
    try {
      const hit = accessCache.get(normalized);
      let data;
      if (hit && Date.now() - hit.at < ROUTE_CACHE_TTL_MS) {
        data = hit.value;
      } else {
        const snap = await adminDb.collection("access").doc(normalized).get();
        data = snap.exists ? snap.data() : null;
        accessCache.set(normalized, { at: Date.now(), value: data });
      }
      if (data?.role === "tl" || data?.role === "agent") return { role: data.role, access: { ...data } };
    } catch (_err) {
    }
    try {
      const agent = (await loadAgents(appConfig.activeCycleId)).find((x) => normalizeEmail(x.personalEmail) === normalized);
      if (agent && agent.officialEmail) {
        return { role: "agent", access: { role: "agent", officialEmail: agent.officialEmail, name: agent.name, location: agent.location } };
      }
    } catch (_err) {
    }
    return null;
  }
  async function requireSuperAdmin(req) {
    const user = await authenticate(req);
    const { appConfig, cycle } = await ensureSeedData();
    if (!includesEmail(appConfig.superAdmins, user.email)) {
      throw new HttpError(403, "Forbidden: User is not a Super Admin");
    }
    return { user, appConfig, cycle };
  }
  let healthCache = null;
  api.get(
    "/api/health",
    route(async (_req, res) => {
      const now = Date.now();
      if (healthCache && now - healthCache.at < 1e4) {
        return res.status(healthCache.status).json(healthCache.body);
      }
      let status = 200;
      let body;
      try {
        await adminDb.healthCheck();
        body = { status: "ok", storage: adminDb.kind };
      } catch (err) {
        console.error("Health check error:", err);
        status = 500;
        body = { status: "error", storage: adminDb.kind, message: err?.message || String(err) };
      }
      healthCache = { at: now, status, body };
      return res.status(status).json(body);
    })
  );
  const announceDataUpdated = async (result, source) => {
    if (source === "test" || result?.result !== "ok") return;
    try {
      const db = getRosterDb();
      if (!db) return;
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(result?.lastDataDate || ""));
      const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const upTo = m ? `${Number(m[3])} ${months[Number(m[2]) - 1]}` : String(result?.lastDataDate || "");
      await broadcastPush(db, { title: "Dashboard updated", body: upTo ? `The latest data is in, up to ${upTo}.` : "The latest data is in.", kind: "data-updated", url: "/" });
    } catch (err) {
      console.error("[push] data-updated notice failed:", err?.message || err);
    }
  };
  api.post(
    ["/api/sync", "/api/sync/apps-script"],
    route(async (req, res) => {
      try {
        const { appConfig, cycle: activeCycle } = await ensureSeedData();
        const validKeys = [process.env.SYNC_KEY, appConfig?.syncKey].filter(
          (k) => typeof k === "string" && k.length > 0
        );
        if (validKeys.length === 0) {
          throw new HttpError(503, "Sync is not configured: set SYNC_KEY on the server.");
        }
        const given = req.headers["x-sync-key"];
        const isAuthorized = typeof given === "string" && given.length > 0 && validKeys.some((k) => sameSecret(given, k));
        if (!isAuthorized) {
          throw new HttpError(401, "Unauthorized: Invalid or missing X-Sync-Key header.");
        }
        const sent = typeof req.body?.spreadsheetId === "string" ? req.body.spreadsheetId : "";
        const reportKeys = Object.keys(REPORT_TAB_KEYS);
        const reportsSheet = sheetIdOf(appConfig.reportsSheetUrl);
        if (reportsSheet && sent === reportsSheet) {
          if (req.body?.format !== "clean-v1") {
            throw new HttpError(400, "The main sheet needs the latest Code.gs: paste it into that sheet's script editor.");
          }
          const only = { format: "clean-v1", partial: true };
          for (const k of [...reportKeys, "diwaliRows", "qualityRows"]) if (Array.isArray(req.body[k])) only[k] = req.body[k];
          const out = await processReportTabs(only);
          if (AGENT_TAB_KEYS.some((k) => k !== "qualityRows" && Array.isArray(req.body[k]) && req.body[k].length > 0)) {
            out.warnings.push("This is the main sheet: its monthly tabs (Agents, Orders and the rest) were ignored. Agent data syncs from the active cycle's own monthly sheet.");
          }
          if (only.qualityRows) out.warnings.push("Quality saved: payouts use it from the next sync of the monthly sheet.");
          if (out.saved.length === 0) out.warnings.push("No main-sheet tab was found.");
          return res.json(out);
        }
        const expectedSheet = sheetIdOf(activeCycle.sheetUrl);
        if (expectedSheet) {
          if (sent !== expectedSheet) {
            throw new HttpError(
              409,
              sent ? `Sync refused: this sheet is not used any more. The active cycle "${activeCycle.name}" syncs from its own Google Sheet.` : `Sync refused: the active cycle "${activeCycle.name}" syncs from its own Google Sheet. Paste the latest Code.gs into that sheet's script editor and sync from there.`
            );
          }
        }
        const ignoredReports = [];
        const qualityNotes = [];
        if (reportsSheet && req.body?.format === "clean-v1") {
          for (const k of reportKeys) {
            if (req.body[k] !== void 0) {
              ignoredReports.push(REPORT_TAB_KEYS[k]);
              delete req.body[k];
            }
          }
          if (Array.isArray(req.body.qualityRows) && req.body.qualityRows.length > 0) ignoredReports.push("Quality");
          if (req.body.partial === true) {
            delete req.body.qualityRows;
          } else {
            const mainQuality = await loadMainQuality();
            req.body.qualityRows = mainQuality.rows;
            if (mainQuality.rows.length === 0) qualityNotes.push("No Quality data from the main sheet yet: quality scores count as 0 until the main sheet syncs.");
          }
        }
        const ignoredNote = ignoredReports.length ? `${ignoredReports.join(", ")} ignored: ${ignoredReports.length > 1 ? "these tabs sync" : "this tab syncs"} from the main sheet only.` : "";
        if (isCleanSheetPayload(req.body)) {
          const done = await processCleanSheetImport("apps-script", req.body);
          if (ignoredNote) done.warnings.push(ignoredNote);
          done.warnings.push(...qualityNotes);
          await announceDataUpdated(done, "apps-script");
          return res.json(done);
        }
        if (req.body?.format === "clean-v1" && req.body?.partial === true) {
          const out = await processReportTabs(req.body);
          if (ignoredNote) out.warnings.push(ignoredNote);
          return res.json(out);
        }
        const { mainRows, qualityRows, revenueRows, leaderMappingRows, excludedAgentsRows, rawVisitRows, rawRevenueTabRows } = req.body || {};
        const result = await processImport("apps-script", mainRows || [], qualityRows || [], {
          revenueRows: revenueRows || [],
          leaderMappingRows: leaderMappingRows || [],
          excludedAgentsRows: excludedAgentsRows || [],
          rawVisitRows: rawVisitRows || [],
          rawRevenueTabRows: rawRevenueTabRows || []
        });
        await announceDataUpdated(result, "apps-script");
        return res.json(result);
      } catch (err) {
        if (err instanceof HttpError) throw err;
        return res.json({ result: "error", error: err?.message || String(err) });
      }
    })
  );
  api.get(
    "/api/cohort-report",
    route(async (req, res) => {
      const user = await authenticate(req);
      if (!canSeeCohortReport(user.email)) throw new HttpError(403, "This report is private.");
      res.set("Cache-Control", "private, no-store");
      const [cohort, company, diwali] = await Promise.all([loadCohortRows(), loadCompanyDod(), loadDiwali()]);
      return res.json({ ...cohort, company, diwali });
    })
  );
  api.get(
    "/api/cohort-report-v2",
    route(async (req, res) => {
      const user = await authenticate(req);
      if (!canSeeCohortReport(user.email)) throw new HttpError(403, "This report is private.");
      res.set("Cache-Control", "private, no-store");
      return res.json(await loadCohortV2Rows());
    })
  );
  api.get(
    "/api/team-summary",
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig, cycle } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity || identity.role === "agent") throw new HttpError(403, "Staff only.");
      const cycleId = appConfig.activeCycleId;
      const excluded = await getExcludedEmails(cycleId);
      let agents = (await loadAgents(cycleId)).filter((a) => !excluded.has(normalizeEmail(a.officialEmail)));
      if (!appConfig.testMode && identity.role !== "superAdmin") {
        agents = agents.filter((a) => !a.isTest && !isTestAgentIdentifier(a.officialEmail, a.name));
      }
      if (identity.role === "tl") agents = agents.filter((a) => isAgentOfTl(a, user.email, identity.access));
      const inScope = new Set(agents.map((a) => normalizeEmail(a.officialEmail)));
      const ops = await loadTeamOps(cycleId);
      const myTiers = new Set(agents.map((a) => overviewTier(a.agentType === "HO" ? "HO Callers" : a.agentType === "STORE" ? "Store Callers" : "PreSales", a.location)).filter((t) => Boolean(t)));
      const myEmails = new Set([normalizeEmail(user.email), normalizeEmail(identity.access?.officialEmail)].filter(Boolean));
      const body = {
        cycle: { id: cycleId, name: cycle.name, startDate: cycle.startDate, endDate: cycle.endDate },
        agents: agents.map((a) => ({
          officialEmail: a.officialEmail,
          name: a.name,
          location: a.location,
          agentType: a.agentType,
          tlOfficialEmail: a.tlOfficialEmail || ""
        })),
        // Worked Dialer days only (a day with orders but no Dialer row has day 0); Pre Sales has no Dialer
        productivity: agents.filter((a) => a.agentType !== "PRE_SALES").flatMap(
          (a) => (a.daily || []).filter((d) => d.day > 0).map((d) => ({ agentEmail: a.officialEmail, date: d.date, day: d.day, connects: d.connects, talkSeconds: d.talkSeconds }))
        ),
        breaks: ops.breaks.filter((b) => inScope.has(normalizeEmail(b.agentEmail))),
        targets: identity.role === "tl" ? ops.targets.filter((t) => myEmails.has(normalizeEmail(t.managerEmail))) : ops.targets,
        breaksUpdatedAt: ops.updatedAt,
        // A TL sees the tiers of their own agents only; Managers and the Super Admin see every tier and the total
        businessOverview: (await loadBusinessOverview()).filter(
          (r) => identity.role !== "tl" || myTiers.has(r.tier)
        )
      };
      return res.json(body);
    })
  );
  api.get(
    "/api/my-breaks",
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity || identity.role !== "agent" || !identity.access) throw new HttpError(403, "Agents only.");
      const mine = normalizeEmail(identity.access.officialEmail);
      const ops = await loadTeamOps(appConfig.activeCycleId);
      res.set("Cache-Control", "private, no-store");
      return res.json({
        breaks: ops.breaks.filter((b) => normalizeEmail(b.agentEmail) === mine),
        updatedAt: ops.updatedAt
      });
    })
  );
  let cycleDatesCache = null;
  async function loadBreakDays(from, to) {
    if (!cycleDatesCache || Date.now() - cycleDatesCache.at > 6e4) {
      const snap = await adminDb.collection("cycles").get();
      const list = [];
      snap.forEach((d) => {
        const c = d.data() || {};
        if (typeof c.startDate === "string" && typeof c.endDate === "string") list.push({ id: d.id, startDate: c.startDate, endDate: c.endDate });
      });
      cycleDatesCache = { at: Date.now(), list };
    }
    const rows = [];
    const covered = [];
    for (const c of cycleDatesCache.list) {
      if (c.endDate < from || c.startDate > to) continue;
      const ops = await loadTeamOps(c.id);
      let last = "";
      for (const b of ops.breaks) {
        if (b.date < c.startDate || b.date > c.endDate) continue;
        if (b.date > last) last = b.date;
        if (b.date >= from && b.date <= to) rows.push({ date: b.date, agentEmail: normalizeEmail(b.agentEmail), staffed: Number(b.staffed) || 0 });
      }
      if (last) {
        const f = c.startDate > from ? c.startDate : from;
        const t = last < to ? last : to;
        if (f <= t) covered.push({ from: f, to: t });
      }
    }
    return { rows, covered };
  }
  registerRosterRoutes(api, { authenticate, identify, ensureSeedData, loadAgents, getExcludedEmails, loadCarryOverAgents, loadBreakDays });
  registerTrainingRoutes(api, { authenticate, identify, ensureSeedData, loadAgents, getExcludedEmails });
  api.get(
    "/api/agent-breaks",
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity || identity.role === "agent") throw new HttpError(403, "Staff only.");
      const target = normalizeEmail(String(req.query.agent ?? ""));
      if (!target) throw new HttpError(400, "Missing agent parameter");
      const cycleId = appConfig.activeCycleId;
      const excluded = await getExcludedEmails(cycleId);
      let agents = (await loadAgents(cycleId)).filter((a) => !excluded.has(normalizeEmail(a.officialEmail)));
      if (!appConfig.testMode && identity.role !== "superAdmin") {
        agents = agents.filter((a) => !a.isTest && !isTestAgentIdentifier(a.officialEmail, a.name));
      }
      if (identity.role === "tl") agents = agents.filter((a) => isAgentOfTl(a, user.email, identity.access));
      if (!agents.some((a) => normalizeEmail(a.officialEmail) === target)) throw new HttpError(403, "That agent is not in your team.");
      const ops = await loadTeamOps(cycleId);
      res.set("Cache-Control", "private, no-store");
      return res.json({ breaks: ops.breaks.filter((b) => normalizeEmail(b.agentEmail) === target), updatedAt: ops.updatedAt });
    })
  );
  api.get(
    "/api/monitor",
    route(async (req, res) => {
      const key = process.env.MONITOR_KEY;
      if (!key) throw new HttpError(503, "Monitor is not configured: set MONITOR_KEY on the server.");
      const given = req.headers["x-monitor-key"];
      if (typeof given !== "string" || !given || !sameSecret(given, key)) {
        throw new HttpError(401, "Unauthorized: invalid or missing X-Monitor-Key header.");
      }
      const { appConfig, cycle } = await ensureSeedData();
      const cycleId = appConfig.activeCycleId;
      const [agents, raw, logsSnap, ops, cohort] = await Promise.all([
        loadAgents(cycleId),
        getOrLoadRawRecords(cycleId),
        adminDb.collection("syncLogs").orderBy("time", "desc").limit(10).get(),
        loadTeamOps(cycleId),
        cohortReportStatus()
      ]);
      return res.json({
        generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
        cycle: { id: cycleId, startDate: cycle.startDate, endDate: cycle.endDate },
        testMode: appConfig.testMode,
        agents: agents.map((a) => ({
          officialEmail: a.officialEmail,
          name: a.name,
          location: a.location,
          agentType: a.agentType,
          isTest: Boolean(a.isTest),
          hasLogin: Boolean(a.personalEmail),
          lastDataDate: a.lastDataDate,
          totals: a.totals,
          quality: a.quality,
          total: a.result?.total ?? 0
        })),
        raw: {
          ordersCount: raw.orders.length,
          visitsCount: raw.visits.length,
          updatedAt: raw.updatedAt || null,
          syncStatus: raw.syncStatus || null
        },
        // Counts only: the cohort report itself is private
        teamOps: { breaksCount: ops.breaks.length, targetsCount: ops.targets.length, updatedAt: ops.updatedAt },
        cohortReport: cohort,
        syncLogs: logsSnap.docs.map((d) => {
          const l = d.data();
          return { time: l.time, source: l.source, result: l.result, rows: l.rows, agents: l.agents, lastDataDate: l.lastDataDate, warnings: l.warnings || [], error: l.error || null };
        })
      });
    })
  );
  api.post(
    "/api/import",
    route(async (req, res) => {
      await requireSuperAdmin(req);
      const { mainRows, qualityRows, revenueRows, leaderMappingRows, excludedAgentsRows, rawVisitRows, rawRevenueTabRows, source } = req.body || {};
      const importSource = source === "test" ? "test" : "import";
      if (isCleanSheetPayload(req.body)) {
        const done = await processCleanSheetImport(importSource, req.body);
        await announceDataUpdated(done, importSource);
        return res.json(done);
      }
      const result = await processImport(importSource, mainRows || [], qualityRows || [], {
        revenueRows: revenueRows || [],
        leaderMappingRows: leaderMappingRows || [],
        excludedAgentsRows: excludedAgentsRows || [],
        rawVisitRows: rawVisitRows || [],
        rawRevenueTabRows: rawRevenueTabRows || []
      });
      await announceDataUpdated(result, importSource);
      return res.json(result);
    })
  );
  api.post(
    ["/api/clear-test", "/api/admin/clear-test-data"],
    route(async (req, res) => {
      const { appConfig } = await requireSuperAdmin(req);
      const counts = await clearTestData(appConfig);
      return res.json({ status: "ok", ...counts });
    })
  );
  let dataStatusCache = null;
  api.get(
    "/api/data-status",
    route(async (req, res) => {
      await authenticate(req);
      res.set("Cache-Control", "private, max-age=60");
      if (!dataStatusCache || Date.now() - dataStatusCache.at > 6e4) {
        const snap = await adminDb.collection("syncLogs").orderBy("time", "desc").limit(10).get();
        const logs = snap.docs.map((d) => d.data());
        const last = logs.find((l) => l.result === "ok" && l.source !== "test");
        dataStatusCache = {
          at: Date.now(),
          body: { syncedAt: last?.time || null, lastDataDate: last?.lastDataDate || null, source: last?.source || null, lastFailed: logs[0]?.result === "error" && logs[0]?.source !== "test" }
        };
      }
      return res.json(dataStatusCache.body);
    })
  );
  api.get(
    "/api/admin/sync-logs",
    route(async (req, res) => {
      await requireSuperAdmin(req);
      const snap = await adminDb.collection("syncLogs").orderBy("time", "desc").limit(30).get();
      return res.json({ logs: snap.docs.map((d) => ({ id: d.id, ...d.data() })) });
    })
  );
  api.get(
    "/api/admin/config",
    route(async (req, res) => {
      const { appConfig } = await requireSuperAdmin(req);
      return res.json({ config: appConfig });
    })
  );
  api.post(
    "/api/admin/config",
    route(async (req, res) => {
      const { user, appConfig } = await requireSuperAdmin(req);
      const { testMode, managers, superAdmins, googleSpreadsheetUrl, loginTracker, roster, optionalHolidays, trainers } = req.body || {};
      const updates = {};
      if (typeof googleSpreadsheetUrl === "string") updates.googleSpreadsheetUrl = googleSpreadsheetUrl.trim();
      if (typeof testMode === "boolean") updates.testMode = testMode;
      if (loginTracker && typeof loginTracker === "object") {
        const current = appConfig.loginTracker || DEFAULT_LOGIN_TRACKER_CONFIG;
        updates.loginTracker = {
          enabled: typeof loginTracker.enabled === "boolean" ? loginTracker.enabled : current.enabled,
          amWindowMinutes: typeof loginTracker.amWindowMinutes === "number" && loginTracker.amWindowMinutes > 0 ? Math.round(loginTracker.amWindowMinutes) : current.amWindowMinutes,
          pmWindowMinutes: typeof loginTracker.pmWindowMinutes === "number" && loginTracker.pmWindowMinutes > 0 ? Math.round(loginTracker.pmWindowMinutes) : current.pmWindowMinutes,
          timezone: current.timezone || "Asia/Kolkata"
        };
      }
      if (roster && typeof roster === "object") {
        const current = appConfig.roster || { enabled: false, pilotTeams: [] };
        updates.roster = {
          enabled: typeof roster.enabled === "boolean" ? roster.enabled : current.enabled,
          pilotTeams: roster.pilotTeams !== void 0 ? cleanEmailList(roster.pilotTeams, "pilotTeams") : current.pilotTeams
        };
      }
      if (optionalHolidays !== void 0) {
        if (!Array.isArray(optionalHolidays) || optionalHolidays.length > 60) throw new HttpError(400, "Optional holidays: a list of at most 60 days.");
        const seen = /* @__PURE__ */ new Set();
        const list = [];
        for (const h of optionalHolidays) {
          const date = String(h?.date ?? "").trim();
          const name = String(h?.name ?? "").replace(/[\u0000-\u001f]/g, " ").trim();
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date + "T00:00:00Z")) || (/* @__PURE__ */ new Date(date + "T00:00:00Z")).toISOString().slice(0, 10) !== date) {
            throw new HttpError(400, `Optional holidays: "${date || "(empty)"}" is not a date.`);
          }
          if (!name || name.length > 60) throw new HttpError(400, `Optional holidays: give ${date} a name of up to 60 characters.`);
          if (seen.has(date)) throw new HttpError(400, `Optional holidays: ${date} is listed twice.`);
          seen.add(date);
          list.push({ date, name });
        }
        updates.optionalHolidays = list.sort((a, b) => a.date.localeCompare(b.date));
      }
      if (managers !== void 0) updates.managers = cleanEmailList(managers, "managers");
      if (trainers !== void 0) updates.trainers = cleanEmailList(trainers, "trainers");
      if (superAdmins !== void 0) {
        const list = cleanEmailList(superAdmins, "superAdmins");
        if (list.length === 0) throw new HttpError(400, "There must be at least one Super Admin");
        if (!list.includes(user.email)) {
          throw new HttpError(400, "You cannot remove your own Super Admin access");
        }
        updates.superAdmins = list;
      }
      if (Object.keys(updates).length > 0) {
        await adminDb.collection("config").doc("app").set(updates, { merge: true });
      }
      const next = { ...appConfig, ...updates };
      if (typeof updates.testMode === "boolean" && updates.testMode !== Boolean(appConfig.testMode)) {
        await rebuildLeaderboards(next);
      }
      return res.json({ status: "ok", config: next });
    })
  );
  api.get(
    "/api/admin/config-cycle",
    route(async (req, res) => {
      const { appConfig, cycle } = await requireSuperAdmin(req);
      return res.json({
        isSuperAdmin: true,
        appConfig,
        cycle,
        server: {
          storage: adminDb.kind,
          syncKeyConfigured: Boolean(process.env.SYNC_KEY)
        }
      });
    })
  );
  async function listCycles(activeCycleId) {
    const snap = await adminDb.collection("cycles").get();
    const out = [];
    snap.forEach((d) => {
      const c = d.data() || {};
      out.push({ id: d.id, ...c, active: d.id === activeCycleId });
    });
    out.sort((a, b) => String(b.startDate || "").localeCompare(String(a.startDate || "")));
    return out;
  }
  api.get(
    "/api/admin/cycles",
    route(async (req, res) => {
      const { appConfig } = await requireSuperAdmin(req);
      const locations = (appConfig.locations || []).filter((l) => !/pre\s*sales/i.test(l));
      return res.json({
        activeCycleId: appConfig.activeCycleId,
        cycles: await listCycles(appConfig.activeCycleId),
        locations,
        reportsSheetUrl: appConfig.reportsSheetUrl || ""
      });
    })
  );
  api.post(
    "/api/admin/reports-sheet",
    route(async (req, res) => {
      const { user, appConfig } = await requireSuperAdmin(req);
      const url = typeof req.body?.url === "string" ? req.body.url.trim() : "";
      if (url) {
        const id = sheetIdOf(url);
        if (!id) throw new HttpError(400, "Paste the full link of a Google Sheet (https://docs.google.com/spreadsheets/d/...).");
        const clash = (await listCycles(appConfig.activeCycleId)).find((c) => c.active && sheetIdOf(c.sheetUrl) === id);
        if (clash) {
          throw new HttpError(400, `That sheet is the monthly sheet of the active cycle "${clash.name || clash.id}". The main sheet must be a different sheet.`);
        }
      }
      await adminDb.collection("config").doc("app").set({ reportsSheetUrl: url }, { merge: true });
      console.log(`[reports-sheet] ${url ? "set" : "cleared"} by ${user.email}`);
      return res.json({ status: "ok", reportsSheetUrl: url });
    })
  );
  api.post(
    "/api/admin/cycles",
    route(async (req, res) => {
      const { user, appConfig } = await requireSuperAdmin(req);
      const { id, cycle: raw, create } = req.body || {};
      const checked = checkCycle(id, raw);
      if (!checked.ok) throw new HttpError(400, checked.errors.join(" "));
      const ref2 = adminDb.collection("cycles").doc(checked.id);
      const existing = await ref2.get();
      if (create && existing.exists) throw new HttpError(409, `A cycle with the id "${checked.id}" already exists. Pick another name or id.`);
      if (!create && !existing.exists) throw new HttpError(404, `There is no cycle "${checked.id}".`);
      const reportsSheet = sheetIdOf(appConfig.reportsSheetUrl);
      if (reportsSheet && checked.id === appConfig.activeCycleId && sheetIdOf(checked.cycle.sheetUrl) === reportsSheet) {
        throw new HttpError(400, "That Google Sheet is the main sheet. Give the active cycle its own monthly sheet.");
      }
      const isActive = checked.id === appConfig.activeCycleId;
      const saved = {
        ...checked.cycle,
        status: isActive ? "active" : "closed",
        updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
        updatedBy: user.email
      };
      await ref2.set(saved);
      console.log(`[cycles] ${create ? "created" : "updated"} ${checked.id} by ${user.email}`);
      const others = (await listCycles(appConfig.activeCycleId)).filter((c) => c.id !== checked.id);
      const warnings = [];
      const overlap = overlappingCycles(checked.id, saved.startDate, saved.endDate, others);
      if (overlap.length) warnings.push(`These dates overlap ${overlap.map((o) => o.name || o.id).join(", ")}.`);
      if (isActive) warnings.push("This is the active cycle: run Sync Now so everyone's incentive is recalculated with these rules.");
      return res.json({ status: "ok", id: checked.id, cycle: { id: checked.id, ...saved, active: isActive }, warnings });
    })
  );
  api.post(
    "/api/admin/cycles/activate",
    route(async (req, res) => {
      const { user, appConfig } = await requireSuperAdmin(req);
      const id = typeof req.body?.id === "string" ? req.body.id.trim() : "";
      if (!id) throw new HttpError(400, "Say which cycle to make active.");
      if (id === appConfig.activeCycleId) return res.json({ status: "ok", activeCycleId: id, unchanged: true });
      const snap = await adminDb.collection("cycles").doc(id).get();
      if (!snap.exists) throw new HttpError(404, `There is no cycle "${id}".`);
      const checked = checkCycle(id, snap.data());
      if (!checked.ok) throw new HttpError(400, `Fix this cycle's rules before making it active: ${checked.errors.join(" ")}`);
      const reportsSheet = sheetIdOf(appConfig.reportsSheetUrl);
      if (reportsSheet && sheetIdOf(checked.cycle.sheetUrl) === reportsSheet) {
        throw new HttpError(400, "This cycle's Google Sheet is the main sheet. Give the cycle its own monthly sheet first.");
      }
      const previous = appConfig.activeCycleId;
      const now = (/* @__PURE__ */ new Date()).toISOString();
      await adminDb.collection("cycles").doc(id).set({ status: "active", updatedAt: now, updatedBy: user.email }, { merge: true });
      await adminDb.collection("config").doc("app").set({ activeCycleId: id }, { merge: true });
      if (previous) {
        const prevRef = adminDb.collection("cycles").doc(previous);
        if ((await prevRef.get()).exists) await prevRef.set({ status: "closed", updatedAt: now, updatedBy: user.email }, { merge: true });
      }
      console.log(`[cycles] active cycle ${previous} -> ${id} by ${user.email}`);
      return res.json({ status: "ok", activeCycleId: id, previousCycleId: previous });
    })
  );
  api.get(
    "/api/admin/readiness",
    route(async (req, res) => {
      await requireSuperAdmin(req);
      return res.json(await buildReadiness());
    })
  );
  api.get(
    "/api/auth/session",
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig, cycle } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      const cohortReport = canSeeCohortReport(user.email);
      const trainer = includesEmail(appConfig.trainers, user.email) || identity?.role === "superAdmin";
      await pktReminderTick(appConfig);
      if (!identity && trainer) {
        return res.json({ email: user.email, role: "trainer", name: user.name, trainer: true, activeCycleId: appConfig.activeCycleId, activeCycleName: cycle.name });
      }
      if (!identity) {
        if (cohortReport) {
          return res.json({ email: user.email, role: "reportViewer", name: user.name, cohortReport: true, activeCycleName: cycle.name });
        }
        return res.status(403).json({ role: null, error: "Access denied. Contact your TL." });
      }
      const common = {
        email: user.email,
        role: identity.role,
        cohortReport,
        name: identity.access?.name || user.name,
        activeCycleId: appConfig.activeCycleId,
        activeCycleName: cycle.name,
        testMode: Boolean(appConfig.testMode),
        trainer
      };
      if (identity.role === "superAdmin" || identity.role === "manager") {
        return res.json({ ...common, officialEmail: user.email, name: user.name });
      }
      if (identity.role === "tl") {
        return res.json({
          ...common,
          name: user.name,
          officialEmail: identity.access?.officialEmail || user.email,
          location: identity.access?.location
        });
      }
      const agentOfficial = identity.access?.officialEmail || user.email;
      const trackerState = await checkAgentAllowance(agentOfficial, appConfig.loginTracker);
      if (!trackerState.allowed) {
        return res.status(403).json({
          role: null,
          timeExhausted: true,
          error: trackerState.reason || "Session time limit reached.",
          loginTracker: trackerState
        });
      }
      return res.json({
        ...common,
        officialEmail: identity.access?.officialEmail,
        location: identity.access?.location,
        loginTracker: trackerState
      });
    })
  );
  api.get(
    "/api/agent/session-time",
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity) throw new HttpError(403, "Access denied");
      if (identity.role !== "agent") {
        return res.json({
          enabled: false,
          allowed: true,
          remainingSeconds: 86400,
          windowId: "AM",
          windowLimitMinutes: 30,
          usedSeconds: 0
        });
      }
      const agentEmail = identity.access?.officialEmail || user.email;
      const state = await checkAgentAllowance(agentEmail, appConfig.loginTracker);
      return res.json(state);
    })
  );
  api.post(
    "/api/agent/heartbeat",
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity) throw new HttpError(403, "Access denied");
      if (identity.role !== "agent") {
        return res.json({
          enabled: false,
          allowed: true,
          remainingSeconds: 86400,
          windowId: "AM",
          windowLimitMinutes: 30,
          usedSeconds: 0
        });
      }
      const agentEmail = identity.access?.officialEmail || user.email;
      const state = await recordAgentHeartbeat(agentEmail, appConfig.loginTracker);
      return res.json(state);
    })
  );
  api.post(
    "/api/admin/login-tracker",
    route(async (req, res) => {
      const { appConfig } = await requireSuperAdmin(req);
      const { enabled, amWindowMinutes, pmWindowMinutes } = req.body || {};
      const current = appConfig.loginTracker || DEFAULT_LOGIN_TRACKER_CONFIG;
      const nextTracker = {
        enabled: typeof enabled === "boolean" ? enabled : current.enabled,
        amWindowMinutes: typeof amWindowMinutes === "number" && amWindowMinutes > 0 ? Math.round(amWindowMinutes) : current.amWindowMinutes,
        pmWindowMinutes: typeof pmWindowMinutes === "number" && pmWindowMinutes > 0 ? Math.round(pmWindowMinutes) : current.pmWindowMinutes,
        timezone: current.timezone || "Asia/Kolkata"
      };
      await adminDb.collection("config").doc("app").set({ loginTracker: nextTracker }, { merge: true });
      const next = { ...appConfig, loginTracker: nextTracker };
      return res.json({ status: "ok", loginTracker: nextTracker, config: next });
    })
  );
  api.get(
    "/api/admin/login-tracker/activity",
    route(async (req, res) => {
      const { appConfig } = await requireSuperAdmin(req);
      const activities = await getTodayLoginActivities();
      const windowInfo = getWindowInfo(/* @__PURE__ */ new Date(), appConfig.loginTracker);
      return res.json({ activities, windowInfo, config: appConfig.loginTracker || DEFAULT_LOGIN_TRACKER_CONFIG });
    })
  );
  api.post(
    "/api/admin/login-tracker/reset",
    route(async (req, res) => {
      await requireSuperAdmin(req);
      const agentEmail = (req.body?.agentEmail || "").trim();
      if (!agentEmail) throw new HttpError(400, "Missing agentEmail");
      await resetAgentLoginUsage(agentEmail);
      return res.json({ status: "ok", agentEmail });
    })
  );
  api.get(
    "/api/agent-data",
    route(async (req, res) => {
      const user = await authenticate(req);
      const target = normalizeEmail(String(req.query.officialEmail ?? ""));
      if (!target) throw new HttpError(400, "Missing officialEmail parameter");
      const { appConfig, cycle } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity) throw new HttpError(403, "Access denied to this agent record.");
      const excludedEmails = await getExcludedEmails(appConfig.activeCycleId);
      if (excludedEmails.has(target)) {
        throw new HttpError(403, "This agent record is excluded.");
      }
      const snap = await adminDb.collection("cycles").doc(appConfig.activeCycleId).collection("agents").doc(target).get();
      const agentRecord = snap.exists ? snap.data() : null;
      if (identity.role === "agent") {
        if (normalizeEmail(identity.access?.officialEmail) !== target) {
          throw new HttpError(403, "Access denied to this agent record.");
        }
      } else if (identity.role === "tl") {
        if (!agentRecord || !isAgentOfTl(agentRecord, user.email, identity.access)) {
          throw new HttpError(403, "Access denied to this agent record.");
        }
      }
      const hideDemo = agentRecord?.isTest && !appConfig.testMode && identity.role !== "superAdmin" && identity.role !== "agent";
      return res.json({
        agentRecord: hideDemo ? null : agentRecord,
        cycle,
        userRole: identity.role,
        config: publicConfig(appConfig)
      });
    })
  );
  api.get(
    "/api/allowed-agents",
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity) throw new HttpError(403, "Access denied");
      let agents = await loadAgents(appConfig.activeCycleId);
      const excludedEmails = await getExcludedEmails(appConfig.activeCycleId);
      agents = agents.filter((a) => !excludedEmails.has(normalizeEmail(a.officialEmail)));
      if (identity.role === "agent") {
        const own = normalizeEmail(identity.access?.officialEmail);
        agents = agents.filter((a) => normalizeEmail(a.officialEmail) === own);
      } else if (identity.role === "tl") {
        agents = agents.filter((a) => isAgentOfTl(a, user.email, identity.access));
      }
      if (!appConfig.testMode && identity.role !== "superAdmin" && identity.role !== "agent") {
        agents = agents.filter((a) => !a.isTest);
      }
      return res.json({
        role: identity.role,
        agents: agents.map((a) => ({
          officialEmail: a.officialEmail,
          name: a.name,
          location: a.location,
          agentType: a.agentType,
          total: a.result?.total || 0,
          className: a.result?.className || "NQ",
          sales: a.totals?.sales || 0,
          isTest: a.isTest || false
        }))
      });
    })
  );
  api.get(
    "/api/team-agents",
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity || identity.role !== "superAdmin" && identity.role !== "manager" && identity.role !== "tl") {
        throw new HttpError(403, "Forbidden: Staff access required");
      }
      const cycleId = req.query.cycleId || appConfig.activeCycleId;
      let agents = await loadAgents(cycleId);
      const excludedEmails = await getExcludedEmails(cycleId);
      agents = agents.filter((a) => !excludedEmails.has(normalizeEmail(a.officialEmail)));
      if (!appConfig.testMode && identity.role !== "superAdmin") {
        agents = agents.filter((a) => !a.isTest && !isTestAgentIdentifier(a.officialEmail, a.name));
      }
      if (identity.role === "tl") {
        agents = agents.filter((a) => isAgentOfTl(a, user.email, identity.access));
      }
      const cycle = (await adminDb.collection("cycles").doc(cycleId).get()).data();
      return res.json({ agents, preSalesPaid: paysIncentive(getPreSalesPlan(cycle)) });
    })
  );
  api.get(
    "/api/leaderboard",
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity || identity.role === "agent") throw new HttpError(403, "Forbidden: Staff access required");
      const cycleId = req.query.cycleId || appConfig.activeCycleId;
      const loc = req.query.location || "Dighe";
      if (identity.role === "tl" && normalizeEmail(loc) !== normalizeEmail(identity.access?.location)) {
        throw new HttpError(403, "Forbidden: A TL sees only the leaderboard of their own location");
      }
      const snap = await adminDb.collection("cycles").doc(cycleId).collection("leaderboards").doc(loc).get();
      if (snap.exists) {
        const stored = snap.data();
        const rows = Array.isArray(stored?.rows) ? rankRevenueRows(stored.rows, loc) : [];
        return res.json({ leaderboard: { ...stored, rows } });
      }
      return res.json({
        leaderboard: {
          location: loc,
          updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
          rows: []
        }
      });
    })
  );
  api.get(
    "/api/agent-leaderboard",
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity) throw new HttpError(403, "Access denied");
      const cycleId = req.query.cycleId || appConfig.activeCycleId;
      let agents = await loadAgents(cycleId);
      const excludedEmails = await getExcludedEmails(cycleId);
      agents = agents.filter((a) => !excludedEmails.has(normalizeEmail(a.officialEmail)));
      if (!appConfig.testMode && identity.role !== "superAdmin") {
        agents = agents.filter((a) => !a.isTest && !isTestAgentIdentifier(a.officialEmail, a.name));
      }
      const userOfficial = normalizeEmail(identity.access?.officialEmail || user.email);
      const byRevenue = (a, b) => compareByRevenue({ sales: a.totals?.sales || 0, name: a.name }, { sales: b.totals?.sales || 0, name: b.name });
      const hoAgents = agents.filter((a) => a.agentType === "HO");
      hoAgents.sort(byRevenue);
      const storeAgents = agents.filter((a) => a.agentType === "STORE");
      storeAgents.sort(byRevenue);
      const preSalesAgents = agents.filter((a) => a.agentType === "PRE_SALES");
      preSalesAgents.sort(
        (a, b) => (b.result?.total || 0) - (a.result?.total || 0) || (b.result?.preSales?.calls.value ?? 0) - (a.result?.preSales?.calls.value ?? 0) || (b.result?.preSales?.talk.value ?? 0) - (a.result?.preSales?.talk.value ?? 0) || a.name.localeCompare(b.name)
      );
      const mapRow = (a, idx) => ({
        rank: idx + 1,
        name: a.name,
        officialEmail: a.officialEmail,
        location: a.location,
        agentType: a.agentType,
        orders: a.totals?.orders || 0,
        sales: a.totals?.sales || 0,
        aov: a.totals?.orders ? Math.round(a.totals.sales / a.totals.orders) : 0,
        achievementPct: a.result?.achievementPct || 0,
        className: a.result?.className || "NQ",
        activeDays: a.totals?.activeDays || 0,
        avgConnects: a.totals?.activeDays ? Math.round((a.totals.connects || 0) / a.totals.activeDays) : 0,
        avgTalkMinutes: a.totals?.activeDays ? Math.round((a.totals.talkSeconds || 0) / 60 / a.totals.activeDays) : 0,
        qualityScore: a.quality?.audits ? a.quality.score : null,
        visitsAttributed: a.totals?.visitsAttributed || 0,
        isCurrentAgent: normalizeEmail(a.officialEmail) === userOfficial
      });
      const mapPreSalesRow = (a, idx) => ({
        rank: idx + 1,
        name: a.name,
        officialEmail: a.officialEmail,
        location: a.location,
        agentType: "PRE_SALES",
        orders: 0,
        sales: 0,
        aov: 0,
        achievementPct: 0,
        className: "PS",
        activeDays: a.totals?.activeDays || 0,
        avgConnects: 0,
        avgTalkMinutes: 0,
        qualityScore: a.quality?.audits ? a.quality.score : null,
        visitsAttributed: 0,
        avgCalls: a.result?.preSales?.calls.value ?? (a.totals?.activeDays ? Math.round((a.totals.calls || 0) / a.totals.activeDays) : 0),
        avgTalkSeconds: a.result?.preSales?.talk.value ?? 0,
        callsTier: a.result?.preSales?.calls.tier ?? 0,
        talkTier: a.result?.preSales?.talk.tier ?? 0,
        isCurrentAgent: normalizeEmail(a.officialEmail) === userOfficial
      });
      if (identity.role === "agent") {
        const found = agents.find((a) => normalizeEmail(a.officialEmail) === userOfficial);
        const inferredType = found?.agentType || identity.access?.agentType || (found?.location?.toLowerCase().includes("pre sales") || identity.access?.location?.toLowerCase().includes("pre sales") ? "PRE_SALES" : found?.location?.toLowerCase() === "dighe" || identity.access?.location?.toLowerCase() === "dighe" ? "HO" : "STORE");
        if (inferredType === "HO") {
          return res.json({
            allowedCategory: "HO",
            ho: hoAgents.map(mapRow),
            store: [],
            preSales: [],
            userLocation: identity.access?.location,
            userRole: identity.role
          });
        }
        if (inferredType === "STORE") {
          return res.json({
            allowedCategory: "STORE",
            ho: [],
            store: storeAgents.map(mapRow),
            preSales: [],
            userLocation: identity.access?.location,
            userRole: identity.role
          });
        }
        return res.json({
          allowedCategory: "PRE_SALES",
          ho: [],
          store: [],
          preSales: preSalesAgents.map(mapPreSalesRow),
          userLocation: identity.access?.location,
          userRole: identity.role
        });
      }
      return res.json({
        allowedCategory: "ALL",
        ho: hoAgents.map(mapRow),
        store: storeAgents.map(mapRow),
        preSales: preSalesAgents.map(mapPreSalesRow),
        userLocation: identity.access?.location,
        userRole: identity.role
      });
    })
  );
  api.get(
    "/api/team-revenue",
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity) throw new HttpError(403, "Access denied");
      const cycleId = req.query.cycleId || appConfig.activeCycleId;
      let targetLocation = req.query.location || "";
      if (identity.role === "agent") {
        targetLocation = identity.access?.location || "Dighe";
        if (targetLocation.toLowerCase().includes("pre sales")) {
          throw new HttpError(403, "Pre Sales agents do not have revenue data.");
        }
      } else if (identity.role === "tl") {
        targetLocation = identity.access?.location || "Dighe";
      } else {
        if (!targetLocation) targetLocation = "Dighe";
      }
      const snap = await adminDb.collection("cycles").doc(cycleId).collection("teamRevenue").doc(targetLocation).get();
      if (snap.exists) {
        return res.json({ teamRevenue: snap.data() });
      }
      const agents = await loadAgents(cycleId);
      const rows = [];
      for (const a of agents) {
        if (a.location !== targetLocation) continue;
        for (const d of a.daily || []) {
          rows.push({
            Date: d.date,
            Day: d.day,
            Agent_Location: a.location,
            Count_of_Orders: d.orders,
            Sales: d.sales
          });
        }
      }
      const generated = buildTeamRevenue(targetLocation, cycleId, rows);
      return res.json({ teamRevenue: generated });
    })
  );
  api.get(
    "/api/dod-data",
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity) throw new HttpError(403, "Access denied");
      const cycleId = req.query.cycleId || appConfig.activeCycleId;
      const rawRecords = await getOrLoadRawRecords(cycleId);
      const allOrdersRaw = rawRecords.orders || [];
      const excludedEmails = await getExcludedEmails(cycleId);
      const allOrders = allOrdersRaw.filter((o) => !excludedEmails.has(normalizeEmail(o.agentEmail)));
      let allAgents = await loadAgents(cycleId);
      allAgents = allAgents.filter((a) => !excludedEmails.has(normalizeEmail(a.officialEmail)));
      if (!appConfig.testMode && identity.role !== "superAdmin") {
        allAgents = allAgents.filter((a) => !a.isTest && !isTestAgentIdentifier(a.officialEmail, a.name));
      }
      let targetAgentEmail = req.query.agentEmail?.trim() || "";
      if (identity.role === "agent") {
        targetAgentEmail = identity.access?.officialEmail || user.email;
      }
      let targetAgent = targetAgentEmail ? allAgents.find((a) => normalizeEmail(a.officialEmail) === normalizeEmail(targetAgentEmail)) : null;
      if (identity.role === "tl") {
        if (targetAgent && !isAgentOfTl(targetAgent, user.email, identity.access)) {
          throw new HttpError(403, "Access denied to this agent data.");
        }
      }
      const requestedLocation = identity.role === "agent" || identity.role === "tl" ? "" : req.query.location?.trim();
      let location = targetAgent?.location || requestedLocation || identity.access?.location || "Dighe";
      if (location.toLowerCase().includes("andheri")) location = "Andheri";
      else if (location.toLowerCase().includes("bangalore")) location = "Bangalore";
      else if (location.toLowerCase().includes("pre sales")) location = "Dighe";
      else location = "Dighe";
      const teamAgents = allAgents.filter((a) => {
        const aLoc = (a.location || "").toLowerCase();
        return aLoc === location.toLowerCase() && a.agentType !== "PRE_SALES";
      });
      const datesSet = /* @__PURE__ */ new Set();
      allOrders.forEach((o) => {
        const d = o.date.replace(/\//g, "-");
        if (/^\d{4}-\d{2}-\d{2}$/.test(d)) datesSet.add(d);
      });
      teamAgents.forEach((a) => {
        (a.daily || []).forEach((d) => {
          if (/^\d{4}-\d{2}-\d{2}$/.test(d.date)) datesSet.add(d.date);
        });
      });
      const sortedDates = Array.from(datesSet).sort();
      const teamDailyMap = {};
      const agentDailyMap = {};
      sortedDates.forEach((d) => {
        teamDailyMap[d] = { sales: 0, orders: 0, activeCallers: /* @__PURE__ */ new Set() };
        agentDailyMap[d] = { sales: 0, orders: 0, connects: 0, talkSeconds: 0, visitsAttributed: 0 };
      });
      const targetOfficial = targetAgent ? normalizeEmail(targetAgent.officialEmail) : "";
      const agentHasRawOrders = allOrders.some((o) => normalizeEmail(o.agentEmail) === targetOfficial);
      allOrders.forEach((o) => {
        const d = o.date.replace(/\//g, "-");
        if (!teamDailyMap[d]) return;
        const oLoc = (o.location || "").toLowerCase();
        if (oLoc === location.toLowerCase()) {
          teamDailyMap[d].sales += o.orderValue;
          teamDailyMap[d].orders += 1;
          teamDailyMap[d].activeCallers.add(normalizeEmail(o.agentEmail));
        }
        if (targetOfficial && normalizeEmail(o.agentEmail) === targetOfficial) {
          agentDailyMap[d].sales += o.orderValue;
          agentDailyMap[d].orders += 1;
        }
      });
      if (targetAgent && Array.isArray(targetAgent.daily)) {
        targetAgent.daily.forEach((d) => {
          const dateStr = d.date.replace(/\//g, "-");
          if (agentDailyMap[dateStr]) {
            agentDailyMap[dateStr].connects = d.connects || 0;
            agentDailyMap[dateStr].talkSeconds = d.talkSeconds || 0;
            agentDailyMap[dateStr].visitsAttributed = d.visitsAttributed || 0;
            if (!agentHasRawOrders && agentDailyMap[dateStr].sales === 0 && d.sales > 0) {
              agentDailyMap[dateStr].sales = d.sales;
              agentDailyMap[dateStr].orders = d.orders || 0;
            }
          }
        });
      }
      let cumAgentSales = 0;
      let cumTeamSales = 0;
      let cumAgentOrders = 0;
      let cumTeamOrders = 0;
      const dailyComparison = sortedDates.map((date, idx) => {
        const ag = agentDailyMap[date] || { sales: 0, orders: 0, connects: 0, talkSeconds: 0, visitsAttributed: 0 };
        const tm = teamDailyMap[date] || { sales: 0, orders: 0, activeCallers: /* @__PURE__ */ new Set() };
        cumAgentSales += ag.sales;
        cumTeamSales += tm.sales;
        cumAgentOrders += ag.orders;
        cumTeamOrders += tm.orders;
        const prevDate = idx > 0 ? sortedDates[idx - 1] : null;
        const prevAg = prevDate ? agentDailyMap[prevDate] : null;
        const prevTm = prevDate ? teamDailyMap[prevDate] : null;
        const agSalesDelta = prevAg ? ag.sales - prevAg.sales : ag.sales;
        const agSalesGrowthPct = prevAg && prevAg.sales > 0 ? Math.round((ag.sales - prevAg.sales) / prevAg.sales * 1e3) / 10 : null;
        const agOrdersDelta = prevAg ? ag.orders - prevAg.orders : ag.orders;
        const tmSalesDelta = prevTm ? tm.sales - prevTm.sales : tm.sales;
        const tmSalesGrowthPct = prevTm && prevTm.sales > 0 ? Math.round((tm.sales - prevTm.sales) / prevTm.sales * 1e3) / 10 : null;
        const tmOrdersDelta = prevTm ? tm.orders - prevTm.orders : tm.orders;
        const sharePct = tm.sales > 0 ? Math.round(ag.sales / tm.sales * 1e3) / 10 : 0;
        const cumSharePct = cumTeamSales > 0 ? Math.round(cumAgentSales / cumTeamSales * 1e3) / 10 : 0;
        return {
          date,
          dayNumber: idx + 1,
          agent: {
            sales: ag.sales,
            orders: ag.orders,
            connects: ag.connects,
            talkMinutes: Math.round(ag.talkSeconds / 60),
            salesDelta: agSalesDelta,
            salesGrowthPct: agSalesGrowthPct,
            ordersDelta: agOrdersDelta
          },
          team: {
            sales: tm.sales,
            orders: tm.orders,
            activeCallersCount: tm.activeCallers.size,
            salesDelta: tmSalesDelta,
            salesGrowthPct: tmSalesGrowthPct,
            ordersDelta: tmOrdersDelta
          },
          sharePct,
          cumulative: {
            agentSales: cumAgentSales,
            teamSales: cumTeamSales,
            agentOrders: cumAgentOrders,
            teamOrders: cumTeamOrders,
            sharePct: cumSharePct
          }
        };
      });
      const teamRosterMatrix = teamAgents.map((a) => {
        const aOfficial = normalizeEmail(a.officialEmail);
        const daySales = {};
        let totalSales = 0;
        let totalOrders = 0;
        sortedDates.forEach((d) => {
          daySales[d] = 0;
        });
        allOrders.forEach((o) => {
          if (normalizeEmail(o.agentEmail) === aOfficial) {
            const d = o.date.replace(/\//g, "-");
            if (daySales[d] !== void 0) {
              daySales[d] += o.orderValue;
            }
            totalSales += o.orderValue;
            totalOrders += 1;
          }
        });
        if (totalSales === 0 && a.totals?.sales) {
          totalSales = a.totals.sales;
          totalOrders = a.totals.orders || 0;
          (a.daily || []).forEach((d) => {
            const dateStr = d.date.replace(/\//g, "-");
            if (daySales[dateStr] !== void 0) daySales[dateStr] = d.sales;
          });
        }
        const shareOfTeam = cumTeamSales > 0 ? Math.round(totalSales / cumTeamSales * 1e3) / 10 : 0;
        return {
          officialEmail: a.officialEmail,
          name: a.name,
          location: a.location,
          className: a.result?.className || "NQ",
          totalSales,
          totalOrders,
          daySales,
          shareOfTeam
        };
      });
      teamRosterMatrix.sort((a, b) => b.totalSales - a.totalSales);
      const latestDay = dailyComparison[dailyComparison.length - 1] || null;
      return res.json({
        agent: targetAgent ? {
          name: targetAgent.name,
          officialEmail: targetAgent.officialEmail,
          location: targetAgent.location,
          className: targetAgent.result?.className || "NQ",
          agentType: targetAgent.agentType
        } : null,
        team: {
          location,
          targetAmount: 9e6,
          totalRevenue: cumTeamSales,
          totalOrders: cumTeamOrders,
          agentCount: teamAgents.length
        },
        summary: {
          latestDate: latestDay?.date || "",
          latestAgentSales: latestDay?.agent.sales || 0,
          latestTeamSales: latestDay?.team.sales || 0,
          latestSharePct: latestDay?.sharePct || 0,
          totalAgentSales: cumAgentSales,
          totalTeamSales: cumTeamSales,
          totalSharePct: cumTeamSales > 0 ? Math.round(cumAgentSales / cumTeamSales * 1e3) / 10 : 0,
          totalAgentOrders: cumAgentOrders,
          totalTeamOrders: cumTeamOrders,
          dates: sortedDates
        },
        dailyComparison,
        teamRosterMatrix
      });
    })
  );
  api.get(
    "/api/location-revenue",
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity) throw new HttpError(403, "Access denied");
      const cycleId = req.query.cycleId || appConfig.activeCycleId;
      const rawRecords = await getOrLoadRawRecords(cycleId);
      const summaries = rawRecords.locationSummaries || {};
      if (req.query.scope === "store") {
        const parts = ["Andheri", "Bangalore"].map((k) => summaries[k]).filter(Boolean);
        const sum = (pick4) => parts.reduce((s, d) => s + (pick4(d) || 0), 0);
        const cat = (k) => ({ orders: sum((d) => d.categories?.[k]?.orders), sales: sum((d) => d.categories?.[k]?.sales) });
        const totalOrders = sum((d) => d.totalOrders);
        const totalRevenue = sum((d) => d.totalRevenue);
        const rows = parts.flatMap((d) => d.rows || []).sort((a, b) => b.totalRevenue - a.totalRevenue);
        return res.json({
          locationRevenue: {
            location: "All Store Callers",
            totalOrders,
            totalRevenue,
            aov: totalOrders > 0 ? totalRevenue / totalOrders : 0,
            categories: { shopify: cat("shopify"), bfan: cat("bfan"), bfmp: cat("bfmp"), posoc: cat("posoc") },
            rows
          },
          availableLocations: Object.keys(summaries)
        });
      }
      let targetLoc = req.query.location?.trim() || "";
      if (identity.role === "agent") {
        targetLoc = identity.access?.location || "Dighe";
      } else if (identity.role === "tl") {
        targetLoc = identity.access?.location || "Dighe";
      } else {
        if (!targetLoc) targetLoc = "Dighe";
      }
      let locKey = "Dighe";
      if (targetLoc.toLowerCase().includes("andheri")) locKey = "Andheri";
      else if (targetLoc.toLowerCase().includes("bangalore")) locKey = "Bangalore";
      else locKey = "Dighe";
      const data = summaries[locKey] || {
        location: locKey,
        totalOrders: 0,
        totalRevenue: 0,
        aov: 0,
        categories: {
          shopify: { orders: 0, sales: 0 },
          bfan: { orders: 0, sales: 0 },
          bfmp: { orders: 0, sales: 0 },
          posoc: { orders: 0, sales: 0 }
        },
        rows: []
      };
      return res.json({
        locationRevenue: data,
        availableLocations: Object.keys(summaries)
      });
    })
  );
  api.get(
    "/api/raw-data",
    route(async (req, res) => {
      const user = await authenticate(req);
      const { appConfig } = await ensureSeedData();
      const identity = await identify(user.email, appConfig);
      if (!identity) throw new HttpError(403, "Access denied");
      const cycleId = req.query.cycleId || appConfig.activeCycleId;
      const rawRecords = await getOrLoadRawRecords(cycleId);
      let orders = rawRecords.orders || [];
      let visits = rawRecords.visits || [];
      const excludedEmails = await getExcludedEmails(cycleId);
      orders = orders.filter((o) => !excludedEmails.has(normalizeEmail(o.agentEmail)));
      visits = visits.filter((v) => !excludedEmails.has(normalizeEmail(v.agentEmail)));
      const allAgents = await loadAgents(cycleId);
      const agentByEmail = new Map(allAgents.map((a) => [normalizeEmail(a.officialEmail), a]));
      orders = orders.map((o) => ({ ...o, agentName: agentByEmail.get(normalizeEmail(o.agentEmail))?.name || "" })).sort((a, b) => (b.orderTime || b.date).localeCompare(a.orderTime || a.date));
      visits = visits.map((v) => {
        const agent = agentByEmail.get(normalizeEmail(v.agentEmail));
        return { ...v, agentName: agent?.name || "", type: agent?.agentType === "HO" ? "HO" : "STORE" };
      }).sort((a, b) => (b.visitDateTime || b.date).localeCompare(a.visitDateTime || a.date));
      let allowedAgents = [];
      if (identity.role === "agent") {
        const userOfficial = normalizeEmail(identity.access?.officialEmail || user.email);
        orders = orders.filter((o) => normalizeEmail(o.agentEmail) === userOfficial);
        visits = visits.filter((v) => normalizeEmail(v.agentEmail) === userOfficial);
        const me = allAgents.find((a) => normalizeEmail(a.officialEmail) === userOfficial);
        allowedAgents = me ? [{ officialEmail: me.officialEmail, name: me.name, location: me.location }] : [];
      } else if (identity.role === "tl") {
        const myTeam = allAgents.filter((a) => isAgentOfTl(a, user.email, identity.access));
        const teamEmails = new Set(myTeam.map((a) => normalizeEmail(a.officialEmail)));
        orders = orders.filter((o) => teamEmails.has(normalizeEmail(o.agentEmail)));
        visits = visits.filter((v) => teamEmails.has(normalizeEmail(v.agentEmail)));
        allowedAgents = myTeam.map((a) => ({
          officialEmail: a.officialEmail,
          name: a.name,
          location: a.location
        }));
        const filterAgent = normalizeEmail(req.query.agentEmail);
        if (filterAgent && filterAgent !== "all") {
          if (!teamEmails.has(filterAgent)) {
            throw new HttpError(403, "Access denied to this agent data.");
          }
          orders = orders.filter((o) => normalizeEmail(o.agentEmail) === filterAgent);
          visits = visits.filter((v) => normalizeEmail(v.agentEmail) === filterAgent);
        }
      } else {
        allowedAgents = allAgents.map((a) => ({
          officialEmail: a.officialEmail,
          name: a.name,
          location: a.location
        }));
        const filterLocation = req.query.location?.trim().toLowerCase();
        if (filterLocation && filterLocation !== "all") {
          orders = orders.filter((o) => o.location.toLowerCase() === filterLocation);
          visits = visits.filter((v) => v.location.toLowerCase() === filterLocation);
        }
        const filterAgent = normalizeEmail(req.query.agentEmail);
        if (filterAgent && filterAgent !== "all") {
          orders = orders.filter((o) => normalizeEmail(o.agentEmail) === filterAgent);
          visits = visits.filter((v) => normalizeEmail(v.agentEmail) === filterAgent);
        }
      }
      const filterCategory = req.query.category?.trim().toLowerCase();
      if (filterCategory && filterCategory !== "all") {
        orders = orders.filter((o) => o.category.toLowerCase().includes(filterCategory));
      }
      const search = req.query.search?.trim().toLowerCase();
      if (search) {
        orders = orders.filter(
          (o) => o.orderId.toLowerCase().includes(search) || o.agentEmail.toLowerCase().includes(search) || (o.agentName || "").toLowerCase().includes(search) || o.orderPhone.includes(search) || o.category.toLowerCase().includes(search) || o.channel.toLowerCase().includes(search)
        );
        visits = visits.filter(
          (v) => v.phoneNumber.includes(search) || v.agentEmail.toLowerCase().includes(search) || (v.agentName || "").toLowerCase().includes(search) || v.location.toLowerCase().includes(search) || v.visitSource.toLowerCase().includes(search)
        );
      }
      const totalRevenue = orders.reduce((sum, o) => sum + o.orderValue, 0);
      return res.json({
        orders,
        visits,
        summary: {
          totalOrders: orders.length,
          totalRevenue,
          totalVisits: visits.length,
          aov: orders.length > 0 ? Math.round(totalRevenue / orders.length) : 0
        },
        allowedAgents,
        updatedAt: rawRecords.updatedAt,
        // Why the data may be missing (last fill attempt). Only staff see the technical reason.
        syncStatus: rawRecords.syncStatus ? identity.role === "agent" ? { ok: rawRecords.syncStatus.ok, at: rawRecords.syncStatus.at } : rawRecords.syncStatus : null
      });
    })
  );
  api.post(
    "/api/admin/sync-raw-sheet",
    route(async (req, res) => {
      const { appConfig, cycle } = await requireSuperAdmin(req);
      const cycleId = appConfig.activeCycleId;
      const sheetUrl = req.body?.sheetUrl || cycle.sheetUrl || appConfig.googleSpreadsheetUrl || DEFAULT_RAW_SHEET_URL;
      let result;
      try {
        result = await syncRawSheetData(cycleId, sheetUrl);
      } catch (err) {
        throw new HttpError(502, `Raw sheet sync failed: ${err?.message || err}`);
      }
      return res.json({
        status: "ok",
        ordersCount: result.ordersCount,
        visitsCount: result.visitsCount
      });
    })
  );
  api.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not Found" });
  });
  api.use((err, _req, res, _next) => {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.message });
    }
    if (err?.type === "entity.parse.failed") {
      return res.status(400).json({ error: "Invalid JSON body: " + err.message });
    }
    if (err?.type === "entity.too.large") {
      return res.status(413).json({ error: "The request is too large" });
    }
    console.error("API error:", err);
    if (err?.status === 402 || err?.sourceError?.status === 402 || /exceeded the quota/i.test(String(err?.message || ""))) {
      return res.status(503).json({
        error: "The database has reached its monthly usage limit. Access comes back by itself when the limit resets at the start of the month (5:30 AM IST on the 1st).",
        code: "DB_QUOTA"
      });
    }
    return res.status(500).json({ error: err?.message || String(err) });
  });
  return api;
}

// api/_source.ts
loadEnv();
var app2 = express2();
app2.disable("x-powered-by");
app2.use(createApiApp());
ensureSeedData().catch((err) => {
  console.error("Error ensuring seed data on cold start:", err);
});
var source_default = app2;
export {
  source_default as default
};
